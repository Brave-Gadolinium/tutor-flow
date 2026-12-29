# Локальная установка с нуля и проверка (этап 10)

> **Историческая инструкция этапа 10 для локального стенда T01–T04.** Актуальный статус и проверки — [STATE.md](STATE.md), [CHECKS, этап 14](CHECKS.md#этап-14-первый-многопользовательский-сценарий-на-postgresql). D61 (этап 14) заменил D57: PostgreSQL/API теперь подключены к серверным маршрутам `/login`,`/join`,`/app/teacher`,`/app/student` и проверены на реальной локальной БД; глобально писать «backend не подключён» или «ADR-002 предложен» уже неверно. Локальный `/students`/`/student` запускается без backend как временный стенд. Production не развёртывался.
Дата проверки: 2026-12-28. Проверялась **изолированная копия пилота** на Windows; исходный `D:\Tutor`, его `node_modules`, браузерный профиль пользователя и production не изменялись. Реальный staging **не разворачивался** — план в [STAGING.md](STAGING.md).

## Что проверено

Чистый снимок исходников пилота (без `node_modules`, `dist`, `.tsbuildinfo`, игнорируемой песочницы `design/`) распакован в отдельный каталог `D:\Tutor-install-check`. Для него создано отдельное окружение `D:\Tutor-stage10-home`: собственные `HOME`/`APPDATA`, пустые `.npmrc`, пустой npm-кэш, отдельный `PLAYWRIGHT_BROWSERS_PATH`. В PATH были только Node/npm и системные каталоги Windows; пользовательские переменные и глобально установленные пакеты не использовались. Это доказывает независимость от случайных файлов рабочей копии и настроек машины **в пределах проверенной Windows/Node/npm/Chromium комбинации**.

| Проверка в чистом окружении | Результат | Журнал |
| --- | --- | --- |
| `npm ci --registry=https://registry.npmjs.org/` | exit 0; 198 пакетов, ~29 с; lockfile не менялся | [npm-ci-final.txt](checks/stage10/npm-ci-final.txt) |
| `npm run doctor:rewrite` до сборки | exit 0; 0 FAIL, одно ожидаемое предупреждение «dist ещё не собран» | [clean-doctor-before-build.txt](checks/stage10/clean-doctor-before-build.txt) |
| `npm run build:rewrite` | exit 0; `tsc -b` без ошибок, Vite production-сборка, `dist/build-info.json`, `dist/SHA256SUMS.txt` (65 файлов) | [clean-build-rewrite.txt](checks/stage10/clean-build-rewrite.txt) |
| `npm run doctor:rewrite` после сборки | exit 0; 0 FAIL, 0 WARN; версия, lock hash и все 65 файлов совпадают | [clean-doctor-final.txt](checks/stage10/clean-doctor-final.txt) |
| `npm run preview:rewrite` + `npm run healthcheck:rewrite` | exit 0; HTTP 200, новая оболочка, создание синтетического ученика, reload, Dexie v4 / native IndexedDB v40, 19 хранилищ, один профиль, нет ошибок консоли | [clean-healthcheck.txt](checks/stage10/clean-healthcheck.txt) |
| `npm run typecheck:modules` | exit 0 | [clean-typecheck-modules-final.txt](checks/stage10/clean-typecheck-modules-final.txt) |
| `npm test -- --reporter=dot` | exit 0; **25 файлов, 120/120** тестов | [clean-unit-final.txt](checks/stage10/clean-unit-final.txt) |
| `npm run test:e2e:rewrite` | exit 0; Chromium **15/15**, ~23 с | [clean-e2e-final.txt](checks/stage10/clean-e2e-final.txt) |
| `npm run backend:build` | exit 0; `pg`/`@types/pg` установлены из lockfile | [clean-backend-build-final.txt](checks/stage10/clean-backend-build-final.txt) |
| `npm run build` (старый набор флагов по умолчанию) | exit 0; сборка без новых флагов, отдельно проверялась ранее | [clean-build.txt](checks/stage10/clean-build.txt) |

Playwright: версия **1.66.1**. Chromium установлен отдельно в изолированный каталог; `npm ci` сам браузер не ставит. В финальном логе [playwright-version.txt](checks/stage10/playwright-version.txt) — вывод `npx playwright --version`. Предыдущий ошибочный файл с версией npm заменён.

## Требования и установка

Проверенная комбинация: **Windows, Node `26.14.0`, npm `11.21.3`, Chromium Playwright 1.66.1**. Версии зафиксированы в `.node-version`, `engines` (`node: 26.x`, `npm: 11.x`) и `packageManager` (`npm@11.21.3`); это ограничение проверенного окружения, а не заявление о совместимости с другими версиями. Linux/macOS не проверялись. Lockfile — `package-lock.json`, `lockfileVersion: 3`; `npm ci` обязателен.

PowerShell из корня копии пилота:

```powershell
node --version
npm --version
npm ci
npx playwright install chromium
npm run doctor:rewrite
npm run test:e2e:rewrite
npm run dev:rewrite
```

После `npm ci` npm 11 может показать информационное `install-scripts` про `esbuild` (а также `fsevents` в lock для не-Windows); это не ошибка: в чистом окружении `vite`/`vitest`/сборка работали. Не используйте `npm install` вместо `npm ci` для воспроизводимой установки: он может изменить lockfile. Новых зависимостей этап 10 не добавлял.

На Linux для системных библиотек Chromium может понадобиться `npx playwright install --with-deps chromium`; эта команда здесь не проверялась. В ограниченной сети нужен доступ к npm registry и Playwright CDN. Для полностью офлайн-повторения нужны зеркала/кэш пакетов и браузера; они не настраивались.

## Флаги и команды новой версии

- `VITE_REWRITE_STUDENT_FORM=1` — новый диалог ученика F01; без флага остаётся старый `StudentFormModal`.
- `VITE_REWRITE_SHELL=1` — новая адаптивная оболочка преподавателя T04; без флага остаётся старая. Демо-переключатель ролей — не авторизация, а `GameShell`/старые страницы не мигрированы.
- `npm run dev:rewrite` — Vite dev на `http://127.0.0.1:5181` (flags выставляются скриптом).
- `npm run build:rewrite` — `tsc -b` + `vite build` с включёнными флагами, затем `dist/build-info.json` и `dist/SHA256SUMS.txt`; при ошибке любого шага exit ≠ 0. Обычный `npm run build` собирает **старый режим по умолчанию** без флагов.
- `npm run preview:rewrite` — статический просмотр собранного `dist/` на `http://127.0.0.1:5182` с SPA fallback Vite; это не production-сервер и не staging.
- `npm run healthcheck:rewrite` — открывает `/students` в новом headless Chromium-профиле и проверяет новый маршрут и IndexedDB. Адрес по умолчанию `http://127.0.0.1:5182`; другой можно передать `REWRITE_URL` или `--url`. Проверка создаёт «Проверка Установки Синтетическая» **только в своём временном браузерном профиле**.
- `npm run doctor:rewrite` — диагностика без печати секретов: версии Node/npm, lockfile, наличие и версии прямых зависимостей, Chromium, метаданные `dist`, SHA-256 файлов сборки, занятость портов 5181/5182. `[FAIL]` даёт exit 1; занятые порты/изменённый lock после сборки — предупреждения.

`.env.example` содержит только публичные флаги Vite и закомментированные имена backend-переменных с placeholder. Реальные `.env*` игнорируются Git; секреты в документацию, логи и репозиторий не записывать. Пилоту для запуска `.env` не нужен.

## Миграции и запуск

1. **Dexie/IndexedDB** — единственное хранилище, которое реально использует пилот. Миграции v1→v4 встроены в приложение и выполняются при открытии существующей браузерной БД; новых миграций этап 10 не добавлял. Для проверки с нуля достаточно открыть приложение — оно создаст `tutor-flow-db` (Dexie v4, 19 хранилищ). Уже существующие данные рабочего браузера не удалялись. Репетиция обновления, резервных копий и восстановления — [MIGRATION.md](MIGRATION.md), команды `npm test` и `npm run test:e2e:rewrite`.
2. **PostgreSQL/backend** — не подключён к новому UI и не нужен для описанного локального запуска. `npm run backend:build` компилирует исходники, но `npm run backend:start`/`npm run db:migrate` требуют PostgreSQL и согласованного решения T15 (ADR-002 предложен, не принят; R02/R03/R08/R10/R12 открыты). Они **не запускались**; applicability SQL-миграций backend к локальным данным ограничена архитектурой. Не считать компиляцию backend проверкой HTTP/БД/сессий.
3. **Старый общий E2E** `npm run test:e2e` против приложения по умолчанию не является проверкой нового пилота; исходные падения B03 задокументированы и не исправлялись. Новый набор — `npm run test:e2e:rewrite`.

## Диагностика типовых проблем

| Симптом | Причина и действие |
| --- | --- |
| `doctor:rewrite`: «не установлен пакет pg / @types/pg / tsx» | `node_modules` — junction на неполный старый `D:\Tutor\node_modules` (наблюдалось в рабочей копии пилота). Это корректно обнаруженный дрейф окружения, а не ошибка приложения. Выполните `npm ci` в отдельном каталоге/копии; не считайте сборку по junction воспроизводимой |
| `npm run build` собрал старый интерфейс | Он не включает флаги. Используйте `npm run build:rewrite`, затем `npm run preview:rewrite` |
| `doctor`: `dist ... не содержит build-info.json`/`SHA256SUMS.txt` | Сборка старая или скопирована не полностью; пересоберите `npm run build:rewrite` |
| `doctor`: lock hash изменился | После сборки менялся `package-lock.json`; восстановите lock и пересоберите |
| Порт 5181/5182 занят | Остановите прежний процесс пилота; doctor покажет WARN. Не запускайте второй сервер на тот же порт — включён `strictPort` |
| Chromium не найден | `npx playwright install chromium`; при нестандартном кэше задайте `PLAYWRIGHT_BROWSERS_PATH`, как в изолированном окружении |
| E2E запускается, но webServer не готов | В урезанном контейнере/окружении нужны системные пути Windows (`SystemRoot`, `System32` в PATH) и корректный `SystemDrive`; в обычном Windows это уже есть |
| `npm ci` предупреждает про `esbuild` postinstall | Информационное предупреждение npm 11; проверьте `npm run doctor:rewrite` и `npm run build:rewrite` |
| `healthcheck` вернул HTTP не 200 | Проверьте, что запущен `preview:rewrite` на 5182 и передан правильный `REWRITE_URL`; посмотрите `doctor` |

## Границы

Подтверждено только для локального Windows-окружения и Chromium; реальный хостинг, HTTPS/домен, внешние интеграции, PostgreSQL, почта, фоновые задания и мониторинг не развёртывались. Готовность к production не заявляется. Скрипты диагностики и сборки не являются deployment-инструментом и ничего не публикуют.
