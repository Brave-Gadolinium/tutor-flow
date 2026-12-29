# Карта существующей системы

Аудит 2026-12-28, `D:\Tutor`, ветка `main`, исходный commit `8961c67`.
Это карта обнаруженной реализации, а не утверждённое ТЗ новой версии. Статус запуска и исходные дефекты находятся в [CHECKS.md](CHECKS.md), решения - в [DECISIONS.md](DECISIONS.md).

## Границы и источники

- Изучены `src/`, `backend/src/`, конфигурация, тесты, маршруты, модели, публичные ресурсы; применена адресная навигация Serena по символам и ссылкам.
- [README](../../README.md) устарел относительно backend и E2E. [Продуктовый контракт](../product/student-learning-game.md) и [production scope](../production/01-scope.md) отражают намерения, которые не во всём реализованы.
- Отдельное рабочее дерево `D:\Tutor-production-10`, ветка `feat/production-10-baseline`, существует, но его код не включён в этот аудит и не объединялся с `main`.
- Рабочее дерево до проверок было чистым. Игнорируемые пользовательские материалы, реальные browser-профили и содержимое production-БД не инвентаризировались.

## Стек и команды

Источник объявленных диапазонов - [package.json](../../package.json), точных версий - [package-lock.json](../../package-lock.json). Полный снимок объявленных/закреплённых/установленных версий - [dependencies.txt](checks/dependencies.txt).

| Слой | Закреплённые версии и назначение |
| --- | --- |
| Среда аудита | Windows/PowerShell, Node 26.14.0, npm 11.21.3; это локальная среда, не заявленный production runtime |
| UI | React/ReactDOM 19.2.4, TypeScript 6.0.2, Vite 8.4.6, plugin-react 6.0.1 |
| Состояние/формы | Zustand 5.0.12, react-hook-form 7.72.0, resolvers 5.2.2, Zod 4.6.7 |
| Данные/маршруты | Dexie 4.3.0, dexie-react-hooks 4.2.0, React Router 7.18.8 |
| Расписание/аналитика | FullCalendar 6.1.20 (core/daygrid/timegrid/interaction/react), date-fns 4.1.0, Recharts 3.8.1 |
| Backend | Node HTTP, `pg` 8.23.1, `tsx` 4.23.16; оба отсутствуют в текущем node_modules; версия PostgreSQL не установлена по проекту |
| Проверки | Vitest 4.1.12, jsdom 29.0.1, fake-indexeddb 6.2.9, Playwright 1.66.1, axe 4.14.1; Testing Library react 16.3.3, jest-dom 6.9.1, user-event 14.6.15 |

| Команда | Назначение и эффект |
| --- | --- |
| `npm run dev -- --host 127.0.0.1` | Локальный Vite frontend; bootstrap пишет в IndexedDB открывшего его браузера |
| `npm run preview -- --host 127.0.0.1` | Просмотр ранее собранного `dist`; свежая сборка сейчас не получена |
| `npm test` / `npm run test:watch` | Vitest, только `src/**/*.test.{ts,tsx}`, jsdom и fake IndexedDB; watch не использован |
| `npm run build` | `tsc -b && vite build`; может обновлять buildinfo и сгенерированный Vite config, затем `dist` |
| `npm run backend:build` | Компиляция backend в `backend/dist`, без запуска сервера/SQL |
| `npm run test:e2e` | Chrome headless, один worker, отдельный context на тест; поднимает локальный Vite; `E2E_BASE_URL` может переопределить адрес |
| `npm run backend:start` | Запуск HTTP API, использует `DATABASE_URL`, `PORT`, `CORS_ORIGINS`, `NODE_ENV`; не запускался |
| `npm run db:migrate` | Применяет SQL к настроенной PostgreSQL; меняет БД; не запускался |

Отдельных lint/typecheck scripts и конфигурации ESLint не обнаружено. Typecheck frontend входит в build. Установка/обновление зависимостей в аудите не выполнялась.

## Структура и точки входа

- [index.html](../../index.html) -> [src/main.tsx](../../src/main.tsx) -> [router.tsx](../../src/app/router.tsx): React StrictMode, lazy pages, Suspense, BrowserRouter.
- `src/app/`: shell, маршруты, Zustand UI state, напоминания. `src/entities/`: модели учеников, уроков, оплат, настроек, аналитики и обучения.
- `src/features/`: формы и модальные бизнес-операции. `src/pages/`: экраны. `src/shared/services/`: локальная доменная логика. `src/shared/db/`: Dexie, миграции, bootstrap и showcase.
- `src/shared/ui/`: общие компоненты, две CSS-системы и game UI. `foundation.tsx` имеет тесты, но production-импортов этого файла в `src` не обнаружено.
- `backend/src/server.ts`: отдельный HTTP entrypoint. `backend/src/auth`, `api`, `db`: auth, минимальный students API и SQL.
- `src/test/`: 14 test files; `e2e/`: 8 spec files / 16 тестов. `public/game/`, `public/fonts/`: изображения и локальные Manrope TTF. `docs/product`, `docs/production`, `docs/superpowers/plans`, `docs/audit/ui-ux`: существующие документы, не доказательство текущей работоспособности.
- `dist`, `backend/dist`, `test-results`, `node_modules`: производные файлы. `design`, `.dsh-vision-toolkit`, `.serena` игнорируются Git. CI/Docker/Compose definitions в отслеживаемых файлах этой ветки не найдены.

## Роли и экраны

Frontend: `teacher` и `student` - локальный демо-режим [uiStore](../../src/app/stores/uiStore.ts), не учётные записи и не защита данных. Backend: `teacher/student/admin` из [authorization.ts](../../backend/src/auth/authorization.ts); связанность frontend и этих аккаунтов не реализована.

Все маршруты ниже объявлены в [router.tsx](../../src/app/router.tsx). Student mode перенаправляет преподавательские маршруты на `/student`, кроме `/settings`; это UI-ограничение [AppShell](../../src/app/layout/AppShell.tsx), не серверная авторизация.

| Маршрут | Экран / основной пользователь |
| --- | --- |
| `/` | DashboardPage, преподаватель |
| `/calendar` | CalendarPage, преподаватель |
| `/students`, `/students/:studentId` | StudentsPage, StudentDetailPage, преподаватель |
| `/analytics`, `/settings` | AnalyticsPage; SettingsPage доступен и в student demo |
| `/lessons` | LessonsPage, оба режима; ученик получает фильтрацию по выбранному профилю |
| `/teacher/courses`, `/teacher/courses/:courseId` | TeacherCoursesPage, CourseEditorPage |
| `/teacher/students/:studentId/learning` | TeacherStudentLearningPage |
| `/student` | StudentHomePage |
| `/student/course/:courseId` | CourseMapPage |
| `/student/course/:courseId/lesson?node=...` | LessonActivityPage |
| `/student/course/:courseId/boss?node=...` | BossPrepPage |
| `/student/homework` | HomeworkPage |
| `/student/achievements` | Фактически CharacterPage, включая достижения/магазин/инвентарь |
| `*`, route error | NotFoundPage |

Отдельный [AchievementsPage.tsx](../../src/pages/student/AchievementsPage.tsx) существует, но не подключён к маршрутам. Отсутствие ссылки в меню не исключает функцию: например, `/lessons` и учебная карточка преподавателя учтены по маршрутам и вызовам.

## Функциональный реестр

`L` = IndexedDB текущего origin, `P` = PostgreSQL backend. Указанные тесты существуют; их фактические результаты и пределы покрытия см. CHECKS. «Нет отдельного» не означает отсутствие косвенной проверки.

| ID / функция | Роль и вход | Реализация / данные | Интеграции / имеющиеся проверки |
| --- | --- | --- | --- |
| F01 Ученики: создать, редактировать, активность, поиск, карточка | Teacher; `/students`, `/students/:studentId`, глобальная форма | [StudentFormModal](../../src/features/students/StudentFormModal.tsx), [StudentsPage](../../src/pages/students/StudentsPage.tsx), [StudentDetailPage](../../src/pages/student-details/StudentDetailPage.tsx); L `students`, `studentProfiles`: имя, контакты, заметки, ставка, активность | React Hook Form/Zod; отдельного CRUD-теста нет; ручной осмотр формы без сохранения |
| F02 Разовые и регулярные групповые занятия | Teacher; форма из dashboard/calendar/student | [LessonFormModal](../../src/features/lessons/LessonFormModal.tsx), [scheduleService](../../src/shared/services/scheduleService.ts): saveOneOffLesson/saveRecurringLesson; L `recurringLessons`, `lessonOverrides`, участники, даты, длительность | date-fns; [scheduleService.test](../../src/test/scheduleService.test.ts) |
| F03 Календарь, фильтры, перенос и изменение длительности | Teacher; `/calendar` | [CalendarPage](../../src/pages/calendar/CalendarPage.tsx): handleDrop/handleResize, occurrence override; L расписание + ученики | FullCalendar month/week/day; schedule unit; E2E accessibility/responsive заблокированы helper |
| F04 Карточка урока: статус, цена, оплата, привязка узла, удаление | Teacher; click occurrence | [LessonOccurrenceModal](../../src/features/lessons/LessonOccurrenceModal.tsx), scheduleService.saveOccurrenceOverride/deleteLesson; L overrides/series/charges/payments | [paymentSync.test](../../src/test/paymentSync.test.ts), schedule tests; каскад удаления отдельно не покрыт |
| F05 Рубли, долг, история оплат, погашение всего долга | Teacher; student detail, lesson, dashboard | [billingService](../../src/shared/services/billingService.ts): calculateLessonPrice, reconcileLessonPayments, closeStudentDebt; L `payments` и participantCharges | Платёжного провайдера нет; [billingService.test](../../src/test/billingService.test.ts), paymentSync |
| F06 Учёт внесения в самозанятость | Teacher; баннер и checkbox урока | [selfEmploymentService](../../src/shared/services/selfEmploymentService.ts), LessonOccurrenceModal; L `isRegisteredInSelfEmployment` | Только ручная отметка, без налогового API; [selfEmploymentService.test](../../src/test/selfEmploymentService.test.ts) |
| F07 Дневная сводка, ближайшая неделя и быстрые действия | Teacher; `/` | [DashboardPage](../../src/pages/dashboard/DashboardPage.tsx); L расписание, ученики, долги/оплаты | billing/schedule unit; ручное открытие, E2E teacher не дошёл до проверок |
| F08 Доходы и отчёты на экране | Teacher; `/analytics` | [AnalyticsPage](../../src/pages/analytics/AnalyticsPage.tsx), [analyticsService](../../src/shared/services/analyticsService.ts); L payments, students; период, ученики, группировка day/week/month, итоги и top student | Recharts; [analyticsService.test](../../src/test/analyticsService.test.ts); performance E2E заблокирован helper |
| F09 Настройки времени и напоминания | Teacher; `/settings`, AppShell | [SettingsPage](../../src/pages/settings/SettingsPage.tsx), [ReminderProvider](../../src/app/providers/ReminderProvider.tsx), [reminderService](../../src/shared/services/reminderService.ts); L settings, память shownKeys | Notification API и баннеры, tick 60 секунд при mounted provider; [reminderService.test](../../src/test/reminderService.test.ts); разрешения браузера не менялись |
| F10 Полный JSON backup/restore | Локальный пользователь; `/settings` | [backupService](../../src/shared/services/backupService.ts): exportJson/importJson; все 19 L tables, вложения включены как data URL | File/Blob/download; импорт заменяет таблицы, UI спрашивает confirm; [learningBackup.test](../../src/test/learningBackup.test.ts); реальная БД пользователя не импортировалась |
| F11 Курсы: создать/изменить/удалить, узлы, prerequisites и награды | Teacher; `/teacher/courses[/id]` | [CourseEditorPage](../../src/pages/teacher-learning/CourseEditorPage.tsx), [courseService](../../src/shared/services/courseService.ts); L courses/courseNodes, rewardConfig/bossConfig | Zod/проверка графа; [learningServices.test](../../src/test/learningServices.test.ts); отдельного UI CRUD E2E нет |
| F12 Назначение курса, доступность узлов и прогресс | Teacher assigns; student map | [progressionService](../../src/shared/services/progressionService.ts): assignCourse, validateCourseGraph, computeNodeStatuses, completeNodeForStudent; L profile/currentCourse/currentNode, studentNodeProgress | DAG prerequisites + requiredLevel; learningServices; [studentView.test](../../src/test/studentView.test.ts) |
| F13 Профиль ученика, следующий урок, серия, XP/уровень | Student; `/student` | [StudentHomePage](../../src/pages/student/StudentHomePage.tsx), [learningService](../../src/shared/services/learningService.ts), [useGameStudent](../../src/shared/ui/useGameStudent.ts); L профиль/уроки/ДЗ, выбранный demoStudentId | [gameLogicEdgeCases.test](../../src/test/gameLogicEdgeCases.test.ts), studentView; [student-flow E2E](../../e2e/student-flow.spec.ts) |
| F14 Карта курса и страница материала | Student; `/student/course/:id[/lesson]` | [CourseMapPage](../../src/pages/student/CourseMapPage.tsx), [LessonActivityPage](../../src/pages/student/LessonActivityPage.tsx); L nodes/progress; описание и ссылки на ДЗ/уроки | Игровые PNG; student-flow E2E; полноценного проигрывателя/редактора учебного контента нет в этой странице |
| F15 ДЗ: назначить, проверить, вернуть, комментарии и ревизии | Teacher; блок обучения урока, учебная карточка | [LessonRewardPanel](../../src/features/learning/LessonRewardPanel.tsx), [HomeworkReviewModal](../../src/features/learning/HomeworkReviewModal.tsx), [homeworkService](../../src/shared/services/homeworkService.ts); L homeworkAssignments/homeworkSubmissions | learningServices lifecycle, reward idempotency; teacher-flow E2E заблокирован helper |
| F16 Сдача ДЗ: текст, ссылка, файлы, история | Student; `/student/homework`, HomeworkCard | [HomeworkPage](../../src/pages/student/HomeworkPage.tsx), [HomeworkCard](../../src/features/learning/HomeworkCard.tsx), homeworkService.submitHomework; L текст/URL/attachments + revisions | До 3 файлов, до 5 MiB каждый; FileReader/data URL/download, без object storage; learningServices attachment + student-flow E2E |
| F17 Посещаемость и награда за урок | Teacher; LessonRewardPanel, итоги урока | [attendanceService](../../src/shared/services/attendanceService.ts); L lessonAttendances, completed lesson, текущий курс, rewardTransactions | Только completed + present; не босс; learningServices и edge cases |
| F18 Журнал монет/XP, идемпотентность, сторно, ручная корректировка | Teacher; `/teacher/students/:id/learning`; student читает баланс | [rewardService](../../src/shared/services/rewardService.ts), [TeacherStudentLearningPage](../../src/pages/teacher-learning/TeacherStudentLearningPage.tsx); L rewardTransactions/studentProfiles/levelUpEvents | Без платёжной интеграции; причина обязательна для корректировок, баланс не ниже 0; learningServices/gameLogicEdgeCases |
| F19 Боссы: ручной результат и встроенный quiz | Teacher BossResultModal; student BossPrepPage | [BossResultModal](../../src/features/learning/BossResultModal.tsx), [BossPrepPage](../../src/pages/student/BossPrepPage.tsx), [bossService](../../src/shared/services/bossService.ts); L attempts/progress/rewards | Лимит попыток, prerequisites, passed/failed/bonus; learningServices + [boss-flow E2E](../../e2e/boss-flow.spec.ts); бизнес-конфликт Q4 ниже |
| F20 Достижения и серии | Оба режима; профиль/CharacterPage/учебная карточка | [achievementService](../../src/shared/services/achievementService.ts), [learningCatalog](../../src/shared/services/learningCatalog.ts), [streak](../../src/shared/lib/streak.ts); L achievements/studentAchievements, attendance/homework/rewards | Каталог в коде; learningServices, gameLogicEdgeCases; E2E heading/axe |
| F21 Магазин, покупка и экипировка косметики | Student; `/student/achievements` | [CharacterPage](../../src/pages/student/CharacterPage.tsx), [characterService](../../src/shared/services/characterService.ts): purchase/equip/unequip; L characterItems/studentInventoryItems/ledger | Только игровые монеты; транзакция, баланс, уникальная покупка, слот экипировки; learningServices + student-flow E2E |
| F22 Дневной список уроков и окно итогов | Teacher/student; `/lessons` | [LessonsPage](../../src/pages/lessons/LessonsPage.tsx), [LessonCompletionModal](../../src/pages/lessons/LessonCompletionModal.tsx); L lesson status/attendance/homework/rewards | Teacher завершает урок, отмечает present, выбирает lesson/HW tier; student видит своё; [teacher-flow](../../e2e/teacher-flow.spec.ts), частично заблокирован helper |
| F23 Переключение роли/профиля и оболочки | Локальный пользователь; `/settings`, все routes | [uiStore](../../src/app/stores/uiStore.ts), [shellModel](../../src/app/layout/shellModel.ts), [AppShell](../../src/app/layout/AppShell.tsx), [GameShell](../../src/app/layout/GameShell.tsx); localStorage + transient Zustand | [shellModel.test](../../src/test/shellModel.test.ts), [student-style E2E](../../e2e/student-style.spec.ts); не ACL |
| F24 Bootstrap, миграции и демоданные | Автоматически при mount; кнопка demo-course | [appDb](../../src/shared/db/appDb.ts), [bootstrap](../../src/shared/db/bootstrap.ts), [showcaseSeed](../../src/shared/db/showcaseSeed.ts), courseService.seedDemoCourse; все L tables | Автобэкфилл оплат/самозанятости/профилей/каталогов, showcase при пустых students и courses; learningBackup, learningServices, E2E seed |
| F25 HTTP service, health, CORS и JSON | Оператор/API client; server entrypoint | [server.ts](../../backend/src/server.ts), [json.ts](../../backend/src/http/json.ts), [config.ts](../../backend/src/config.ts); P для ready/auth/data | Node HTTP, pg, body limit 1 MiB, request ID; HTTP интеграционных тестов не найдено, backend не запускался |
| F26 Регистрация, login/logout/refresh, email/reset | Backend teacher/student; admin role в модели | [auth/api.ts](../../backend/src/auth/api.ts), cookies/session/password/rateLimit; P users/sessions/email_confirmation_tokens/password_reset_tokens | Email-провайдер отсутствует; [authSecurity.test](../../src/test/authSecurity.test.ts) проверяет примитивы/role/ownership, не endpoints и не БД |
| F27 Students API | Backend teacher/admin; `/api/v1/students[/id]` | [api/students.ts](../../backend/src/api/students.ts); P student_profiles, teacher ownership; list/detail/create | Zod, limit/offset; [pagination.test](../../src/test/pagination.test.ts), authSecurity ownership; frontend не вызывает |
| F28 SQL foundation и журнал миграций | Оператор; `db:migrate` | [migrate.ts](../../backend/src/db/migrate.ts), [001_initial.sql](../../backend/src/db/migrations/001_initial.sql), [002_auth_tokens.sql](../../backend/src/db/migrations/002_auth_tokens.sql) | PostgreSQL, расширение pgcrypto, schema_migrations; применение/restore/concurrency не проверены |
| F29 UI-компоненты и статические ресурсы | Все роли | [components.tsx](../../src/shared/ui/components.tsx), [foundation.tsx](../../src/shared/ui/foundation.tsx), styles.css/game.css, public/game и public/fonts | Google Fonts CSS import; [uiFoundation.test](../../src/test/uiFoundation.test.tsx); axe/E2E частично |
| F30 Ошибки маршрутов и состояния загрузки | Все роли; неизвестный URL/ошибка route | [NotFoundPage](../../src/pages/not-found/NotFoundPage.tsx), router Suspense/errorElement, локальные catch в формах | [navigation E2E](../../e2e/navigation.spec.ts); обработка всех runtime/storage ошибок не доказана |

Дополнительно найдены экспортируемые `duplicateRecurringToOneOff` (scheduleService), `markNodeInProgress` (progressionService), `deleteHomework` (homeworkService). Вызовов вне определения в текущем `src` не найдено; это существующие сервисные возможности, а не подтверждённые UI-сценарии. Не удалять автоматически по отсутствию кнопки.

## Хранилища и перенос данных

### Локальные данные

[appDb.ts](../../src/shared/db/appDb.ts) объявляет `tutor-flow-db`, Dexie schema v4, 19 таблиц:

| Группа | Таблицы |
| --- | --- |
| Ученики/финансы | students, recurringLessons, lessonOverrides, payments, settings |
| Обучение | studentProfiles, courses, courseNodes, studentNodeProgress, lessonAttendances |
| ДЗ | homeworkAssignments, homeworkSubmissions |
| Игровая экономика | rewardTransactions, levelUpEvents |
| Каталоги и владение | achievements, studentAchievements, characterItems, studentInventoryItems |
| Испытания | bossAttempts |

- v1: students/series/overrides/settings; v2: payments; v3: учебные таблицы и профили активных учеников; v4: массивы attachments у заданий и ревизий. Это версия Dexie, не версия файла backup.
- Backup: `version: 4`, `schemaVersion: 3`; импорт принимает file versions 2/3/4. Старые форматы без learning очищают учебные таблицы; после импорта bootstrap создаёт необходимые профили/каталоги. Замена всех таблиц транзакционная, последующий bootstrap выполняется отдельно. Экспорт читает таблицы последовательно/пакетами, общей snapshot-транзакции нет.
- JSON backup содержит контакты, заметки, оплаты, работы и файлы; считать пользовательскими данными. Строгая валидация есть для learning-записей; сопоставимой schema validation основных финансовых таблиц в importJson не найдено.
- localStorage: `tutor-flow:demo-role`, `tutor-flow:demo-student`; в backup не включены. В Zustand/React state: открытые модалки, фильтры, toast/banner, текущие редакторы; это не устойчивое хранилище.
- Данные привязаны к browser profile + origin. `localhost`, `127.0.0.1`, разные порты и production URL могут иметь независимые базы. Их реальные объёмы/версии/копии в аудите не извлекались.
- Showcase автоматически создаёт четыре синтетических профиля, курс, прогресс, уроки/ДЗ/награды в пустой базе; повторный вход также вызывает showcase backfills. Это реальные записи в L, не отдельный read-only demo слой.

### Серверные данные

SQL содержит users, sessions, student_profiles, lessons, homework_assignments, reward_transactions, audit_logs, email_confirmation_tokens, password_reset_tokens; мигратор добавляет schema_migrations. Начальная миграция также выполняет CREATE EXTENSION IF NOT EXISTS pgcrypto и использует gen_random_uuid(). Применённость миграций и права на создание расширения неизвестны.

Схема P не эквивалентна L: lesson имеет одного student_id и статус `planned` вместо локального `scheduled`; нет полного соответствия группам/сериям/оплатам/курсам/XP/инвентарю/ревизиям. Наличие таблиц не означает готовность API или миграции. Конвертера IndexedDB -> PostgreSQL, sync adapter и conflict/offline queue в текущих исходниках не найдено.

## Реализованные API

Источник - [server.ts](../../backend/src/server.ts), [auth/api.ts](../../backend/src/auth/api.ts), [api/students.ts](../../backend/src/api/students.ts). Проверено чтением кода, не HTTP-запуском.

| Method/path | Назначение |
| --- | --- |
| GET `/healthz`, `/readyz`, `/api/v1/meta` | Liveness; DB SELECT 1; версия API/environment |
| POST `/api/v1/auth/register`, `/api/v1/auth/login` | Регистрация teacher/student, вход |
| GET `/api/v1/auth/me` | Текущая сессия |
| POST `/api/v1/auth/logout`, `/api/v1/auth/refresh` | Отзыв текущей сессии, продление |
| POST `/api/v1/auth/confirm-email` | Использование confirmation token |
| POST `/api/v1/auth/request-password-reset`, `/api/v1/auth/reset-password` | Создание reset token, замена пароля и отзыв сессий |
| GET `/api/v1/students`, `/api/v1/students/:id` | Активные ученики с limit/offset и карточка; teacher ownership, admin read |
| POST `/api/v1/students` | Создать ученика от teacher |
| OPTIONS | CORS preflight |

Нет обнаруженных endpoint handlers для редактирования/удаления ученика, уроков, платежей, ДЗ, наград, курсов, файлов, отчётов или admin UI. Заголовок `x-idempotency-key` разрешён CORS, но это само по себе не реализация идемпотентных API mutations. `audit_logs` пока только SQL-таблица; записи бизнес-операций в неё не обнаружены.

## Фоновые процессы, интеграции и отсутствующие свидетельства

- ReminderProvider делает tick сразу и каждые 60 секунд; mounted в преподавательской оболочке. Без service worker/серверного планировщика работа при закрытом приложении не реализована. Toast timers обслуживают только интерфейс.
- В frontend-поиске `fetch/axios/WebSocket/EventSource/sendBeacon` бизнес-клиента API не найдено. Данные читаются через Dexie. Notification API, FileReader/Blob и загрузка статических ресурсов - реальные browser integrations.
- [game.css](../../src/shared/ui/game.css) импортирует Google Fonts (Manrope/Unbounded). Внешняя сеть может потребоваться для шрифтов; локальные TTF сами по себе не доказывают offline-работу. Пользовательские ссылки ДЗ открываются браузером, автоматически проектом не обрабатываются.
- Вложения хранятся как data URL внутри IndexedDB и JSON. Нет загрузки на сервер, антивирусной обработки или object storage. Разрешённые UI-типы не равны проверке содержимого файла.
- Отчёты: экран аналитики и история платежей. Экспорт обнаружен только как полный JSON backup и скачивание вложений. Специальные CSV/Excel/PDF/ICS export, печать, `window.print`/print CSS, платёжный/налоговый API, календарная синхронизация, email delivery, push/SMS, PWA/service worker не обнаружены адресным поиском исходников и зависимостей. Это ограниченный результат поиска, не утверждение о любых внешних сервисах пользователя.

## Предположения и неизвестное

- Локальный `main` принят только как объект этапа 1, не как окончательный источник всех согласованных функций.
- Отдельное рабочее дерево и планы могут содержать дополнительные решения. Ни README, ни предыдущие отчёты не заменяют проверки текущего кода.
- PostgreSQL, email delivery, production/staging, пользователи и данные других origin не проверялись. Юридическое происхождение/лицензии изображений не установлены.
- Не подтверждены большие объёмы данных, quota/eviction IndexedDB, восстановление реальной копии, часовые пояса/DST, несколько вкладок/устройств, все каскады удаления и полная доступность UI.
- `BossPrepPage` содержит фиксированные quiz/skills/practice, а не универсальный движок контента. Вопрос о графике `y=2x-3` включает две математически подходящие точки, но принимает только одну; это исходный дефект контента, не правило новой версии.

## Вопросы, которые нельзя решить по коду

1. **Q1 Источник функций:** включать ли в следующую сверку `D:\Tutor-production-10` и его изменения, или целевым источником остаётся только текущий `D:\Tutor`? Аудит соседней ветки не выполнялся.
2. **Q2 Данные:** где находятся данные, которые обязательно перенести (браузер/профиль/адрес приложения, JSON-копии, отдельная БД), и какие наборы являются реальными, а какие демо? Содержимое и секреты в чат не нужны.
3. **Q3 Граница продукта:** какие положения `docs/production/01-scope.md` уже согласованы для первой новой версии: аккаунты, несколько устройств, teacher/student/admin, online/offline? Документ шире реализованного продукта.
4. **Q4 Босс:** итог подтверждает преподаватель, ученик проходит автоматический тест или нужны оба режима? Документ и код противоречат друг другу; вопросы, пороги и полномочия требуют продуктового решения.
5. **Q5 Интерфейс и материалы:** какие существующие teacher/student экраны, игровые изображения и учебные материалы утверждены как обязательные, а какие являются прототипом и допускают замену?
