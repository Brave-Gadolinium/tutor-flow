# Очистка legacy-интерфейса Tutor Flow

Дата: 2026-12-30. Ветка: `codex/docs-preservation-coauthor`.

## Результат

В веб-приложении осталась одна оболочка — серверный Tutor Flow, который развивался в `src/modules/accounts/ui`. Локальный интерфейс на Dexie, его экраны, сервисы, стили, ассеты, флаги и отдельные конфигурации сборки удалены из исходников. `/` ведёт на `/login`; старые маршруты показывают новую страницу 404, а не прежний интерфейс.

Это очистка **frontend-кода репозитория**. Данные и приложение в `D:\Tutor` не удалялись и не изменялись; production-база и реальные данные не затрагивались.

## Что изменено

- `src/app/router.tsx` содержит только публичные страницы входа/приглашения/восстановления и серверные маршруты `/app/teacher/*`, `/app/student/*`, `/app/settings`. Удалены ленивые маршруты старого кабинета, ученика, курсов и редактора на Dexie.
- Удалены `src/app/layout/AppShell`, `GameShell`, `TeacherPaperShell`, `StudentPaperShell` и их тесты, старые `src/app/composition`, `stores`, `providers`, `config/rewriteFlags.ts`; удалены каталоги `src/pages`, `src/features`, `src/entities`, прежние `src/shared/services`, `src/shared/db`, `src/shared/ui`, `src/modules/students` и `src/shared/kernel` с относящимися к ним тестами.
- Удалены старые `public/game`, `public/fonts`, шрифты, JS/PNG/аудио прежнего интерфейса. `dist` после чистой сборки содержит только `index.html` и 16 новых assets.
- В `CloudWorkspace` убрана ссылка на локальную демонстрацию T01–T05. Общий стиль `.tf-*` вынесен в `src/modules/accounts/ui/cloudDirectory.css`; добавлен минимальный глобальный reset `src/shared/design/base.css`. Сохранены только нужные новому UI `shared/design` и `shared/lib/{currency,date}`.
- Удалены прежние Playwright-конфигурации, тесты `e2e`/`e2e-rewrite`, скрипты `dev-rewrite`, `build-rewrite`, `doctor-rewrite`, `healthcheck-rewrite`, `acceptance-rewrite`, `stage9-runtime`, а также устаревшие `tsconfig.modules.json` и npm-скрипты rewrite/typecheck:modules.
- `npm run build` = `tsc -b && vite build`; `dev`, `preview`, `test`, `backend:build`, `backend:start`, `db:migrate`, `backend:bootstrap-teacher` сохранены. `vite.config.ts` больше не предусматривает переключателей старой оболочки. Добавлен `vercel.json`: явная команда сборки/`dist`, SPA-fallback на `/index.html` для прямых переходов по `/login` и `/app/...`; путь `/api/*` из rewrite исключён.
- Из `package.json`/`package-lock.json` удалены неиспользуемые frontend-зависимости: FullCalendar, dexie/dexie-react-hooks, react-hook-form и resolvers, recharts, zustand, fake-indexeddb. В новом UI остаются React, React Router, date-fns; backend использует PostgreSQL и Zod.
- Добавлена новая страница `CloudNotFound`; `ErrorBoundary` переведён на актуальные классы `.tf-*`.
- Серверный backend, миграции, ETL/backup-инструменты и их тесты не удалялись. Исторические отчёты и логи прошлых этапов остаются в `docs/rewrite`.

## Проверка после очистки

Все данные синтетические; новая чистая БД `tutor_flow_cleanup_ui`, миграции `001`–`024`. Пароль и cookie в отчёты не записывались.

| Проверка | Результат | Доказательство |
|---|---|---|
| Production-сборка `npm run build` | exit 0; `dist` — 17 файлов: только `index.html` и новые assets, без public/game/fonts; старые URL не отдают прежние файлы | `checks/cleanup-build.txt`, `checks/cleanup-shell/report.json` |
| Типы frontend `npx tsc -b` | exit 0 | `checks/cleanup-types.txt` |
| Компиляция backend `npm run backend:build` | exit 0 | `checks/cleanup-backend-build.txt` |
| Активные unit-тесты `npm test` | **7 файлов, 24/24 PASS** | `checks/cleanup-unit.txt` |
| Теория и мини-тест, Chromium | **8 шагов, 397 проверок PASS**, axe 3 без нарушений, overflow 11/11, 3 скриншота | `checks/cleanup-browser-theory-chromium.txt`, `checks/stage58/chromium/browser-report.json` |
| Теория и мини-тест, Firefox | **8 шагов, 397 проверок PASS**, axe 3 без нарушений, overflow 11/11 | `checks/cleanup-browser-theory-firefox.txt`, `checks/stage58/firefox/browser-report.json` |
| Теория и мини-тест, WebKit | **8 шагов, 397 проверок PASS**, axe 3 без нарушений, overflow 11/11 | `checks/cleanup-browser-theory-webkit.txt`, `checks/stage58/webkit/browser-report.json` |
| Банк вопросов API на чистой PostgreSQL | **823 PASS, 0 failed** | `checks/cleanup-question-bank-api.txt` |
| Банк вопросов через UI, Chromium | **16 шагов, 325 проверок PASS**, axe (6) и overflow (5) без нарушений, 14 скриншотов, ошибок консоли нет | `checks/cleanup-question-bank-browser.txt`, `checks/stage58/question-bank/report.json` |
| Новая проверка очищенной оболочки, Chromium | **32 проверки PASS**, axe 3, overflow 3, 2 скриншота, `secretsLogged=false` | `checks/cleanup-shell-smoke.txt`, `checks/cleanup-shell/report.json`, `checks/cleanup-shell/teacher-students-1440.png`, `checks/cleanup-shell/teacher-students-390.png` |
| `git diff --check` | exit 0 | проверка перед фиксацией |

Скрипт оболочки `scripts/stage59-clean-shell-smoke.mjs` проверяет перенаправление `/` → `/login`, отсутствие демо-ссылок, 404 на старых маршрутах, редирект защищённого кабинета без сессии, реальный вход синтетического преподавателя, ссылки новой навигации, отсутствие старых ассетов, отсутствие горизонтального overflow на 1440/390/320, axe и ошибки консоли.

Уменьшение числа unit-тестов с 31 файла/144 тестов до 7 файлов/24 тестов связано только с удалением тестов удалённого legacy-кода. Сохранены и проходят тесты backend (auth/security, hardening, homework streak, pagination, students API), нового UI (напоминания), дизайн-примитивов и др. Функциональная регрессия нового приложения покрыта отдельными API и браузерными сценариями выше.

## Ограничения

- Полная матрица трёх движков после очистки выполнена для теории и мини-теста. Оболочка/вход/404 и банк вопросов автоматизированы в Chromium; Firefox и WebKit для них отдельно не прогонялись. WebKit Playwright — не физический Safari.
- Проверки относятся к локальному production-preview на loopback. Реальные данные, реальная почта, нагрузочные SLA и production-мониторинг не проверялись.
- `npm run build` теперь подходит как build для Vercel и создаёт только новый интерфейс. Однако `/api` требует PostgreSQL и backend; статический хостинг Vercel без reverse proxy к API не обеспечивает вход и общие данные. Ветка `codex/docs-preservation-coauthor` и `main` опубликованы в `origin` на коммите `c89f0d1`. Vercel production deployment `Hvc6Q8K85jJHA7b8DEFYwgN3Ga6h` завершён успешно: `https://tutor-flow-omega.vercel.app` отдаёт новые `assets/index-1QZeiU7q.js` и `assets/index-D2Hs1zVX.css`, прямые `/login`, `/app/teacher`, `/app/student` возвращают HTML приложения. Старого JS больше нет. Запросы `/api/v1/auth/me` и `/api/v1/question-bank` на публичном домене возвращают 404 `text/plain` от Vercel: backend/PostgreSQL туда не развёрнуты, поэтому вход на публичном домене пока не работает. Нужно разместить backend и связать его с `/api` (env или reverse proxy) отдельным этапом.
- Production NO-GO и пользовательская приёмка не объявляются.
