# Accessibility and UX baseline

The existing axe-based Playwright checks remain in CI, and this stage adds a
keyboard/touch-target regression spec. Shared and legacy buttons/navigation
targets now have a minimum 44 px height, focus-visible styling is centralized,
and `prefers-reduced-motion` disables long-running motion.

The suite currently covers the main student screens, teacher screens, modal
focus, form labels and responsive overflow. A manual screen-reader pass remains
part of release acceptance for complex course and boss cards.
