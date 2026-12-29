import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../shared/db/appDb";
import { ensureAppData } from "../shared/db/bootstrap";
import { ensureShowcaseSeed } from "../shared/db/showcaseSeed";
import { getStudentBalance, getRewardTransactions } from "../shared/services/rewardService";
import {
  ensureStudentProfile,
  getStudentLearningSummary,
  getStudentProfile,
  getStudentStreak,
  getUpcomingStudentLessons,
} from "../shared/services/learningService";
import { getAchievementStates } from "../shared/services/achievementService";
import { saveOneOffLesson } from "../shared/services/scheduleService";
import type { Student } from "../entities/student/model";
import {
  createStudentDirectoryQueries,
  type StudentCard,
} from "../modules/students/application/studentDirectory";
import { createDexieStudentDirectorySource } from "../modules/students/adapters/dexieStudentDirectory";
import { createLegacyStudentBillingGateway } from "../modules/students/adapters/dexieStudentBilling";
import { createDexieStudentProfileSource } from "../modules/students/adapters/dexieStudentProfile";
import { createStudentProfileQueries } from "../modules/students/application/studentProfile";

async function freshShowcaseDb(): Promise<void> {
  db.close();
  await db.delete();
  await db.open();
  // Тот же порядок, что в AppShell: каталог/настройки → showcase → backfill оплат.
  await ensureAppData();
  await ensureShowcaseSeed();
  await ensureAppData();
}

function requireOk<T>(
  result: { ok: true; value: T } | { ok: false; error: unknown },
): asserts result is { ok: true; value: T } {
  if (!result.ok) throw new Error(`Ожидался успешный Result: ${JSON.stringify(result.error)}`);
}

beforeEach(async () => {
  await freshShowcaseDb();
});

afterAll(async () => {
  db.close();
  await db.delete();
});

describe("T05: интеграция списка и карточки с существующими сервисами", () => {
  it("список читает оплаты, долги, ставки и учебный профиль из seeded БД", async () => {
    const queries = createStudentDirectoryQueries(createDexieStudentDirectorySource());
    const result = await queries.list();
    requireOk(result);
    expect(result.value.map((row) => row.student.name)).toEqual([
      "Артём",
      "Ева",
      "Максим",
      "София",
    ]);
    const artem = result.value.find((row) => row.student.id === "showcase-artem");
    expect(artem).toBeDefined();
    expect(artem?.paidTotal).toBe(9331);
    expect(artem?.debt).toBe(0);
    // В showcase Артём записан на сегодняшнее занятие в 15:00 и на завтра. До 15:00
    // оба урока ещё впереди, после 15:00 — только завтрашний: ожидание не зависит от часа запуска тестов.
    const todayLesson = new Date();
    todayLesson.setHours(15, 0, 0, 0);
    const expectedUpcoming = Date.now() < todayLesson.getTime() ? 2 : 1;
    expect(artem?.upcomingCount).toBe(expectedUpcoming);
    expect(artem?.profile).toEqual({ level: 12, xp: 7480, coins: 2430 });

    for (const row of result.value) {
      const payments = await db.payments.where("studentId").equals(row.student.id).toArray();
      expect(row.paidTotal).toBe(payments.reduce((sum, payment) => sum + payment.amount, 0));
      expect(row.debt).toBe(0);
    }

    const byContact = await queries.list("  Артём  ");
    requireOk(byContact);
    expect(byContact.value.map((row) => row.student.id)).toEqual(["showcase-artem"]);
    const missing = await queries.list("такого ученика нет");
    requireOk(missing);
    expect(missing.value).toEqual([]);
  });

  it("карточка Артёма: история уроков по убыванию даты и семь оплат на 9 331 ₽", async () => {
    const queries = createStudentDirectoryQueries(createDexieStudentDirectorySource());
    const result = await queries.getCard("showcase-artem");
    requireOk(result);
    const card = result.value as StudentCard;
    expect(card).not.toBeNull();
    expect(card.student.name).toBe("Артём");
    expect(card.debt).toBe(0);
    expect(card.paidTotal).toBe(9331);
    expect(card.payments).toHaveLength(7);
    expect(card.payments.reduce((sum, payment) => sum + payment.amount, 0)).toBe(9331);
    expect(card.payments.every((payment) => payment.amount === 1333)).toBe(true);
    expect(card.payments.every((payment) => payment.lessonTitle.length > 0)).toBe(true);
    expect(card.lessons).toHaveLength(8);
    const sorted = [...card.lessons].sort((left, right) =>
      right.startsAt.localeCompare(left.startsAt),
    );
    expect(card.lessons.map((lesson) => lesson.id)).toEqual(sorted.map((lesson) => lesson.id));
    expect(card.profile).toMatchObject({
      level: 12,
      xp: 7480,
      coins: 2430,
      streak: 7,
      courseTitle: "Математика. 7 класс",
      completedNodes: 3,
      totalNodes: 7,
      activeHomework: 3,
    });
    expect(card.profile?.currentNodeTitle).toBe("Неравенства");
    for (const entry of card.lessons) {
      expect(entry.occurrence.id).toBe(entry.id);
      const charge = entry.occurrence.participantCharges.find(
        (item) => item.studentId === "showcase-artem",
      );
      expect(entry.price).toBe(charge?.finalPrice ?? 0);
      expect(entry.isPaid).toBe(charge?.isPaid ?? false);
    }
  });

  it("неактивный ученик без профиля читается без записи в studentProfiles", async () => {
    const inactive: Student = {
      id: "s-t05-paused",
      name: "Пауза Синтетическая",
      contacts: "paused@example.test",
      notes: "",
      defaultHourlyRate: 1500,
      isActive: false,
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    await db.students.put(inactive);
    const queries = createStudentDirectoryQueries(createDexieStudentDirectorySource());
    const result = await queries.getCard(inactive.id);
    requireOk(result);
    expect(result.value?.profile).toBeNull();
    expect(result.value?.lessons).toEqual([]);
    expect(result.value?.payments).toEqual([]);
    expect(await db.studentProfiles.get(inactive.id)).toBeUndefined();
  });
});

describe("T05: карточка использует существующий денежный контракт до T07", () => {
  it("завершённый неоплаченный урок создаёт долг, закрытие долга — ровно одну оплату", async () => {
    const student: Student = {
      id: "s-t05-billing",
      name: "Долг Синтетический",
      contacts: "",
      notes: "",
      defaultHourlyRate: 2100,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    await db.students.put(student);
    await ensureStudentProfile(student.id);
    await saveOneOffLesson({
      title: "Урок для проверки долга T05",
      startsAt: "2026-12-28T10:00:00.000+03:00",
      durationMin: 60,
      notes: "Синтетическая запись",
      status: "completed",
      participantCharges: [
        {
          studentId: student.id,
          hourlyRateSnapshot: student.defaultHourlyRate,
          finalPrice: 2500,
          isPaid: false,
        },
      ],
    });

    const queries = createStudentDirectoryQueries(createDexieStudentDirectorySource());
    const beforeResult = await queries.getCard(student.id);
    requireOk(beforeResult);
    const before = beforeResult.value as StudentCard;
    expect(before.debt).toBe(2500);
    expect(before.paidTotal).toBe(0);
    expect(before.payments).toEqual([]);
    expect(before.lessons).toHaveLength(1);
    expect(before.lessons[0]).toMatchObject({
      title: "Урок для проверки долга T05",
      price: 2500,
      isPaid: false,
      status: "completed",
    });
    const profileBefore = await getStudentProfile(student.id);
    const ledgerBefore = await getRewardTransactions(student.id);

    const gateway = createLegacyStudentBillingGateway();
    const closed = await gateway.closeDebt(student.id);
    expect(closed).toEqual({ ok: true, value: null });
    const afterResult = await queries.getCard(student.id);
    requireOk(afterResult);
    const after = afterResult.value as StudentCard;
    expect(after.debt).toBe(0);
    expect(after.paidTotal).toBe(2500);
    expect(after.payments).toHaveLength(1);
    expect(after.payments[0]).toMatchObject({
      amount: 2500,
      lessonTitle: "Урок для проверки долга T05",
    });
    expect(after.lessons[0].isPaid).toBe(true);
    expect(after.payments.reduce((sum, payment) => sum + payment.amount, 0)).toBe(2500);
    const paymentRecord = await db.payments.get(after.payments[0].paymentId);
    expect(paymentRecord).toMatchObject({
      studentId: student.id,
      lessonOverrideId: after.lessons[0].id,
      amount: 2500,
    });
    expect(after.lessons[0].occurrence.participantCharges[0].paymentId).toBe(paymentRecord?.id);

    // Награды и учебный профиль — отдельные ledger-записи; закрытие долга их не меняет.
    expect(await getStudentProfile(student.id)).toEqual(profileBefore);
    expect(await getRewardTransactions(student.id)).toEqual(ledgerBefore);
    expect(ledgerBefore).toEqual([]);

    expect(await gateway.closeDebt(student.id)).toEqual({ ok: true, value: null });
    expect(await db.payments.where("studentId").equals(student.id).count()).toBe(1);
    const repeatedResult = await queries.getCard(student.id);
    requireOk(repeatedResult);
    expect(repeatedResult.value?.paidTotal).toBe(2500);
    expect(repeatedResult.value?.debt).toBe(0);
  });
});

describe("T05 / F13: профиль ученика сверяется с ledger и существующими сервисами", () => {
  it("Артём: XP, монеты, серия, курс, следующий урок, ДЗ и достижения", async () => {
    const profile = await getStudentProfile("showcase-artem");
    const balance = await getStudentBalance("showcase-artem");
    expect(balance.coins).toBe(2430);
    expect(balance.xp).toBe(7480);
    expect(profile).toMatchObject({ level: 12, xp: 7480, coinsBalance: 2430 });

    const overviewResult = await createStudentProfileQueries(
      createDexieStudentProfileSource(),
    ).getProfile("showcase-artem");
    requireOk(overviewResult);
    const overview = overviewResult.value;
    expect(overview).not.toBeNull();
    if (!overview) throw new Error("профиль Артёма не найден");

    const summary = await getStudentLearningSummary("showcase-artem");
    const streak = await getStudentStreak("showcase-artem");
    const upcoming = await getUpcomingStudentLessons("showcase-artem");
    const achievementStates = await getAchievementStates("showcase-artem");
    const tx = await getRewardTransactions("showcase-artem");
    expect(tx.filter((item) => item.rewardKind === "coins").reduce((sum, item) => sum + item.amount, 0)).toBe(2430);
    expect(tx.filter((item) => item.rewardKind === "xp").reduce((sum, item) => sum + item.amount, 0)).toBe(7480);

    expect(overview).toMatchObject({
      studentId: "showcase-artem",
      displayName: "Артём",
      level: 12,
      xp: balance.xp,
      coins: balance.coins,
      streak,
      course: { id: "showcase-course-math7", title: "Математика. 7 класс" },
      completedNodes: 3,
      totalNodes: 7,
    });
    expect(streak).toBe(7);
    expect(overview.nextLesson).toMatchObject({
      title: "Времена в английском: практика и реальные примеры",
      durationMin: 45,
    });
    expect(overview.nextLesson?.startsAt).toBe(upcoming[0]?.startsAt);
    expect(overview.activeHomework.map((item) => item.title)).toEqual(
      summary.activeHomework.map((item) => item.title),
    );
    expect(overview.activeHomework).toHaveLength(3);
    expect(overview.achievements.total).toBe(achievementStates.length);
    expect(overview.achievements.unlocked).toBe(
      achievementStates.filter((state) => state.studentAchievement !== null).length,
    );
    expect(overview.achievements.unlocked).toBe(4);
    expect(overview.achievements.preview).toHaveLength(4);
  });

  it("новый активный ученик без курса и урока получает честные пустые данные", async () => {
    const student: Student = {
      id: "s-t05-no-course",
      name: "Без Курса Синтетический",
      contacts: "",
      notes: "",
      defaultHourlyRate: 1500,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    await db.students.put(student);
    await ensureStudentProfile(student.id);
    const result = await createStudentProfileQueries(
      createDexieStudentProfileSource(),
    ).getProfile(student.id);
    requireOk(result);
    expect(result.value).toMatchObject({
      studentId: student.id,
      displayName: "Без Курса Синтетический",
      level: 1,
      xp: 0,
      coins: 0,
      streak: 0,
      course: null,
      currentNodeTitle: null,
      nextNodeTitle: null,
      completedNodes: 0,
      totalNodes: 0,
      nextLesson: null,
      activeHomework: [],
    });
  });
});
