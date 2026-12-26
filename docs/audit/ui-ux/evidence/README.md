# Доказательства аудита

## Команды

| Проверка | Результат |
|---|---|
| `npm test` | 9 test files, 56 passed |
| `npm run build` | passed; Vite chunk warnings |
| `npm run test:e2e` | 7 passed |
| `git diff --check` | passed; existing LF/CRLF warnings only |

## Browser evidence

- Unknown route `/not-a-real-route` rendered `Unexpected Application Error! / 404 Not Found` and logged React Router default ErrorBoundary.
- Student CTA `/student` -> `Продолжить обучение` rendered `/student/course/showcase-course-math7/lesson?node=showcase-node-4` and the same 404 screen.
- Responsive measurement at 390x844: teacher `/calendar` `scrollWidth=427`, `clientWidth=375`; teacher `/students`, `/analytics`, `/settings`, `/teacher/courses` `scrollWidth=415`, `clientWidth=375`.
- Responsive measurement at 768x900: teacher calendar/students `scrollWidth=793`, `clientWidth=753`.
- `/analytics` cold load logged four Recharts warnings: chart width/height `-1`.
- Manual DOM audit found unnamed calendar selects and students search; no duplicate IDs and no missing `alt` on rendered images.

## Existing visual artifacts

Репозиторий уже содержит visual references and QA captures in [`design/refs`](../../../../design/refs/), including:

- `m-profile-390-full.png`, `m-course-390-full.png`, `m-homework-390-full.png`, `m-character-390-full.png`, `m-boss-390-full.png`, `m-lessons-390-full.png`;
- `qa-profile.png`, `qa-course.png`, `qa-homework.png`, `qa-character.png`, `qa-boss.png`;
- `final-profile-build.png`, `final-lessons-build.png`.

These are repository artifacts, not evidence of production behavior. Fresh browser measurements above are the authoritative evidence for this audit.

## Ограничения доказательств

Screenshots were captured in a local demo environment. They do not prove auth, data durability, network behavior, cross-browser compatibility or the real upload path.
