# Инвентаризация приложения

## Назначение продукта

Локальный планировщик работы репетитора: ученики, уроки, расписание, оплаты, напоминания, аналитика и игровая учебная оболочка ученика. Источник: `README.md:1-24`.

## Роли

| Роль | Фактический статус | Доступ | Ограничения |
|---|---|---|---|
| Преподаватель | Демо-роль по умолчанию | Dashboard, calendar, students, analytics, settings, courses, lessons | Нет server-side identity и authorization |
| Ученик | Локальный demo mode | Student profile, course map, boss, homework, achievements, lessons, settings | Роль переключается в этом браузере; это не auth |

## Маршруты

| Маршрут | Экран | Роль | Основные действия | Статус live-проверки |
|---|---|---|---|---|
| `/` | Сегодня и ближайшие занятия | Преподаватель | открыть урок, отметить статус, создать ученика/урок | Passed, desktop |
| `/calendar` | Календарь уроков | Преподаватель | фильтры, drag/resize, открыть occurrence, создать урок | Partially checked, responsive failed |
| `/students` | База учеников | Преподаватель | поиск, открыть карточку, добавить | Passed, mobile overflow related |
| `/students/:studentId` | Карточка ученика | Преподаватель | ставка, долг, уроки, оплаты, learning profile | Passed, showcase id |
| `/analytics` | Аналитика дохода | Преподаватель | период, ученики, графики | Passed visually; console warnings |
| `/settings` | Настройки | Обе роли | reminders, time format, role, backup | Passed, local-only |
| `/student` | Профиль ученика | Ученик | продолжить обучение, уведомления, цель, homework | Partially failed: CTA route |
| `/student/course/:courseId` | Карта курса | Ученик | выбрать узел, открыть следующий шаг, boss | Partially failed: lesson CTA |
| `/student/course/:courseId/boss` | Подготовка/босс | Ученик | practice, quiz, attempts, result | Passed in E2E |
| `/student/homework` | Домашние задания | Ученик | edit, format, link, attach, submit | Partially checked; attachment gap |
| `/student/achievements` | Достижения и персонаж | Ученик | tabs, select, buy, equip | Passed in E2E; heading order gap |
| `/lessons` | Мои уроки / расписание | Обе роли | finish, lesson result, reward, history | Passed in E2E |
| `/teacher/students/:studentId/learning` | Учебный профиль ученика | Преподаватель | course assignment, review homework, adjustments | Passed, showcase id |
| `/teacher/courses` | Курсы и карты | Преподаватель | create/list courses | Passed, showcase data |
| `/teacher/courses/:courseId` | Редактор курса | Преподаватель | edit course, rewards, nodes, assignments | Passed, showcase id |

Всего: 15 route templates.

## Компоненты и состояния

| Область | Компоненты | Проверенные состояния |
|---|---|---|
| Shell | `AppShell`, `GameShell`, sidebar, topbar | teacher/student, active nav, redirect |
| Forms | `StudentFormModal`, `LessonFormModal`, occurrence modal | open, close, required validation, focus |
| Learning | course map, boss card/result, homework editor, reward panel | locked/unlocked, success/failure, submitted/reviewed |
| Feedback | `RewardToastStack`, banners, status tags | info/reward/error paths by E2E/source |
| Data | backup export/import, IndexedDB bootstrap | service tests; production durability not verified |
| Charts | Recharts analytics | rendered, but cold-load console warnings |
| Calendar | FullCalendar | render and E2E-related routes; mobile overflow |

Не подтверждены production-level состояния: network offline, concurrent users, permissions, server errors, partial upload, quota exceeded, corrupted browser storage, multi-device recovery.
