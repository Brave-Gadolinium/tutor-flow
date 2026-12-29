# T16: HTTP-скачивание импортированных вложений

Дата: 2026-12-29. Изолированная синтетическая БД `tutor_flow_t16_files_http`, миграции 001–022, backend :3103, отдельный каталог файлов. Снимок `test-data/synthetic-backup-v4-files.json` принят в staging, нормализован 19/19 и перенесён фазой `legacy-etl-homework-files.mjs`: 6 файлов.

После **рестарта backend** для каждого из 6 импортированных вложений (3 ревизии, порядок позиций) выполнен HTTP GET:

- владелец-преподаватель получает 200; байты совпадают по размеру и SHA-256 с независимо прочитанными данными БД;
- `Content-Disposition: attachment`, `filename*`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `X-File-Sha256` присутствуют;
- другой преподаватель получает 404 и не получает содержимого;
- аноним получает 401 и не получает содержимого;
- несуществующий UUID — 404, POST — 405.

Итог: **`STAGE47 IMPORTED FILE DOWNLOAD PASS assertions=52 ownerFiles=6 foreignDenied=true anonDenied=true secretsLogged=false`**. Лог `docs/rewrite/checks/stage47-http-e2e.txt`; подготовка и перенос — `stage47-migrate.txt`, `stage47-stage.txt`, `stage47-normalize.txt`, `stage47-files.txt`.

Границы: проверен преподаватель-владелец, чужой преподаватель и аноним. Ученик для импортированного профиля в этом прогоне не создавался, поэтому student download endpoint на ETL-снимке отдельно не проверен. UI/Chromium, Firefox/WebKit, реальные данные и production не проверялись; приёмка не объявлена. Тестовые сервисы, БД-процесс и временные файлы после проверки убраны.
