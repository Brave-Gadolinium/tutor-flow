# Этап 30 — T15.3 ETL, фаза B: неизменяемая staging-область PostgreSQL

Дата: 2026-12-29. **Это не перенос в рабочие доменные таблицы.** Снимок проверяется предохранителем этапа 29 и атомарно сохраняется как сырые строки для будущих преобразований; ученикам/преподавателю staging не показывается и рабочими данными не считается.

## Реализовано
- Миграция `017_etl_staging.sql`: `etl_import_batches` (владелец-преподаватель, SHA-256 исходника, отпечаток ID, размер, время снимка, статус `staged`/`staged_with_warnings`, число строк, counts/report JSONB) и `etl_staged_rows` (таблица, legacy id, порядковый номер, исходный payload JSONB). Триггеры запрещают UPDATE/DELETE обеих таблиц; FK на преподавателя `ON DELETE RESTRICT`; одна неизменяемая запись ID на таблицу и пакет.
- `scripts/legacy-etl-stage.mjs`: без `--apply` только preflight/writes=0; с `--apply` и `--teacher <uuid>` подключается к PostgreSQL. В одной транзакции под advisory lock: проверка подтверждённого преподавателя, отказ второму пакету с другим исходником, вставка 19×N строк, сверка числа строк/таблиц. При любой ошибке ROLLBACK. Сообщения содержат только batch id/счётчики/хеши, не персональные данные.
- Повтор того же SHA-256 → `REPLAY`, существующий batch, `newRows=0`.

## Доказательства на синтетике v4
Изолированная `tutor_flow_t15etl`, миграции 001–017.
- Dry-run: `rows=102 tables=19 status=requires_reconciliation writes=0`.
- Первичное применение: **102 строки, 19 таблиц, payloadBytes=34388, batch ca97cc83-…, status=staged_with_warnings, warnings=2** (расхождения уровня, этап 29).
- Повтор: `REPLAY … rows=102 newRows=0`; в БД 1 batch и 102 строки.
- Изменённая синтетика (тот же преподаватель, другой SHA) → отказ, в БД по-прежнему 1/102.
- Несуществующий преподаватель → отказ.
- UPDATE статуса пакета и DELETE строки payments → PostgreSQL `55000 ETL staging is append-only`; данные не изменены.
- Сборка backend exit0.

Логи: `checks/stage30-{backend-build,migrate,bootstrap,dry-run,apply,replay,db-counts,conflict,missing-teacher,immutable-batch,immutable-row}.txt`.

## Границы
Карты legacy ID→UUID, преобразования в серверные students/schedule/finance/courses/homework/rewards/shop, импорта бинарных вложений, отчёта сверки рабочих таблиц, снятия staging после успешного переноса, API/UI импорта и разрешения двух расхождений уровня НЕТ. T15.3 остаётся открытым; production NO-GO; пользовательская приёмка не объявляется.
