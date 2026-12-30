# STATE

Дата: 2026-12-30. Рабочая копия: `D:\Tutor-rewrite-pilot`. Это единственная актуальная сводка состояния. Подробные результаты прошлых этапов сохранены в исторических отчётах `STAGE*.md` и логах `checks/`; они не являются текущим статусом.

## Текущее состояние

Согласованный MVP **теории и мини-теста** реализован и проверен на синтетических данных, включая личный банк вопросов преподавателя. Исходный объём серверных модулей и T16 также реализован ранее. Это **не акт пользовательской приёмки**: production NO-GO; реальные данные, реальная почта и production deployment не выполнялись.

В коде осталось **только актуальное серверное веб-приложение**. Legacy-интерфейс на Dexie, его маршруты, стили, ассеты, тесты, переключатели сборки и неиспользуемые зависимости удалены; `npm run build` и Vercel build теперь собирают новую оболочку. Данные и исходное приложение в `D:\Tutor` не удалялись. Изменения этапов 17–58 и очистка UI опубликованы в `origin/codex/docs-preservation-coauthor` и `origin/main` (коммиты `bd621cb`, `c89f0d1`); `git diff --check` проходит. Секреты и рабочие пароли в документацию и чат не записывались.

## Очистка legacy-UI (2026-12-30)

Корень `/` ведёт на `/login`, старые адреса показывают новую 404. Удалены `src/pages`, `src/features`, `src/entities`, `src/shared/{db,services,ui,kernel}`, `src/modules/students`, старые оболочки и их тесты, `public/game`, `public/fonts`, старые Playwright-конфигурации/e2e и rewrite-скрипты. Остались `src/modules/accounts/**`, необходимые `src/shared/design/**` и `src/shared/lib/{currency,date}`, backend и серверные инструменты. Подробно: [CLEANUP_LEGACY_UI.md](CLEANUP_LEGACY_UI.md).

| Проверка после очистки | Результат | Доказательство |
|---|---|---|
| `npm run build` | exit 0; `dist` 17 файлов: `index.html` и только новые assets, без старых ассетов | [лог](checks/cleanup-build.txt) |
| `npx tsc -b`, `npm run backend:build`, `git diff --check` | exit 0 | [типы](checks/cleanup-types.txt), [backend](checks/cleanup-backend-build.txt) |
| Активные unit-тесты | **7 файлов, 24/24 PASS** (уменьшение с 31/144 только из-за удаления тестов удалённого legacy-кода) | [лог](checks/cleanup-unit.txt) |
| Теория + мини-тест после очистки, Chromium / Firefox / WebKit | по **8 шагов, 397 проверок PASS**, axe 3/3 без нарушений, overflow 11/11 на каждом движке | `checks/cleanup-browser-theory-*.txt`, `checks/stage58/{chromium,firefox,webkit}/browser-report.json` |
| Банк вопросов API на чистой БД | **823 PASS, 0 failed** | [лог](checks/cleanup-question-bank-api.txt) |
| Банк вопросов UI, Chromium | **16 шагов, 325 проверок PASS**, axe/overflow без нарушений | [лог](checks/cleanup-question-bank-browser.txt), [report](checks/stage58/question-bank/report.json) |
| Новая дымовая проверка очищенной оболочки, Chromium | **32 проверки PASS**, axe 3/3 без нарушений, overflow 3/3, 2 скриншота, `secretsLogged=false` | [лог](checks/cleanup-shell-smoke.txt), [report](checks/cleanup-shell/report.json) |

Новая оболочка, вход и 404 автоматизированы в Chromium; Firefox и WebKit после очистки проверены на теории и мини-тесте. WebKit Playwright не равен физическому Safari. Vercel production deployment нового коммита `c89f0d1` завершён успешно: публичный `https://tutor-flow-omega.vercel.app` отдаёт новую сборку (`assets/index-1QZeiU7q.js`, `assets/index-D2Hs1zVX.css`), `/login` и защищённые пути отвечают HTML приложения, старые assets отсутствуют. **Публичный backend пока не работает:** `/api/v1/auth/me` и `/api/v1/question-bank` на Vercel возвращают 404 от статического хостинга, поэтому войти и сохранить данные на публичном домене нельзя до размещения API с PostgreSQL и связки `/api`.

## Что реализовано в текущем объёме

- Теория внутри раскрывающейся карточки урока: разделы, прогресс изучения с сохранением после reload, блоки `heading`, `text`, `callout`, `example`, `code` с копированием кода.
- Мини-тест: 1–5 вопросов, 2–6 вариантов, один правильный, порог по умолчанию 70%, серверная проверка, разбор только после ответа, восстановление активной попытки, неограниченные повторные попытки и полная история. Правильные ответы не передаются до проверки.
- Награда за первое успешное прохождение: настраиваемые `rewardCoins`/`rewardXp`, по умолчанию 10/10, транзакционно через ledger с источником `theory_test`; повторно не начисляется. Подтверждение урока остаётся за преподавателем.
- Серверный допуск к зависимому узлу: опубликованный обязательный тест должен быть успешно пройден; иначе узел `locked` и старт отклоняется с `409 THEORY_TEST_REQUIRED`/`NODE_LOCKED`. Узлы без материала работают по-прежнему.
- Личный банк преподавателя: создание/редактирование вопросов, вариантов и объяснений, список и поиск, добавление в материал через явное копирование. Серверная изоляция преподавателей и учеников. Правка банка не меняет сохранённые материалы, опубликованные тесты, начатые и завершённые попытки.
- Миграции: `001`–`024`; новые `023_learning_theory.sql`, `024_question_bank.sql`.

## Проверенные результаты

| Проверка | Результат | Артефакт |
|---|---|---|
| Банк вопросов API: CRUD, поиск, изоляция, два материала, правка банка, попытки, награда | **823 PASS, 0 failed** | [лог после очистки](checks/cleanup-question-bank-api.txt), [контракт](STAGE57_QUESTION_BANK_API.md) |
| Регрессия исходного API теории/курсов после добавления банка | **785 PASS, 0 failed** | [лог](checks/stage57-stage55-regression.txt) |
| Банк вопросов через реальный UI, Chromium: создание → поиск → правка → копии в трёх материалах → попытка → правка банка → независимость | **325 проверок, 16 шагов, PASS**; axe и overflow без нарушений | [лог после очистки](checks/cleanup-question-bank-browser.txt), [report](checks/stage58/question-bank/report.json), [UI-контракт](STAGE58_QUESTION_BANK_UI.md) |
| Теория+мини-тест, Chromium | **397 проверок, 8 шагов, PASS**; axe 3 без нарушений; overflow 11/11 | [лог после очистки](checks/cleanup-browser-theory-chromium.txt), [report](checks/stage58/chromium/browser-report.json) |
| Теория+мини-тест, Firefox | **397 проверок, 8 шагов, PASS**; axe 3 без нарушений; overflow 11/11 | [лог после очистки](checks/cleanup-browser-theory-firefox.txt), [report](checks/stage58/firefox/browser-report.json) |
| Теория+мини-тест, WebKit | **397 проверок, 8 шагов, PASS**; axe 3 без нарушений; overflow 11/11 | [лог после очистки](checks/cleanup-browser-theory-webkit.txt), [report](checks/stage58/webkit/browser-report.json) |
| Матрица трёх движков после очистки | **3/3 PASS** (теория и мини-тест) | `checks/cleanup-browser-theory-{chromium,firefox,webkit}.txt` |
| Unit-тесты после очистки | **7 файлов, 24/24 PASS** | [лог](checks/cleanup-unit.txt) |
| Типы и сборки после очистки | `npx tsc -b`, `npm run backend:build`, `npm run build`, `git diff --check` — exit 0 | `checks/cleanup-types.txt`, `checks/cleanup-backend-build.txt`, `checks/cleanup-build.txt` |

Полная сверка требований с доказательствами и ограничениями покрытия: [THEORY_MVP_REQUIREMENTS.md](THEORY_MVP_REQUIREMENTS.md). Контракт и UI этапов 55–56: [STAGE55_THEORY_API.md](STAGE55_THEORY_API.md), [STAGE56_THEORY_UI.md](STAGE56_THEORY_UI.md).

## Что не входит в согласованный MVP

Изображения, таблицы, видео и формулы; несколько правильных ответов; банк с публичным каталогом; ИИ-генерация; таймер; отдельное версионирование редакций. Начатые/завершённые попытки сохраняют исходный материал через неизменяемый снапшот. Банк не предоставляет удаление вопроса. Банк-UI автоматизирован только в Chromium; Firefox/WebKit проверены на теории и мини-тесте. UI-обработка конфликта ревизий банка реализована, но отдельным шагом банк-E2E не проверена (серверный 409 и UI-конфликт материала проверены).

## Локальный стенд

- Только loopback: PostgreSQL `127.0.0.1:56032` (данные `D:\Tutor-pg-data`, синтетическая БД `tutor_flow_cleanup_ui` для очищенной сборки), backend `127.0.0.1:3108`, preview `127.0.0.1:5183`.
- Вход: **http://127.0.0.1:5183/login**. Синтетический преподаватель `cleanup.teacher@example.test`; пароль находится только в `D:\Tutor\.tmp-stand\cleanup-teacher.pass` и в чат не выводится. Прежний синтетический стенд не является текущим состоянием.
- Схема БД стенда: миграции `001`–`024`. Интерфейс раздаётся из актуальной сборки `dist`.
- Стенд оставлен запущенным для осмотра. Останавливать только собственные процессы стенда; данные синтетические.

## Исторические результаты

Отчёты прошлых модулей (T06–T16, ETL, backup/restore, hardening, аудит, единая приёмка и др.) остаются в `STAGE*.md`, `ACCEPTANCE_REPORT.md`, `PARITY.md` и `checks/`. Они описывают ранее выполненные проверки и не заменяют актуальный статус выше.
