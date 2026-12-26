# Roadmap улучшений

## Stage A - release blockers

1. ARCH-001: identity, auth and server-side authorization.
2. DATA-001: durable backend, encrypted sync, migrations and restore policy.
3. FLOW-001: implement or remove lesson CTA; add route-level E2E.

Exit: no open P0/P1, critical flows pass with real role boundaries.

## Stage B - core workflows

1. FUNC-001: real attachment contract and upload lifecycle.
2. RESP-001: teacher responsive shell and calendar behavior.
3. ERR-001/ERR-002: product error boundary and mutation feedback.
4. QA-001: supported-browser/device matrix, error injection and route smoke suite.

Exit: daily tutor/student tasks complete on supported devices without silent failure or clipping.

## Stage C - design system

1. Shared tokens and component contracts across AppShell/GameShell.
2. Unified role context, navigation naming and pluralization.
3. Heading/label semantics and keyboard review.

Exit: approved glossary, token source and visual regression baseline.

## Stage D - technical optimization

1. Bundle budgets and route chunk review.
2. Recharts lifecycle fix.
3. Performance preview with throttling and Web Vitals.

Exit: budgets in CI, no zero-size chart warnings, target metrics recorded.

## Stage E - automation and final acceptance

1. E2E for all 15 route templates and critical error branches.
2. Axe + manual keyboard + screen reader smoke tests.
3. Visual regression for 390/768/1024/1280.
4. Final audit and signed risk acceptance.
