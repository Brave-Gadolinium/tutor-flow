# Синтетические тестовые данные и проверка работоспособности

Все данные этапа 10 — синтетические. Реальные ученики, платежи, пользовательские резервные копии, production-БД и секреты не использовались.

## Проверочный набор `test-data/synthetic-backup-v4.json`

Файл [synthetic-backup-v4.json](../../../Tutor-rewrite-pilot/test-data/synthetic-backup-v4.json) — настоящая резервная копия штатного `exportJson()` пилота, полученная через кнопку «Скачать JSON» в `/settings` из **нового временного браузерного профиля**. В Git лежит только этот синтетический файл; он не содержит per-user секретов, учётных данных внешних сервисов или production-идентификаторов. Внутри есть демо-имена/email-подобные синтетические контакты showcase и UUID оплат, созданных backfill приложения; это не реальные люди.

Свойства:

- формат `version: 4`, `schemaVersion: 3`, 19 таблиц, **все непустые**;
- дополнен тремя явными строками, которых нет в showcase: `fixture-synthetic-series` (повторяющийся урок вторника, участник `showcase-artem`), `fixture-synthetic-boss-attempt` (`passed_with_bonus`), `fixture-synthetic-level-up` (`1 → 2`);
- момент экспорта зафиксирован в `exportedAt`; повторная генерация даст другой `exportedAt` и новые UUID оплат, поэтому побайтовая воспроизводимость fixture не заявляется — проверяется структура/инварианты;
- штатный импорт сохраняет их в Dexie `tutor-flow-db` и переживает reload; резервная копия не является серверной БД.

| Хранилище | Записей | Хранилище | Записей |
| --- | ---: | --- | ---: |
| students | 4 | achievements | 7 |
| recurringLessons | 1 | studentAchievements | 4 |
| lessonOverrides | 11 | characterItems | 20 |
| settings | 1 | studentInventoryItems | 5 |
| payments | 7 | bossAttempts | 1 |
| studentProfiles | 4 | levelUpEvents | 1 |
| courses | 1 | studentNodeProgress | 4 |
| courseNodes | 7 | lessonAttendances | 7 |
| homeworkAssignments | 5 | homeworkSubmissions | 4 |
| rewardTransactions | 8 | | |

Контрольные суммы и инварианты: оплаты — **7 × 1333 = 9331 ₽**; монеты профилей = сумма ledger coins = **5010**; XP профилей = сумма ledger xp = **12170**; `payments` не дублируются при повторном `ensureAppData`. Размер файла ~43.5 КБ.

### Как проверить fixture

- `npx vitest run src/test/syntheticFixture.test.ts` — читает файл, проверяет `version/schemaVersion`, все 19 непустых таблиц, импортирует через `backupService.importJson`, сверяет количества/суммы/ключевые строки, повторно импортирует и экспортирует без потерь. Журнал: [fixture-unit.txt](checks/stage10/fixture-unit.txt). В общем прогоне это 25-й файл, 120-й тест.
- Вручную в браузере: `npm run dev:rewrite` (или `preview:rewrite` после `build:rewrite`) → `/settings` → «Резервные копии» → импорт JSON. Для staging/любого другого origin используйте **только временный браузерный профиль**: импорт штатно очищает и заменяет 19 локальных хранилищ. Не импортируйте fixture в свой рабочий профиль с реальными данными.
- Строгая проверка схемы относится к learning-таблицами (zod); финансовые записи валидируются слабее, а старый backup без `schemaVersion` очищает learning — ограничения и восстановление см. в [MIGRATION.md](MIGRATION.md). Fixture v4/schema3 предназначен для новой версии, а не для восстановления в старом production.

### Воспроизводимая генерация

```powershell
npm run build:rewrite
npm run preview:rewrite          # отдельный терминал, 127.0.0.1:5182
node scripts/make-test-backup.mjs
npm test -- src/test/syntheticFixture.test.ts
```

Генератор [make-test-backup.mjs](../../../Tutor-rewrite-pilot/scripts/make-test-backup.mjs) запускает Chromium в **новом эфемерном контексте**, открывает `/settings`, ждёт showcase-seed в этом профиле, добавляет три синтетические строки в IndexedDB и скачивает экспорт через штатную кнопку. Именно так получен проверенный файл 2026-12-28; журнал: [generate-synthetic-backup.txt](checks/stage10/generate-synthetic-backup.txt). Для другого адреса задайте `REWRITE_URL`. Скрипт перезаписывает `test-data/synthetic-backup-v4.json` — после перегенерации просмотрите diff/инварианты и повторите тест. В каталоге нет реальных данных; не заменяйте fixture пользовательской выгрузкой.

## Автоматический healthcheck установки

`npm run healthcheck:rewrite` (из [healthcheck-rewrite.mjs](../../../Tutor-rewrite-pilot/scripts/healthcheck-rewrite.mjs)):

1. открывает `/students` в новом Chromium-контексте 1440×900;
2. ждёт новую оболочку и демо-ученика, нажимает «Новый ученик»;
3. заполняет «Проверка Установки Синтетическая», ставку 2100 и контакт `install-check@example.test`, сохраняет;
4. перезагружает страницу и проверяет, что кнопка ученика на месте;
5. читает IndexedDB: `version=40` (Dexie умножает версию на 10; схема v4), 19 хранилищ, ровно один профиль ученика, нет ошибок `pageerror`/`console.error`.

Запись создаётся только в памяти временного профиля и исчезает после закрытия контекста; на диск пользователя и на сервер ничего не отправляется. В логе проверенного запуска: [clean-healthcheck.txt](checks/stage10/clean-healthcheck.txt). Это smoke-проверка базового пути F01, а не замена полному `npm test`/E2E или приёмочным сценариям.

## Другие наборы

- `src/test/**`, `e2e-rewrite/**` — собственные синтетические записи каждого теста (fake-indexeddb или свежий Playwright context); перечень и ограничения в [CHECKS.md](CHECKS.md) и [MIGRATION.md](MIGRATION.md).
- E2E этапа 8 отдельно скачивает 19-табличный экспорт, намеренно повреждает его импортом и восстанавливает исходный файл; реальные данные не используются.
- Для staging применяйте только временный профиль и только синтетические данные: демо-роль в localStorage не является защитой доступа, а локальная IndexedDB существует лишь в браузере конкретного посетителя.
