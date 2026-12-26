# Матрица покрытия аудита

## Общий охват

| Метрика | Результат |
|---|---:|
| Route templates | 15 |
| Live route templates checked | 15 |
| Main user flows checked | 7 E2E + manual branches |
| Components/critical states checked | shell, forms, modal, calendar, charts, rewards, boss, homework, shop |
| Unit test files | 9 |
| Unit tests | 56 passed |
| E2E tests | 7 passed |
| Axe scenarios | 2 tests, student/teacher/modal routes |
| Browser engines | 1 Chromium-based browser |
| Unsupported/unverified areas | auth, backend, server errors, network, cross-browser, screen reader, real upload |

## Page matrix

| Страница | Роль | UX | UI | A11Y | Responsive | Performance | Статус |
|---|---|---|---|---|---|---|---|
| `/` | teacher | Passed | Passed | axe passed | partial | partial | Partially checked |
| `/calendar` | teacher | partial | partial | filters gap | Failed 390/768 | partial | Failed |
| `/students` | teacher | Passed | partial | search gap | Failed 390/768 | not measured | Partially checked |
| `/students/:id` | teacher | Passed | partial | not dedicated | not dedicated | not measured | Partially checked |
| `/analytics` | teacher | Passed | partial | axe not dedicated | partial | warnings | Partially checked |
| `/settings` | both | Passed | partial | axe not dedicated | partial | not measured | Partially checked |
| `/student` | student | Failed CTA | Passed | axe passed | Passed | not measured | Failed |
| `/student/course/:id` | student | Failed CTA | Passed | axe passed | Passed | not measured | Failed |
| `/student/course/:id/boss` | student | Passed E2E | Passed | axe passed | Passed E2E | not measured | Passed with limits |
| `/student/homework` | student | partial | Passed | axe passed; file gap | Passed | not measured | Partially checked |
| `/student/achievements` | student | Passed E2E | Passed | heading gap | Passed | not measured | Partially checked |
| `/lessons` | both | Passed E2E | Passed | axe passed | Passed | not measured | Passed with limits |
| `/teacher/students/:id/learning` | teacher | partial | partial | not dedicated | partial | not measured | Partially checked |
| `/teacher/courses` | teacher | Passed | partial | axe passed | partial | not measured | Partially checked |
| `/teacher/courses/:id` | teacher | partial | partial | not dedicated | partial | not measured | Partially checked |

## Evidence sources

- `npm test`, `npm run build`, `npm run test:e2e`.
- Browser DOM snapshots, screenshots and measurements documented in [evidence](./evidence/README.md).
- Existing visual references in `design/refs/`.
