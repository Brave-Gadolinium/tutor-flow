# Реестр проблем

Статусы ниже обновлены после frontend remediation pass. Детали с формулировкой «фактический результат» описывают baseline-наблюдение до исправления; актуальные проверки и остаточные ограничения собраны в `remediation-report.md`.

## Сводка

| ID | Проблема | Страница | Категория | Критичность | Сложность | Статус |
|---|---|---|---|---|---|---|
| ARCH-001 | Нет auth/backend/authorization boundary | все | Architecture/Security | P0 | XL | подтверждено |
| DATA-001 | Локальные данные без sync/encryption/durability contract | settings/все | Architecture/Data | P0 | XL | подтверждено |
| FLOW-001 | CTA продолжения ведёт на отсутствующий lesson route | student profile/course map | Functional/UX | P1 | M | исправлено |
| FUNC-001 | Attachment не сохраняется, передаётся только имя | homework | Functional | P1 | M | исправлено в local-first contract |
| RESP-001 | Teacher shell горизонтально переполняется на 390/768px | calendar/students/analytics/settings/courses | Responsive/UI | P2 | M | исправлено, проверено E2E |
| ERR-001 | Неизвестный URL показывает developer error screen | router | UX/Functional | P2 | S | исправлено |
| PERF-001 | Большие chunks и chart size warnings | analytics/build | Performance | P2 | M | исправлено для текущего frontend budget |
| A11Y-001 | Фильтры и search без явного accessible name | calendar/students | Accessibility | P2 | S | исправлено |
| ERR-002 | Ошибка calendar mutation откатывается без feedback | calendar | UX/Functional | P2 | S | исправлено по коду, failure injection не проверен |
| IA-001 | Два shell/две терминологические модели без единого contract | teacher/student | UX/UI | P2 | L | подтверждено, влияние частично предположено |
| A11Y-002 | Нарушен порядок заголовков achievements | achievements | Accessibility | P3 | XS | исправлено |
| UI-001 | Неверное склонение `4 записей` | teacher sidebar | UI/Content | P3 | XS | исправлено |
| QA-001 | Нет browser matrix и production-like E2E | проект | QA | P2 | M | ограничение покрытия |

## Детали

### ARCH-001 - отсутствуют аутентификация и авторизация

- Категория/критичность: Architecture/Security, P0.
- Статус: подтверждено.
- Расположение: `README.md:58-64`, `src/app/stores/uiStore.ts:44-99`, `src/app/layout/AppShell.tsx:130-137`.
- Фактический результат: role хранится в `localStorage`; student redirect ограничивает UI, но не является access control. Нет backend/account system.
- Влияние: невозможно безопасно разделить данные, роли, ownership и audit trail в production.
- Рекомендация: identity provider/backend session, server-side authorization на every resource, tenant/user ownership, secure session, logout/expiry, audit events.
- Приёмка: пользователь не может открыть/изменить чужую сущность после смены URL/role; API отвечает 401/403; E2E покрывает teacher/student permissions.
- Регрессия: прямой URL, refresh, expired session, cross-user access, role switch.
- Зависимости: backend, deployment, data migration. Оценка XL.

### DATA-001 - local-only data boundary

- Категория/критичность: Architecture/Data, P0.
- Статус: подтверждено.
- Расположение: README, Dexie bootstrap, Settings backup.
- Фактический результат: данные живут в browser IndexedDB; recovery зависит от ручного JSON export/import; encrypted sync отсутствует.
- Влияние: риск потери при очистке профиля/браузера, нет multi-device и team workflow.
- Рекомендация: durable backend, encrypted transport/storage, versioned migrations, automatic backup policy, restore verification and quota/error states.
- Приёмка: данные восстанавливаются на другом устройстве и после refresh; backup failure не создаёт ложный success; migration rollback documented.
- Оценка XL, зависимости ARCH-001.

### FLOW-001 - сломан CTA продолжения обучения

- Категория/критичность: Functional/UX, P1.
- Статус: подтверждено browser action.
- Окружение: Chromium, 1264x805, showcase student.
- Шаги: открыть `/student`; нажать `Продолжить обучение`.
- Фактический результат: URL `/student/course/showcase-course-math7/lesson?node=showcase-node-4`, default `404 Not Found`.
- Ожидаемый результат: lesson activity screen или существующий безопасный маршрут с понятным next step.
- Первопричина: `CourseMapPage.tsx:71` navigate на route, отсутствующий в `router.tsx:89-153`.
- Рекомендация: реализовать lesson route/экран или изменить CTA на существующий route; добавить pending/loading/error state.
- Приёмка: CTA никогда не приводит к error screen; URL reload/back/forward сохраняют lesson state; locked node не запускается.
- Оценка M. Регрессия: profile -> CTA -> lesson -> course map -> homework.

### FUNC-001 - файл не является частью submission

- Категория/критичность: Functional, P1.
- Статус: подтверждено по UI и коду.
- Расположение: `src/pages/student/HomeworkPage.tsx:45,128,284-292`.
- Шаги: открыть homework -> `Прикрепить файл` -> выбрать файл -> отправить.
- Фактический результат: в UI отображается имя файла, но `submitHomework` вызывается только с `submissionText` и `submissionUrl`.
- Ожидаемый результат: upload сохраняет file metadata/content или честно называется draft-only preview и не обещает attachment.
- Влияние: ученик думает, что преподаватель получит файл, но получает неполную работу.
- Рекомендация: выбрать upload contract (backend object storage или IndexedDB blob), передавать attachment IDs в revision, показывать upload/progress/failure/retry.
- Приёмка: после submit файл доступен преподавателю и после reload; неподдерживаемый/слишком большой файл даёт actionable error; удаление до submit работает.
- Оценка M.

### RESP-001 - teacher shell overflow

- Категория/критичность: Responsive/UI, P2.
- Статус: подтверждено измерением и screenshot.
- Окружение: Chromium 390x844 и 768x900.
- Фактический результат: horizontal scroll всей страницы; calendar right edge clipped. 390px `/calendar`: `scrollWidth=427`, `clientWidth=375`.
- Первопричина: stacked sidebar + fixed inline widths (`CalendarPage.tsx:136-152`, `StudentsPage.tsx:57-60`) и layout constraints.
- Рекомендация: responsive filter grid, remove fixed widths, inner scroll for calendar only, compact sidebar/drawer.
- Приёмка: no document horizontal overflow at 320/360/390/768; all controls reachable without clipping.
- Оценка M.

### ERR-001 - дефолтный developer error screen

- Категория/критичность: UX/Functional, P2.
- Статус: подтверждено.
- Шаги: открыть `/not-a-real-route`.
- Фактический результат: `Unexpected Application Error! 404 Not Found`, text про `ErrorBoundary/errorElement`.
- Ожидаемый результат: branded 404 with explanation, Home/Back action, support-safe text.
- Первопричина: `createBrowserRouter` не имеет catch-all/errorElement.
- Приёмка: unknown route renders product 404; render exception renders safe error boundary; no developer instructions in end-user UI.
- Оценка S.

### PERF-001 - bundle и chart lifecycle

- Категория/критичность: Performance, P2.
- Статус: подтверждено build + browser console.
- Доказательства: index raw 662.49 kB, Analytics raw 344.54 kB, Calendar raw 260.86 kB; Recharts emits four `-1 x -1` warnings on cold `/analytics`.
- Рекомендация: chunk budget, route-level split, fix chart container measurement, preview + throttled Web Vitals.
- Приёмка: no chart zero-size warning; budgets defined and CI fails on regression; agreed LCP/INP/CLS targets pass.
- Оценка M.

### A11Y-001 - unlabeled filters/search

- Категория/критичность: Accessibility, P2.
- Статус: подтверждено manual DOM audit; axe suite currently passes.
- Расположение: `/calendar` selects and `/students` search; source `CalendarPage.tsx:136-160`, `StudentsPage.tsx:57-63`.
- Рекомендация: explicit visible labels or `aria-label`, group filters with fieldset/legend.
- Приёмка: accessible name describes student/status filter and search; keyboard + screen reader announces current value.
- Оценка S.

### ERR-002 - silent revert calendar

- Категория/критичность: UX/Functional, P2.
- Статус: подтверждено по коду; real save failure not injected.
- Расположение: `CalendarPage.tsx:90-111`.
- Фактический результат: catch calls `info.revert()` with no toast/inline status.
- Рекомендация: show error status, explain no data changed, keep retry action and log safe diagnostic.
- Приёмка: simulated save failure shows user-facing message, calendar returns to original position, no duplicate write.
- Оценка S.

### IA-001 - two navigation contracts

- Категория/критичность: UX/UI, P2.
- Статус: confirmed structure, user impact requires research.
- Фактический результат: teacher uses AppShell/sidebar; student uses GameShell/top/side nav; same lesson concept has different labels.
- Рекомендация: define role-specific IA deliberately, shared route map, persistent role indicator, consistent back/breadcrumb semantics.
- Приёмка: moderated test user finds lesson/course/settings without instruction; naming glossary is approved.
- Оценка L.

### A11Y-002 - heading order

- Категория/критичность: Accessibility, P3.
- Статус: подтверждено DOM.
- Расположение: `CharacterPage.tsx`: page `h1`, achievement cards `h3`, inventory `h2`.
- Рекомендация: use `h2` for section heading and `h3` for cards, preserve visual size with CSS.
- Приёмка: heading outline is sequential and axe/manual screen reader navigation remains understandable.
- Оценка XS.

### UI-001 - pluralization

- Категория/критичность: UI/Content, P3.
- Статус: подтверждено.
- Расположение: sidebar hint in `AppShell.tsx`.
- Рекомендация: shared Russian pluralization helper for `запись/записи/записей`.
- Приёмка: 1 запись, 2/3/4 записи, 5+ записей render correctly.
- Оценка XS.

### QA-001 - insufficient release matrix

- Категория/критичность: QA, P2.
- Статус: ограничение проверки.
- Фактический результат: E2E/Axe run in configured Chrome only; no Edge/Firefox, mobile browser, production backend or network failure matrix.
- Рекомендация: define supported browsers/devices and CI matrix; add visual regression and failure injection.
- Приёмка: matrix documented, critical routes pass in every supported browser, artifacts retained.
- Оценка M.
