import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const base = process.env.STUDENT_ADVENTURE_URL ?? "http://127.0.0.1:5198";
const shots = resolve("docs/rewrite/checks/student-adventure");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true });
const balance = { coins: 350, xp: 1240, level: 7, xpIntoLevel: 40, xpForNextLevel: 200, xpToNextLevel: 160 };
const hero = { key: "avatar_hero", code: "hero", title: "Странник", description: "Стартовый плащ героя.", slot: "avatar", priceCoins: 0, isActive: true, icon: "С", revision: 1, updatedAt: "2026-12-01T10:00:00.000Z" };
const frame = { key: "frame_gold", code: "frame_gold", title: "Золотая рамка", description: "Сияет как солнце над островом.", slot: "frame", priceCoins: 100, isActive: true, icon: "З", revision: 1, updatedAt: "2026-12-01T10:00:00.000Z" };
const badge = { key: "badge_fox", code: "badge_fox", title: "Значок лиса", description: "Рыжий спутник всегда рядом.", slot: "badge", priceCoins: 60, isActive: true, icon: "Л", revision: 1, updatedAt: "2026-12-01T10:00:00.000Z" };
const background = { key: "background_sky", code: "background_sky", title: "Небесный остров", description: "Облака и солнце за спиной героя.", slot: "background", priceCoins: 120, isActive: true, icon: "Ф", revision: 1, updatedAt: "2026-12-01T10:00:00.000Z" };
const accessory = { key: "accessory_wings", code: "accessory_wings", title: "Крылья ветра", description: "Лёгкие крылья из перьев.", slot: "accessory", priceCoins: 80, isActive: true, icon: "К", revision: 1, updatedAt: "2026-12-01T10:00:00.000Z" };
const assignment = { id: "hw-1", studentId: "student", courseNodeId: "variables", courseNodeTitle: "Переменные", title: "Ключи и переменные", description: "Посчитай ключи в рюкзаке и запиши ответ в переменную.", dueAt: "2027-01-05T15:00:00.000Z", status: "assigned", revision: 1, rewardRevision: 1, rewardTier: "standard", coinsAwarded: 0, xpAwarded: 0, teacherComment: "", submittedAt: null, reviewedAt: null, createdAt: "2026-12-28T10:00:00.000Z", updatedAt: "2026-12-28T10:00:00.000Z" };
const rewards = {
  balance,
  transactions: [{ id: "tx-1", studentId: "student", rewardKind: "coins", amount: 25, source: "teacher", reason: "За старание на уроке", tier: "standard", createdAt: "2026-12-29T10:00:00.000Z", creatorEmail: "teacher@example.test", reversalOfId: null }],
  achievements: [
    { id: "ach-1", code: "first_step", title: "Первый шаг", description: "Первый пройденный урок.", iconId: "star", rewardCoins: 20, rewardXp: 10, unlockedAt: "2026-12-29T10:00:00.000Z" },
    { id: "ach-2", code: "cycle_master", title: "Мастер циклов", description: "Пройдена глава о циклах.", iconId: "cup", rewardCoins: 40, rewardXp: 30, unlockedAt: "2026-12-30T10:00:00.000Z" },
    { id: "ach-3", code: "castle_guard", title: "Страж замка", description: "Победа над страхом ошибки.", iconId: "lock", rewardCoins: 80, rewardXp: 60, unlockedAt: null },
  ],
};

function shopState(ownedFrame = false) {
  const frameItem = ownedFrame ? { ...frame } : frame;
  const inventory = [{ item: hero, purchasedAt: "2026-12-01T10:00:00.000Z", equipped: true, pricePaidCoins: 0 }];
  if (ownedFrame) inventory.push({ item: frameItem, purchasedAt: "2026-12-30T10:30:00.000Z", equipped: true, pricePaidCoins: 100 });
  return { balance: { ...balance, coins: ownedFrame ? 250 : 350 }, items: [frameItem, badge, background, accessory], inventory, equipped: [...inventory] };
}

async function fill(route, body, status = 200) {
  await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function checkAuth(width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.goto(`${base}/login`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  const contentWidth = await page.locator(".tf-cloud-auth__content").evaluate((node) => node.getBoundingClientRect().width);
  if (contentWidth < Math.min(width - 48, 300)) throw new Error(`Auth form too narrow at ${width}px: ${contentWidth}`);
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) throw new Error(`Auth overflow at ${width}px`);
  await page.screenshot({ path: resolve(shots, `login-${width}.png`), fullPage: true });
  const axe = await new AxeBuilder({ page }).analyze();
  if (axe.violations.length) throw new Error(`Auth axe at ${width}: ${axe.violations.map((item) => item.id).join(", ")}`);
  await context.close();
}

async function checkScreens(width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return fill(route, { user: { id: "student", email: "student@example.test", role: "student", emailConfirmed: true } });
    if (path === "/api/v1/me/learning") return fill(route, { profile: { studentId: "student", name: "Миша", email: "student@example.test" }, lessons: [] });
    if (path === "/api/v1/me/rewards") return fill(route, rewards);
    if (path === "/api/v1/me/homework") return fill(route, { assignments: [assignment] });
    if (path === "/api/v1/me/homework/hw-1") return fill(route, { assignment, submissions: [] });
    if (path === "/api/v1/me/shop") return fill(route, shopState(false));
    if (path === "/api/v1/me/boss") return fill(route, { course: { id: "course", title: "Основы Python" }, bosses: [] });
    if (path === "/api/v1/me/schedule") return fill(route, { occurrences: [] });
    if (path === "/api/v1/me/courses") return fill(route, { current: null });
    return fill(route, {});
  });

  await page.goto(`${base}/app/student/homework`);
  await page.getByRole("heading", { name: "Домашние задания", level: 1 }).waitFor();
  await page.getByRole("button", { name: /Ключи и переменные/ }).first().waitFor();
  await page.getByRole("button", { name: /Ключи и переменные/ }).first().click();
  await page.getByText("Посчитай ключи в рюкзаке", { exact: false }).first().waitFor();
  const headStyle = await page.locator(".tf-page-head").evaluate((node) => ({ background: getComputedStyle(node).backgroundImage, border: getComputedStyle(node).borderColor }));
  if (!headStyle.background.includes("linear-gradient") || headStyle.border !== "rgb(34, 31, 49)") throw new Error(`Page head not themed: ${JSON.stringify(headStyle)}`);
  const result = { width, screens: {} };
  for (const [name, url, heading, ready] of [
    ["homework", "/app/student/homework", "Домашние задания", /Ключи и переменные/],
    ["rewards", "/app/student/rewards", "Достижения", /Первый шаг/],
    ["shop", "/app/student/shop?view=inventory", "Инвентарь", /Золотая рамка/],
  ]) {
    if (name !== "homework") {
      await page.goto(`${base}${url}`);
      await page.getByRole("heading", { name: heading, level: 1 }).waitFor();
      await page.getByText(ready).first().waitFor();
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (overflow) throw new Error(`Horizontal overflow on ${name} at ${width}px`);
    await page.screenshot({ path: resolve(shots, `${name}-${width}.png`), fullPage: true });
    if (width === 1440 || width === 390) {
      const axe = await new AxeBuilder({ page }).analyze();
      if (axe.violations.length) throw new Error(`Axe on ${name} at ${width}: ${axe.violations.map((v) => `${v.id} (${v.nodes.length})`).join(", ")}`);
    }
    result.screens[name] = width === 390 ? "ok (overflow no, axe passed)" : "ok (overflow no, axe passed)";
  }
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
  return result;
}

async function checkPurchaseSurvivesReload() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  let owned = false;
  const keys = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => void dialog.accept());
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/auth/me") return fill(route, { user: { id: "student", email: "student@example.test", role: "student", emailConfirmed: true } });
    if (path === "/api/v1/me/learning") return fill(route, { profile: { studentId: "student", name: "Миша", email: "student@example.test" }, lessons: [] });
    if (path === "/api/v1/me/rewards") return fill(route, rewards);
    if (path === "/api/v1/me/homework") return fill(route, { assignments: [] });
    if (path === "/api/v1/me/schedule") return fill(route, { occurrences: [] });
    if (path === "/api/v1/me/courses") return fill(route, { current: null });
    if (path === "/api/v1/me/boss") return fill(route, { course: { id: "course", title: "Основы Python" }, bosses: [] });
    if (path === "/api/v1/me/shop") return fill(route, shopState(owned));
    if (path === "/api/v1/me/shop/items/frame_gold/purchase" && request.method() === "POST") {
      const key = request.headers()["x-idempotency-key"];
      if (!key) throw new Error("Idempotency key missing");
      keys.push(key);
      if (keys.length === 1) return fill(route, { error: { code: "temporarily_unavailable", message: "Временная ошибка сети. Повтори попытку." } }, 503);
      owned = true;
      const state = shopState(true);
      return fill(route, { entry: state.inventory[1], balance: state.balance, replayed: true });
    }
    return fill(route, {});
  });
  await page.goto(`${base}/app/student/shop?view=inventory`);
  await page.getByRole("heading", { name: "Инвентарь", level: 1 }).waitFor();
  const buy = page.getByTestId("shop-item-frame_gold").getByRole("button", { name: /Купить «Золотая рамка»/ });
  await buy.click();
  await page.getByText(/Покупка не подтверждена|Временная ошибка|Не удалось выполнить/).first().waitFor();
  const storedAfterFail = await page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("tf-student-pending-purchases:")).length);
  if (storedAfterFail !== 1) throw new Error(`Pending purchase key not persisted: ${storedAfterFail}`);
  await page.reload();
  await page.getByRole("heading", { name: "Инвентарь", level: 1 }).waitFor();
  await page.getByTestId("shop-item-frame_gold").getByRole("button", { name: /Купить «Золотая рамка»/ }).click();
  await page.getByText("Покупка уже подтверждена ранее", { exact: false }).waitFor();
  await page.getByTestId("shop-coins").getByText("250", { exact: true }).waitFor();
  if (keys.length !== 2 || keys[0] !== keys[1]) throw new Error(`Idempotency key changed after reload: ${JSON.stringify(keys)}`);
  const storedAfterSuccess = await page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("tf-student-pending-purchases:")).length);
  if (storedAfterSuccess !== 0) throw new Error("Pending key not cleared after confirmed purchase");
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
  return { purchase: "same key reused after reload, replayed handled, key cleared, coins 250" };
}

async function checkLayerPreview() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const entries = [hero, frame, background, badge, accessory].map((item, index) => ({ item, purchasedAt: `2026-12-0${index + 1}T10:00:00.000Z`, equipped: true, pricePaidCoins: item.priceCoins }));
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") return fill(route, { user: { id: "student", email: "student@example.test", role: "student", emailConfirmed: true } });
    if (path === "/api/v1/me/learning") return fill(route, { profile: { studentId: "student", name: "Миша", email: "student@example.test" }, lessons: [] });
    if (path === "/api/v1/me/rewards") return fill(route, rewards);
    if (path === "/api/v1/me/homework") return fill(route, { assignments: [] });
    if (path === "/api/v1/me/schedule") return fill(route, { occurrences: [] });
    if (path === "/api/v1/me/courses") return fill(route, { current: null });
    if (path === "/api/v1/me/boss") return fill(route, { course: { id: "course", title: "Основы Python" }, bosses: [] });
    if (path === "/api/v1/me/shop") return fill(route, { balance, items: [frame, background, badge, accessory], inventory: entries, equipped: entries });
    return fill(route, {});
  });
  await page.goto(`${base}/app/student/shop?view=inventory`);
  await page.getByRole("heading", { name: "Инвентарь", level: 1 }).waitFor();
  const avatar = page.getByTestId("hero-avatar");
  await avatar.locator('[data-layer="frame"]').waitFor();
  const layers = await avatar.locator("[data-layer]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-layer")));
  if (JSON.stringify(layers) !== JSON.stringify(["background", "sprite", "frame", "badge", "accessory"])) throw new Error(`Unexpected avatar layers: ${JSON.stringify(layers)}`);
  const frameColor = await avatar.locator('[data-layer="frame"]').evaluate((node) => getComputedStyle(node).borderColor);
  if (frameColor !== "rgb(255, 211, 68)") throw new Error(`Frame layer is not painted gold: ${frameColor}`);
  const backgroundImage = await avatar.locator('[data-layer="background"]').evaluate((node) => getComputedStyle(node).backgroundImage);
  if (!backgroundImage.includes("linear-gradient")) throw new Error(`Background layer has no fill: ${backgroundImage}`);
  const badges = await page.locator(".tf-shop-layers li").count();
  if (badges !== 5) throw new Error(`Layer legend does not list all five slots: ${badges}`);
  await page.screenshot({ path: resolve(shots, "shop-layers-1440.png"), fullPage: true });
  await page.getByTestId("shop-item-badge_fox").getByRole("button", { name: "Примерить" }).click();
  await page.locator('.tf-shop-layers li.is-preview[data-slot="badge"]').waitFor();
  await page.getByText("Примерка: Значок лиса.", { exact: false }).waitFor();
  const stillFive = await avatar.locator("[data-layer]").count();
  if (stillFive !== 5) throw new Error(`Preview replaced more than one layer: ${stillFive}`);
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
  return { layerPreview: "background + sprite + frame + badge + accessory painted; preview swaps one slot and is highlighted" };
}

try {
  await checkAuth(1440, 1000);
  await checkAuth(390, 844);
  const results = [await checkScreens(1440, 1000), await checkScreens(390, 844), await checkPurchaseSurvivesReload(), await checkLayerPreview()];
  console.log(JSON.stringify(results));
} finally {
  await browser.close();
}
