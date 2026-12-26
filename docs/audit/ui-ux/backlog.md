# Backlog технических задач

## A1 - Identity and access boundary

Контекст: demo role in localStorage is not authorization.
Приоритет: P0, XL.
Требования: auth/session, server-side permissions, ownership, 401/403 UI, logout, expiry, audit trail.
DoD: no cross-user access by direct URL; unit/API/E2E permission tests; threat model approved.

## A2 - Durable data and recovery

Контекст: IndexedDB-only data is not production durability.
Приоритет: P0, XL.
Требования: backend sync, encryption, migrations, conflict policy, backup/restore, quota/offline states.
DoD: restore on clean device, no false success, recovery test and monitoring.

## B1 - Student lesson activity route

Контекст: `/student/course/:courseId/lesson` is called but not registered.
Приоритет: P1, M.
Требования: implement lesson screen or redirect to supported screen; preserve node context; loading/error/locked states.
DoD: profile CTA and course CTA never show router error; route works on refresh/back/forward; E2E added.

## B2 - Homework attachment persistence

Контекст: UI stores only attachment filename.
Приоритет: P1, M.
Требования: upload object/Blob contract, metadata, progress, failure/retry, removal, teacher visibility and revision link.
DoD: submitted file survives reload and appears in teacher review; invalid/large files show actionable error.

## B3 - Responsive teacher shell

Контекст: page overflow at 390/768px.
Приоритет: P2, M.
Требования: no document overflow, responsive filter controls, compact nav, calendar inner scroll/view switch.
DoD: 320/360/390/768/1024/1280 screenshot and overflow checks pass.

## B4 - Product error boundary and 404

Контекст: unknown URL exposes React Router developer text.
Приоритет: P2, S.
Требования: branded 404, safe runtime error page, home/back/retry, telemetry without sensitive data.
DoD: unknown route and thrown render error have user-safe UI and no console unhandled error in expected path.

## B5 - Calendar mutation feedback

Контекст: failed drop/resize silently reverts.
Приоритет: P2, S.
Требования: toast/inline error, retry, no duplicate writes, clear saved/reverted status.
DoD: injected failure test verifies revert plus message.

## C1 - Accessible filter controls

Контекст: DOM audit found unlabeled search/select controls.
Приоритет: P2, S.
Требования: labels, fieldset/legend where appropriate, keyboard announcement.
DoD: getByRole/getByLabel tests and manual NVDA smoke.

## C2 - Navigation and design tokens

Контекст: AppShell/GameShell use separate contracts.
Приоритет: P2, L.
Требования: role-specific but documented IA, shared tokens, glossary, back/breadcrumb contract.
DoD: design review, user test, visual regression baseline.

## D1 - Bundle and charts

Контекст: >500 kB warning and Recharts zero-size warnings.
Приоритет: P2, M.
Требования: budgets, split, chart measurement/skeleton, preview metrics.
DoD: CI budget and no console warnings on analytics cold load.

## D2 - Semantic cleanup

Контекст: heading order and pluralization.
Приоритет: P3, XS.
Требования: h1/h2/h3 order and Russian pluralization helper.
DoD: semantic DOM test and 1/2/4/5 text cases.

## E1 - Browser and release matrix

Контекст: current browser coverage is Chromium only.
Приоритет: P2, M.
Требования: supported browser/device list, CI matrix, visual snapshots, network/error injection.
DoD: matrix green and artifacts retained for release.
