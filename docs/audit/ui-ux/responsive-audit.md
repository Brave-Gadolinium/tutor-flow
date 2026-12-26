# Responsive-аудит

## Окружение

Проверены Chromium in-app browser, viewport 390x844, 768x900 и 1264x805. Это не кроссбраузерный сертификат.

## Результаты

| Shell/маршруты | 390px | 768px | 1264px |
|---|---|---|---|
| Student `/student`, `/student/homework`, `/student/achievements`, `/lessons` | без horizontal overflow | без horizontal overflow | без horizontal overflow |
| Teacher `/calendar` | FAIL: `scrollWidth=427`, `clientWidth=375` | FAIL: `793` vs `753` | OK по ширине |
| Teacher `/students`, `/analytics`, `/settings`, `/teacher/courses` | FAIL: `scrollWidth=415`, `clientWidth=375` | FAIL: `793` vs `753` для проверенных страниц | OK по ширине |

В screenshot 390px sidebar и card content видны обрезанными справа. `styles.css` задаёт desktop grid `260px + 1fr` (`styles.css:68-78`), а media query складывает sidebar в колонку (`styles.css:643-681`), но fixed inline widths calendar/search и minimum content остаются источником переполнения.

## Рекомендации

- убрать inline fixed widths в пользу `minmax(0, 1fr)` и `width: 100%` на mobile;
- дать filter row `min-width: 0`, `flex: 1 1 180px`;
- для FullCalendar на narrow viewport переключать toolbar и view либо использовать горизонтальный scroll только внутри calendar, а не у всей страницы;
- проверить 320px, 360px, 390px, 768px, 1024px, 1280px;
- зафиксировать supported device matrix.
