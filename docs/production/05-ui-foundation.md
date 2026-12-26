# UI foundation

`src/shared/ui/foundation.tsx` provides the first shared primitives for new
screens: `Button`, `Card`, `PageHeader`, `EmptyState`, `ErrorState`, `Skeleton`
and `ResponsiveContainer`.

The CSS foundation adds spacing, radii, focus and semantic color tokens; touch
targets are at least 44 px, focus-visible is explicit, and reduced motion turns
off long-running animation. Existing legacy classes remain available so teacher
pages can migrate incrementally without a broad visual regression.
