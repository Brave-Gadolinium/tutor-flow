# Этап 26 — T15.4: доверие к proxy, заголовки безопасности и контролируемая остановка API

Дата: 2026-12-29. Дополнение к [STAGE25_T15_4.md](STAGE25_T15_4.md); это по-прежнему не полная эксплуатационная готовность.

## Изменения

- **Закрыт обход ограничителя входов поддельным `X-Forwarded-For`.** Раньше API брал этот клиентский заголовок безусловно. Теперь `TRUST_PROXY_HOPS` (целое 0–5, по умолчанию `0`) задаёт число доверенных reverse proxy. При `0` заголовок полностью игнорируется и учитывается адрес сокета; при `N>0` берётся адрес справа с учётом N доверенных прокси, а не подконтрольная клиенту левая часть. Невалидный адрес игнорируется. Rate limit остаётся in-memory на процесс: это не распределённый лимит и он сбрасывается при перезапуске.
- **Явная production-конфигурация.** `NODE_ENV=production` требует `DATABASE_URL`, явный `CORS_ORIGINS` только с `https://`, корректный `TRUST_PROXY_HOPS`; иначе API не стартует. Cookie сессии в production имеют `HttpOnly; SameSite=Lax; Secure`, в development — без Secure для локального HTTP. CORS разрешает credentials только для точно перечисленных origins.
- **Заголовки ответа API**: `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`, `Permissions-Policy` (camera/microphone/geolocation), `Cross-Origin-Resource-Policy: same-origin`; в production добавляется HSTS. Ранее уже были `nosniff`, `DENY` для framing, `no-referrer`.
- `X-Request-Id` принимается только из безопасного алфавита до 64 символов, иначе генерируется новый; это не доверенный идентификатор безопасности.
- **Graceful shutdown**: по SIGINT/SIGTERM сервер перестаёт принимать соединения, даёт активным запросам до 10 секунд, затем закрывает keep-alive и пул. Ошибка готовности `/readyz` в production возвращает обобщённый `Internal server error` без текста ошибки БД; `/healthz` проверяет процесс, `/readyz` — доступность PostgreSQL. Внешних мониторинговых алертов и доставки журналов по-прежнему нет.

## Доказательства

`src/test/serverHardening.test.ts` и `docs/rewrite/checks/stage26-unit.txt`: **30 файлов, 141/141 тестов PASS**, добавлены три теста:

1. поддельный `X-Forwarded-For` игнорируется при 0 proxy, выбирается правильная доверенная позиция при 1/2, невалидный адрес не принимается;
2. production без CORS, с HTTP-origin или неверным числом proxy не конфигурируется; корректная конфигурация включает Secure-cookie;
3. реальный HTTP-запрос к временному серверу получает CSP/HSTS/Permissions-Policy/DENY; некорректный request-id заменяется; при отказе БД `/readyz` отвечает 500 без текста ошибки и пароля.

`npx tsc -p backend/tsconfig.json --noEmit`, `npx tsc -b`, `npm run backend:build`, `npm test`, `doctor:rewrite` — exit 0; `git diff --check` чисто. Сетевые/PostgreSQL-сервисы для этих unit/integration-тестов не требовались.

## Что остаётся для эксплуатационной готовности

Реальный HTTPS/reverse proxy, распределённый лимит входов, мониторинг/алерты и централизованные журналы, ротация секретов, аудит административных действий, нагрузочные проверки, согласованные RPO/RTO и план инцидентов не выполнены. Не выполнены также T14/T15.3 ETL, T15.5 (требует отдельного разрешения и реальных согласованных данных) и T16. Production NO-GO, приёмка не объявляется.
