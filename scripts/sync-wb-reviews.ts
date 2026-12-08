import { PrismaClient } from "@prisma/client";
import {
  OdnoknoConversation,
  toSiteReview,
  wbFeedbackId,
} from "../src/lib/odnokno-reviews";

const prisma = new PrismaClient();

// WB nmId → product slug (account ecokon, oid: 154039)
const WB_PRODUCT_MAP: Record<number, string> = {
  138576640: "bio-chay-yantar-fosfor",
  138576638: "bio-chay-dekorativno-listvennye",
  138576639: "udobrenie-ovoshchi",
  163686285: "udobrenie-kornevaya",
  177867849: "bio-chay-orhidei",
  262136598: "udobrenie-tsitrusovye",
  820054512: "udobrenie-rassada",
  819695619: "udobrenie-tsvetushchie",
};

const API_URL = (process.env.ODNOKNO_API_URL || "https://conomni.ru").replace(
  /\/+$/,
  "",
);
const API_TOKEN = process.env.ODNOKNO_API_TOKEN ?? "";
const ACCOUNT_ID = process.env.ODNOKNO_ACCOUNT_ID || "100016";
const INBOX_ID = process.env.ODNOKNO_WB_INBOX_ID || "58";
const MAX_PAGES = 1000;
const PAUSE_MS = 200;
const FETCH_TIMEOUT_MS = 15000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}/api/v1/accounts/${ACCOUNT_ID}${path}`, {
    headers: { api_access_token: API_TOKEN },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Odnokno HTTP ${res.status} ${path}`);
  }
  return (await res.json()) as T;
}

async function fetchReviewConversations(): Promise<OdnoknoConversation[]> {
  const result: OdnoknoConversation[] = [];
  let page = 1;
  for (; page <= MAX_PAGES; page++) {
    const data = await apiGet<{ data?: { payload?: OdnoknoConversation[] } }>(
      `/conversations?inbox_id=${INBOX_ID}&status=all&assignee_type=all&sort_by=created_at_desc&page=${page}`,
    );
    const payload = data.data?.payload;
    if (!payload || payload.length === 0) break;
    for (const c of payload) {
      if (c.custom_attributes?.mp_kind === "review") result.push(c);
    }
    await sleep(PAUSE_MS);
  }
  if (page > MAX_PAGES) {
    console.warn(`[WB-SYNC] Достигнут предел страниц (${MAX_PAGES})`);
  }
  return result;
}

async function fetchFirstIncoming(
  conversationId: number,
): Promise<string | null> {
  const data = await apiGet<{
    payload?: { message_type: number; content?: string | null }[];
  }>(`/conversations/${conversationId}/messages`);
  const first = (data.payload ?? []).find(
    (m) => m.message_type === 0 && m.content,
  );
  return first?.content ?? null;
}

async function main() {
  if (!API_TOKEN) {
    console.error("[WB-SYNC] Не задан ODNOKNO_API_TOKEN — пропускаем");
    return;
  }

  console.log(`[WB-SYNC] Старт: ${new Date().toISOString()}`);

  const conversations = await fetchReviewConversations();
  console.log(`[WB-SYNC] Бесед-отзывов: ${conversations.length}`);

  const existing = await prisma.review.findMany({
    where: { source: "wildberries" },
    select: { id: true },
  });
  const existingIds = new Set<string>(existing.map((r) => r.id));
  const seen = new Set<string>();
  const productCache = new Map<
    string,
    Awaited<ReturnType<typeof prisma.product.findUnique>>
  >();
  const createdBySlug = new Map<string, number>();
  let created = 0;
  let skippedShort = 0;

  // A failure mid-run must not leave already saved reviews without a stats recount:
  // on the next run they are "existing" and their products would never be recounted.
  let loopError: unknown = null;
  try {
    for (const c of conversations) {
      const fbId = wbFeedbackId(c.meta?.sender?.identifier);
      if (!fbId) continue;
      const id = `wb-${fbId}`;
      if (existingIds.has(id) || seen.has(id)) continue;
      seen.add(id);

      const content = await fetchFirstIncoming(c.id);
      await sleep(PAUSE_MS);
      if (content === null) {
        console.warn(`[WB-SYNC] Нет входящего сообщения в беседе ${c.id}`);
        continue;
      }

      const review = toSiteReview(c, content);
      if (!review) continue;
      if (review.text.length < 10) {
        skippedShort++;
        continue;
      }

      const slug = WB_PRODUCT_MAP[review.nmId];
      if (!slug) continue;

      let product = productCache.get(slug);
      if (product === undefined) {
        product = await prisma.product.findUnique({ where: { slug } });
        productCache.set(slug, product);
      }
      if (!product) {
        console.warn(`[SKIP] Товар не найден: slug=${slug}`);
        continue;
      }

      await prisma.review.upsert({
        where: { id: review.id },
        update: {},
        create: {
          id: review.id,
          productId: product.id,
          source: "wildberries",
          author: review.author,
          rating: review.rating,
          text: review.text,
          isVerified: true,
          isVisible: true,
          createdAt: review.createdAt,
        },
      });
      created++;
      createdBySlug.set(slug, (createdBySlug.get(slug) ?? 0) + 1);
    }
  } catch (err) {
    loopError = err;
  }

  for (const [slug, count] of Array.from(createdBySlug.entries())) {
    const product = productCache.get(slug);
    if (!product) continue;
    console.log(`[WB] ${slug}: +${count}`);

    const stats = await prisma.review.aggregate({
      where: { productId: product.id, isVisible: true },
      _count: true,
      _avg: { rating: true },
    });
    await prisma.product.update({
      where: { id: product.id },
      data: {
        reviewsCount: stats._count,
        rating: stats._avg.rating
          ? Math.round(stats._avg.rating * 10) / 10
          : product.rating,
      },
    });
    console.log(
      `[WB] ${slug}: stats → ${stats._count} отзывов, рейтинг ${stats._avg.rating?.toFixed(1)}`,
    );
  }

  if (loopError) throw loopError;

  console.log(
    `[WB-SYNC] Готово: новых ${created}, пропущено коротких ${skippedShort}`,
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("[WB-SYNC] Ошибка:", err);
  await prisma.$disconnect();
  process.exit(1);
});
