import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../shared/db/appDb";
import { exportJson, importJson } from "../shared/services/backupService";

const TABLES = [
  "students", "recurringLessons", "lessonOverrides", "settings", "payments",
  "studentProfiles", "courses", "courseNodes", "studentNodeProgress", "lessonAttendances",
  "homeworkAssignments", "homeworkSubmissions", "rewardTransactions", "achievements",
  "studentAchievements", "characterItems", "studentInventoryItems", "bossAttempts", "levelUpEvents",
] as const;

const fixtureRaw = readFileSync(resolve(process.cwd(), "test-data/synthetic-backup-v4.json"), "utf8");
const fixture = JSON.parse(fixtureRaw) as Record<string, unknown> & {
  version: number;
  schemaVersion: number;
  payments: Array<{ amount: number }>;
  studentProfiles: Array<{ coinsBalance: number; xp: number }>;
  rewardTransactions: Array<{ amount: number; rewardKind: string }>;
  homeworkAssignments: Array<{ id: string; title: string }>;
};

describe("синтетический набор test-data/synthetic-backup-v4.json", () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });
  afterAll(async () => {
    await db.delete();
  });

  it("импортируется штатным backupService во все 19 непустых хранилищ и повторно экспортируется без потерь", async () => {
    expect(fixture.version).toBe(4);
    expect(fixture.schemaVersion).toBe(3);
    for (const table of TABLES) {
      expect(Array.isArray(fixture[table]), table).toBe(true);
      expect((fixture[table] as unknown[]).length, table).toBeGreaterThan(0);
    }
    await importJson(fixtureRaw);

    for (const table of TABLES) {
      expect(await db.table(table).count(), table).toBe((fixture[table] as unknown[]).length);
    }
    const paymentSum = fixture.payments.reduce((sum, item) => sum + item.amount, 0);
    expect(paymentSum).toBe(9331);
    expect(fixture.studentProfiles.reduce((sum, item) => sum + item.coinsBalance, 0)).toBe(5010);
    expect(fixture.studentProfiles.reduce((sum, item) => sum + item.xp, 0)).toBe(12170);
    expect(fixture.rewardTransactions.filter((item) => item.rewardKind === "coins").reduce((sum, item) => sum + item.amount, 0)).toBe(5010);
    expect(fixture.rewardTransactions.filter((item) => item.rewardKind === "xp").reduce((sum, item) => sum + item.amount, 0)).toBe(12170);

    expect(await db.recurringLessons.get("fixture-synthetic-series")).toMatchObject({ participantIds: ["showcase-artem"] });
    expect(await db.bossAttempts.get("fixture-synthetic-boss-attempt")).toMatchObject({ result: "passed_with_bonus" });
    expect(await db.levelUpEvents.get("fixture-synthetic-level-up")).toMatchObject({ fromLevel: 1, toLevel: 2 });

    // Повторный импорт той же копии идемпотентен: количества и денежные суммы не меняются.
    await importJson(fixtureRaw);
    for (const table of TABLES) {
      expect(await db.table(table).count(), `повтор ${table}`).toBe((fixture[table] as unknown[]).length);
    }
    const repeated = JSON.parse(await exportJson());
    expect(repeated.version).toBe(4);
    expect(repeated.schemaVersion).toBe(3);
    for (const table of TABLES) expect(repeated[table].length, `экспорт ${table}`).toBe((fixture[table] as unknown[]).length);
    expect(repeated.payments.reduce((sum: number, item: { amount: number }) => sum + item.amount, 0)).toBe(9331);
  });
});
