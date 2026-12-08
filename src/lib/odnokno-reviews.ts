export interface OdnoknoConversation {
  id: number;
  created_at: number; // unix seconds
  custom_attributes?: {
    mp_kind?: string;
    mp_rating?: number;
    mp_posted_at?: number; // unix seconds
    mp_product_url?: string;
  } | null;
  meta?: { sender?: { name?: string | null; identifier?: string | null } | null } | null;
}

export interface SiteReview {
  id: string; // "wb-<feedback id>"
  nmId: number;
  author: string;
  rating: number;
  text: string;
  createdAt: Date;
}

export function wbFeedbackId(identifier: string | null | undefined): string | null {
  if (identifier == null || typeof identifier !== "string") {
    return null;
  }
  const idx = identifier.indexOf(":fb:");
  if (idx === -1) {
    return null;
  }
  const after = identifier.slice(idx + 4);
  if (after.length === 0) {
    return null;
  }
  return after;
}

export function wbNmId(productUrl: string | null | undefined): number | null {
  if (productUrl == null || typeof productUrl !== "string") {
    return null;
  }
  // Extract number from /catalog/<digits>/
  const match = productUrl.match(/\/catalog\/(\d+)\//);
  if (match == null) {
    return null;
  }
  const nmId = parseInt(match[1], 10);
  if (isNaN(nmId)) {
    return null;
  }
  return nmId;
}

export function parseReviewText(content: string): string {
  if (content == null || typeof content !== "string") {
    return "";
  }

  // 1. The first line is the stars line: drop it by position
  const lines = content.split("\n");
  if (lines.length === 0) {
    return "";
  }
  // Skip the first line
  const remaining = lines.slice(1);

  // 2. Drop trailing photo links; a link in the middle of the text stays
  let endIdx = remaining.length;
  for (let i = remaining.length - 1; i >= 0; i--) {
    const trimmed = remaining[i].trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      endIdx = i;
    } else {
      break;
    }
  }
  const bodyLines = remaining.slice(0, endIdx);

  // 3. Split the rest into three sections: text → pros → cons
  let currentSection: "text" | "pros" | "cons" | null = "text";
  const sections: { [key: string]: string[] } = {
    text: [],
    pros: [],
    cons: [],
  };

  for (const line of bodyLines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("Достоинства:")) {
      currentSection = "pros";
      const contentAfter = trimmed.replace(/^Достоинства:\s?/, "");
      if (contentAfter.trim() !== "") {
        sections.pros.push(contentAfter.trim());
      }
    } else if (trimmed.startsWith("Недостатки:")) {
      currentSection = "cons";
      const contentAfter = trimmed.replace(/^Недостатки:\s?/, "");
      if (contentAfter.trim() !== "") {
        sections.cons.push(contentAfter.trim());
      }
    } else if (trimmed !== "") {
      // A line without a prefix continues the current section
      if (currentSection !== null && sections[currentSection] !== undefined) {
        sections[currentSection].push(trimmed);
      }
    }
  }

  // 4. Join non-empty sections with " | "
  const sectionStrings: string[] = [];
  for (const key of ["text", "pros", "cons"]) {
    const s = sections[key].join(" ");
    const trimmed = s.trim();
    if (trimmed !== "") {
      sectionStrings.push(trimmed);
    }
  }

  if (sectionStrings.length === 0) {
    return "";
  }

  return sectionStrings.join(" | ");
}

export function toSiteReview(
  conversation: OdnoknoConversation,
  firstIncomingContent: string
): SiteReview | null {
  const mpKind = conversation.custom_attributes?.mp_kind;
  if (mpKind !== "review") {
    return null;
  }

  const feedbackId = wbFeedbackId(conversation.meta?.sender?.identifier);
  if (feedbackId == null) {
    return null;
  }

  const nmId = wbNmId(conversation.custom_attributes?.mp_product_url);
  if (nmId == null) {
    return null;
  }

  const mpRating = conversation.custom_attributes?.mp_rating;
  if (mpRating == null || !Number.isInteger(mpRating) || mpRating < 1 || mpRating > 5) {
    return null;
  }

  const senderName = conversation.meta?.sender?.name;
  let author: string;
  if (senderName == null || senderName.trim() === "") {
    author = "Покупатель";
  } else {
    author = senderName.trim();
  }

  const text = parseReviewText(firstIncomingContent);

  // Reviews created before mp_posted_at existed fall back to the conversation date
  const postedAt = conversation.custom_attributes?.mp_posted_at;
  const createdAt = postedAt != null ? new Date(postedAt * 1000) : new Date(conversation.created_at * 1000);

  return {
    id: "wb-" + feedbackId,
    nmId,
    author,
    rating: mpRating,
    text,
    createdAt,
  };
}