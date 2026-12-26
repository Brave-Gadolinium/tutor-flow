# Accessibility-аудит

## Подтверждено

- `npm run test:e2e` содержит axe-проверки WCAG A/AA для student routes, teacher pages и reward modal; 2 accessibility tests пройдены.
- Общая `Modal` имеет `role=dialog`, `aria-modal`, labelled title, Escape, Tab loop и focus return.
- Game shell задаёт `:focus-visible`; progressbars используют ARIA values.
- Основные кнопки, toast actions и student controls имеют accessible names.

## Найдено live DOM audit

| ID | Проблема | Где | Влияние |
|---|---|---|---|
| A11Y-001 | `<select>` фильтров без явного label/name | `/calendar` | Screen reader не сообщает назначение фильтра |
| A11Y-001 | Search input использует только placeholder | `/students` | Placeholder не заменяет label; поиск хуже распознаётся |
| A11Y-002 | После `h1` идут `h3` карточек, затем `h2` | `/student/achievements` | Нарушена outline/navigation модель |
| A11Y-003 | file input hidden и доступен только через визуальную кнопку | `/student/homework` | Нужен проверенный accessible name и keyboard file flow |

Axe не обнаружил эти случаи в имеющемся наборе, поэтому они зафиксированы как отдельный ручной DOM-аудит, а не как результат axe violation.

## Непроверено

- Реальный screen reader (NVDA/VoiceOver).
- Zoom 200%, text spacing, Windows High Contrast/forced colors.
- Browser/OS keyboard matrix.
- Reduced motion на всех игровых states.

## Рекомендации

Добавить explicit labels или `aria-label` для filters/search, связать `fieldset/legend` для групп, проверить hidden file input через `getByLabel`, исправить heading levels и повторить axe + manual keyboard audit.
