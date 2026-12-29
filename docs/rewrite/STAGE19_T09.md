# Этап 19 — T09: настройки, напоминания, ошибки и 404

Дата: 2026-12-28. Реализован личный серверный слой настроек и уведомления открытой вкладки. Миграция `011_user_settings.sql`.

## Сервер

- Таблица `user_settings`: `user_id` PK/FK на пользователя, `reminder_minutes` 1–60, `reminder_mode` (`banner-and-browser|banner|browser`), `time_format` (`24h|12h`), `updated_at`.
- `backend/src/api/settings.ts`: `GET /api/v1/me/settings` → значения пользователя или defaults с `persisted:false`; `PUT` — строгая валидация и UPSERT только для `user.id` из сессии. `userId` в теле запрещён; аноним 401; чужие/per-id маршруты не существуют; POST → 405. Ошибка валидации не изменяет настройки.
- Подключено в `server.ts`; tsc/backend build exit 0.

## Клиент и интерфейс

- `CloudSettings.tsx`/`cloudSettings.css`: `/app/settings` для teacher/student, серверные значения, валидация минут 1–60 целым, выбор режима/формата, сохранение, отмена, статус разрешения браузера и повторный запрос. При обрыве связи форма сохраняет введённое и показывает «Сохранение не подтверждено», не выдавая успех.
- `cloudReminder.ts` + `CloudReminderCenter` в оболочке: открытая вкладка периодически и при `visibilitychange` запрашивает ближайшие занятия, показывает баннер role=status с временем/участниками и/или создаёт браузерное Notification при granted. Ключ экземпляра стабилен (UUID или virtual series + дата), повторный тик и повторное событие не дублируют уведомление. Отказ permission показывает fallback и не даёт ложного разрешения. Закрытая вкладка/фон не обещаются.
- `src/app/ErrorBoundary.tsx`, `NotFoundPage.tsx`, маршруты `/app/settings` с `errorElement`: неизвестный серверный/произвольный URL даёт брендированную 404 с возвратом; ошибка рендера — понятный экран с «Повторить»; существующие локальные маршруты пилота не перехвачены.
- Исправлен дефект, найденный axe: страницы настроек сначала оборачивались в CloudShell повторно, что давало вложенный `<main>` и дубли навигации. Теперь CloudGate — единственная оболочка.

## Проверка

- `/api/v1/me/settings` на реальной PostgreSQL: **49 утверждений PASS** ([лог](checks/stage19-api-e2e.txt), [снимок](checks/stage19-settings-snapshot.json)): defaults, PUT/GET, persisted, изоляция A/B/ученика, 9 неверных тел и invalid JSON без изменений, аноним/403/404.
- Chromium: **6 passes, 46 checks, 4 axe-аудита, 2 скриншота**, `secretsLogged=false` ([лог](checks/stage19-browser-e2e.txt), [отчёт](checks/stage19/browser-report.json)). Настройки 15/banner/12h→20/banner-and-browser/24h, потеря ответа PUT и повтор без ложного успеха, denied Permission fallback, granted Notification ровно один раз с участниками, visibilitychange без дубля, reload, клавиатура, 1440/768/390/320 overflow 0/axe 0, 404, отсутствие неожиданных ошибок консоли.
- После остановки и повторного запуска backend: GET подтвердил значения A (20/banner-and-browser/24h) и B (25/browser/24h) — [лог](checks/stage19-restart.txt). Секреты не записывались в отчёт.
- Финальные проверки: `npm test` — **29 файлов, 138/138**; `tsc -b`, `typecheck:modules`, `backend:build`, `build:rewrite` — exit 0 (73 файла); doctor — 0 ошибок/0 WARN. Логи `docs/rewrite/checks/stage19-{unit,tsc-b,typecheck-modules,backend-build,ui-build,doctor}.txt`.

## Границы

Настройки — персональные серверные предпочтения, но браузерное разрешение действует только на это устройство/браузер и не является защитой данных. Уведомления доставляются только открытой вкладкой; серверный push/email и фоновый планировщик не входят в T09. Реализация T10+ ещё впереди.
