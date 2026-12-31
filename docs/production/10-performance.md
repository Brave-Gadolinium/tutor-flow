# Performance budget

The build now has a reproducible bundle gate:

- entry JavaScript gzip: 180 KiB;
- entry CSS gzip: 220 KiB.

`npm run bundle:check` reads the generated `dist/assets/index-*` files and
fails when a budget is exceeded. Existing route-level lazy chunks remain split;
the next optimization pass should reduce the large analytics/calendar chunks and
measure LCP/INP/CLS on a throttled mobile profile.
