import { createServer } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";

import AxeBuilder from "@axe-core/playwright";
import { chromium } from "@playwright/test";

const mode = process.argv[2];
const ROOT = path.resolve("dist-rewrite-check");
const PORT = 5182;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"];
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

if (!["audit", "perf"].includes(mode)) {
  console.error("Использование: node scripts/stage9-runtime.mjs <audit|perf>");
  process.exit(2);
}
if (!existsSync(path.join(ROOT, "index.html"))) {
  console.error(
    "Нужна production-сборка: VITE_REWRITE_STUDENT_FORM=1 VITE_REWRITE_SHELL=1 npx vite build --outDir dist-rewrite-check",
  );
  process.exit(2);
}

function startStaticServer() {
  const server = createServer((request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? "/", ORIGIN).pathname);
      const relative = pathname.replace(/^\/+/, "");
      let file = path.resolve(ROOT, relative);
      if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
        response.writeHead(403).end("forbidden");
        return;
      }
      if (!existsSync(file) || statSync(file).isDirectory()) {
        // SPA-fallback для History API маршрутов; отсутствующие файлы с расширением — 404.
        if (path.extname(relative)) {
          response.writeHead(404).end("not found");
          return;
        }
        file = path.join(ROOT, "index.html");
      }
      const body = readFileSync(file);
      response.writeHead(200, {
        "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
        "Cache-Control": "no-store",
      });
      response.end(body);
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });
  return new Promise((resolve) => {
    server.listen(PORT, "127.0.0.1", () => resolve(server));
  });
}

function formatMs(value) {
  return `${value.toFixed(1)} мс`;
}

async function waitForTeacherShell(page) {
  await page.locator(".tf-shell").waitFor({ state: "visible", timeout: 15000 });
}

async function waitForStudents(page) {
  await page.getByRole("button", { name: /Артём/ }).waitFor({ state: "visible", timeout: 15000 });
}

async function runAudit(browser) {
  console.log("Этап 9 — axe-аудит production-сборки (Chromium, локальный стенд, синтетические данные).");
  console.log("Полная страница включает старый контент внутри оболочки T04; chrome — только новая оболочка.");
  console.log("Теги:", WCAG_TAGS.join(", "));

  const routes = [
    { path: "/", title: "Сегодня" },
    { path: "/calendar", title: "Расписание" },
    { path: "/students", title: "Ученики" },
    { path: "/teacher/courses", title: "Курсы" },
    { path: "/analytics", title: "Доходы" },
    { path: "/settings", title: "Настройки" },
  ];
  const viewports = [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ];
  const totals = new Map();
  let pagesWithViolations = 0;

  for (const viewport of viewports) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    for (const route of routes) {
      const page = await context.newPage();
      await page.goto(`${ORIGIN}${route.path}`, { waitUntil: "load" });
      await waitForTeacherShell(page);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(350);
      const full = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      const chrome = await new AxeBuilder({ page })
        .withTags(WCAG_TAGS)
        .include(".tf-sidebar")
        .include(".tf-mobile-bar")
        .include(".tf-topbar")
        .include(".tf-page-head")
        .include(".tf-mobile-nav")
        .analyze();
      if (full.violations.length > 0) {
        pagesWithViolations += 1;
      }
      console.log(
        `\n[${viewport.width}] ${route.title} (${route.path}): full=${full.violations.length}, chrome=${chrome.violations.length}`,
      );
      for (const violation of full.violations) {
        const key = `${violation.id}|${violation.impact ?? "unknown"}`;
        totals.set(key, (totals.get(key) ?? 0) + violation.nodes.length);
        const targets = violation.nodes
          .slice(0, 3)
          .map((node) => node.target.join(" "))
          .join("; ");
        console.log(
          `  full ${violation.id} [${violation.impact}] nodes=${violation.nodes.length}: ${violation.help} | ${targets}`,
        );
      }
      for (const violation of chrome.violations) {
        console.log(`  chrome ${violation.id} [${violation.impact}] nodes=${violation.nodes.length}`);
      }
      if (route.path === "/students") {
        await page.screenshot({
          path: `docs/rewrite/checks/stage9/students-${viewport.width}.png`,
          fullPage: false,
        });
      }
      await page.close();
    }
    await context.close();
  }

  // Отдельный ученический демо-режим: оболочка игры относится к прежнему UI.
  const studentContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await studentContext.addInitScript(() => {
    localStorage.setItem("tutor-flow:demo-role", "student");
  });
  const studentPage = await studentContext.newPage();
  await studentPage.goto(`${ORIGIN}/`, { waitUntil: "load" });
  await studentPage.locator(".game-shell").waitFor({ state: "visible", timeout: 15000 });
  await studentPage.waitForLoadState("networkidle");
  const student = await new AxeBuilder({ page: studentPage }).withTags(WCAG_TAGS).analyze();
  console.log(`\n[390] Ученик, игровая оболочка: full=${student.violations.length}`);
  for (const violation of student.violations) {
    const key = `${violation.id}|${violation.impact ?? "unknown"}`;
    totals.set(key, (totals.get(key) ?? 0) + violation.nodes.length);
    console.log(
      `  full ${violation.id} [${violation.impact}] nodes=${violation.nodes.length}: ${violation.help}`,
    );
  }
  await studentPage.screenshot({
    path: "docs/rewrite/checks/stage9/student-game-390.png",
    fullPage: false,
  });
  await studentContext.close();

  console.log(
    `\nИТОГО: страниц с нарушениями full=${pagesWithViolations} из ${routes.length * viewports.length} преподавательских; chrome-нарушений в T04 нет, если выше chrome=0.`,
  );
  console.log("Сводка нарушений full по правилам (страница × ширина, суммарно узлов):");
  for (const [key, nodes] of [...totals.entries()].sort()) {
    console.log(`  ${key}: ${nodes}`);
  }
}

function bundleReport() {
  const assets = path.join(ROOT, "assets");
  const files = readdirSync(assets)
    .filter((name) => /\.(js|css)$/.test(name))
    .sort();
  let jsRaw = 0;
  let jsGzip = 0;
  let cssRaw = 0;
  let cssGzip = 0;
  console.log("Размер production-бандла (raw / gzip):");
  for (const name of files) {
    const body = readFileSync(path.join(assets, name));
    const gzip = gzipSync(body, { level: 9 }).length;
    if (name.endsWith(".js")) {
      jsRaw += body.length;
      jsGzip += gzip;
    } else {
      cssRaw += body.length;
      cssGzip += gzip;
    }
    console.log(`  ${name}: ${(body.length / 1024).toFixed(1)} КиБ / ${(gzip / 1024).toFixed(1)} КиБ`);
  }
  console.log(
    `  JS всего: ${(jsRaw / 1024).toFixed(1)} КиБ / ${(jsGzip / 1024).toFixed(1)} КиБ gzip; CSS всего: ${(cssRaw / 1024).toFixed(1)} КиБ / ${(cssGzip / 1024).toFixed(1)} КиБ gzip`,
  );
}

async function readRecordCounts(page) {
  return page.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("tutor-flow-db");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const stores = Array.from(database.objectStoreNames);
    const counts = {};
    for (const store of stores) {
      counts[store] = await new Promise((resolve, reject) => {
        const tx = database.transaction(store, "readonly");
        const request = tx.objectStore(store).count();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
    }
    database.close();
    return { counts, total: Object.values(counts).reduce((sum, value) => sum + value, 0) };
  });
}

async function runPerf(browser) {
  console.log("Этап 9 — локальные измерения производительности production-сборки.");
  console.log(`Окружение: Chromium ${browser.version()}, Node ${process.version}, ${process.platform}, viewport 1440×900, reducedMotion=reduce.`);
  console.log(`Стенд: локальный статический сервер ${ORIGIN} (127.0.0.1), без сети и throttling; это не production-телеметрия.`);
  console.log("Данные: синтетический демо-посев приложения (реальные данные R02 недоступны).");
  bundleReport();

  const cold = [];
  const reloads = [];
  let dataset = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const started = performance.now();
    await page.goto(`${ORIGIN}/students`, { waitUntil: "load" });
    await waitForStudents(page);
    const wall = performance.now() - started;
    const navigation = await page.evaluate(() => {
      const entry = performance.getEntriesByType("navigation")[0];
      return entry
        ? {
            ttfb: entry.responseStart,
            dcl: entry.domContentLoadedEventEnd,
            load: entry.loadEventEnd,
            duration: entry.duration,
            resources: performance.getEntriesByType("resource").length,
          }
        : null;
    });
    cold.push({ wall, ...navigation });
    if (!dataset) {
      dataset = await readRecordCounts(page);
    }

    const reloadStarted = performance.now();
    await page.reload({ waitUntil: "load" });
    await waitForStudents(page);
    const reloadWall = performance.now() - reloadStarted;
    const reloadNav = await page.evaluate(() => {
      const entry = performance.getEntriesByType("navigation")[0];
      return entry ? entry.duration : 0;
    });
    reloads.push({ wall: reloadWall, duration: reloadNav });

    if (attempt === 1) {
      const calendar = await page.locator(".tf-sidebar").getByRole("link", { name: /Расписание/ });
      let t = performance.now();
      await calendar.click();
      await page.locator(".tf-shell h1").filter({ hasText: "Календарь уроков" }).waitFor({ timeout: 15000 });
      await page.locator(".fc").first().waitFor({ state: "visible", timeout: 15000 });
      const toCalendar = performance.now() - t;

      t = performance.now();
      await page.locator(".tf-sidebar").getByRole("link", { name: /Ученики/ }).click();
      await waitForStudents(page);
      const backToStudents = performance.now() - t;

      t = performance.now();
      await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
      await page.getByRole("dialog", { name: "Новый ученик" }).waitFor();
      const openDialog = performance.now() - t;
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });

      console.log("\nSPA-переходы (одно измерение):");
      console.log(`  Ученики → Расписание (до видимого FullCalendar): ${formatMs(toCalendar)}`);
      console.log(`  Расписание → Ученики (до карточки из IndexedDB): ${formatMs(backToStudents)}`);
      console.log(`  Ученики → открыть диалог «Новый ученик» (до видимого dialog): ${formatMs(openDialog)}`);

      const saves = [];
      for (let index = 1; index <= 5; index += 1) {
        const name = `Замер ${index} Синтетический`;
        await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
        const dialog = page.getByRole("dialog", { name: "Новый ученик" });
        await dialog.getByRole("textbox", { name: "Имя" }).fill(name);
        const saveStarted = performance.now();
        await dialog.getByRole("button", { name: "Добавить ученика" }).click();
        await dialog.waitFor({ state: "detached" });
        await page.getByRole("button", { name: new RegExp(name) }).waitFor();
        saves.push(performance.now() - saveStarted);
      }
      console.log("\nСохранение нового ученика (5 синтетических записей, от клика до исчезновения диалога и строки в списке):");
      console.log(`  ${saves.map(formatMs).join(", ")}; медиана ${formatMs([...saves].sort((a, b) => a - b)[2])}`);

      const afterSaves = await readRecordCounts(page);
      console.log(`\nЗаписей в IndexedDB до замеров сохранения: всего ${dataset.total}; после +5 учеников: всего ${afterSaves.total}.`);
      console.log(`  students=${dataset.counts.students}, lessonOverrides=${dataset.counts.lessonOverrides}, studentProfiles=${dataset.counts.studentProfiles}, payments=${dataset.counts.payments}, rewardTransactions=${dataset.counts.rewardTransactions}.`);
    }
    await context.close();
  }

  const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log("\nХолодная загрузка /students в новом контексте (3 прогона, до видимой карточки «Артём» после демо-посева):");
  for (const [index, row] of cold.entries()) {
    console.log(
      `  #${index + 1}: стена ${formatMs(row.wall)}; navigation: TTFB ${formatMs(row.ttfb)}, DOMContentLoaded ${formatMs(row.dcl)}, load ${formatMs(row.load)}, duration ${formatMs(row.duration)}, ресурсов ${row.resources}`,
    );
  }
  console.log(
    `  медиана стены: ${formatMs(median(cold.map((row) => row.wall)))}; медиана load: ${formatMs(median(cold.map((row) => row.load)))}`,
  );
  console.log("Повторная загрузка /students в тёплом контексте (после первой, 3 прогона):");
  for (const [index, row] of reloads.entries()) {
    console.log(`  #${index + 1}: стена ${formatMs(row.wall)}; navigation.duration ${formatMs(row.duration)}`);
  }
  console.log(
    `  медиана стены: ${formatMs(median(reloads.map((row) => row.wall)))}`,
  );
  console.log("\nВыводы: это единичные замеры на локальном синтетическом наборе и без throttling; порог производительности заказчиком не задан, реальный объём данных и серверный контур не измерялись.");
}

const server = await startStaticServer();
const browser = await chromium.launch();
try {
  if (mode === "audit") {
    await runAudit(browser);
  } else {
    await runPerf(browser);
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
