# SEO-панель: API-доступы

> Перенесено дословно из `CLAUDE.md` 24.11.2026. Это хроника: проверяй по коду, прежде чем опираться.

- **API-доступы, на которых она держится** (для ручных запросов/мониторинга):
  - Яндекс.Вебмастер + Метрика — OAuth-токен `YANDEX_OAUTH_TOKEN` (в `.env`; Bitwarden «Yandex OAuth — pro-pochvu»). Вебмастер user_id `97877796`, host `https:pro-pochvu.ru:443`. Метрика counter `109043403`.
  - Google Search Console — service account `.gsc-sa.json` + helper `scripts/gsc.sh` (`sites`/`query`/`inspect`). SA — владелец `https://pro-pochvu.ru/` (через Site Verification API; verification-файл отдаётся nginx-локацией — НЕ удалять).
