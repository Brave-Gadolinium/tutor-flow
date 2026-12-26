# Unified shell contract

`resolveShellKind` is the single route/role decision point for the browser
shell. Student routes (`/student`, `/student/*`, `/lessons`) are rendered by
`StudentShell`/`GameShell`; teacher routes retain the existing `AppShell` layout
and expose `data-shell="teacher"` for automated inspection.

The role value is only a presentation input. Backend authorization remains the
source of truth and is implemented independently in `backend/src/auth` and
`backend/src/api/students.ts`.

The shell contract deliberately leaves the existing teacher navigation and page
content unchanged. Future page work should replace only the `Outlet` content;
sidebar, top-level role boundary and shell-level providers remain owned by the
layout layer.
