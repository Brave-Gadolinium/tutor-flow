import { expect, test } from "@playwright/test";
import { openAs } from "./helpers";

test("keyboard focus and touch targets remain usable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openAs(page, "teacher", "/students");

  const firstNav = page.getByRole("navigation").first().getByRole("link").first();
  await firstNav.focus();
  await expect(firstNav).toBeFocused();

  const smallTargets = await page.locator("button, a.nav-link, .ui-button").evaluateAll((elements) =>
    elements.map((element) => ({
      tag: element.tagName,
      height: element.getBoundingClientRect().height,
      animationDuration: getComputedStyle(element).animationDuration,
    })),
  );
  expect(smallTargets.every((target) => target.height >= 44)).toBe(true);
  expect(
    smallTargets.every((target) => ["0.01ms", "1e-06s", "0s", "none", "auto"].includes(target.animationDuration)),
  ).toBe(true);
});
