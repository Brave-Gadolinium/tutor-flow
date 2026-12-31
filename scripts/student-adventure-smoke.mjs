import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const base = process.env.STUDENT_ADVENTURE_URL ?? "http://127.0.0.1:5197";
const shots = resolve("docs/rewrite/checks/student-adventure");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true });
const nodes = [
  { id: "variables", title: "Переменные", kind: "lesson", position: 1, status: "completed", prerequisiteNodeIds: [], requiredLevel: 1 },
  { id: "cycles", title: "Циклы", kind: "lesson", position: 2, status: "in_progress", prerequisiteNodeIds: ["variables"], requiredLevel: 1 },
  { id: "lists", title: "Списки", kind: "practice", position: 3, status: "locked", prerequisiteNodeIds: ["cycles"], requiredLevel: 1 },
  { id: "boss", title: "Страж замка", kind: "boss", position: 4, status: "locked", prerequisiteNodeIds: ["lists"], requiredLevel: 2 },
  { id: "functions", title: "Функции", kind: "lesson", position: 5, status: "available", prerequisiteNodeIds: ["variables"], requiredLevel: 1 },
].map((node) => ({ ...node, courseId: "course", description: `Описание: ${node.title}`, revision: 1 }));
nodes.find((node) => node.id === "cycles").theory = { materialId: "material", isPublished: true, requiredForProgression: false, testPassed: false, passedAt: null, attemptsCount: 0, gatingActive: false };
const course = { id: "course", title: "Основы Python", description: "", isActive: true, revision: 1, createdAt: "", updatedAt: "", rewardConfig: {} };
const balance = { coins: 350, xp: 1240, level: 7, xpIntoLevel: 40, xpForNextLevel: 100, xpToNextLevel: 60 };
const theory = {
  courseId: "course", nodeId: "cycles", materialId: "material",
  content: { title: "Циклы в Python", blocks: [{ id: "code", type: "code", language: "python", code: "for n in range(3):\n    print(n)" }], sections: [{ id: "section", title: "Повторение", blockIds: ["code"] }] },
  questions: [{ id: "question", position: 1, prompt: "Сколько повторений?", options: [{ id: "a", position: 1, text: "Три" }, { id: "b", position: 2, text: "Два" }] }],
  material: { id: "material", revision: 1, title: "Циклы в Python", isPublished: true, requiredForProgression: false, thresholdPercent: 70, passScore: 1, questionCount: 1, maxScore: 1, rewardCoins: 10, rewardXp: 10, canStart: true, updatedAt: "2027-01-01T10:00:00Z" },
  progress: { studiedSectionIds: [], studiedCount: 0, totalSections: 1, percent: 0, complete: false, sections: [{ id: "section", title: "Повторение", studied: false, studiedAt: null }] },
  test: { requiredForProgression: false, isPublished: true, gating: false, passed: false, passedAt: null, attemptsCount: 0, bestScore: null, lastAttempt: null }, activeAttempt: null,
};

const scheduledLesson = { id: "lesson-1", title: "Практика циклов", startsAt: new Date(Date.now() + 86_400_000).toISOString(), durationMin: 45, status: "scheduled" };
const sampleAchievement = { id: "ach-1", code: "first_step", title: "Первый шаг", description: "Первый пройденный урок.", iconId: "star", rewardCoins: 20, rewardXp: 10, unlockedAt: "2026-12-29T10:00:00.000Z" };
const sampleAssignment = { id: "hw-1", studentId: "student", courseNodeId: "variables", courseNodeTitle: "Переменные", title: "Ключи и переменные", description: "Посчитай ключи.", dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), status: "assigned", revision: 1, rewardRevision: 1, rewardTier: "standard", coinsAwarded: 0, xpAwarded: 0, teacherComment: "", submittedAt: null, reviewedAt: null, createdAt: "2026-12-28T10:00:00.000Z", updatedAt: "2026-12-28T10:00:00.000Z" };

async function check(width, height) {
  nodes.find((node) => node.id === "functions").status = "available";
  balance.coins = 350; balance.xp = 1240;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  let starts = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let response;
    if (path === "/api/v1/auth/me") response = { user: { id: "student", email: "student@example.test", role: "student", emailConfirmed: true } };
    else if (path === "/api/v1/me/courses") response = { current: { course, nodes, level: 7, completedCount: 1, total: nodes.length } };
    else if (path === "/api/v1/me/learning") response = { profile: { studentId: "student", name: "Миша", email: "student@example.test" }, lessons: [scheduledLesson] };
    else if (path === "/api/v1/me/rewards") response = { balance, transactions: [], achievements: [sampleAchievement, { ...sampleAchievement, id: "ach-2", code: "second", title: "Мастер циклов", unlockedAt: null }] };
    else if (path === "/api/v1/me/schedule") response = { occurrences: [] };
    else if (path === "/api/v1/me/homework") response = { assignments: [sampleAssignment] };
    else if (path === "/api/v1/me/boss") response = { course: { id: "course", title: course.title }, bosses: [] };
    else if (path === "/api/v1/me/shop") response = { balance, items: [], inventory: [], equipped: [] };
    else if (path.endsWith("/nodes/cycles/theory")) response = theory;
    else if (path.endsWith("/nodes/cycles/theory/attempts") && route.request().method() === "POST") response = { attempt: { id: "attempt", attemptNumber: 1, status: "in_progress", startedAt: "2027-01-01T10:00:00Z", thresholdPercent: 70, passScore: 1, questionCount: 1, maxScore: 1, rewardCoins: 10, rewardXp: 10, answeredCount: 0, questions: theory.questions, answers: [] }, resumed: false };
    else if (path.endsWith("/nodes/cycles/theory/attempts")) response = { courseId: "course", nodeId: "cycles", materialId: "material", attempts: [] };
    else if (path.endsWith("/nodes/cycles/theory/attempts/attempt/answers")) { balance.coins += 10; balance.xp += 10; response = { answer: { questionId: "question", selectedOptionId: "a", correct: true, correctOptionId: "a", explanation: "Три значения.", answeredAt: "2027-01-01T10:05:00Z", replayed: false }, progress: { answeredCount: 1, questionCount: 1, score: 1, status: "passed", finished: true, passed: true, passScore: 1, thresholdPercent: 70 }, result: { finished: true, status: "passed", passed: true, score: 1, maxScore: 1, passScore: 1, thresholdPercent: 70, scorePercent: 100, reward: { coins: 10, xp: 10, granted: true, alreadyGranted: false } } }; }
    else if (path.endsWith("/nodes/functions/start")) { starts++; nodes.find((node) => node.id === "functions").status = "in_progress"; response = { node: nodes.find((node) => node.id === "functions") }; }
    else response = {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await page.goto(`${base}/app/student`);
  await page.getByRole("heading", { name: "Карта мира" }).waitFor();
  await page.getByRole("button", { name: /Циклы.*Продолжить/ }).waitFor();
  if (width === 1440 || width === 390) {
    await page.getByText("Практика циклов").waitFor();
    await page.getByText("Ключи и переменные").waitFor();
    await page.locator(".tf-adventure-home-achievement").getByText("Первый шаг").waitFor();
    await page.getByRole("link", { name: /Открыть задания · 1/ }).waitFor();
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  if (overflow) throw new Error(`Horizontal overflow at ${width}px`);
  await page.screenshot({ path: resolve(shots, `map-${width}.png`), fullPage: true });
  if (width === 1440 || width === 390) {
    const axe = await new AxeBuilder({ page }).analyze();
    if (axe.violations.length) throw new Error(`Accessibility violations at ${width}px: ${axe.violations.map((item) => item.id).join(", ")}`);
  }
  const mapPosition = await page.locator(".tf-adventure-map__world").getAttribute("style");
  await page.getByRole("button", { name: /Списки.*Закрыто/ }).click();
  await page.getByRole("dialog").getByText("Сначала пройди: Циклы.").waitFor();
  if (width === 1440 || width === 390) {
    const axe = await new AxeBuilder({ page }).analyze();
    if (axe.violations.length) throw new Error(`Dialog accessibility violations at ${width}px: ${axe.violations.map((item) => item.id).join(", ")}`);
  }
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  if (await page.locator(".tf-adventure-map__world").getAttribute("style") !== mapPosition) throw new Error("Map moved after closing preview");
  await page.getByRole("button", { name: /Функции.*Можно начать/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Начать тему" }).click();
  await page.getByRole("dialog").getByText("Узел уже в работе.", { exact: false }).waitFor();
  if (starts !== 1) throw new Error(`Start called ${starts} times`);
  await page.getByRole("button", { name: "Вернуться на карту" }).click();
  await page.getByRole("button", { name: "Список", exact: true }).click();
  await page.getByRole("button", { name: /Циклы/ }).first().waitFor();
  await page.getByRole("button", { name: "Навыки", exact: true }).first().click();
  await page.getByRole("heading", { name: "Навыки" }).waitFor();
  await page.goto(`${base}/app/student?node=cycles`);
  await page.getByRole("dialog").getByRole("heading", { name: "Циклы", exact: true }).waitFor();
  await page.getByRole("dialog").getByTestId("student-theory").waitFor();
  await page.getByRole("dialog").getByText("for n in range(3):").waitFor();
  if (width === 1440 || width === 390) await page.screenshot({ path: resolve(shots, `theory-${width}.png`), fullPage: true });
  if (width === 1440) {
    await page.getByRole("dialog").getByRole("button", { name: /К мини-тесту/ }).click();
    await page.getByRole("dialog").getByTestId("theory-intro").waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Начать мини-тест" }).click();
    await page.getByRole("dialog").getByRole("radio", { name: "Три" }).check();
    await page.screenshot({ path: resolve(shots, "test-1440.png"), fullPage: true });
    await page.getByRole("dialog").getByRole("button", { name: "Проверить", exact: true }).click();
    await page.getByRole("dialog").getByText("Награда начислена").waitFor();
    await page.getByRole("link", { name: /1250 XP/ }).waitFor();
    await page.screenshot({ path: resolve(shots, "result-1440.png"), fullPage: true });
  }
  await page.getByRole("button", { name: "Вернуться на карту" }).click();
  await page.getByRole("heading", { name: "Карта мира" }).waitFor();
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
  return { width, overflow, errors: errors.length };
}

async function checkTeacher() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const response = path === "/api/v1/auth/me" ? { user: { id: "teacher", email: "teacher@example.test", role: "teacher", emailConfirmed: true } }
      : path === "/api/v1/students" ? { items: [], pagination: { total: 0 } } : { occurrences: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await page.goto(`${base}/app/teacher`);
  await page.getByRole("link", { name: /Мои ученики/ }).waitFor();
  if (await page.locator(".tf-student-adventure").count()) throw new Error("Student styles applied to teacher");
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) throw new Error("Teacher screen has horizontal overflow");
  await page.screenshot({ path: resolve(shots, "teacher-1440.png"), fullPage: true });
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
  return { teacher: "themed shell, no overflow", errors: 0 };
}

async function checkDirectHomework() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const response = path === "/api/v1/auth/me" ? { user: { id: "student", email: "student@example.test", role: "student", emailConfirmed: true } }
      : path === "/api/v1/me/learning" ? { profile: { studentId: "student", name: "Миша", email: "student@example.test" }, lessons: [] }
      : path === "/api/v1/me/rewards" ? { balance, transactions: [], achievements: [] }
      : path === "/api/v1/me/shop" ? { balance, items: [], inventory: [], equipped: [] }
      : path === "/api/v1/me/homework" ? { assignments: [] } : { occurrences: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await page.goto(`${base}/app/student/homework`);
  await page.getByRole("heading", { name: "Домашние задания" }).waitFor();
  const position = await page.locator(".tf-cloud-sidebar").evaluate((element) => getComputedStyle(element).position);
  if (position !== "fixed") throw new Error(`Student shell not styled on direct homework entry: ${position}`);
  if (await page.locator(".tf-adventure-course").count()) throw new Error("Map loaded on homework route");
  await context.close();
  return { directHomework: "student shell", mapMounted: false };
}

try { console.log(JSON.stringify([await check(1920, 1080), await check(1440, 900), await check(1280, 720), await check(1024, 768), await check(768, 1024), await check(390, 844), await check(320, 568), await checkTeacher(), await checkDirectHomework()])); }
finally { await browser.close(); }
