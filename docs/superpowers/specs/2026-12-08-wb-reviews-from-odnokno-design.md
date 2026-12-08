# Отзывы WB на сайт — из Однокно

Дата: 2026-12-08. Волна `wb-reviews-from-odnokno`. Короткий дизайн (маленькая волна).

## Зачем

Отзывы Wildberries не приходят на сайт с 30.09.2026. `scripts/sync-wb-reviews.ts` ходит в
`feedbacks-api.wildberries.ru`, а лимит там — один запрос в 12 минут на корзину
(`conomni/docs/history/wb-feedbacks-ratelimit.md`). Каждое окно тем же токеном забирает поллер
Однокно (`conomni/connectors/packages/mp-reviews`), сайт получает `429`. Сам скрипт к тому же
делает два параллельных запроса и пагинацию — в такой лимит он не укладывается и при свободном окне.

## Решение Павла (08.12.2026)

Сайт берёт отзывы WB из Однокно и к feedbacks-api WB не ходит. Для сайта в аккаунте Однокно 100016
заведён отдельный агент `site-sync` (user id 50, роль agent, участник инбокса 58).

## Подходы

1. **API кабинета Однокно (выбран).** Штатный Application API Chatwoot: список бесед инбокса и
   сообщения беседы. Правок в conomni нет.
2. Отдельный токен WB для сайта и задание по расписанию. Не выбран Павлом: не измерено, на токен
   лимит или на продавца.
3. Чтение Postgres Однокно напрямую — сайт привязывается к чужой схеме. Отброшен.
4. Выгрузка отзывов отдельным эндпоинтом в conomni — волна во втором репозитории без выигрыша. Отброшен.

## Факты (проверены на проде 08.12.2026)

- Аккаунт 100016, инбокс 58 «WB · ЭКО Конь»: 1266 бесед, из них 275 отзывов
  (`custom_attributes.mp_kind = "review"`), даты 18.09–08.12.2026. Остальные беседы — вопросы.
- `GET https://conomni.ru/api/v1/accounts/100016/conversations?inbox_id=58&status=all&page=N`,
  заголовок `api_access_token`. Ответ: `data.meta.all_count`, `data.payload[]` по 25 бесед.
  В беседе: `id`, `custom_attributes` (`mp_kind`, `mp_rating` число, `mp_posted_at` unix-секунды,
  `mp_product_url` вида `https://www.wildberries.ru/catalog/<nmId>/detail.aspx`),
  `meta.sender.name`, `meta.sender.identifier` вида `wb_reviews:58:fb:<id отзыва WB>`.
- `GET …/conversations/<id>/messages` → `payload[]` (последние 20 сообщений, по возрастанию id).
  Текст отзыва — первое сообщение с `message_type === 0`. Формат задаёт `feedbackText`
  в `conomni/connectors/packages/mp-reviews/src/normalize.js`:
  строка 1 — `★★★★★ 5 из 5` (у отзыва без единого поля — `★★★★★ 5 из 5 (без текста)`);
  дальше по строке на поле: текст отзыва, `Достоинства: …`, `Недостатки: …`, ссылки на фото (`http…`).

## Дизайн

**Модуль `src/lib/odnokno-reviews.ts`** — чистые функции, покрыты vitest:

- `wbFeedbackId(identifier)` → id отзыва из `wb_reviews:<inbox>:fb:<id>`; иначе `null`.
- `wbNmId(productUrl)` → число из `/catalog/<nmId>/`; иначе `null`.
- `parseReviewText(content)` → строка в прежнем формате сайта `текст | достоинства | недостатки`:
  первая строка (звёзды) отбрасывается; строки, начинающиеся с `http://`/`https://`, отбрасываются;
  префиксы `Достоинства: ` и `Недостатки: ` снимаются; непустые части склеиваются через ` | `.
  Многострочный текст отзыва: строки до первой `Достоинства:`/`Недостатки:` склеиваются пробелом.
- `toSiteReview(conversation, firstIncomingContent)` → `{ id: "wb-<id>", nmId, author, rating,
  text, createdAt }` либо `null`, если это не отзыв, нет id/nmId/`mp_rating` вне 1–5.
  `author` — `meta.sender.name` или «Покупатель»; `createdAt` — из `mp_posted_at`
  (нет атрибута — `created_at` беседы).

**Скрипт `scripts/sync-wb-reviews.ts`** (имя сохраняется — на него завязаны Dockerfile,
`deploy-migrate.sh`, `package.json`):

1. Нет `ODNOKNO_API_TOKEN` — сообщение и выход с кодом 0 (как сейчас без `WB_API_KEY`).
2. Листает все страницы списка бесед инбокса, пока страница не пустая; пауза 200 мс между запросами;
   предохранитель 200 страниц. Оставляет беседы с `mp_kind === "review"`.
3. Одним запросом берёт из БД сайта id существующих отзывов `source = "wildberries"`; беседы,
   чей `wb-<id>` уже есть, пропускает (дублей со старыми записями нет — id тот же, что давал WB).
4. Для оставшихся запрашивает сообщения, берёт первое входящее. Нет входящего в ответе — warn и пропуск.
5. Текст короче 10 символов — пропуск (как сейчас). nmId не из `WB_PRODUCT_MAP` — пропуск.
   Товар по slug не найден — warn и пропуск.
6. `prisma.review.upsert` с `update: {}` и теми же полями, что сейчас: `source: "wildberries"`,
   `isVerified: true`, `isVisible: true`.
7. Пересчёт `reviewsCount` и `rating` — для товаров, получивших новые отзывы, тем же кодом, что сейчас.
8. HTTP не 2xx или сеть — ошибка в лог, `exit 1` (в `deploy-migrate.sh` сбой синка не фатален).
   Уже сохранённые отзывы остаются; следующий запуск доберёт остальное.

Env: `ODNOKNO_API_URL` (по умолчанию `https://conomni.ru`), `ODNOKNO_API_TOKEN`,
`ODNOKNO_ACCOUNT_ID` (по умолчанию `100016`), `ODNOKNO_WB_INBOX_ID` (по умолчанию `58`).
Токен: Bitwarden, GitHub Secret `ODNOKNO_API_TOKEN`, `set_env` в `deploy.yml`,
`environment` в `docker-compose.prod.yml`, строка в `.env.example`.

**Запуск:** на старте контейнера (как сейчас) и раз в сутки cron на sel1:
`15 5 * * * docker exec ecokon-web node scripts/sync-wb-reviews.js >> ~/ecokon/logs/wb-sync.log 2>&1` (05:15 MSK).
`deploy/crontab.example` обновляется.

## Не цели

- `WB_API_KEY` из compose/workflow не убирается (отдельная чистка); скрипт его больше не читает.
- Цветология на WB: инбокс 71 пуст, товаров в `WB_PRODUCT_MAP` нет.
- Фото отзывов на сайт не переносятся (как и сейчас).
- Обновление/скрытие уже сохранённых отзывов.

## Известные ограничения

- Отзыв, на который ответили в кабинете WB раньше, чем его увидел поллер Однокно (12–24 мин), на сайт не попадёт.
- Признака «покупка подтверждена» в Однокно нет — `isVerified: true`.
- В беседе больше 20 сообщений и входящее не в последних 20 — отзыв пропускается с warn.

## Приёмка

- `npm test`, `npm run lint`, `npm run build` — чисто.
- После раскатки: в логе `ecokon-web` строка синка с числом новых отзывов > 0; в БД сайта
  `max(createdAt)` по `source='wildberries'` — декабрь 2026; на карточке товара виден свежий отзыв.
