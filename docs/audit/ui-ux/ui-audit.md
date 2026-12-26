# UI-аудит

## Визуальная система

В teacher shell есть базовые токены в `styles.css`: цвета, радиусы, тени и кнопки. Student shell имеет отдельную крупную систему в `game.css`, включая отдельные breakpoints и focus styles. Два языка визуально цельны внутри себя, но между ними нет общего component contract.

## Подтверждённые наблюдения

- Desktop teacher shell читаемый: sidebar, topbar, cards и buttons имеют понятную иерархию.
- Student shell имеет сильную визуальную идентичность и различимые state colors.
- Одинаковые действия оформлены неодинаково: teacher `.button/.ghost-button`, game `.coral-cta/.cyan-cta/.hw-submit`.
- На мобильном teacher sidebar превращается в большой верхний блок, а часть содержимого справа обрезается.
- В sidebar виден текст `4 записей`; для русского языка корректнее `4 записи`.
- Student achievements нарушает последовательность заголовков: после `h1` карточки достижений используют `h3`, а `h2` инвентаря находится ниже.

## Рекомендации

- Определить общий token layer для color, type scale, spacing, focus, motion и z-index.
- Принять одну модель responsive shell: компактный drawer/tab bar для teacher, а не просто stacking sidebar.
- Проверить контраст декоративных и muted text в реальных режимах high contrast/zoom.
- Исправить heading semantics без изменения визуального размера через CSS.
- Использовать pluralization helper для счётчиков.
