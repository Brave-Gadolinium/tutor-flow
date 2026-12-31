# Tutor Flow

Единый веб-интерфейс Tutor Flow: преподаватель и ученик работают с общими данными через сервер и PostgreSQL. В приложении осталась только актуальная серверная оболочка «Тёплая бумага»: теория и мини-тесты, личный банк вопросов, ученики и приглашения, расписание, оплаты, курсы, домашние задания, награды, боссы и магазин, настройки и безопасность аккаунта.

Прежний локальный интерфейс на Dexie, его маршруты, ассеты и переключатели сборки удалены. Исторические отчёты в `docs/rewrite` описывают прошлые этапы и не являются инструкцией по запуску старой версии.

**Статус:** рабочая ветка `codex/docs-preservation-coauthor`. Функциональность проверена на синтетических данных; это не акт пользовательской приёмки, production NO-GO. Реальные данные, реальная почта и production-развёртывание не использовались. Подробности и ограничения — в [STATE.md](docs/rewrite/STATE.md) и [CLEANUP_LEGACY_UI.md](docs/rewrite/CLEANUP_LEGACY_UI.md).

## Запуск локально

Нужны Node.js и npm версий из `package.json`, PostgreSQL и заполненный `.env` или переменные окружения. Пароли и одноразовые ссылки не коммитьте.

```bash
cd /d/Tutor-rewrite-pilot
npm install
export DATABASE_URL='postgres://postgres@127.0.0.1:56032/tutor_flow_local'
npm run db:migrate

# Один раз для изолированной синтетической БД. Значения задайте сами.
BOOTSTRAP_TEACHER_EMAIL='teacher@example.test' \
BOOTSTRAP_TEACHER_PASSWORD='12345' \
npm run backend:bootstrap-teacher

PORT=3001 npm run backend:start          # отдельный терминал
npm run build
VITE_API_PROXY_TARGET='http://127.0.0.1:3001' npm run preview -- --host 127.0.0.1 --port 5183 --strictPort
npm run typecheck
npm run bundle:check
npm run smoke:api
```

Откройте <http://127.0.0.1:5183/login>. Корень `/` перенаправляет на вход, старые адреса вида `/students`, `/calendar`, `/student` возвращают страницу 404. Преподаватель создаёт ученика и выдаёт одноразовое приглашение; ученик открывает ссылку `/join?token=…` в отдельном приватном окне и задаёт пароль.

Для разработки используйте `npm run dev`; Vite проксирует `/api` на `VITE_API_PROXY_TARGET` (по умолчанию `http://127.0.0.1:3001`). Переменные `VITE_REWRITE_*` больше не нужны.

## Проверка

```bash
npm test                 # активные unit-тесты: 7 файлов, 24 теста
npm run backend:build    # компиляция backend
npm run build            # tsc -b и production-сборка нового интерфейса в dist/
npm run typecheck        # проверка frontend и backend
npm run bundle:check     # контроль размера production-бандла
npm run smoke:api        # smoke-проверка API
```

Браузерные сценарии — отдельные Node-скрипты Playwright против собранного приложения и поднятого API на синтетической БД. Для проверки оболочки после очистки: `scripts/stage59-clean-shell-smoke.mjs`; теория и мини-тест: `scripts/stage55-browser-e2e.mjs` (Chromium, Firefox, WebKit); банк вопросов: `scripts/stage58-question-bank-browser-e2e.mjs` (Chromium). Параметры запуска и результаты — в [CLEANUP_LEGACY_UI.md](docs/rewrite/CLEANUP_LEGACY_UI.md).

## Сборка и Vercel

`npm run build` теперь всегда собирает только новый интерфейс. Флаги `VITE_REWRITE_SHELL` и `VITE_REWRITE_STUDENT_FORM`, скрипты `build:rewrite`/`dev:rewrite`, старые ассеты и Playwright-конфигурации удалены.

В `vercel.json` зафиксированы `framework: vite`, команда `npm run build`, каталог `dist` и SPA-rewrite всех страниц (кроме `/api/*`) на `/index.html`, поэтому прямой переход и обновление `/login` или `/app/...` не дают 404. Vercel может собрать статический frontend, но одного статического хостинга недостаточно для входа и работы с данными: приложению нужен доступный по тому же адресу `/api` сервер Tutor Flow с PostgreSQL.

Production-домен **https://tutor-flow-omega.vercel.app** опубликован из `main` коммита `c89f0d1`: он отдаёт новую оболочку и assets, старый интерфейс исчез. Backend на Vercel не размещён: запросы `/api/*` на этом домене возвращают 404, поэтому публичный вход и работа с данными пока недоступны до подключения API и PostgreSQL. Локальный стенд с backend продолжает работать отдельно.

## Документация

- [STATE.md](docs/rewrite/STATE.md) — актуальное состояние и ограничения.
- [CLEANUP_LEGACY_UI.md](docs/rewrite/CLEANUP_LEGACY_UI.md) — что удалено, что осталось, результаты проверок.
- [STAGE55_THEORY_API.md](docs/rewrite/STAGE55_THEORY_API.md), [STAGE57_QUESTION_BANK_API.md](docs/rewrite/STAGE57_QUESTION_BANK_API.md), [STAGE58_QUESTION_BANK_UI.md](docs/rewrite/STAGE58_QUESTION_BANK_UI.md) — контракты теории и банка вопросов.
- [ACCEPTANCE_REPORT.md](docs/rewrite/ACCEPTANCE_REPORT.md), [PARITY.md](docs/rewrite/PARITY.md) и остальные `STAGE*.md` — история серверных модулей и приёмки; не текущий статус.
- [Production release acceptance](docs/production/15-release-acceptance.md) — чеклист выпуска.
- [Backup and recovery](docs/production/14-backup-recovery.md) — резервное копирование и восстановление.
