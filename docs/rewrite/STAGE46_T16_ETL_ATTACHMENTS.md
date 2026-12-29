# T16: ETL вложений домашних заданий с ревизиями

Дата: 2026-12-29. Только синтетический снимок; реальные данные не использовались.

## Что сделано

- `test-data/synthetic-backup-v4-files.json` — производный synthetic v4/schema3 снимок: 104 строки, 19 таблиц. У задания `showcase-hw-algorithms` три ревизии сдачи; 1, 2 и 3 вложения (TXT, CSV, PNG, PDF); у задания отражены вложения последней ревизии, имена с кириллицей. Preflight: 0 ошибок, 2 известных предупреждения об устаревшем уровне.
- `scripts/legacy-etl-homework-files.mjs --teacher <uuid> --apply` — отдельная фаза после `legacy-etl-normalize.mjs` и `backend:build`; требует явный `HOMEWORK_STORAGE_DIR`, использует серверный `storeUploads` (MIME, сигнатуры, лимиты 3 × 5 МиБ). Legacy `data:` URL разбирается без исправления невалидных данных. Вложения привязаны к ревизии; задание, ученик и ревизия сверяются с картой импорта. Непустые вложения задания сверяются с последней ревизией; посторонние вложения в целевых заданиях останавливают импорт. Replay сверяет строки, файлы и SHA-256; при ошибке транзакция откатывается, созданные этой командой файлы удаляются.
- Исправлен дефект первичного normalize: students/settings не обновляли загруженную карту `etl_id_map` в памяти, и ссылка на только что вставленного ученика считалась неизвестной.
- Позже (этап 54) исправлен ещё один дефект normalize: предохранитель «целевое хранилище вложений должно быть пустым» был безусловным и ронял повторный `normalize --apply` уже после фазы файлов. Теперь он срабатывает только при реальной вставке сдач (`insertedSubmissions>0`); replay идемпотентен. Доказательства: `docs/rewrite/STAGE54_T16_ETL_STUDENT_DOWNLOAD.md`, `checks/stage54-etl-student-download-e2e.txt`.

## Доказательства

Изолированная `tutor_flow_t16_files`, миграции 001–022; staging synthetic снимка, полная нормализация 19/19 с нуля, затем фаза файлов.

- `docs/rewrite/checks/stage46-files1.txt`: `APPLIED ... submissions=6 filesInserted=6 filesOnDiskCreated=6`
- `docs/rewrite/checks/stage46-files2-replay.txt`: `REPLAY ... filesInserted=0 filesReplayed=6 filesOnDiskCreated=0`
- SQL: 6 строк, позиции 0..2 в rev3 и 0..1 в rev2; 6 файлов, 111 байт.
- `docs/rewrite/checks/stage46-files3-corrupt.txt`: при отсутствии файла replay завершился exit 1 («файл отсутствует в хранилище; автоматическое восстановление не выполняется»), БД не изменилась.
- `docs/rewrite/checks/stage46-files4-recovered.txt`: файл возвращён, replay снова PASS.
- `docs/rewrite/checks/stage54-etl-student-download-e2e.txt` (этап 54): на свежей `tutor_flow_t16_student_download` после приглашений и accept-invite оба владельческих endpoint'а отдают все 6 файлов (ученик и преподаватель), ownership-матрица и инварианты БД PASS, рестарт backend и replay stage/normalize/files идемпотентны; `STAGE54 ETL STUDENT DOWNLOAD PASSED passes=11 checks=915`.

## Границы

Проверены серверный ETL, файлы на диске и строки БД; это не браузерная загрузка и не сквозной UI. Импортированные вложения доступны существующими download endpoint'ами; отдельный HTTP/download и ownership-тест на этом снимке выполнен на этапе 54 (см. `STAGE54_T16_ETL_STUDENT_DOWNLOAD.md`) — это HTTP-уровень, не браузерный UI-сценарий. Атомарность БД+ФС при аварии между записью файла и COMMIT не гарантируется: возможен осиротевший UUID-файл, не видимый пользователю; сборщик мусора не заявлен. Реальные вложения и production не проверялись. Приёмка не объявлена.
