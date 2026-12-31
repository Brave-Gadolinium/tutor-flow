import { expect, test } from "@playwright/test";
import { openPublicPage } from "./helpers";

test("login page keeps keyboard focus and touch targets usable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPublicPage(page);

  const firstInput = page.getByLabel("Почта");
  await firstInput.focus();
  await expect(firstInput).toBeFocused();

  const smallTargets = await page.locator("button, a").evaluateAll((elements) =>
    elements.map((element) => ({
      tag: element.tagName,
      height: element.getBoundingClientRect().height,
      animationDuration: getComputedStyle(element).animationDuration,
    })),
  );
  expect(smallTargets.every((target) => target.height >= 44)).toBe(true);
  expect(
    smallTargets.every((target) => ["0.01ms", "1e-05s", "1e-06s", "0s", "none", "auto"].includes(target.animationDuration)),
  ).toBe(true);
});
