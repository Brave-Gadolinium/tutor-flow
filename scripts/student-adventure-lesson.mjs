import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const base = process.env.STUDENT_ADVENTURE_URL ?? "http://127.0.0.1:5198";
const shots = resolve("docs/rewrite/checks/student-adventure");
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true });
const errors = [];

const theoryQuestions = [{ id: "q1", position: 1, prompt: "Сколько раз выполнится range(3)?", options: [{ id: "a", position: 1, text: "Три раза" }, { id: "b", position: 2, text: "Два раза" }] }];
const content = {
  title: "Циклы в Python",
  blocks: [
    { id: "t1", type: "text", text: "Цикл повторяет действие несколько раз подряд." },
    { id: "t2", type: "code", language: "python", code: "for n in range(3):\n    print(n)" },
  ],
  sections: [
    { id: "s1", title: "Первый шаг", blockIds: ["t1"] },
    { id: "s2", title: "Второй шаг", blockIds: ["t2"] },
  ],
};
let activeAttempt = null;
let history = [];
let starts = 0;
let answers = [];
const balance = { coins: 350, xp: 1240, level: 7, xpIntoLevel: 40, xpForNextLevel: 100, xpToNextLevel: 60 };
const nodes = [{ id: "cycles", title: "Циклы", kind: "lesson", position: 1, status: "in_progress", prerequisiteNodeIds: [], requiredLevel: 1, courseId: "course", description: "Описание: Циклы", revision: 1, theory: { materialId: "material", isPublished: true, requiredForProgression: false, testPassed: false, passedAt: null, attemptsCount: 0, gatingActive: false } }];
const course = { id: "course", title: "Основы Python", description: "", isActive: true, revision: 1, createdAt: "", updatedAt: "", rewardConfig: {} };
const theory = () => ({
  courseId: "course", nodeId: "cycles", materialId: "material", content, questions: theoryQuestions,
  material: { id: "material", revision: 1, title: "Циклы в Python", isPublished: true, requiredForProgression: false, thresholdPercent: 70, passScore: 1, questionCount: 1, maxScore: 1, rewardCoins: 10, rewardXp: 10, canStart: true, updatedAt: "2027-01-01T10:00:00Z" },
  progress: { studiedSectionIds: [], studiedCount: 0, totalSections: 2, percent: 0, complete: false, sections: [{ id: "s1", title: "Первый шаг", studied: false, studiedAt: null }, { id: "s2", title: "Второй шаг", studied: false, studiedAt: null }] },
  test: { requiredForProgression: false, isPublished: true, gating: false, passed: history.some((h) => h.passed), passedAt: null, attemptsCount: history.length, bestScore: null, lastAttempt: history.at(-1) ?? null },
  activeAttempt,
});
const fill = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/auth/me") return fill(route, { user: { id: "student", email: "student@example.test", role: "student", emailConfirmed: true } });
    if (path === "/api/v1/me/courses") return fill(route, { current: { course, nodes, level: 7, completedCount: 0, total: 1 } });
    if (path === "/api/v1/me/learning") return fill(route, { profile: { studentId: "student", name: "Миша", email: "student@example.test" }, lessons: [] });
    if (path === "/api/v1/me/rewards") return fill(route, { balance, transactions: [], achievements: [] });
    if (path === "/api/v1/me/schedule") return fill(route, { occurrences: [] });
    if (path === "/api/v1/me/homework") return fill(route, { assignments: [] });
    if (path === "/api/v1/me/boss") return fill(route, { course: { id: "course", title: course.title }, bosses: [] });
    if (path === "/api/v1/me/shop") return fill(route, { balance, items: [], inventory: [], equipped: [] });
    if (path === "/api/v1/me/courses/course/nodes/cycles/theory") return fill(route, theory());
    if (path === "/api/v1/me/courses/course/nodes/cycles/theory/attempts" && request.method() === "GET") return fill(route, { courseId: "course", nodeId: "cycles", materialId: "material", attempts: history });
    if (path === "/api/v1/me/courses/course/nodes/cycles/theory/attempts" && request.method() === "POST") {
      starts++;
      activeAttempt = { id: `attempt-${starts}`, attemptNumber: starts, status: "in_progress", startedAt: "2027-01-01T10:00:00Z", thresholdPercent: 70, passScore: 1, questionCount: 1, maxScore: 1, rewardCoins: 10, rewardXp: 10, answeredCount: 0, questions: theoryQuestions, answers: [] };
      return fill(route, { attempt: activeAttempt, resumed: false });
    }
    if (path.endsWith("/theory/attempts/attempt-1/answers") || path.endsWith("/theory/attempts/attempt-2/answers")) {
      const body = request.postDataJSON();
      answers.push(body);
      const correct = body.optionId === "a";
      const passed = correct;
      if (correct) { balance.coins += 10; balance.xp += 10; }
      const verdict = { id: activeAttempt.id, attemptNumber: activeAttempt.attemptNumber, status: passed ? "passed" : "failed", startedAt: activeAttempt.startedAt, completedAt: "2027-01-01T10:05:00Z", thresholdPercent: 70, passScore: 1, maxScore: 1, score: correct ? 1 : 0, scorePercent: correct ? 100 : 0, passed, rewardGranted: correct, rewardCoins: correct ? 10 : 0, rewardXp: correct ? 10 : 0 };
      history.push({ ...verdict, answers: [{ questionId: "q1", questionPosition: 1, prompt: theoryQuestions[0].prompt, selectedOptionId: body.optionId, selectedOptionText: body.optionId === "a" ? "Три раза" : "Два раза", correctOptionId: "a", correctOptionText: "Три раза", correct, answeredAt: "2027-01-01T10:05:00Z", explanation: "range(3) даёт 0, 1 и 2." }] });
      activeAttempt = null;
      return fill(route, { answer: { questionId: "q1", selectedOptionId: body.optionId, correct, correctOptionId: "a", explanation: "range(3) даёт 0, 1 и 2.", answeredAt: "2027-01-01T10:05:00Z", replayed: false }, progress: { answeredCount: 1, questionCount: 1, score: correct ? 1 : 0, status: passed ? "passed" : "failed", finished: true, passed, passScore: 1, thresholdPercent: 70 }, result: { finished: true, status: passed ? "passed" : "failed", passed, score: correct ? 1 : 0, maxScore: 1, passScore: 1, thresholdPercent: 70, scorePercent: correct ? 100 : 0, reward: { coins: correct ? 10 : 0, xp: correct ? 10 : 0, granted: correct, alreadyGranted: false } } });
    }
    if (path.endsWith("/theory/progress")) return fill(route, { progress: theory().progress, alreadyStudied: false });
    return fill(route, {});
  });
  await page.goto(`${base}/app/student?node=cycles`);
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("student-theory").waitFor();
  const visibleText = async (text) => await dialog.getByText(text, { exact: false }).isVisible();
  if (!(await visibleText("Цикл повторяет действие несколько раз подряд."))) throw new Error("Первый раздел не показан");
  if (await dialog.getByText("for n in range(3):", { exact: false }).isVisible().catch(() => false)) throw new Error("Второй раздел виден одновременно с первым");
  const stepAssert = async (label) => {
    const current = await dialog.locator(".tf-theory-steps li.is-current").innerText();
    if (!current.includes(label)) throw new Error(`Активный шаг «${current.trim()}», ожидался «${label}»`);
  };
  await stepAssert("Теория");
  await dialog.getByRole("button", { name: "Следующий раздел →" }).click();
  await dialog.getByText("Второй шаг", { exact: true }).waitFor();
  if (!(await dialog.getByText("for n in range(3):", { exact: false }).isVisible())) throw new Error("Второй раздел не показан");
  if (await visibleText("Цикл повторяет действие несколько раз подряд.")) throw new Error("Первый раздел остался на экране второго");
  await dialog.getByText("Раздел 2 из 2").waitFor();
  await dialog.getByRole("button", { name: "← Назад" }).click();
  await dialog.getByText("Цикл повторяет действие несколько раз подряд.").waitFor();
  await dialog.getByRole("button", { name: "Следующий раздел →" }).click();
  await dialog.getByRole("button", { name: "К мини-тесту →" }).click();
  await dialog.getByTestId("theory-intro").waitFor();
  await stepAssert("Мини-тест");
  await dialog.getByRole("button", { name: "← К теории" }).click();
  await dialog.getByText("Второй шаг", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "К мини-тесту →" }).click();
  await dialog.getByRole("button", { name: "Начать мини-тест" }).click();
  await dialog.getByTestId("theory-test").waitFor();
  await page.screenshot({ path: resolve(shots, "lesson-question-1440.png"), fullPage: true });
  await dialog.getByRole("radio", { name: "Два раза" }).check();
  await dialog.getByRole("button", { name: "Проверить", exact: true }).click();
  await dialog.getByTestId("theory-result").waitFor();
  await dialog.getByText("Порог не достигнут", { exact: false }).waitFor();
  await stepAssert("Итог");
  if (answers[0]?.optionId !== "b") throw new Error(`Неверный ответ ушёл не с тем optionId: ${JSON.stringify(answers[0])}`);
  await page.screenshot({ path: resolve(shots, "lesson-result-failed-1440.png"), fullPage: true });
  await dialog.getByRole("button", { name: "Пройти ещё раз" }).click();
  await dialog.getByTestId("theory-test").waitFor();
  await dialog.getByText("попытка №2", { exact: false }).waitFor();
  await dialog.getByRole("radio", { name: "Три раза" }).check();
  await dialog.getByRole("button", { name: "Проверить", exact: true }).click();
  await dialog.getByText("Награда начислена", { exact: false }).waitFor();
  await dialog.getByText("Порог пройден", { exact: false }).waitFor();
  await page.getByRole("link", { name: /1250 XP/ }).waitFor();
  if (answers.length !== 2 || answers[1]?.optionId !== "a") throw new Error(`Повторная попытка ушла неверно: ${JSON.stringify(answers)}`);
  await page.screenshot({ path: resolve(shots, "lesson-result-passed-1440.png"), fullPage: true });
  await dialog.getByRole("button", { name: "К описанию теста" }).click();
  await dialog.getByTestId("theory-intro").waitFor();
  await stepAssert("Мини-тест");
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
  console.log(JSON.stringify({ lesson: "theory sections one-by-one with back/next; test intro back; wrong answer failed; retry passed and reward granted", starts, answers, screenshots: ["lesson-question-1440.png", "lesson-result-failed-1440.png", "lesson-result-passed-1440.png"] }));
} finally {
  await browser.close();
}
