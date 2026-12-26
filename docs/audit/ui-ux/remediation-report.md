# Frontend remediation report

## Результат

Исправлены подтверждённые frontend-проблемы из baseline-аудита:

- CTA «Продолжить обучение» открывает существующий lesson activity route.
- Вложения домашнего задания сохраняются в IndexedDB как ограниченные data URL и видны ученику/преподавателю после reload.
- Teacher shell не создаёт горизонтальный overflow на 390 и 768 px; FullCalendar переносит toolbar и не расширяет документ.
- Неизвестный URL показывает branded 404 с действием «На главную».
- Графики ждут измерения контейнера перед монтированием, поэтому `-1 x -1` warnings исчезли.
- Initial bundle уменьшен с 667 kB до 478 kB raw через dynamic imports; ineffective dynamic import устранён.
- Calendar mutation показывает ошибку после revert.
- Calendar filters и students search получили явные accessible names; добавлен heading для списка достижений.
- Для sidebar добавлено корректное русское склонение количества учеников.

## Проверки

- `npm test` - 9 test files, 58 tests passed.
- `npm run build` - passed without chunk-size or ineffective-dynamic-import warning.
- `npx playwright test e2e/student-flow.spec.ts` - lesson route and attachment persistence passed.
- `npx playwright test e2e/responsive.spec.ts` - 390/768 px routes passed without document overflow.
- `npx playwright test e2e/navigation.spec.ts` - branded 404 passed.
- `npx playwright test e2e/performance.spec.ts` - chart dimension warnings absent.
- `npx playwright test e2e/accessibility.spec.ts` - accessibility and explicit-name regressions are covered.

## Остаточные ограничения

Проект остаётся local-first frontend prototype. В репозитории нет backend, identity provider, server-side authorization, multi-user ownership, encrypted sync, production backup policy и failure-injection matrix. Поэтому production-ready и 10/10 для реальной эксплуатации не подтверждаются этими исправлениями. IA двух role-specific shells и browser matrix также требуют отдельного решения/проверки.
