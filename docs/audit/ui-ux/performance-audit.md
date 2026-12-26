# Performance-аудит

## Измеренные факты

Сборка выполнена через `npm run build`:

| Chunk | Gzip | Наблюдение |
|---|---:|---|
| `index-BApK9P8z.js` | 201.83 kB | основной chunk, 662.49 kB raw |
| `AnalyticsPage-CZnMysb0.js` | 101.70 kB | 344.54 kB raw |
| `CalendarPage-CIuPD1Me.js` | 76.87 kB | 260.86 kB raw |
| CSS | 37.87 kB | 174.34 kB raw |

Vite предупредил о чанках более 500 kB. Также `learningCatalog.ts` импортируется динамически и статически, поэтому dynamic import не создаёт ожидаемого split.

При холодной загрузке `/analytics` browser console содержит четыре предупреждения Recharts: chart имеет width/height `-1`. Это указывает на mount до измерения контейнера и может давать пустой/мигающий график на медленных или скрытых layout states.

## Что не измерено

Lighthouse, Web Vitals, network throttling, CPU throttling, cold-cache production preview, memory, bundle budget в CI и performance на low-end mobile не проверялись. Поэтому performance оценка предварительная.

## Рекомендации

1. Ввести budgets для raw/gzip chunks и fail threshold в CI.
2. Разнести Recharts/FullCalendar по route chunks и убрать ineffective dynamic import.
3. Сделать chart container измеряемым до рендера или показывать skeleton при нулевом размере.
4. Проверить `npm run preview` с throttling и собрать LCP/INP/CLS на трёх viewport.
