/**
 * Сквозной браузерный сценарий общего серверного контура.
 * Нужны запущенные локальные Vite (5181, proxy → 3001) и backend + PostgreSQL.
 * Логины/пароли преподавателей берутся из окружения и не печатаются;
 * пароль ученика генерируется на время запуска и в отчёт не попадает.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE = (process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5181").replace(/\/$/, "");
const emailA = process.env.TUTOR_TEACHER_EMAIL ?? "stage14.teacher@example.test";
const passwordA = process.env.TUTOR_TEACHER_PASSWORD ?? process.env.TUTOR_E2E_PASSWORD;
if (!passwordA) throw new Error("TUTOR_TEACHER_PASSWORD (или TUTOR_E2E_PASSWORD) обязателен");

const SHOTS = path.resolve(process.env.TUTOR_SHOTS_DIR ?? "docs/rewrite/checks/stage14/shots");
const REPORT = path.resolve(process.env.TUTOR_REPORT ?? "docs/rewrite/checks/stage14/browser-report.json");
mkdirSync(SHOTS, { recursive: true });
mkdirSync(path.dirname(REPORT), { recursive: true });

const report = { startedAt: new Date().toISOString(), baseUrl: BASE, browser: "", passes: [], axes: [], overflows: [], screenshots: [], notes: [] };
const fatal = [];
let checks = 0;
function ok(value, message) {
  assert.ok(value, message);
  checks += 1;
}
function pass(message) {
  report.passes.push(message);
  console.log(`PASS ${message}`);
}
function sanitize(message) {
  return String(message).replace(/token=[A-Za-z0-9_-]+/g, "token=[redacted]").replace(/tf_session=[^;\s]+/g, "tf_session=[redacted]");
}
async function shot(page, name) {
  const file = path.join(SHOTS, name);
  // Снимки для документации не должны содержать одноразовую ссылку-приглашение и должны начинаться с верха страницы.
  // Само поле остаётся в интерфейсе рабочим; заменяем только его отображаемое значение перед снимком.
  await page.evaluate(() => {
    const invite = document.querySelector("#cloud-invite-link");
    if (invite instanceof HTMLInputElement) invite.value = "Ссылка скрыта на снимке";
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(80);
  await page.screenshot({ path: file, fullPage: true });
  report.screenshots.push(`${path.relative(path.resolve("docs/rewrite/checks"), path.join(SHOTS, name)).replaceAll("\\", "/")}`);
  console.log(`SHOT ${name}`);
}
async function axe(page, label) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  const entry = {
    label,
    violations: result.violations.map((item) => ({
      id: item.id, impact: item.impact, help: item.help,
      nodes: item.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
    })),
  };
  report.axes.push(entry);
  console.log(`${entry.violations.length === 0 ? "AXE OK" : "AXE FAIL"} ${label}: ${entry.violations.map((v) => `${v.id}/${v.impact}/${v.nodes.length}`).join(", ") || "0"}`);
  return entry.violations.length;
}
async function layoutCheck(page, label, expected = [1440, 768, 390, 320]) {
  for (const width of expected) {
    await page.setViewportSize({ width, height: width >= 1000 ? 900 : width >= 700 ? 1024 : 844 });
    await page.waitForTimeout(120);
    const metrics = await page.evaluate(() => {
      const overflowing = [];
      for (const element of document.querySelectorAll("body *")) {
        const rect = element.getBoundingClientRect();
        if (rect.width > 0 && rect.right > window.innerWidth + 1) {
          overflowing.push(`${element.tagName.toLowerCase()}.${String(element.className).split(" ").join(".")}`);
        }
      }
      return { innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, overflowing: overflowing.slice(0, 6) };
    });
    const entry = { label, ...metrics };
    report.overflows.push(entry);
    console.log(`LAYOUT ${label} ${width}: scrollWidth=${metrics.scrollWidth} overflowNodes=[${metrics.overflowing.join(", ")}]`);
    ok(metrics.scrollWidth <= metrics.innerWidth, `${label}: горизонтальный скролл на ${width}px (${metrics.scrollWidth} > ${metrics.innerWidth})`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
function watch(page, label) {
  const state = { consoleErrors: [], pageErrors: [], ignoreNetwork: false };
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (state.ignoreNetwork && /Failed to load resource|net::ERR|ERR_FAILED|ERR_ABORTED/i.test(text)) return;
    state.consoleErrors.push({ label, text });
  });
  page.on("pageerror", (error) => state.pageErrors.push({ label, text: error.message }));
  return state;
}

let browser;
let teacherState;
let studentState;
try {
  browser = await chromium.launch({ headless: true });
  report.browser = `Chromium ${browser.version()}`;

  // ---------- A. Страница входа и ошибки ----------
  const anonymous = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU", timezoneId: "Europe/Moscow", reducedMotion: "reduce" });
  const anonPage = await anonymous.newPage();
  const anonErrors = watch(anonPage, "anonymous");
  let pageErrorsBefore = fatal.length;
  let response = await anonPage.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  ok(response?.status() === 200, "GET /login: HTTP 200");
  await anonPage.getByRole("heading", { level: 1, name: "Войти в Tutor Flow" }).waitFor();
  ok(await axe(anonPage, "auth-login-1440") === 0, "axe /login 1440");
  await shot(anonPage, "login-1440.png");
  await anonPage.setViewportSize({ width: 390, height: 844 });
  ok(await axe(anonPage, "auth-login-390") === 0, "axe /login 390");
  await shot(anonPage, "login-390.png");
  await layoutCheck(anonPage, "login");
  ok(await axe(anonPage, "auth-login-320") === 0, "axe /login 320");

  await anonPage.locator("#cloud-login-email").fill("not-an-email");
  await anonPage.locator("#cloud-login-password").fill("");
  await anonPage.getByRole("button", { name: "Войти", exact: true }).click();
  await anonPage.getByText("Укажите корректный адрес почты.").waitFor();
  // Неверный пароль ожидаемо даёт HTTP 401, который Chromium пишет в консоль как Failed to load resource.
  anonErrors.ignoreNetwork = true;
  await anonPage.locator("#cloud-login-email").fill(emailA);
  await anonPage.locator("#cloud-login-password").fill("wrong-password-123");
  await anonPage.getByRole("button", { name: "Войти", exact: true }).click();
  await anonPage.getByText("Неверная почта или пароль.").waitFor();
  ok(anonPage.url().endsWith("/login"), "неверный пароль остаётся на /login");
  ok(anonErrors.consoleErrors.length === 0, `непредвиденные ошибки консоли на /login: ${JSON.stringify(anonErrors.consoleErrors)}`);
  anonErrors.ignoreNetwork = false;
  pass("Страница входа: 1440/390/320 без overflow, axe 0 нарушений, пустая/некорректная почта и неверный пароль показывают понятные ошибки");

  // ---------- B. Вход преподавателя, список и создание ученика ----------
  const teacherContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU", timezoneId: "Europe/Moscow", reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await teacherContext.newPage();
  teacherState = watch(page, "teacher");
  // Анонимный заход в кабинет и до входа ожидаемо получает 401 от /auth/me — это и есть проверка редиректа.
  teacherState.ignoreNetwork = true;
  response = await page.goto(`${BASE}/app/teacher`, { waitUntil: "networkidle" });
  ok(response?.status() === 200, "GET /app/teacher: HTTP 200");
  await page.waitForURL(`${BASE}/login`);
  await page.locator("#cloud-login-email").fill(emailA);
  await page.locator("#cloud-login-password").fill(passwordA);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.waitForURL(`${BASE}/app/teacher`);
  await page.getByRole("heading", { level: 1, name: "Ученики" }).waitFor();
  await page.getByRole("heading", { level: 1, name: "Ученики" }).waitFor();
  await page.waitForFunction(() => !document.body.innerText.includes("Загружаем учеников с сервера"));
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("heading", { level: 1, name: "Ученики" }).waitFor();
  await page.getByRole("button", { name: /Новый ученик/ }).waitFor();
  await page.waitForTimeout(100);
  teacherState.ignoreNetwork = false;
  ok(teacherState.consoleErrors.length === 0, `ошибки консоли после входа преподавателя: ${JSON.stringify(teacherState.consoleErrors)}`);
  pass("Вход преподавателя по приглашённому серверному аккаунту; сессия переживает reload; учительские API доступны");

  const suffix = `${Date.now()}-${randomBytes(3).toString("hex")}`;
  const studentEmail = `stage14.browser.${suffix}@example.test`;
  const studentName = "Ученик Браузерный Синтетический";
  const studentPassword = `Syn-${randomBytes(18).toString("base64url")}`;
  let postStudents = 0;
  const countCreate = (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/students") postStudents += 1;
  };
  page.on("request", countCreate);
  await page.getByRole("button", { name: "Новый ученик" }).click();
  await page.getByRole("heading", { level: 2, name: "Карточка и приглашение" }).waitFor();
  ok(await axe(page, "cloud-teacher-create-1440") === 0, "axe формы создания ученика 1440");
  await shot(page, "teacher-create-1440.png");
  await layoutCheck(page, "teacher-create");
  await page.getByRole("button", { name: "Создать ученика и приглашение" }).click();
  await page.getByText("Введите имя ученика.").waitFor();
  await page.getByText("Укажите корректную почту ученика.").waitFor();
  ok(postStudents === 0, "пустая форма не отправляет POST");
  await page.locator("#cloud-student-name").fill(studentName);
  await page.locator("#cloud-student-email").fill(studentEmail);
  await page.locator("#cloud-student-rate").fill("-10");
  await page.getByRole("button", { name: "Создать ученика и приглашение" }).click();
  await page.getByText("Ставка должна быть неотрицательным числом.").waitFor();
  ok(postStudents === 0, "отрицательная ставка не отправляет POST");
  await page.locator("#cloud-student-rate").fill("2100");
  await page.locator("#cloud-student-contacts").fill("telegram: @synthetic_stage14");
  await page.getByRole("button", { name: "Создать ученика и приглашение" }).click();
  await page.getByRole("heading", { level: 1, name: studentName }).waitFor({ timeout: 15000 });
  await page.getByRole("heading", { name: "Приглашение создано" }).waitFor();
  const inviteLink = await page.locator("#cloud-invite-link").inputValue();
  ok(inviteLink.startsWith(`${BASE}/join?token=`) && new URL(inviteLink).searchParams.get("token").length >= 64, "ссылка приглашения с одноразовым токеном");
  ok(postStudents === 1, "ровно один POST после успешной валидации");
  ok(await page.getByText("Аккаунт не активирован").count() >= 1, "новый ученик ожидает активации");
  await page.getByRole("button", { name: "Скопировать ссылку" }).click();
  await page.getByText("Ссылка скопирована в буфер обмена.").waitFor();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  ok(clipboard === inviteLink, "ссылка приглашения скопирована в буфер обмена");
  await shot(page, "teacher-detail-new-1440.png");
  pass("Создание ученика через UI: валидация до запроса, один POST, ссылка приглашения скопирована, аккаунт ждёт активации");

  // ---------- C. Уроки, валидация, идемпотентность при потерянном ответе ----------
  await page.getByRole("button", { name: "Сохранить урок" }).click();
  await page.getByText("Введите название урока.").waitFor();
  await page.getByText("Выберите дату урока.").waitFor();
  const lessonForm = {
    title: page.locator("#cloud-lesson-title"),
    date: page.locator("#cloud-lesson-date"),
    time: page.locator("#cloud-lesson-time"),
    duration: page.locator("#cloud-lesson-duration"),
  };
  const lessonRows = page.locator(".tf-cloud-lessons li");
  const firstTitle = "Урок через общий сервер: дроби";
  await lessonForm.title.fill(firstTitle);
  await lessonForm.date.fill("2027-03-10");
  await lessonForm.time.fill("14:30");
  await lessonForm.duration.fill("45");
  await page.getByRole("button", { name: "Сохранить урок" }).click();
  await page.getByText("Урок сохранён на сервере").waitFor({ timeout: 15000 });
  ok(await lessonRows.count() === 1, "первый урок появился в списке");
  ok((await lessonRows.first().innerText()).includes(firstTitle) && (await lessonRows.first().innerText()).includes("45 мин"), "карточка урока с названием и длительностью");
  ok(await lessonForm.title.inputValue() === "", "поле названия очищено после сохранения");
  await shot(page, "teacher-detail-lessons-1440.png");
  pass("Назначение урока: валидация пустых полей, сохранение, список и meta (название, 45 мин)");

  const secondTitle = "Урок после потерянного ответа сети";
  await lessonForm.title.fill(secondTitle);
  await lessonForm.date.fill("2027-03-11");
  await lessonForm.time.fill("15:00");
  await lessonForm.duration.fill("60");
  let dropped = false;
  let retryPosts = 0;
  const lessonUrlPattern = "**/api/v1/students/*/lessons";
  const dropOnce = async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    retryPosts += 1;
    if (!dropped) {
      dropped = true;
      // Сервер реально сохраняет урок, но клиент не получает ответа.
      const upstream = await route.fetch();
      await upstream.text();
      await route.abort("failed");
      return;
    }
    await route.continue();
  };
  await page.route(lessonUrlPattern, dropOnce);
  teacherState.ignoreNetwork = true;
  await page.getByRole("button", { name: "Сохранить урок" }).click();
  const lessonAlert = page.getByRole("alert").filter({ hasText: "Урок не сохранён" });
  await lessonAlert.waitFor({ timeout: 15000 });
  ok(dropped && retryPosts === 1, "первый запрос урока дошёл до сервера, ответ потерян");
  ok((await lessonAlert.innerText()).includes("Повторите отправку"), "интерфейс предлагает безопасно повторить отправку");
  await page.getByRole("button", { name: "Сохранить урок" }).click();
  await page.getByText("Урок сохранён на сервере").waitFor({ timeout: 15000 });
  await lessonAlert.waitFor({ state: "detached" });
  teacherState.ignoreNetwork = false;
  await page.unroute(lessonUrlPattern, dropOnce);
  ok(retryPosts === 2, "повтор отправлен с клиента");
  ok(await lessonRows.count() === 2, `после повтора ровно два урока (фактически ${await lessonRows.count()})`);
  ok(await page.getByText(secondTitle, { exact: true }).count() === 1, "повторный урок не продублирован");
  ok((await lessonRows.nth(1).innerText()).includes("Запланирован") && (await lessonRows.nth(1).innerText()).includes("60 мин"), "второй урок запланирован на 60 минут");
  pass("Потеря ответа сети: сервер сохранил урок, клиент показал ошибку и после повтора получил тот же урок без дубля");

  // ---------- D. Адаптивность и доступность карточки преподавателя ----------
  let countAxe = await axe(page, "cloud-teacher-detail-1440");
  ok(countAxe === 0, "axe карточки ученика 1440");
  await layoutCheck(page, "teacher-detail");
  await shot(page, "teacher-detail-1440.png");
  await page.setViewportSize({ width: 768, height: 1024 });
  await shot(page, "teacher-detail-768.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "teacher-detail-390.png");
  await page.waitForTimeout(100);
  countAxe = await axe(page, "cloud-teacher-detail-390");
  ok(countAxe === 0, "axe карточки ученика 390");
  await page.setViewportSize({ width: 320, height: 844 });
  await shot(page, "teacher-detail-320.png");
  countAxe = await axe(page, "cloud-teacher-detail-320");
  ok(countAxe === 0, "axe карточки ученика 320");
  await page.setViewportSize({ width: 1440, height: 900 });
  pass("Карточка ученика преподавателя: 1440/768/390/320 без горизонтального скролла и нарушений axe");

  // ---------- E. Ученик в отдельном контексте ----------
  const studentContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU", timezoneId: "Europe/Moscow", reducedMotion: "reduce" });
  const studentPage = await studentContext.newPage();
  studentState = watch(studentPage, "student");
  // Ожидаемо проверяем отказы 401/403 и повторный неправильный ввод; сетевые сообщения Chromium о них отфильтрованы.
  studentState.ignoreNetwork = true;
  response = await studentPage.goto(inviteLink, { waitUntil: "networkidle" });
  ok(response?.status() === 200, "GET /join: HTTP 200");
  await studentPage.getByRole("heading", { level: 1, name: "Создать пароль ученика" }).waitFor();
  countAxe = await axe(studentPage, "cloud-join-1440");
  ok(countAxe === 0, "axe /join 1440");
  await shot(studentPage, "join-1440.png");
  await layoutCheck(studentPage, "join");
  await studentPage.setViewportSize({ width: 390, height: 844 });
  countAxe = await axe(studentPage, "cloud-join-390");
  ok(countAxe === 0, "axe /join 390");
  await shot(studentPage, "join-390.png");
  await studentPage.setViewportSize({ width: 1440, height: 900 });

  await studentPage.locator("#cloud-join-password").fill(studentPassword);
  await studentPage.locator("#cloud-join-repeat").fill(`${studentPassword}-other`);
  await studentPage.getByRole("button", { name: "Принять приглашение" }).click();
  await studentPage.getByText("Пароли не совпадают.").waitFor();
  ok(new URL(studentPage.url()).pathname === "/join", "несовпадение паролей остаётся на /join");
  await studentPage.locator("#cloud-join-repeat").fill(studentPassword);
  await studentPage.getByRole("button", { name: "Принять приглашение" }).click();
  await studentPage.waitForURL(`${BASE}/app/student`, { timeout: 15000 });
  await studentPage.getByRole("heading", { level: 1, name: "Мой профиль" }).waitFor();
  await studentPage.getByRole("heading", { level: 2, name: studentName }).waitFor({ timeout: 15000 });
  const studentBody = await studentPage.locator("body").innerText();
  ok(studentBody.includes(studentName) && studentBody.includes(studentEmail), "профиль ученика: своё имя и почта");
  ok(!studentBody.includes(emailA), "профиль ученика не показывает почту преподавателя");
  ok(!studentBody.includes("Ученик Серверный Альфа") && !studentBody.includes("Ученик Серверный Бета"), "профиль ученика не показывает чужих учеников");
  ok(await studentPage.locator(".tf-cloud-lessons li").count() === 2, "ученик видит два назначенных ему урока");
  const studentLessons = await studentPage.locator(".tf-cloud-lessons").innerText();
  ok(studentLessons.includes(firstTitle) && studentLessons.includes(secondTitle), "ученик видит оба своих урока");
  await studentPage.reload({ waitUntil: "networkidle" });
  await studentPage.getByRole("heading", { level: 1, name: "Мой профиль" }).waitFor();
  await studentPage.getByRole("heading", { level: 2, name: studentName }).waitFor({ timeout: 15000 });
  ok(await studentPage.locator(".tf-cloud-lessons li").count() === 2, "сессия и данные ученика переживают reload");
  await studentPage.waitForTimeout(100);
  studentState.ignoreNetwork = false;
  ok(studentState.consoleErrors.length === 0, `ошибки консоли ученика: ${JSON.stringify(studentState.consoleErrors)}`);
  await shot(studentPage, "student-profile-1440.png");
  countAxe = await axe(studentPage, "cloud-student-profile-1440");
  ok(countAxe === 0, "axe профиля ученика 1440");
  await layoutCheck(studentPage, "student-profile");
  await studentPage.setViewportSize({ width: 768, height: 1024 });
  await shot(studentPage, "student-profile-768.png");
  await studentPage.setViewportSize({ width: 390, height: 844 });
  countAxe = await axe(studentPage, "cloud-student-profile-390");
  ok(countAxe === 0, "axe профиля ученика 390");
  await shot(studentPage, "student-profile-390.png");
  await studentPage.setViewportSize({ width: 320, height: 844 });
  await shot(studentPage, "student-profile-320.png");
  await studentPage.setViewportSize({ width: 1440, height: 900 });
  pass("Ученик в отдельном браузерном контексте: приглашение, проверка паролей, вход, профиль с двумя своими уроками, reload");

  studentState.ignoreNetwork = true;
  await studentPage.goto(`${BASE}/app/teacher`, { waitUntil: "networkidle" });
  await studentPage.waitForURL(`${BASE}/app/student`);
  await studentPage.getByRole("heading", { level: 1, name: "Мой профиль" }).waitFor();
  ok(await studentPage.getByRole("button", { name: /Новый ученик/ }).count() === 0, "ученик не видит учительскую кнопку создания");
  const studentApiStatus = await studentPage.evaluate(async () => (await fetch("/api/v1/students")).status);
  ok(studentApiStatus === 403, `GET /api/v1/students из сессии ученика → 403 (получено ${studentApiStatus})`);
  const ownApi = await studentPage.evaluate(async () => {
    const r = await fetch("/api/v1/me/learning");
    const data = await r.json();
    return { status: r.status, email: data?.profile?.email, count: data?.lessons?.length };
  });
  ok(ownApi.status === 200 && ownApi.email === studentEmail && ownApi.count === 2, "ученик читает только собственный /me/learning");
  await studentPage.waitForTimeout(100);
  studentState.ignoreNetwork = false;
  await shot(studentPage, "student-own-profile-after-guard-1440.png");
  pass("Права в браузере: учительский маршрут перенаправляет ученика в его профиль, учительские API отвечают 403, свой API — 200 только со своими данными");

  // ---------- F. Общие данные: преподаватель добавляет урок, ученик обновляет профиль ----------
  await page.setViewportSize({ width: 1440, height: 900 });
  const thirdTitle = "Урок после входа ученика";
  await lessonForm.title.fill(thirdTitle);
  await lessonForm.date.fill("2027-03-12");
  await lessonForm.time.fill("16:00");
  await lessonForm.duration.fill("30");
  await page.getByRole("button", { name: "Сохранить урок" }).click();
  await page.getByText(thirdTitle, { exact: true }).waitFor({ timeout: 15000 });
  ok(await lessonRows.count() === 3, "преподаватель сохранил третий урок");
  ok(await lessonForm.title.inputValue() === "", "форма урока очищена после сохранения третьего урока");

  ok(await studentPage.locator(".tf-cloud-lessons li").count() === 2, "без обновления ученик ещё видит прежние два урока");
  await studentPage.getByRole("button", { name: "Обновить", exact: true }).click();
  await studentPage.getByText(thirdTitle, { exact: true }).waitFor({ timeout: 15000 });
  ok(await studentPage.locator(".tf-cloud-lessons li").count() === 3, "после «Обновить» ученик видит третий урок преподавателя");
  await shot(studentPage, "student-profile-three-lessons-1440.png");

  let failStudent = false;
  const failStudentRoute = async (route) => {
    if (failStudent && route.request().method() === "GET") return route.abort("failed");
    await route.continue();
  };
  await studentPage.route("**/api/v1/me/learning", failStudentRoute);
  studentState.ignoreNetwork = true;
  failStudent = true;
  await studentPage.getByRole("button", { name: "Обновить", exact: true }).click();
  await studentPage.getByRole("alert").filter({ hasText: "Данные могли устареть" }).waitFor({ timeout: 15000 });
  ok(await studentPage.getByRole("heading", { level: 1, name: "Мой профиль" }).isVisible(), "при ошибке обновления профиль остаётся видимым");
  ok(await studentPage.locator(".tf-cloud-lessons li").count() === 3, "при ошибке обновления показанные ранее уроки не исчезают");
  await shot(studentPage, "student-offline-refresh-1440.png");
  failStudent = false;
  await studentPage.getByRole("button", { name: "Обновить", exact: true }).click();
  await studentPage.getByRole("alert").filter({ hasText: "Данные могли устареть" }).waitFor({ state: "detached", timeout: 15000 });
  await studentPage.waitForTimeout(150);
  studentState.ignoreNetwork = false;
  await studentPage.unroute("**/api/v1/me/learning", failStudentRoute);
  ok(await studentState.consoleErrors.length === 0, `ошибки консоли ученика после сетевого сбоя: ${JSON.stringify(studentState.consoleErrors)}`);
  pass("Общие данные: урок преподавателя появляется у ученика после «Обновить»; при обрыве сети остаются прежние данные и предупреждение «Данные могли устареть», повтор успешен");

  // Выход ученика завершает только его сессию.
  await studentPage.locator(".tf-cloud-sidebar").getByRole("button", { name: "Выйти" }).click();
  await studentPage.waitForURL(`${BASE}/login`);
  const loggedOutStudent = await studentPage.evaluate(async () => (await fetch("/api/v1/me/learning")).status);
  ok(loggedOutStudent === 401, `после выхода ученика /me/learning → 401 (получено ${loggedOutStudent})`);
  await studentPage.goto(`${BASE}/app/student`, { waitUntil: "networkidle" });
  await studentPage.waitForURL(`${BASE}/login`);
  pass("Выход ученика: возврат на /login, /me/learning → 401, закрытый маршрут перенаправляет на вход");

  // ---------- G. Список преподавателя: адаптивность, сбой обновления, выход ----------
  await page.getByRole("button", { name: "К списку учеников" }).click();
  await page.getByRole("heading", { level: 1, name: "Ученики" }).waitFor();
  // Список сервер отдаёт от новых к старым; возврат обновляет данные асинхронно, поэтому ждём актуальную строку.
  const studentRow = page.locator(".tf-cloud-student-card").first();
  await page.waitForFunction((name) => {
    const first = document.querySelector(".tf-cloud-student-card");
    return first instanceof HTMLElement && first.innerText.includes(name) && first.innerText.includes("Аккаунт подключён");
  }, studentName, { timeout: 15000 });
  ok((await studentRow.innerText()).includes(studentName) && (await studentRow.innerText()).includes("Аккаунт подключён"), "в списке ученик отмечен как подключивший аккаунт");
  ok(await page.locator(".tf-cloud-lessons li").count() === 0, "список не содержит карточку уроков открытого ранее ученика");

  let failList = false;
  const failListRoute = async (route) => {
    const url = new URL(route.request().url());
    if (failList && route.request().method() === "GET" && url.pathname === "/api/v1/students") return route.abort("failed");
    await route.continue();
  };
  await page.route("**/api/v1/students**", failListRoute);
  teacherState.ignoreNetwork = true;
  failList = true;
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Список мог устареть" }).waitFor({ timeout: 15000 });
  ok(await studentRow.isVisible(), "при ошибке список остаётся видимым");
  await shot(page, "teacher-offline-list-1440.png");
  failList = false;
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Список мог устареть" }).waitFor({ state: "detached", timeout: 15000 });
  await page.waitForTimeout(150);
  teacherState.ignoreNetwork = false;
  await page.unroute("**/api/v1/students**", failListRoute);
  pass("Сбой обновления списка преподавателя: прежние карточки сохранены, показано предупреждение, повтор загрузил актуальные данные");

  countAxe = await axe(page, "cloud-teacher-list-1440");
  ok(countAxe === 0, "axe списка учеников 1440");
  await shot(page, "teacher-list-1440.png");
  await layoutCheck(page, "teacher-list");
  await page.setViewportSize({ width: 768, height: 1024 });
  await shot(page, "teacher-list-768.png");
  await page.setViewportSize({ width: 390, height: 844 });
  countAxe = await axe(page, "cloud-teacher-list-390");
  ok(countAxe === 0, "axe списка учеников 390");
  await shot(page, "teacher-list-390.png");
  await page.setViewportSize({ width: 320, height: 844 });
  await page.waitForTimeout(100);
  countAxe = await axe(page, "cloud-teacher-list-320");
  ok(countAxe === 0, "axe списка учеников 320");
  await shot(page, "teacher-list-320.png");
  await page.setViewportSize({ width: 1440, height: 900 });
  pass("Список учеников преподавателя: 1440/768/390/320 без горизонтального скролла и нарушений axe");

  ok(teacherState.consoleErrors.length === 0, `ошибки консоли преподавателя: ${JSON.stringify(teacherState.consoleErrors)}`);
  ok(teacherState.pageErrors.length === 0, `необработанные ошибки страницы преподавателя: ${JSON.stringify(teacherState.pageErrors)}`);
  ok(studentState.pageErrors.length === 0, `необработанные ошибки страницы ученика: ${JSON.stringify(studentState.pageErrors)}`);

  await page.locator(".tf-cloud-sidebar").getByRole("button", { name: "Выйти" }).click();
  await page.waitForURL(`${BASE}/login`);
  const loggedOutTeacher = await page.evaluate(async () => (await fetch("/api/v1/students")).status);
  ok(loggedOutTeacher === 401, `после выхода преподавателя /api/v1/students → 401 (получено ${loggedOutTeacher})`);
  pass("Выход преподавателя: возврат на /login, учительские данные больше не доступны (401)");

  // ---------- H. Первый экран при недоступном сервере и повтор ----------
  const gateAnon = await anonymous.newPage();
  const gateErrors = watch(gateAnon, "gate-anon");
  gateErrors.ignoreNetwork = true;
  await gateAnon.route("**/api/v1/auth/me", (route) => route.abort("failed"));
  await gateAnon.goto(`${BASE}/app/teacher`, { waitUntil: "domcontentloaded" });
  await gateAnon.getByText("Нет связи с сервером").waitFor({ timeout: 15000 });
  ok(await gateAnon.getByRole("button", { name: "Повторить" }).isVisible(), "при недоступном сервере есть кнопка Повторить");
  await shot(gateAnon, "teacher-server-unavailable-1440.png");
  await gateAnon.unroute("**/api/v1/auth/me");
  await gateAnon.getByRole("button", { name: "Повторить" }).click();
  await gateAnon.waitForURL(`${BASE}/login`, { timeout: 15000 });
  await gateAnon.getByRole("heading", { level: 1, name: "Войти в Tutor Flow" }).waitFor();
  ok(gateErrors.pageErrors.length === 0, "нет необработанных ошибок при недоступном сервере");
  pass("Недоступный сервер на входе в кабинет: понятный экран «Нет связи с сервером», кнопка Повторить; после восстановления — переход на вход");

  ok(anonErrors.pageErrors.length === 0 && gateErrors.pageErrors.length === 0, "нет необработанных ошибок анонимных страниц");
  console.log("STAGE14 BROWSER FLOW PASSED");
  console.log(`SUMMARY ${report.passes.length} passes, ${checks} checks, ${report.axes.length} axe audits`);
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
} catch (error) {
  console.error(`STAGE14 BROWSER FAILED: ${sanitize(error?.stack ?? error)}`);
  report.error = sanitize(String(error?.message ?? error));
  if (report.error.includes("horizontal") || report.error.includes("горизонтальный")) report.error = report.error;
}
finally {
  report.finishedAt = new Date().toISOString();
  report.checks = checks;
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  if (browser) await browser.close();
}
if (report.error) process.exit(1);
