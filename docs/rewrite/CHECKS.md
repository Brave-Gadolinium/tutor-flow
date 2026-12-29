# Исходные проверки и ограничения

> **Проверки этапов 17–19 (2026-12-28):** T06.1 Chromium — **9 passes, 30 checks, 6 axe, 6 screenshots** ([лог](checks/stage17-browser-e2e.txt), [отчёт](STAGE17_T061.md)); T08 API — **124 assertions PASS**, Chromium — **8 passes, 68 checks, 8 axe, 5 screenshots** ([API](checks/stage18-api-e2e.txt), [браузер](checks/stage18-browser-e2e.txt), [отчёт](STAGE18_T08.md)); T09 API — **49 assertions PASS**, Chromium — **6 passes, 46 checks, 4 axe, 2 screenshots**, после перезапуска backend настройки A/B сохранены ([API](checks/stage19-api-e2e.txt), [браузер](checks/stage19-browser-e2e.txt), [рестарт](checks/stage19-restart.txt), [отчёт](STAGE19_T09.md)). Unit после T09 — **29 файлов, 138/138 PASS**; `tsc -b`, `typecheck:modules`, `backend:build`, `build:rewrite`, `doctor:rewrite` — exit 0, doctor 0 ошибок/0 WARN; dist 73 файла. Логи — `docs/rewrite/checks/stage19-{unit,tsc-b,typecheck-modules,backend-build,ui-build,doctor}.txt`. В T09 реальный дефект двойной CloudShell-обёртки (вложенный `<main>`/дубли навигации) найден axe и исправлен; браузерные контексты — не физические устройства; production NO-GO.

Baseline: `main/8961c67`, 2026-12-28, Windows, Node 26.14.0, npm 11.21.3. Все результаты ниже получены **до переписывания приложения**. Никаких исправлений кода или тестов в этом этапе не было.

## Безопасность запусков

- До запуска прочитаны package scripts, Vite/Playwright/TypeScript config, test setup/imports, E2E helper и сценарии. Unit tests используют jsdom, fake-indexeddb или чистые функции. Auth tests проверяют примитивы и построение ownership clause, не подключаются к PostgreSQL.
- E2E использует свежий Chrome context для каждого теста, синтетические showcase данные, локальный Vite. В shell явно установлено `$env:E2E_BASE_URL = 'http://127.0.0.1:5173'`; порт до запуска не слушался. Выходные файлы перенаправлены в новый `test-results/rewrite-stage1`.
- Build-команды компилируют локальные файлы. Проверки не содержат deployment/push. SQL migrations и backend runtime не запускались. Зависимости не устанавливались.
- Страница может загружать Google Fonts из CSS; это не offline-проверка. Действия над реальными финансовыми/production системами не выполнялись.

## Результаты команд

| Команда | Результат | Доказательство |
| --- | --- | --- |
| `git status --short --branch`, `git log -1`, `git worktree list` | Начальное дерево чистое, main/8961c67; локальный origin/main отстаёт на 1 commit; соседний worktree не менялся | STATE, исходные команды аудита; fetch не выполнялся |
| Node/npm и сверка package/lock/node_modules | 3 отсутствующих пакета: pg, @types/pg, tsx; остальные проверенные прямые зависимости совпали с lock | [dependencies.txt](checks/dependencies.txt) |
| `npm test` | **PASS**, exit 0: 14 файлов, 72 теста; 3.26 s | [unit.txt](checks/unit.txt) |
| `npm run build` | **FAIL**, exit 1: TypeScript, до Vite bundling не дошло | [build.txt](checks/build.txt) |
| `npm run backend:build` | **FAIL**, exit 2: отсутствуют pg/types, 4 TS2307 | [backend-build.txt](checks/backend-build.txt) |
| `$env:E2E_BASE_URL = 'http://127.0.0.1:5173'; npm run test:e2e -- --output=test-results/rewrite-stage1` | **FAIL**, exit 1: 10 passed, 6 failed, 16 total, около 3 min | [e2e.txt](checks/e2e.txt) |
| `npm run dev -- --host 127.0.0.1 --port 5187 --strictPort` | Дополнительный сервер не запустился: Vite command lock обнаружил уже запущенный этим E2E сервер на 5173; lock не обходился | Для осмотра использован сервер E2E на 5173 |
| `git diff --check` и проверки новых документов | Финальный результат: см. журнал (ссылки, F-ID, whitespace, границы изменений) | [documents.txt](checks/documents.txt) |

Сырой вывод сохранён как `.txt`, поскольку `*.log` исключён `.gitignore`. Диагностика содержит пути и синтетические идентификаторы, но не пользовательские выгрузки/секреты. Trace/screenshots сбоев остаются локально в игнорируемом `test-results/rewrite-stage1`; точные пути перечислены в e2e.txt.

## Что покрывают существующие тесты

- Schedule/billing/payment sync/self-employment/analytics/reminders: расчёты расписания, повторяющиеся события, цены, долги, история, синхронизация paid-записей, ручная налоговая отметка, временные пороги.
- LearningServices/learningBackup/gameLogicEdgeCases/studentView: ledger и повторные операции, уровни/серии, граф, посещаемость, ДЗ и attachment/revision, bosses, достижения, покупки, seed, миграция v2 -> v3, старый/новый backup, повреждённые learning records. Это синтетические данные, не восстановление пользовательской БД. Отдельной проверки upgrade v3 -> v4 не найдено.
- AuthSecurity/pagination: отдельные функции, без HTTP/PG/email. UIFoundation/shellModel: компоненты и выбор оболочки, не всё приложение.
- Успешные E2E: 2 ученических accessibility/heading теста; 2 boss-flow; unknown route; полный student-flow с вложением/магазином; 3 student-style; фильтрация уроков ученика и redirect из teacher route.
- 6 провалившихся E2E: teacher accessibility; подписи полей; analytics dimensions; teacher responsive; teacher style isolation; teacher rewards flow. **Все остановились в `openAs` на [helpers.ts:16](../../e2e/helpers.ts#L16), до основных assertions.** Их сценарии нельзя считать ни проверенными, ни доказанно сломанными.
- Coverage % не измерялся; load/performance budgets, полный role isolation, PostgreSQL transactions, concurrency across devices и restore drill не проверены. Название `performance.spec.ts` означает проверку размеров графика, не нагрузочный тест.

## Исходные ошибки и пробелы, не будущие регрессии

| ID | Наблюдение | Доказательство и статус |
| --- | --- | --- |
| B01 | Локальные зависимости не соответствуют полному manifest: pg, @types/pg, tsx отсутствуют | dependencies.txt, backend-build.txt; подтверждено |
| B02 | Frontend typecheck затягивает Node/backend через authSecurity/pagination tests при `types: ["vite/client"]`; ошибки node:http/crypto, Buffer, NodeJS и pg | [tsconfig.app.json](../../tsconfig.app.json), [authSecurity.test](../../src/test/authSecurity.test.ts), build.txt; подтверждено, пакеты не исправлялись |
| B03 | Устаревший общий E2E locator: `.game-shell, .app-shell, .boss-page` не включает реальный teacher `.page-shell` | [helpers.ts](../../e2e/helpers.ts#L16), [AppShell](../../src/app/layout/AppShell.tsx#L155), 6 одинаковых failures в e2e.txt; подтверждено |
| B04 | Backend не подключён к UI; SQL-модель не покрывает локальные данные; email tokens создаются, доставки нет | INVENTORY F25-F28 и API/data map; подтверждено статически, runtime неизвестен |
| B05 | Документы отстают: README не знает backend/E2E; продуктовый контракт говорит об explicit-only demo, но AppShell автоматически вызывает showcase | [README](../../README.md), [product contract](../product/student-learning-game.md), [AppShell](../../src/app/layout/AppShell.tsx#L124), [showcaseSeed](../../src/shared/db/showcaseSeed.ts#L149); подтверждено |
| B06 | Контракт требует ручной итог босса, но student quiz сам вызывает recordBossResult и ставит createdBy «Преподаватель» | [BossPrepPage](../../src/pages/student/BossPrepPage.tsx#L137), [product contract](../product/student-learning-game.md); конфликт требует Q4, не считать автоматический путь согласованным |
| B07 | Встроенный quiz про `y=2x-3` имеет два верных варианта `(1;-1)` и `(-1;-5)`, а accepts только последний индекс | [BossPrepPage QUIZ](../../src/pages/student/BossPrepPage.tsx#L13); подтверждено чтением/подстановкой, quiz не исправлялся |
| B08 | `deleteLesson` удаляет lessonOverride или series без каскада payments/учебных ссылок; импорт валидирует learning сильнее финансовых данных | [scheduleService.deleteLesson](../../src/shared/services/scheduleService.ts#L367), [backupService.importJson](../../src/shared/services/backupService.ts#L154); статический риск целостности, отдельный воспроизводящий тест не запускался |
| B09 | Регистрация создаёт активную сессию до email confirmation; getAuthenticatedUser проверяет session expiry/revocation, без email_confirmed, хотя login требует confirmation | [auth/api.ts](../../backend/src/auth/api.ts#L54), register/login handlers; статически подтверждённая неоднородность проверок, HTTP-проверки нет; полный security audit не проводился |

Неисправленные Bxx сохранены намеренно: этап 1 - аудит. Тестовые failures и статические риски имеют разные уровни доказательности.

## Осмотр в браузере

Доступен in-app browser через CUA. Browser connector Chrome недоступен, но Chrome headless для штатного Playwright работал. Для ручного осмотра использован локальный `http://127.0.0.1:5173`, никаких внешних аккаунтов.

Подтверждено по UI:

- Dashboard показывает сводку/пустые состояния; список учеников содержит showcase-профили и поиск.
- Форма ученика открылась с именем, ставкой, контактами, заметками и активностью; закрыта без сохранения.
- Calendar открылся с month/week/day и фильтрами; форма урока содержит one-off/recurring, дату/время/длительность и нескольких участников; закрыта без сохранения.
- Settings отображает Notification permission, формат времени, demo role, JSON import/export. Permission/import/export не запускались.
- Через settings переключён student demo: видны профиль/XP/баланс, карта с открытыми/закрытыми узлами и homework editor с disabled submit для пустого ответа. В конце teacher mode восстановлен через UI.
- На текущем узком viewport в screenshot ученический sidebar визуально обрезал часть навигации. Это наблюдение для следующего UX-этапа, не подтверждение дефекта на всех разрешениях; размеры в ручном просмотре не фиксировались. Штатный narrow student E2E прошёл.
- Два перехода через locator в ручном осмотре не дали подтверждённой навигации; раздел homework открыт прямым известным URL. Это ограничение ручной проверки, не доказанный дефект приложения. Полный student-flow прошёл в штатном E2E.

Не создавались реальные ученики/уроки/оплаты, не запускался restore пользовательской БД. Автоматический bootstrap приложения может создавать/дополнять локальные demo records при открытии; это отдельно отражено в INVENTORY. Полный бизнес-цикл преподавателя вручную не проверен.

## Воспроизводимость и граница изменений

- Для повторения baseline сначала сохранить текущее состояние окружения; установка недостающих пакетов создаст уже другой baseline. Vite `.js` и `.ts` configs прочитаны, test include согласован.
- Build изменил отслеживаемый `tsconfig.app.tsbuildinfo`; исходная версия этого производного файла восстановлена из HEAD после проверки (до аудита файл был чистым). Другие исходники не откатывались.
- Изменения этапа должны ограничиваться `docs/rewrite/`; локальные test artifacts и backend build artifacts находятся в игнорируемых каталогах. Нет commit/push/deploy/SQL mutations.

## Этап 4: проверки визуального прототипа

Дата: 2026-12-28. Проверялся только изолированный стенд [design/rewrite-lab](../../design/rewrite-lab/README.md); основной код, БД, backend и production не затрагивались.

| Команда (из корня `D:\Tutor`) | Результат |
| --- | --- |
| `npx tsc -p design/rewrite-lab/tsconfig.json --noEmit` | без вывода, ошибок типов нет |
| `npx vite build --config design/rewrite-lab/vite.config.ts` | успешно; собран стенд в `design/rewrite-lab/dist/` (Vite 5.4.21, ~265 kB JS / 34 kB CSS до gzip) |
| `node design/rewrite-lab/verify.mjs` при запущенном preview на `http://127.0.0.1:5180` | `SUMMARY: 58/58 passed, 0 failed`; журнал — [checks/design-verify.txt](checks/design-verify.txt) |
| `node design/rewrite-lab/a11y.mjs` при том же preview | 0 нарушений для paper/desktop, paper/mobile, graphite/desktop, graphite/mobile и мобильного диалога; `Total violating nodes: 0`; журнал — [checks/design-a11y.txt](checks/design-a11y.txt) |

Что покрыто Playwright: базовые проверки (отсутствие горизонтального переполнения и ошибок консоли, наличие/скрытие боковой навигации и мобильной повестки, число событий) — на 6 комбинациях: 1440×900, 768×1024, 390×844 × оба направления. Интерактивные сценарии — на desktop по умолчанию (paper) и на mobile: выбор урока обновляет инспектор; итоги урока показывают ошибку при цене 0 и не закрывают диалог, затем сохраняют статус/оплату/цену и показывают тост; новый урок отклоняет пустое название, затем добавляет событие (12 → 13) и обновляет инспектор; фильтр ученика; пустая неделя и возврат; месяц — 42 ячейки; день — одна колонка; состояния loading/empty/error/forbidden/long, alert и «Повторить»; на мобильном — нижняя навигация, 7 вкладок дней, 3 урока во вторник, раскрытие урока, месяц без переполнения.

Доступность: axe-core с тегами `wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa`, `best-practice`. До исправления в «Тёплой бумаге» было 1 правило `color-contrast` (31 узел на desktop, 9 на mobile, 1 в мобильном диалоге): `--ink-3 #7d867e` давал 3.27–3.69:1. После изменения на `#5d665f` — 0 нарушений во всех пяти прогонах. В «Графите» нарушений не было изначально.

Ограничения: проверки идут против preview-сборки, а не dev-сервера; скриншоты — viewport (mobile без fullPage, чтобы fixed-навигация не дублировалась в середине длинного снимка). Это визуальный прототип на синтетических данных в памяти: reload сбрасывает изменения, IndexedDB/API/права/уведомления/файлы не проверялись. Runtime-тесты основного приложения повторно не запускались — его исходники в этом этапе не менялись. `design/` игнорируется `.gitignore:12`, поэтому стенд не виден в `git status` и не является частью коммита.

## Этап 5: проверки сохранения поведения

Дата: 2026-12-28. Проверялся старый код (`src/` и `backend/src/`) на синтетических данных; реализация переписывания и новые продуктовые зависимости не добавлялись. Карта правил, входы/ожидания, трассировка F01–F30 и ручные сценарии — в [PRESERVATION.md](PRESERVATION.md).

| Команда / действие (из корня `D:\Tutor`) | Результат |
| --- | --- |
| `npm test -- --reporter=dot` до новых тестов | **14 файлов, 72/72 passed**; журнал — [checks/preservation-baseline.txt](checks/preservation-baseline.txt) |
| `npm test -- src/test/preservation/studentForm.preservation.test.tsx` | 3/3 passed (F01: пустое имя, trim/normalize + профиль active, inactive без профиля); журнал — [checks/preservation-student-form.txt](checks/preservation-student-form.txt) |
| `npm test -- src/test/preservation/scheduleMoney.preservation.test.ts` | 2/2 passed (C01: групповые цены и перенос одного occurrence; C02: оплата/долг/повторное закрытие, монеты не затронуты); журнал — [checks/preservation-schedule-money.txt](checks/preservation-schedule-money.txt) |
| `npm test -- src/test/preservation/studentsApi.preservation.test.ts` | 4/4 passed (401/403/404, teacher scope, pagination/headers, admin read, POST validation); fake pool/req/res, **не** реальный PostgreSQL/HTTP; журнал — [checks/preservation-students-api.txt](checks/preservation-students-api.txt) |
| `npm test -- --reporter=dot` после добавления | **17 файлов, 81/81 passed**; журнал — [checks/preservation-full.txt](checks/preservation-full.txt) |
| Мутационная проба F01: временно убрать `.trim()` в `StudentFormModal.tsx` | 1 passed / **2 failed** (exit 1) — тесты обнаруживают нарушение; исходник восстановлен, `git diff --quiet -- src/features/students/StudentFormModal.tsx` пуст; журнал — [checks/preservation-mutation-check.txt](checks/preservation-mutation-check.txt) |

Покрыто автоматикой: F01 (форма), F02–F05 (цены/расписание и деньги — сервисный уровень), F06, F08, F09 (сервис), F10/F24 (backup/migration — частично), F11–F21 (учебное ядро — сервисный уровень), F23 (оболочка/маршрутизация), F26 (только примитивы auth), F27 (контракт students API с fake pool), F29 (uiFoundation + прототип этапа 4, не старое приложение).

Не доказано и не запускалось на этапе 5: реальные PostgreSQL/SQL migrations, HTTP-сервер и cookies/TTL, CORS, реальный Notification, загрузка/скачивание файлов в браузере, миграция реальных пользовательских данных (R02), production. E2E основного приложения на этом этапе не перезапускался: базовые 10 passed / 6 failed (B03) остаются исходным ограничением. Автоматика jsdom/fake-pool не заменяет ручные сценарии из [PRESERVATION.md](PRESERVATION.md). B01–B09 и открытые Rxx не превращались в требования.

## Этап 6: пилот F01

Дата: 2026-12-28. Команды выполнялись в изолированной копии `D:\Tutor-rewrite-pilot` (ветка `rewrite/pilot-f01`); исходный `D:\Tutor` не изменялся. Использованы синтетические ученики; production, реальный backend/PostgreSQL и пользовательские данные не затрагивались.

| Команда / действие | Результат |
| --- | --- |
| `npm run typecheck:modules` | exit 0, ошибок типов в новых слоях, UI, composition и flags нет — [typecheck-modules.txt](checks/stage6/typecheck-modules.txt) |
| `npm test -- --reporter=dot` | **20 файлов, 104/104 passed**; к baseline этапа 5 (17/81) добавлены 13 тестов use cases, 4 адаптера, 6 диалога; старые preservation-тесты не изменялись — [unit.txt](checks/stage6/unit.txt) |
| `npm run test:e2e:rewrite` | **6/6 passed** в Chromium (Playwright): реальный Vite на `127.0.0.1:5181`, реальная IndexedDB браузера; — [e2e.txt](checks/stage6/e2e.txt) |
| `npx vite build --outDir dist-rewrite-check` | exit 0, production bundle собран; проверочный каталог удалён — [vite-build.txt](checks/stage6/vite-build.txt) |
| `npm run build` / `npx tsc -p tsconfig.app.json --noEmit` | exit 1 / 2: **27 ошибок вне новых файлов** — backend (нет типов Node/pg/Express) и 3 ошибки типов preservation-теста students API; базовое ограничение, не зелёная сборка — [build.txt](checks/stage6/build.txt), [typecheck-app.txt](checks/stage6/typecheck-app.txt) |

Скриншоты диалога, снятые в ходе браузерной проверки: [1440×900](checks/stage6/student-dialog-1440.png), [768×1024](checks/stage6/student-dialog-768.png), [390×844](checks/stage6/student-dialog-390.png).

E2E F01 (Chromium) покрывает: создание активного ученика (trim, ставка, контакты, заметки) через форму → появление в старом списке → переход в старую карточку → запись и профиль в IndexedDB; сохранение наград после reload; редактирование имени/ставки активного ученика с обновлением `displayName` профиля и сохранением level/xp/coins; деактивацию без удаления профиля и наград; пустое имя без записи; неактивного ученика без профиля и поиск по заметкам/пустой результат; запрет преподавательской формы в демо-роли student; на 390/768/1440 — границы диалога, отсутствие горизонтального переполнения, блокировку фоновой прокрутки и отсутствие ошибок страницы. Component-тесты (jsdom) дополнительно покрывают ошибки полей от application-правил, ошибку загрузки с «Повторить», отказ сохранения с alert и повтором, удержание фокуса и возврат по Escape; ошибки ставки/транзакции — application- и Dexie-тесты. Подробные шаги — в `e2e-rewrite/student-form.spec.ts` и тестах новых слоёв.

Ограничения: общий `npm run build` не зелёный из-за исходных ошибок; реальные backend/PostgreSQL/HTTP/cookies, Firefox/Safari, production, миграция реальных пользовательских данных и R02–R05/R07–R14 не проверялись. Автоматическое демо-заполнение пустой БД осталось как в старой версии; R07 открыт. `design/` и стенд этапа 4 не входят в коммит.


## Этап 7: T04 — оболочка и дизайн-система

Дата: 2026-12-28. Команды выполнялись в `D:\Tutor-rewrite-pilot` (ветка `rewrite/pilot-f01`); использованы синтетические данные и локальная IndexedDB. Production, реальный backend/PostgreSQL, пользовательские данные не затрагивались.

| Команда / действие | Результат |
| --- | --- |
| `npx vitest run --reporter=dot` | **23 файла, 113/113 passed**; к 104 этапа 6 добавлены 9 тестов T04 (примитивы/диалог — 4, модель навигации — 3, оболочка — 2). Старые preservation-тесты и логика формы не изменялись — [unit.txt](checks/stage7/unit.txt) |
| `npx tsc --noEmit -p tsconfig.modules.json` | exit 0, ошибок типов новых слоёв/UI нет — [typecheck-modules.txt](checks/stage7/typecheck-modules.txt) |
| `npx tsc -b --pretty false` | exit 1: **27 ошибок**, ровно прежний набор вне новых файлов (backend/типы и 3 ошибки preservation-теста students API); в `design`, `layout`, `rewriteFlags`, `e2e-rewrite` ошибок нет — [tsc-b.txt](checks/stage7/tsc-b.txt) |
| `npx vite build` | exit 0, production-бандлы собраны (Vite 8.0.3, основной `index-*.js` ~483 kB / 152 kB gzip); это проверка сборки, не замена полному `npm run build` с `tsc -b` — [vite-build.txt](checks/stage7/vite-build.txt) |
| `npx playwright test --config playwright.rewrite.config.ts` | **10/10 passed** в Chromium: 6 сценариев F01 + 4 T04; реальный Vite на `127.0.0.1:5181` (webServer поднимается заново; старый процесс на порту был остановлен только после проверки PID) и реальная IndexedDB — [e2e.txt](checks/stage7/e2e.txt) |
| axe-core в E2E T04 | 0 нарушений в границах `.tf-sidebar`, `.tf-topbar`, `.tf-page-head`, `.tf-mobile-nav` на 1440 и в границах мобильной шапки/нижней навигации/меню «Ещё» на 390. Теги `wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa`, `best-practice`. Полный axe содержимого старых страниц не зелёный (FullCalendar: contrast/role-img-alt, порядок заголовков h1→h3 и др.) — не скрывается и относится к миграции страниц; в T04 включён только scoped-axe оболочки |

Новые тесты T04:
- `src/shared/design/design.test.tsx` (4): Button loading/disabled/классы; Field связывает ошибку `aria-describedby`/`aria-invalid`, Alert имеет `role=alert`, Spinner доступен как декоративный; Dialog удерживает Tab, закрывается Escape, возвращает фокус и снимает блокировку overflow; `dismissible=false` не закрывается Escape/кликом по фону.
- `src/app/layout/teacherNav.test.ts` (3): активный раздел один для `/`, `/calendar`, вложенных `/students/...` и `/teacher/courses/...`, неактивен для учебного маршрута; настройки активны только на `/settings`; русская плюрализация подсказок.
- `src/app/layout/TeacherPaperShell.test.tsx` (2): h1/подзаголовок/контент/баннеры/быстрые действия/`aria-current`; мобильное меню «Ещё» с аналитикой, настройками и вызовом смены роли.
- `e2e-rewrite/shell.spec.ts` (4): 1440 — сайдбар, активный раздел, переход на расписание, отсутствие переполнения, scoped-axe; 390 — нижние вкладки, лист «Ещё», границы листа, переход в аналитику, закрытие меню, scoped-axe; 768 — компактная оболочка без переполнения и переход по вкладке; переключение teacher→student→teacher с возвратом на новую оболочку.

E2E F01 обновлён минимально: селектор открытия формы `.topbar` → `.tf-page-head` (оболочка изменилась), скриншоты диалога теперь в `checks/stage7/student-dialog-{390,768,1440}.png`; для замера итоговой геометрии нижнего листа включается `reducedMotion: reduce`, иначе тест ловит кадр 160-мс анимации въезда (наблюдавшееся `bottom=852.6` при итоговом `max-height: calc(100dvh - 12px)` было именно этим; после настройки — 10/10). Скриншоты: [оболочка 1440/расписание](checks/stage7/shell-calendar-1440.png), [390/ученики](checks/stage7/shell-students-390.png), [390/меню «Ещё»](checks/stage7/shell-more-390.png), [768/ученики](checks/stage7/shell-students-768.png), диалог [1440](checks/stage7/student-dialog-1440.png) / [768](checks/stage7/student-dialog-768.png) / [390](checks/stage7/student-dialog-390.png).

Границы доказательств: проверены Chromium, локальная IndexedDB, jsdom/fake-интерфейсы для примитивов. Firefox/Safari, реальный backend/PostgreSQL/HTTP/cookies, Notification, файловый импорт/экспорт в браузере, production и миграция реальных данных не проверялись. Демо-роль — представление, не ACL. Содержимое прежних страниц и `GameShell` не переработаны, тёмная тема B не реализована, F30 не закрыт (T09). `npm run build` остаётся красным из-за 27 прежних ошибок типов. Коммитов/push/деплоя не было.

## Этап 8: миграция и восстановление

Дата: 2026-12-28. Команды выполнялись в `D:\Tutor-rewrite-pilot` (ветка `rewrite/pilot-f01`). Использованы только синтетические данные, `fake-indexeddb` и одноразовый Playwright-контекст Chromium; реальные профили, production, backend и PostgreSQL не затрагивались. Методика и ограничения — [MIGRATION.md](MIGRATION.md).

| Команда / действие | Результат |
| --- | --- |
| `npm test -- --reporter=dot` | **24 файла, 117/117 passed**; добавлены 4 теста этапа 8 к 113 этапа 7 — [full-unit.txt](checks/stage8/full-unit.txt) |
| `npx vitest run src/test/migrationRehearsal.test.ts` | **4/4 passed** — [rehearsal.txt](checks/stage8/rehearsal.txt) |
| `npm run test:e2e:rewrite -- --reporter=list` | **11/11 passed** (6 F01 + 4 T04 + 1 миграционная репетиция), Chromium, 31.2 s — [full-e2e.txt](checks/stage8/full-e2e.txt) |
| `npx playwright test --config playwright.rewrite.config.ts migration-rehearsal.spec.ts` | **1/1 passed** — [browser-rehearsal.txt](checks/stage8/browser-rehearsal.txt) |
| `npm run typecheck:modules` | exit 0 — [typecheck-modules.txt](checks/stage8/typecheck-modules.txt) |
| `npx tsc -b --pretty false` | exit 1: **27 прежних ошибок** (password 10, json 5, config 3, auth/api 3, students/api 2, session 1, preservation studentsApi 3); новая ошибка в migrationRehearsal исправлена, в новых файлах ошибок нет — [tsc-b.txt](checks/stage8/tsc-b.txt) |
| `git diff --check` | exit 0. Коммитов/push/деплоя нет; `tsconfig.app.tsbuildinfo` после проверки откатан к HEAD |

Что проверено:

- v1→v4 (fake-indexeddb): 3 ученика, 2 активных профиля, неактивный без профиля; 4 занятия и серия; старая оплаченная доля 2400 → одна оплата/связь, долги 1800 и 1500; каталоги 7/20; закрытие долга 1800 → платежи 2400+1800=4200, долг 1800→0, второй остался 1500, повтор не дублирует; повтор bootstrap не меняет снимок.
- v2→v4: существующая оплата `pay-existing` 2400 не заменена и не задублирована; связь сохранена; профиль создан; повтор стабилен.
- v3→v4: профиль level3/xp40/coins125, две наградные проводки, `title`/`revision=2`/`submissionText` сохранены; `attachments` у старых назначения и сдачи стали `[]`; повтор стабилен.
- backup: все 19 таблиц непусты (showcase + синтетические `rehearsal-series`, `rehearsal-boss`, `rehearsal-level`), вложение `synthetic.txt` с data URL; экспорт v4/schema3 → очистка → импорт даёт точное совпадение; проверены ссылки, связи оплат с долями, балансы=суммам ledger. Повторный импорт без дублей. Инъекция отказа в `studentProfiles.bulkPut` откатила транзакцию; после снятия сбоя повтор успешен. Повреждённый `studentProfiles[0].studentId` и обрезанный JSON отклонены без мутации снимка.
- Chromium `/settings`: реальный экспорт дал 19 непустых таблиц, сумму оплат 9331 ₽, монеты 2430 и 1260. Импорт намеренно испорченного снимка удалил Софию/её профиль и изменил монеты Артёма на 1 (проверено чтением БД). Импорт исходного JSON через file input: 4 ученика, монеты 2430, статус «Импорт завершен», экспорт и экспорт после reload равны исходному по всем таблицам.
- Границы: `exportJson()` не snapshot-транзакция; импорт старого формата очищает learning; финансовая часть не проходит строгую zod; post-import `ensureAppData()` — отдельная транзакция; реальные данные, backend/PostgreSQL/аккаунты/сессии, Firefox/Safari, нагрузочные пределы и RPO/RTO не проверялись. В этапе 8 изменялись только новые тест и документы пилота; `vite build` на этапе 8 не перезапускался (на этапе 7 exit 0), `npm run build` остаётся с 27 исходными ошибками типов.

Новые файлы проверок: `src/test/migrationRehearsal.test.ts` (4 unit), `e2e-rewrite/migration-rehearsal.spec.ts` (1 E2E). Синтетические `stage8-*.json` созданы в `test-results/` Playwright и не являются пользовательскими данными. Документы синхронизированы в `D:\Tutor\docs\rewrite`; исходный код `D:\Tutor` не менялся.


## Этап 9: общая проверка и исправления

Дата: 2026-12-28. Команды выполнялись в `D:\Tutor-rewrite-pilot` (ветка `rewrite/pilot-f01`); только синтетические данные, локальная IndexedDB, Chromium 161.0.8219.4/Node v26.14.0. Production, backend, реальные данные и секреты не затрагивались. Сводная матрица требований — [VERIFICATION.md](VERIFICATION.md).

| Команда / действие | Результат |
| --- | --- |
| `npm test -- --reporter=dot` | **24 файла, 119/119 passed**, exit 0, 7.55 s — [unit.txt](checks/stage9/unit.txt) |
| `npm run test:e2e:rewrite` | **15/15 passed** Chromium, 23.1 s — [e2e.txt](checks/stage9/e2e.txt): 1 миграционная репетиция, 4 shell T04, 4 новых stage9-quality, 6 F01 |
| `npm run typecheck:modules` | exit 0 — [typecheck-modules.txt](checks/stage9/typecheck-modules.txt) |
| `npm run build` | exit 1: **27 прежних ошибок** TS (backend/types, 3 старых preservation API), новых ошибок нет — [build.txt](checks/stage9/build.txt) |
| `npm run backend:build` | exit 2: 4× `Cannot find module 'pg'` — [backend-build.txt](checks/stage9/backend-build.txt) |
| `VITE_REWRITE_STUDENT_FORM=1 VITE_REWRITE_SHELL=1 npx vite build --outDir dist-rewrite-check` | exit 0, production bundle 369 ms — [vite-build-production.txt](checks/stage9/vite-build-production.txt); проверочный каталог удалён |
| `node scripts/stage9-runtime.mjs audit` | axe production-сборки завершён exit 0 — [ui-audit.txt](checks/stage9/ui-audit.txt); результаты и блокеры ниже |
| `node scripts/stage9-runtime.mjs perf` | замеры завершены exit 0 — [performance.txt](checks/stage9/performance.txt) |
| `git diff --check` | exit 0 — [diff-check.txt](checks/stage9/diff-check.txt); `tsconfig.app.tsbuildinfo` откатан, `dist-rewrite-check` удалён; коммитов/push нет |

**Что нового проверено:**
- `src/test/preservation/../studentForm` нет изменений; в `src/modules/students/adapters/dexieStudentUnitOfWork.test.ts` добавлен тест конкурентных сохранений (5-й в файле): `Promise.all` двух сохранений одного ученика, оба ok, в БД одна целая последняя запись (Мария Вторая, 2200, контакты/заметки второго снимка, createdAt сохранён), один профиль с displayName «Мария Вторая». Политика last-write-wins зафиксирована D42.
- В `StudentFormDialog.test.tsx` (6): name/rate `toBeRequired()`; новый тест двойной отправки — отложенный savePromise, три submit, saveStudent вызван один раз, кнопка/поля disabled, Escape не закрывает, после ok диалог закрыт.
- `src/shared/design/design.test.tsx`: Dialog выставляет фону `inert=true` и возвращает `false` после закрытия.
- `e2e-rewrite/stage9-quality.spec.ts` (4): Tab→skip-link «Перейти к содержимому»→Enter фокусирует `#tf-main`; демо-роль student сохраняется после reload, показывает `.game-shell`, не `.tf-shell`, `/students` даёт 0 кнопок «Новый ученик»; на 390 диалог с пустым именем и ставкой −10: поля required, `#root.inert` true, ошибка ставки, axe по `.tf-dialog-overlay` 0, Escape закрывает и возвращает фокус, inert снят; три синхронных `requestSubmit()` создают ровно одну запись и одну кнопку, после reload — одну.
- Исправления: `.gitignore` `/design/`; `required` в форме; `inert` фона в `Dialog`; `tsconfig.modules.json` include расширен (design, students/ui, teacherNav, TeacherPaperShell, AppShell, setup.ts).

**Доступность / axe:** полный аудит 6 teacher-маршрутов (`/`, `/calendar`, `/students`, `/teacher/courses`, `/analytics`, `/settings`) × 1440×900/768×1024/390×844 + ученический режим 390. Chrome T04 — 0 на всех 18; диалог F01 с валидацией 390 — 0; game shell 390 — 0. **Полный teacher-контент — 18/18 страниц с нарушениями** старого UI: по сводке `color-contrast|serious` 83, `heading-order|moderate` 18, `role-img-alt|serious` 6, `aria-required-children|critical` 3. Это B-пробелы старых страниц (T05+), полный F29 не закрыт; нельзя заявлять 0 нарушений всей страницы. Скриншоты: `checks/stage9/students-{1440,768,390}.png`, `dialog-validation-390.png`, `student-game-390.png`; визуально 1440/390: новая оболочка и диалог цельные, старый контент «База учеников» (зелёная кнопка, серый input, обрезанный placeholder) ещё не перенесён.

**Производительность (`performance.txt`):** локальный static server 127.0.0.1:5182, без throttling/сети, synthetic demo, viewport 1440×900, reducedMotion=reduce; одиночные замеры, не production. JS 1419.9 KiB raw / 432.5 KiB gzip; CSS 200.5 KiB / 42.6 KiB gzip. SPA: Ученики→Расписание 99.1 ms; обратно 102.7 ms; диалог «Новый ученик» 38.9 ms; сохранение 5 учеников 68.9/51.1/60.0/73.6/111.4 ms (медиана 68.9). Холодная загрузка `/students` до карточки «Артём»: 1365.9/1313.6/1304.4 ms (медиана 1313.6), load 435.1 ms медиана; тёплый reload: 876.0/870.1/867.3 (медиана 870.1), navigation.duration ~26 ms. Синтетические записи: всего 92 до сохранений (students=4, lessonOverrides=11, profiles=4, payments=0, rewardTransactions=8); после 5 сохранений 109 (+5 students, +5 profiles, +7 backfilled payments при reload — ожидаемо по этапу 8). Пороги заказчиком не заданы; R02/RPO/RTO/Firefox/Safari/реальная сеть не проверялись.

**Ограничения и итог:** lint-скрипта/конфига нет; независимого ревью и ручного screen-reader smoke нет; backend/PostgreSQL/HTTP/cookies не запускались, T15 условна; полный F29/F30 и T05–T16 не завершены. Этап 9 исправил подтверждённые дефекты пилота и дал честную матрицу доказательств/блокеров; готовность к production не заявляется.


## Этап 10: чистая установка и окружение

Дата: 2026-12-28. Основная проверка — в чистой копии `D:\Tutor-install-check` с изолированным `D:\Tutor-stage10-home` (свой HOME, npmrc, пустые npm-кэш и каталог Chromium). Windows; Node 26.14.0, npm 11.21.3, Playwright 1.66.1. Зависимости и `package-lock.json` не менялись; реальные данные/секреты не использовались; код `D:\Tutor` не изменялся. Журналы — `docs/rewrite/checks/stage10/`. Подробные команды — [LOCAL_SETUP.md](LOCAL_SETUP.md), состав данных — [TEST_DATA.md](TEST_DATA.md), план staging — [STAGING.md](STAGING.md).

| Команда / действие | Результат |
| --- | --- |
| `npm ci` в чистой копии | exit 0, добавлено 198 пакетов, lockfile не изменён — [npm-ci-final.txt](checks/stage10/npm-ci-final.txt) |
| `npx playwright install chromium` (изолированный кэш) | Chromium установлен; `Version 1.66.1` — [playwright-version.txt](checks/stage10/playwright-version.txt) |
| `npm run doctor:rewrite` до сборки | exit 0, 0 FAIL / 1 WARN (dist ещё не собран) — [clean-doctor-before-build.txt](checks/stage10/clean-doctor-before-build.txt) |
| `npm run build:rewrite` | exit 0: `tsc -b` + Vite с обоими флагами, ✓ built in 346 ms; записаны `dist/build-info.json` и `dist/SHA256SUMS.txt` на 65 файлов — [clean-build-rewrite.txt](checks/stage10/clean-build-rewrite.txt) |
| `npm run doctor:rewrite` после сборки | exit 0, 0 FAIL / 0 WARN; lock hash совпал, 65 файлов целы — [clean-doctor-final.txt](checks/stage10/clean-doctor-final.txt) |
| `npm run preview:rewrite` + `npm run healthcheck:rewrite` | preview на `http://127.0.0.1:5182` (наш процесс затем остановлен); healthcheck exit 0: HTTP 200, новая оболочка и диалог, синтетический ученик «Проверка Установки Синтетическая» сохранён, после reload найден; native IndexedDB `tutor-flow-db` v40, 19 хранилищ, Dexie v4, один профиль, ошибок консоли/pageerror нет — [clean-healthcheck.txt](checks/stage10/clean-healthcheck.txt) |
| `npm test -- --reporter=dot` | **25 файлов, 120/120 passed**, exit 0, 8.14 s (добавлен `syntheticFixture.test.ts`) — [clean-unit-final.txt](checks/stage10/clean-unit-final.txt) |
| `npm run test:e2e:rewrite` | **15/15 passed**, exit 0, 23.2 s, Chromium — [clean-e2e-final.txt](checks/stage10/clean-e2e-final.txt): 1 миграционная репетиция, 6 F01, 4 T04 shell, 4 stage9-quality |
| `npm run typecheck:modules` | exit 0 — [clean-typecheck-modules-final.txt](checks/stage10/clean-typecheck-modules-final.txt) |
| `npm run backend:build` | exit 0 в чистом `npm ci` — [clean-backend-build-final.txt](checks/stage10/clean-backend-build-final.txt); реальный backend/PostgreSQL не запускался |
| `npm run build` (режим по умолчанию) | exit 0 в чистом `npm ci` — [clean-build.txt](checks/stage10/clean-build.txt) (запуск до добавления новых npm scripts; те же исходники приложения); новый dist далее пересобран `build:rewrite` |
| `vitest run src/test/syntheticFixture.test.ts` | 1/1 passed — [fixture-unit.txt](checks/stage10/fixture-unit.txt); фикстура сгенерирована `scripts/make-test-backup.mjs` — [generate-synthetic-backup.txt](checks/stage10/generate-synthetic-backup.txt) |
| `git diff --check` | exit 0; tracked `*.tsbuildinfo` возвращены к HEAD; коммитов/push/deploy нет |

**Что проверено по существу:**
- **Скрипты и артефакт.** `build:rewrite` использует реальные `tsc -b` и Vite, пишет `build-info.json` (artifact `tutor-flow-pilot`, версия, оба флага, Node/npm, SHA-256 lockfile) и `SHA256SUMS.txt`; `doctor` пересчитывает каждый файл, проверяет совпадение lock-hash/флагов, наличие Chromium и занятость портов. `healthcheck` открывает именно `preview` из `dist`, а не dev-сервер, и подтверждает сохранение F01 в native IndexedDB после reload.
- **Синтетика.** `test-data/synthetic-backup-v4.json` — 43.5 KB, `version: 4, schemaVersion: 3`, 19 таблиц: students 4, recurringLessons 1, lessonOverrides 11, settings 1, payments 7, studentProfiles 4, courses 1, courseNodes 7, studentNodeProgress 4, lessonAttendances 7, homeworkAssignments 5, homeworkSubmissions 4, rewardTransactions 8, achievements 7, studentAchievements 4, characterItems 20, studentInventoryItems 5, bossAttempts 1, levelUpEvents 1. Оплаты 9331 ₽, балансы монет 5010 и XP 12170. `syntheticFixture.test.ts` импортирует JSON через `backupService.importJson` в fake IndexedDB, сверяет количества, суммы, связи платежей, сохраняет вложения, повторный импорт без дублей, экспорт. Реальный выходной JSON — не байт-стабильная фикстура (меняются `exportedAt`/UUID backfill-платежей).
- **Чистое окружение против рабочей копии.** В `D:\Tutor-rewrite-pilot` `node_modules` — junction на старую неполную установку без части пакетов (`@types/pg`, `pg`, `typescript`-окружение Node и т.п.); там полный `npm run build` падал с 27 ошибками и `backend:build` — с `Cannot find module 'pg'`, что отражено в этапах 7–9. После чистого `npm ci` по тому же lockfile обе команды exit 0; `doctor:rewrite` в рабочей копии корректно сигнализирует о неполных пакетах. Это дрейф окружения, а не изменение утверждений о качестве кода.
- **Staging.** Ничего не развёрнуто: внешний хостинг/домен/аккаунты/разрешение отсутствуют. В `deploy/staging/` только README и `staging.env.example` с placeholder-адресом; STAGING описывает необходимые условия, порядок, проверку, журнал и откат к предыдущему dist. CI-конфиг, HTTPS/SPA-fallback конкретного хостинга, мониторинг, серверные бэкапы и реальная миграция пользователей не настраивались и не проверялись (серверного состояния у пилота нет).
- **Ограничения.** Lint-скрипта нет; независимое ревью и ручной screen-reader smoke не проводились. F02–F30/C01–C08 остаются в объёме T05+ (см. [VERIFICATION.md](VERIFICATION.md) и [PARITY.md](PARITY.md)); полный axe teacher-контента 18/18 красный из-за legacy-содержимого; backend/PostgreSQL/HTTP/сессии/email и реальные данные не запускались; Firefox/Safari не проверялись; производительность — только локальный ориентир этапа 9. Готовность к production не заявляется. Коммитов, push, deploy, production-изменений и удаления старых данных не было.


## Этап 11: приёмка и исправления

Дата: 2026-12-28. Production-сборка собрана в чистой копии `D:\Tutor-install-check` (`build:rewrite`: tsc + Vite с обоими флагами, `dist/build-info.json`, `dist/SHA256SUMS.txt` на 65 файлов). Статический `preview:rewrite` работал на `http://127.0.0.1:5182`; сквозной скрипт и Chromium E2E использовали временные профили с синтетическим демо-набором. Реальные данные, production, PostgreSQL/backend не использовались. Журналы — `docs/rewrite/checks/stage11/`, детальный разбор — [ACCEPTANCE.md](ACCEPTANCE.md), решения D51–D54 — в [DECISIONS.md](DECISIONS.md).

| Команда / действие | Результат |
| --- | --- |
| `node scripts/acceptance-rewrite.mjs` на production-preview 5182 | **8 passed, 0 failed**, exit 0: A01–A05, S01–S02, R01 — [acceptance-run.txt](checks/stage11/acceptance-run.txt), [acceptance-report.json](checks/stage11/acceptance-report.json) |
| `npm test -- --reporter=dot` в чистом `D:\Tutor-install-check` после правок | **25 файлов, 120/120**, exit 0 — [clean-unit.txt](checks/stage11/clean-unit.txt) |
| `npm run typecheck:modules` в чистом окружении | exit 0 — [clean-typecheck-modules.txt](checks/stage11/clean-typecheck-modules.txt) |
| `npm run test:e2e:rewrite` в чистом окружении | Chromium, **18/18 passed** (было 15; добавлены 3 регресса этапа 11) — [clean-e2e.txt](checks/stage11/clean-e2e.txt) |
| `npm run build:rewrite` после правок | exit 0: tsc + Vite, ✓ built 352 ms, 65 файлов манифеста — [build-rewrite-final.txt](checks/stage11/build-rewrite-final.txt) |
| `npm run doctor:rewrite` после финальной сборки | exit 0, 0 FAIL/0 WARN; оба флага, lock hash, целостность 65 файлов, порты 5181/5182 свободны — [doctor-final.txt](checks/stage11/doctor-final.txt) |
| Legacy `e2e/` через `playwright.legacy-rewrite.config.ts` на clean dev 5181 | **15 passed, 1 failed** за ~1.5 мин; единственное падение — `color-contrast` serious, 13 узлов старой главной преподавателя (`.success/.warning/.danger`-элементы), ожидаемый долг T05+ — [legacy-all-after-fix.txt](checks/stage11/legacy-all-after-fix.txt) |
| `npx tsc -b --pretty false` в рабочей копии пилота | exit 1, 30 ошибок окружения: неполный junction без `@types/node`/`pg` (backend, старые preservation API, syntheticFixture); в чистых файлах/изменениях ошибок нет; `build:rewrite` в чистом `npm ci` проходит tsc — [tsc-b.txt](checks/stage11/tsc-b.txt) |
| `git diff --check` | exit 0; tracked `tsconfig.app.tsbuildinfo` возвращён к HEAD; временные inspect-скрипты и отладочные FAIL-скриншоты удалены; коммитов/push/deploy нет |

**Что подтверждено по существу:**
- **A01:** создан «Ученик Приёмки Сквозной», поиск по заметкам и контактам, изменение ставки/контактов, reload — запись и один профиль в IndexedDB; **A02:** пустое имя и отрицательная ставка показаны в диалоге, число записей во всех 19 таблицах не изменилось.
- **A03:** урок 2500 ₽ (цена-черновик 2400 пересчитана в итоговую 2500), завершение/посещение, долг 2500 ₽, оплата 2500 ₽, связь платежа с уроком, reload; долг 0, кошелёк 0 монет/0 XP не изменился. Попутно исправлен F11: для ученика без курса награда заблокирована заранее с причиной; до исправления кнопка была активна и давала тост-отказ. **A04:** ученик с готовым демо-курсом получил +75 монет/+285 XP, повторное открытие блокирует повтор.
- **A05:** экспорт всех 19 таблиц; учеников 4, платежей 7 на 9331 ₽, монет 5010, XP 12170, балансы равны журналу; импорт снимка удалил временную запись, повтор не изменил данные, повреждённый JSON отклонён без мутации. **S01:** ДЗ «Собрать мини-проект» — текст, ссылка, `acceptance-solution.pdf`; `submitted`, счётчик 1→2, reload сохранил. **S02:** покупка/экипировка «Лазурной рамки»: 2430→2180 монет (−250), XP 7480 без изменений, reload сохранил. **R01:** роль student переживает reload; `/students` показывает ученическую оболочку без кнопки/диалога — только представление, не ACL.
- **F24 контраст:** первый осмотр `/lessons` в новой светлой оболочке показал почти нечитаемые светлые заголовки/подсказки старой тёмной страницы. Исправление: `AppShell` при `rewriteShellEnabled && location.pathname === "/lessons"` возвращает `GameShell`; регресс проверяет тёмную оболочку, видимые заголовки и полный axe `/lessons` = 0. Итоговый кадр после исправления: [teacher-lessons-after-fix-1440.png](checks/stage11/acceptance/teacher-lessons-after-fix-1440.png). Для остальных teacher-маршрутов полный axe по-прежнему 18/18 красный (старый контент), это не скрывается.
- **Доступное имя бренда:** ручной `aria-label` удалён; E2E проверяет `toHaveAccessibleName("Tutor Flow Кабинет преподавателя")`, отсутствие атрибута и axe `label-content-name-mismatch` = 0.
- **Регрессы:** `e2e-rewrite/stage11-regression.spec.ts` — 3 теста (F24/`/lessons`+axe, имя бренда, F11-награда без курса). Обновлён `acceptance-rewrite.mjs` (ожидание черновика формы, вход в ДЗ по ссылке «Домашние задания», проверка заблокированной награды). Скриншоты этапа: `checks/stage11/acceptance/{teacher-students-1440,teacher-reward-dialog-1440,teacher-reward-new-student-1440,teacher-lessons-after-fix-1440,student-homework-submitted-1440}.png`; просмотрены — новая оболочка/диалог цельные, тёмный `/lessons` читаем, тёмная модалка с серой кнопкой и подсказкой читаема; старые зелёные кнопки/поля списка учеников остаются долгом T05.

**Ограничения и итог этапа 11:** приёмка покрывает F01/T04 и совместимость с legacy-сервисами; A03/A04/S01/S02/R01 не являются переносом T05–T16. S01 не покрывает полный цикл возврат→пересдача→проверка учителем; A04 не покрывает создание/назначение курса; R01 не ACL. F02–F30 в основном старый код, F29/F30 не закрыты, backend/PostgreSQL/HTTP/серверные сессии/email не запускались, реальные данные R02 и нагрузка не проверялись, Firefox/Safari/ручной screen-reader не проверялись; новых замеров производительности не было (ориентиры этапа 9 действительны с их оговорками). Lint отсутствует, независимого ревью нет. Этап 12 — только документация/план переключения, см. [SWITCHOVER.md](SWITCHOVER.md).

## Этап 13: окружение, порядок, продуктовое решение и T05

Дата: 2026-12-28. Проверки — в рабочей копии `D:\Tutor-rewrite-pilot` (после замены junction на собственный `node_modules` через `npm ci` по неизменённому lockfile). Исходный код/данные `D:\Tutor` не затрагивались; production не разворачивался; коммитов/push нет. Журналы — `docs/rewrite/checks/stage13-*.txt`, скриншоты — `checks/stage13/shots/` и `checks/stage13-inspect/`. Реальные данные, backend/PostgreSQL, Firefox/Safari и ручной screen-reader не проверялись; это проверка T05, а не повторный общий аудит.

| Команда / действие | Результат |
| --- | --- |
| `npm ci --no-audit --no-fund` в пилоте (lockfile не изменён) | exit 0, 198 пакетов, 29 с; `node_modules` пилота — собственная директория; `pg`/`@types/pg`/`tsx` резолвятся — [stage13-npm-ci.txt](checks/stage13-npm-ci.txt) |
| `npm test -- --reporter=dot` | **28 файлов, 134/134 passed**, exit 0, 7.30 s — [stage13-unit-full.txt](checks/stage13-unit-full.txt) |
| `npm run typecheck:modules` | exit 0 — [stage13-typecheck-modules-final.txt](checks/stage13-typecheck-modules-final.txt) |
| `npx tsc -b --pretty false` | **exit 0**, 0 ошибок (включая backend/syntheticFixture; до `npm ci` было 30 из-за неполного junction) — [stage13-tsc-b.txt](checks/stage13-tsc-b.txt) |
| `npm run backend:build` | exit 0 — [stage13-backend-build.txt](checks/stage13-backend-build.txt) |
| `npm run build:rewrite` | exit 0: tsc + Vite (`✓ built in 376 ms`), `dist/build-info.json`, `dist/SHA256SUMS.txt` — 69 файлов — [stage13-build-rewrite.txt](checks/stage13-build-rewrite.txt) |
| `npm run doctor:rewrite` после сборки | exit 0: 0 FAIL, 1 WARN (занят нашим `preview:rewrite` 5182); Node/npm/lock/33 зависимости/Chromium/флаги/целостность 69 файлов — OK — [stage13-doctor.txt](checks/stage13-doctor.txt) |
| `npx playwright test --config playwright.rewrite.config.ts stage13-t05.spec.ts --reporter=list` | **5 passed (19.1 s)**, exit 0 — [stage13-e2e.txt](checks/stage13-e2e.txt) |
| `npm run test:e2e:rewrite -- --reporter=list` | **23 passed (46.2 s)**, exit 0 (было 18; добавлены 5 T05, три старых теста обновлены под бумажную ученическую оболочку) — [stage13-e2e-full.txt](checks/stage13-e2e-full.txt) |
| `node scripts/_t05-inspect.mjs` на production-preview 5182 | 12/12 страниц/ширин без overflow, `errors: []`; скрины и отчёт — [stage13-production-viewport.txt](checks/stage13-production-viewport.txt), [report.json](checks/stage13-inspect/report.json) |
| `git diff --check` | exit 0; tracked `tsconfig.app.tsbuildinfo` возвращён к HEAD после проверок; рабочая копия пилота не коммитилась |

**Что проверено по существу T05:**
- **F01 teacher-список `/students`:** 4 синтетических ученика, счётчик «4 ученика · активных 4», поиск по имени/контактам/заметкам, пустой и отсутствующий запросы с понятными состояниями; строки — кнопки с доступным именем из видимого текста; сортировка активные→имя (ru); дублирующая CTA внутри списка убрана, заголовок/описания принадлежат оболочке. В `studentDirectory.test.ts` проверены trim/регистр, частичное совпадение, пустой запрос, сортировка с неактивными, адаптер и lifecycle.
- **Карточка `/students/:id`:** хлебная ссылка «К списку учеников», имя и статус, контакты, 4 метрики, заметки; кнопки «Редактировать», «Добавить урок», «Закрыть весь долг», «Обучение»; глобальные «Новый ученик/Новый урок» скрыты на карточке; разделы «Учебный профиль/Прогресс ученика», «История уроков» (`.tf-activity-card`, кнопки-уроки), «История оплат». В E2E создан ученик, урок 2500 ₽ → завершение → долг 2500 ₽ → «Закрыть весь долг» → оплата 2500 ₽, связь charge/payment, reload; деньги сверены с ledger, кошелёк ученика без курса не изменился. В integration-тесте и UI проверены Артём (7480/7800 XP, 12 уровень, 2430 монет, 7 дней, 4/7 достижений, 3/7 узлов/43%, 9331 ₽ оплат, 1 ближайший урок), София (1260 монет, 4/7), ученик без курса и неактивный без профиля.
- **F13 `/student`:** новая бумажная оболочка `StudentPaperShell` с ролью/навигацией; hero, XP/уровень/монеты/серия/достижения, следующий урок, цель курса, ДЗ, превью достижений — значения из `learningService`/ledger, а не заглушки. У нового активного ученика без курса: level 1, 0 XP/монет, серия 0, 0/7 достижений, пустые «Следующий урок», «Текущая цель», «Домашние задания»; при отсутствии активных профилей — «Нет активного учебного профиля», без фейковых «Английский язык»/«Времена…»/«Неравенства». Переключение Артём→София сохраняется после reload. Уроки/карта/ДЗ/достижения/босс остаются старыми `GameShell`-страницами (F15–F21).
- **Доступность/адаптив:** E2E stage13 на 1440×900, 768×1024, 390×844, 320×700 проверяет `/students`, `/students/showcase-artem`, `/student`: `scrollWidth===innerWidth`, меню/ссылки/формы, полный axe (`wcag2a/aa/21a/21aa/22a/aa`) = `[]` для всех 12 комбинаций. Скриншоты просмотрены: 1440 список/карточка/профиль цельные в A; 768/390/320 — без обрезки текста; на ≤480px демо-чип скрыт, логотип и настройки помещаются; на 320 карточка карточек читаема, нижняя навигация — штатная фиксированная. В production-viewport те же 12 состояний без overflow и `console.error`/`pageerror`.
- **Дефекты, найденные и исправленные в T05:** (1) ручной `aria-label` строки урока не включал видимый текст → axe `label-content-name-mismatch` serious; удалён, доступное имя = видимый текст; (2) на `/students/:id` оболочка дублировала дизайнерские действия — скрыта через `hidePageActions`; (3) после первого холодного seed оплаты не были backfilled к первому рендеру списка — добавлен повторный идемпотентный `ensureAppData` после `ensureShowcaseSeed` в `AppShell`; (4) старые тесты роли ученика ожидали тёмный `GameShell` на `/student`, хотя F13 теперь бумажный; обновлены ожидания (`.tf-student-shell`, `.game-shell` count 0) при сохранении проверки «нет teacher-формы». Вспомогательный `_t05-inspect.mjs` — временный скрипт проверки, не продуктовая зависимость.

**Ограничения и итог этапа 13:** T05 закрывает F01 teacher-список/карточку и F13 `/student` в новом коде, но не F02–F30 целиком; старая финансовая логика (закрытие долга/оплата) намеренно не переписана до T07, экранные суммы получаются через legacy-контракт. Полный axe старого `GameShell`/старых teacher-страниц остаётся задолженностью (T06–T09), ранее 18/18 teacher-страниц были красными; после T05 `/students` и `/students/:id` больше не входят в старый контент, но `/`, `/calendar`, `/teacher/courses`, `/analytics`, `/settings` остаются legacy. Legacy `e2e/` (Playwright с channel chrome) после T05 не перезапускался; проверки выполнены rewrite-набором с bundled Chromium. `npm run doctor:rewrite` даёт WARN о занятом 5182, пока запущен preview; после остановки — 0/0. Lint-скрипта/независимого ревью нет. Статусы и порядок — [STATE.md](STATE.md), [TASKS.md](TASKS.md), [DECISIONS.md](DECISIONS.md) D57–D60, [PLAN.md](PLAN.md).

## Этап 14: первый многопользовательский сценарий на PostgreSQL

Дата: 2026-12-28, основание m04004. Проверки — в `D:\Tutor-rewrite-pilot` на синтетических данных, локальной **PostgreSQL 17.5** (порт 56032) и реальном Node API; Chromium Playwright. Реальные данные R02, production, HTTPS, почтовая доставка и push/deploy не затрагивались. Логи — `docs/rewrite/checks/stage14-*`, скриншоты — `checks/stage14/shots/` и `checks/stage14-production/shots/`; секреты/пароли/cookie в них не печатаются, поле одноразовой ссылки на скриншотах заменено пометкой «Ссылка скрыта на снимке».

| Проверка / команда | Результат | Доказательство |
| --- | --- | --- |
| `npm ci` ранее на этапе 13; `npm run db:migrate` для пустых `tutor_flow_dev`, `tutor_flow_prodcheck`, `tutor_flow_demo` | миграции 001–004 применены; `student_invitations`, `default_hourly_rate`, `idempotency_key`, уникальный индекс активного email созданы | [stage14-migrate-dev.txt](checks/stage14-migrate-dev.txt), `stage14-prodcheck-migrate.txt`, `stage14-demo-migrate.txt` |
| `npm run backend:bootstrap-teacher` с env | учителя созданы доверенным CLI; пароли/секреты не логируются | `stage14-bootstrap-teacher*.txt`, `stage14-prodcheck-bootstrap.txt`, `stage14-demo-bootstrap.txt` |
| `node scripts/stage14-api-e2e.mjs` (живой API :3001, PG) | **12 групп, 97 утверждений**, exit 0 | [stage14-api-e2e.txt](checks/stage14-api-e2e.txt) |
| `npx tsc -b --pretty false`, `npm run typecheck:modules`, `npm run backend:build` | exit 0 (backend/клиент включая новые API/UI) | [stage14-tsc-b.txt](checks/stage14-tsc-b.txt), [stage14-typecheck-modules.txt](checks/stage14-typecheck-modules.txt), [stage14-backend-build.txt](checks/stage14-backend-build.txt) |
| `npm test` полностью | **28 файлов, 134/134 passed**, exit 0; обновлены два mock-ожидания preservation-теста students API под новый контракт `{student,lessons}` и поля ставки | [stage14-unit.txt](checks/stage14-unit.txt) |
| `npm run test:e2e:rewrite` | **23/23 passed**, exit 0 — локальный пилот не сломан | [stage14-e2e-local-regression.txt](checks/stage14-e2e-local-regression.txt) |
| `node scripts/stage14-browser-e2e.mjs` на Vite dev :5181 → API :3001 | **14 passes, 88 checks, 14 axe audits**, exit 0 | [stage14-browser-e2e.txt](checks/stage14-browser-e2e.txt), [browser-report.json](checks/stage14/browser-report.json), [скриншоты](checks/stage14/shots/) |
| `npm run build:rewrite` (production Vite) | exit 0, tsc + Vite, манифест/build-info | [stage14-build-rewrite.txt](checks/stage14-build-rewrite.txt) |
| `npm run preview:rewrite` :5182 с proxy на API :3002 и `node scripts/stage14-browser-e2e.mjs` (`TUTOR_WEB_URL=http://127.0.0.1:5182`) | **14 passes, 88 checks, 14 axe**, exit 0 на production-сборке; API — новый процесс с БД `tutor_flow_prodcheck` | [stage14-browser-e2e-production.txt](checks/stage14-browser-e2e-production.txt), [browser-report.json](checks/stage14-production/browser-report.json), [скриншоты](checks/stage14-production/shots/) |
| `node scripts/stage14-restart-check.mjs snapshot` → остановить API → новый процесс → `verify` | **PASS**, снимок 1 ученик/3 урока и связи совпали после перезапуска байт-в-байт; данные в PostgreSQL, не в памяти Node | [stage14-restart.txt](checks/stage14-restart.txt), [stage14-restart-snapshot.json](checks/stage14-restart-snapshot.json) |
| `node scripts/stage14-session-expiry.mjs` (PG, синтетический demo-аккаунт) | **6 проверок PASS**: cookie HttpOnly/SameSite Lax; истёкшая → `/auth/me` 401 и refresh 401; поддельный токен 401; новый вход 200; logout 204 → me 401 | [stage14-session-expiry.txt](checks/stage14-session-expiry.txt) |
| `git diff --check` | exit 0; коммиты/push не выполнялись, production не разворачивался | — |

### Что реально проверено по сценарию и правам

- **Публичная регистрация запрещена:** `POST /api/v1/auth/register` → 403 `REGISTRATION_DISABLED`; преподаватель создаётся только CLI с env-секретами. Страница входа не предлагает регистрацию преподавателя.
- **Вход и две независимые сессии:** учитель A в одном cookie-контексте, учитель B в другом; неверный пароль → 401, невалидная почта → ошибка формы; после reload сессия сохраняется. Cookie не содержит читаемых данных, пароль в клиентском хранилище не лежит.
- **Создание ученика и приглашение:** UI отправляет имя/почту/ставку/контакты/заметки; обрабатываются пустое имя, некорректная почта, отрицательная ставка; сервер валидирует sum/rate/JSON. Ссылка `/join?token=…` показывается один раз, копируется в буфер, в БД хранится только SHA-256-хеш; повторное приглашение отзывает прежнее, дубль активного email/гонка запрещены уникальным индексом и 409. Приглашение чужому ученику → 404.
- **Принятие приглашения учеником:** в новом контексте `/join?token=…` → «Создать пароль ученика»; несовпадающие пароли → «Пароли не совпадают.», короткий пароль/повтор токена/просроченный токен → `INVALID_INVITE`/`VALIDATION_ERROR`, роль `teacher` из body игнорируется/отклоняется — создаётся только `student`. Успех → `/app/student`, приглашение `accepted_at`, токен повторно не работает. Привязанному ученику повторное приглашение → 409 `ACCOUNT_ALREADY_LINKED`.
- **Владение и роль:** учитель B не видит/не приглашает/не создаёт уроки ученику A (404), ученик A не видит учеников B; ученик не может открыть `/app/teacher` (redirect на `/app/student`), `GET /api/v1/students` и создание урока с его cookie → 403; `/api/v1/me/learning` для ученика возвращает только его `studentId/name/email` и его уроки, для учителя → 403. Все проверки прямым HTTP, не только скрытием кнопок.
- **Уроки:** дата/время/длительность/название проверяются; без title/даты → сообщения формы; урок сохраняется с `status='planned'` в БД и отображается «Запланирован», длительность. Урок появляется в списке учителя и ученика после «Обновить»; учитель A создаёт 3-й урок после входа ученика → ученик до «Обновить» видит прежние 2 (это ожидаемое pull-обновление), после — 3.
- **Повтор при потерянном ответе:** тест перехватывает первый POST, сервер реально создаёт урок, клиент получает сетевой сбой → «Урок не сохранён»; повтор с тем же `x-idempotency-key` → 200 с тем же id, в API/UI ровно одна запись. На уровне API проверены последовательный повтор, 3 параллельных запроса → один id, лимит длины ключа.
- **Сеть и локальные ошибки:** при обрыве GET `/me/learning` после «Обновить» остаются профиль и прежние 3 урока + «Данные могли устареть»; при обрыве GET списка преподавателя карточки остаются + «Список мог устареть»; после восстановления сети следующий повтор снимает предупреждение. При холодном входе с недоступным `/auth/me` — «Нет связи с сервером» и кнопка «Повторить»; сервер вернулся → вход. Ожидаемые сетевые abort не считаются ошибками приложения; консоль/`pageerror`/overflow — 0.
- **Выход:** ученик «Выйти» → `/login`, `/me/learning` → 401, `/app/student` → `/login`; сессия учителя при этом остаётся. Учитель «Выйти» → `/login`, `/api/v1/students` → 401.
- **Адаптив и доступность:** `/login`, `/join`, teacher list/detail, student profile на **1440×900, 768×1024, 390×844, 320×700**: `scrollWidth===innerWidth`, нет выступающих узлов, полный axe (`wcag2a/aa`, `wcag21a/aa`, `wcag22aa`, `best-practice`) — **0 нарушений в 14 аудитах**; страницы с заголовками h1, landmark-ориентирами, подписанными полями, видимым focus, кнопками-ссылками. Скриншоты teacher-detail/list/profile/auth просмотрены: A «Тёплая бумага», формы без обрезанных полей, на мобильном sticky-шапка и одна колонка. Полный axe остального локального/старого UI этапом 14 не перепроверялся.

### Дефекты, найденные и исправленные в этапе 14

1. **Урок не создавался на реальной БД:** INSERT не передавал NOT NULL `lessons.status` → PostgreSQL 500; исправлен явный `'planned'` и новое `lessonJson`-отображение.
2. **Дубль ученика при повторном приглашении/гонке:** создание ученика дважды с одной почтой оставляло два pending-приглашения/двух учеников; исправлено отзывом и проверкой активного приглашения, транзакцией вокруг student+invitation, обработкой `23505`, плюс миграция 004 с уникальным частичным индексом `lower(email)` для активных pending. Проверено API-тестом.
3. **Ошибки формата/размера тела и пагинации** не были единым JSON-контрактом → централизованы в `HttpError`/`http/json.ts`; logout возвращает 204.
4. **Axe label-content-name-mismatch** у бренда-ссылки с ручным `aria-label` → удалён; иконка `home` не входила в `IconName` → заменена на `today`, `tsc -b` 0 ошибок.
5. **Первый снепшот приглашения содержал одноразовую ссылку** в поле ввода → в скрипте документации перед снимком отображаемое значение заменяется короткой пометкой «Ссылка скрыта на снимке»; рабочий UI/копирование не менялись. Повторные прогоны — на пересозданной синтетической БД.

### Ограничения этапа 14 (важно)

Закрыт только **T15.1** — фундамент аккаунтов и первый общий поток ученик–преподаватель. Серверные **расписание/серии/группы**, **оплаты/долги/история**, **курсы/прогресс**, **ДЗ/файлы**, **ledger/награды/достижения/последовательности**, **магазин/босс**, **настройки/аналитика/отчёты** не перенесены; соответствующие локальные экраны работают на Dexie отдельно и не синхронизируются с PostgreSQL. Нет почтовой доставки писем, пользовательского сброса забытого пароля, admin UX и согласованных прав нескольких преподавателей/родителей. Импортёр в `CLOUD_MIGRATION_PLAN.md` — только план, схема покрывает будущие домены, но ETL и полная синтетическая репетиция не выполнены. API- и браузерные тесты — синтетика на localhost; нагрузка, несколько машин, HTTPS/reverse proxy production, backup/restore PostgreSQL, Firefox/Safari, ручной screen-reader и независимый security-аудит не проверялись. Lint/независимое ревью отсутствуют. **Итог: T15.1 проверен и пригоден как основание для T06/T07; переписывание всего приложения не завершено, пользовательская приёмка всего продукта не проводилась, production-переключение NO-GO.**

## Этап 15: серверное расписание T06 и серверный объём T05 (2026-12-28)

Полная матрица «локальный пилот / проверено через сервер / не реализовано», контракты и описание дефектов — [STAGE15_T06.md](STAGE15_T06.md). Ниже — журналы; все данные синтетические, пароли/токены не печатались.

| Проверка | Команда/условия | Результат | Журнал |
| --- | --- | --- | --- |
| Реальная PostgreSQL 17.5, изолированная свежая БД | `TUTOR_E2E_PASSWORD=… node scripts/stage15-api-e2e.mjs` (backend :3001, БД `tutor_flow_t06_browser` на этапе API-прогона) | **PASS, 161 assertion**: T05-сервер PATCH/поиск/активность; разовое групповое/индивидуальное; ownership учеников B; серия `America/New_York`, 4 экземпляра и DST Sunday 02:30 gap; перенос virtual только у одного; гонка `[200,409 VERSION_CONFLICT]`; replay 200/revision; idempotency conflict; отмена/завершение/длительность/цены/удаление участника; `me/learning` и `me/schedule` | [stage15-api-e2e-final.txt](checks/stage15-api-e2e-final.txt) |
| Жизненный цикл серии, PostgreSQL | `node scripts/stage15-series-lifecycle-e2e.mjs` | **PASS, 184 assertions**: preview без записи, started materialized, update сохраняет override/cancelled, terminate default сохраняет перенос, `cancelMoved` отменяет только явно, повтор идемпотентен, история/ученики/цены сохранены | [stage15-lifecycle-e2e.txt](checks/stage15-lifecycle-e2e.txt) |
| Production-preview Chromium, преподаватель + два независимых cookie-контекста | `TUTOR_WEB_URL=http://127.0.0.1:5183 TUTOR_E2E_PASSWORD=… PLAYWRIGHT_BROWSERS_PATH=… node scripts/stage15-browser-e2e.mjs`; чистая `tutor_flow_t06_browser`, миграции 001–006, preview собран из финального `dist` | **STAGE15 BROWSER FLOW PASSED, 16 passes, 57 checks, 6 axe audits, 13 screenshots, secretsLogged=false**: T05 UI; приглашения двух учеников; групповое 3000+2250=5250; потерянный ответ POST→warning→replay без дубля; серия; перенос только Альфа; preview/apply сохраняет перенос; preview прекращения и отмена; поиск/фильтры/сброс; ученики 5/5 своих, без чужих; счётчики/краткий список/календарь согласованы; клавиатура; axe0/overflow0 на teacher1440/768/390/320 и student1440/390; errors[] | [stage15-browser-e2e.txt](checks/stage15-browser-e2e.txt), [browser-report.json](checks/stage15/browser-report.json), [скриншоты](checks/stage15/shots/) |
| Регрессия T15.1 | `stage14-browser-e2e.mjs` на отдельной `tutor_flow_stage14_regression`, preview :5184→backend :3002; селектор кнопки «Обновить» сделан точным из-за новой соседней «Обновить расписание» | **STAGE14 BROWSER FLOW PASSED, 14 passes, 88 checks, 14 axe audits**, exit0 | [stage15-stage14-browser-regression.txt](checks/stage15-stage14-browser-regression.txt), [отчёт](checks/stage15-regression/browser-report.json) |
| Сохранность после перезапуска | `stage15-restart-check.mjs snapshot` → остановить backend :3001 → новый процесс → `verify` | **PASS после перезапуска**: 2 ученика, 6 занятий, 1 серия; participants/prices/series/revision совпали байт-в-байт | [stage15-restart.txt](checks/stage15-restart.txt), [снимок](checks/stage15-restart-snapshot.json) |
| Unit | `npm test -- --reporter=dot` | **28 files, 134/134 passed**, exit0; обновлены устаревшие ожидания локального showcase (1 предстоящее у Артёма) и SQL нового серверного расписания с сохранением ownership-проверок | [stage15-unit.txt](checks/stage15-unit.txt) |
| Типы/сборки | `npx tsc -b --pretty false`; `npm run typecheck:modules`; `npm run backend:build`; `npm run build:rewrite` | все **exit0**; production 71 файл, только обычное предупреждение Vite >500kB | [tsc](checks/stage15-tsc-b.txt), [modules](checks/stage15-typecheck-modules.txt), [backend](checks/stage15-backend-build.txt), [build](checks/stage15-ui-build.txt) |
| Doctor | `npm run doctor:rewrite` | exit0, 0 ошибок, 1 WARN — старый/чужой preview на :5182; наш preview работал на :5183 | [stage15-doctor.txt](checks/stage15-doctor.txt) |

### Дефекты этапа 15 и что изменено

1. **Серия всегда пуста:** `expandSeries` валидировал время функцией даты → `isValidTime`; проверено API и UI на 4 неделях и DST.
2. **Кириллический поиск T05 в PostgreSQL:** при locale C обычный `lower LIKE` не находил русский текст → ICU-коллация `und-x-icu`, экранирование `% _ \`, серверная сортировка активные→имя; поиск по заметке/контактам/имени подтверждён API и UI.
3. **Заголовок ошибки записи:** UI передавал уже переведённую строку туда, где ожидался `ApiError` → сетевая ошибка теперь «Сохранение не подтверждено», конфликт — «Данные уже изменились»; успех не показывается до подтверждения сервера.
4. **Axe на календаре:** `label-content-name-mismatch` кнопок дней → доступное имя начинается с видимой даты/количества; `heading-order` → заголовок календаря `h2`. После — 0 нарушений на 6 аудитах.
5. **Устаревшие счётчики ученика:** календарь обновлялся своим запросом, а профиль/краткий список оставались со старого `myLearning` (на скриншоте 0 при 5 занятиях). Кнопка «Обновить расписание» после успеха обновляет и профиль без цикла; проверяется равенство счётчиков/списка/календаря у обоих учеников. Скриншот `student-schedule-390.png` перепроверен глазами.
6. **Тесты и селекторы:** сохранённый preservation-тест ожидал старую плоскую схему SQL; обновлён под новые таблицы, ownership-утверждения сохранены. Локальный showcase-тест ожидал 2 будущих урока при фактическом 1. Тест браузерной регрессии уточнил exact-имя кнопки «Обновить». Проверки не удалялись и не ослаблялись.

### Ограничения этапа 15

Закрыт основной серверный срез T06 и серверный объём T05, но не весь продукт. Деньги/долги/оплаты T07, посещаемость/награды T12, курсы T10, ДЗ T11, магазин/босс T13, сводки T08/T09 — локальный пилот или не начаты. Нет недельной/дневной сетки и drag/resize (T06.1), почты/сброса пароля, администратора/родителя, ETL всех 19 таблиц и файлов. Только Chromium-контексты и loopback preview, не физические устройства, не production. Реальные данные не использовались. Коммиты/push/deploy не выполнялись.

## Этап 16: серверные деньги T07/F05–F06 (2026-12-28)

Реальная изолированная PostgreSQL 17.5 `tutor_flow_t07b` / `tutor_flow_t07browser`; backend :3001, production-preview :5183; все данные и учётные записи синтетические. Подробные правила/API/схема — [STAGE16_T07.md](STAGE16_T07.md). Секреты в журналы/документацию не печатались.

| Проверка | Команда/условия | Результат | Журнал |
| --- | --- | --- | --- |
| API денег T07 | `T07_PASSWORD=… node scripts/stage16-api-e2e.mjs` | **PASS, 240 утверждений**: точность/округление, C02-эквивалент, групповые цены, частичная/полная оплата, остаток, закрытие без дубля, overpay/аванс, повтор, гонки, права, исправления, скидка с запретом ниже оплаченного, отмена после оплаты, materialize серии и сохранение финансов при переносе/прекращении/смене ставки | [stage16-api-e2e.txt](checks/stage16-api-e2e.txt) |
| Целостность/откат/запреты БД | `T07_PASSWORD=… node scripts/stage16-integrity-e2e.mjs` | **PASS, 64 утверждения**: искусственный сбой → 500, нет частичных записей/ключа, ledger прежний; повтор после снятия сбоя один раз; UPDATE/DELETE/каскад запрещены; оплата отменённого начисления; ручная самозанятость | [stage16-integrity-e2e.txt](checks/stage16-integrity-e2e.txt) |
| Перезапуск API | снимок → остановить :3001 → новый процесс → `T07_PASSWORD=… T07_SNAPSHOT=… node scripts/stage16-persistence.mjs` | **STAGE16 PERSISTENCE PASS**: payments=10, corrections=2, charges=5, totals charged=9900.5/paid=9300.5/outstanding=600; ledger, история, ID и timestamps совпали | [stage16-persistence.txt](checks/stage16-persistence.txt), [снимок](checks/stage16-finance-snapshot.json) |
| Chromium T07 | `TUTOR_E2E_PASSWORD=… TUTOR_WEB_URL=http://127.0.0.1:5183 node scripts/stage16-browser-e2e.mjs` | **STAGE16 BROWSER FLOW PASSED 9 passes, 67 checks, 4 axe audits, 4 screenshots, secretsLogged=false**: создание ученика T05; завершённое занятие 1500 ₽ → начисление; самозанятость/баннер; потерянный ответ → без ложного успеха; повтор одного платежа 1000 → долг 500; полная оплата 500 → 0; reload → история; исправление −300, исходный платёж и запись сохранены, учтено 1200/долг 300, причина/автор/время; уменьшение до 600 ниже оплаченного 1200 отклонено; скидка до 1300 с причиной → долг 100; отмена показывает 1300/1200/100 и сохраняет всё; 1440/768/390/320 overflow 0, axe 0, ошибок клиента нет | [stage16-browser-e2e.txt](checks/stage16-browser-e2e.txt), [browser-report.json](checks/stage16/browser-report.json), [скриншоты](checks/stage16/shots/) |
| Регрессия T05/T06 | `stage15-browser-e2e.mjs` на отдельной `tutor_flow_t07browser`, :5183 | **STAGE15 BROWSER FLOW PASSED 16 passes, 57 checks, 6 axe audits, 13 screenshots**, exit 0 | [stage16-stage15-browser-regression.txt](checks/stage16-stage15-browser-regression.txt) |
| Unit | `npm test -- --reporter=dot` | **28 files, 134/134 passed**, exit 0; старые денежные контрольные примеры C02 проходят | [stage16-unit.txt](checks/stage16-unit.txt) |
| Типы/сборки/doctor | `npx tsc -b --pretty false`; `npm run typecheck:modules`; `npm run backend:build`; `npm run build:rewrite`; `npm run doctor:rewrite` | все exit 0; dist 71 файл; doctor 0 ошибок/1 WARN — чужой занятый preview :5182 | [tsc](checks/stage16-tsc-b.txt), [modules](checks/stage16-typecheck-modules.txt), [backend](checks/stage16-backend-build.txt), [build](checks/stage16-build-rewrite.txt), [doctor](checks/stage16-doctor.txt) |

### Исправления и ограничения

- Отладка браузерного сценария: после второго платежа 500 коррекция первого платежа на −300 снижает общий ledger с 1500 до 1200 (долг 300), а не до 700; ожидания итогов/сумм предупреждения приведены к ledger. Суммы и проверки не ослаблялись. Тексты предупреждения перед отменой и корректировок приведены к фактическим, серверные инварианты проверяются отдельно API/целостностью.
- Реальные дефекты, закрытые до итогового прохода: отсутствие FK от финансовой записи к участнику; необходимость запрета каскадного удаления/изменения истории; отражение самозанятости и предупреждения отмены в UI; точная проверка оплаченности по ledger. Пути/тесты не удалялись.
- **Границы:** возвраты реальных денег, авансы/переплата, перенос оплаты между занятиями/участниками, отправка самозанятости в налоговую не реализованы намеренно. Сводки T08/T09, курсы/награды/ДЗ/магазин T10–T13, аккаунты T15.2, ETL T15.3–T15.5 не выполнены. **T06.1 (день/неделя, drag/drop, resize) — обязательный следующий основной этап до T10/T12/T16 и итоговой приёмки, не опция и не физическое удаление истории.** Браузерные контексты — Chromium, не физические устройства. Production NO-GO.
