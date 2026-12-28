import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDefaultStudentProfile,
  type StudentProfile,
} from "../../../entities/learning/model";
import type { Student } from "../../../entities/student/model";
import { createTutorDb, type TutorPlannerDb } from "../../../shared/db/appDb";
import type { AppError } from "../../../shared/kernel/result";
import {
  createStudentUseCases,
  type StudentUseCases,
} from "../application/studentsUseCases";
import { createDexieStudentUnitOfWork } from "./dexieStudentUnitOfWork";

const T0 = "2026-12-28T10:00:00.000Z";
const T1 = "2026-12-29T11:30:00.000Z";

let sequence = 0;
const opened: TutorPlannerDb[] = [];

afterEach(async () => {
  for (const database of opened.splice(0)) {
    try {
      await database.delete();
    } catch {
      database.close();
    }
  }
});

function openDatabase(): { database: TutorPlannerDb; name: string } {
  const name = `tutor-flow-pilot-test-${++sequence}`;
  const database = createTutorDb(name);
  opened.push(database);
  return { database, name };
}

function makeUseCases(
  database: TutorPlannerDb,
  now: () => string,
  nextId: () => string,
): StudentUseCases {
  return createStudentUseCases(
    createDexieStudentUnitOfWork(database),
    { nowIso: now },
    { next: nextId },
  );
}

function seedStudent(overrides: Partial<Student> = {}): Student {
  return {
    id: "student_seed",
    name: "Мария Старая",
    contacts: "",
    notes: "",
    defaultHourlyRate: 2000,
    isActive: true,
    createdAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

function storedProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
  return {
    ...createDefaultStudentProfile("student_seed", "Мария Старая", "2026-12-01T09:05:00.000Z"),
    level: 5,
    xp: 900,
    coinsBalance: 3000,
    avatarId: "owl",
    currentCourseId: "course_1",
    currentNodeId: "node_1",
    ...overrides,
  };
}

describe("F01/T02: настоящая Dexie-схема в изолированной IndexedDB", () => {
  it("сохраняет ученика и стартовый профиль, перечитывает их после закрытия и повторного открытия БД", async () => {
    const { database, name } = openDatabase();
    let idCalls = 0;
    const studentId = "student_stored";
    const students = makeUseCases(database, () => T0, () => {
      idCalls += 1;
      return studentId;
    });

    const saved = await students.saveStudent({
      name: "  Анна Сохранённая  ",
      contacts: "  +7 900 000-00-03  ",
      notes: "  Синтетическая запись  ",
      defaultHourlyRate: 2300,
      isActive: true,
    });

    expect(saved).toEqual({
      ok: true,
      value: {
        id: studentId,
        name: "Анна Сохранённая",
        contacts: "+7 900 000-00-03",
        notes: "Синтетическая запись",
        defaultHourlyRate: 2300,
        isActive: true,
        createdAt: T0,
      },
    });
    expect(idCalls).toBe(1);
    expect(database.verno).toBe(4);

    const rawStudent = await database.students.get(studentId);
    const rawProfile = await database.studentProfiles.where("studentId").equals(studentId).first();
    expect(rawStudent).toEqual(saved.ok ? saved.value : undefined);
    expect(rawProfile).toEqual(createDefaultStudentProfile(studentId, "Анна Сохранённая", T0));

    database.close();
    const reopened = createTutorDb(name);
    opened.push(reopened);
    const afterReopen = makeUseCases(reopened, () => T1, () => {
      throw new Error("id не должен создаваться при чтении");
    });

    await expect(afterReopen.getStudent(studentId)).resolves.toEqual(saved);
    await expect(afterReopen.listStudents("  анна ")).resolves.toEqual(
      saved.ok ? { ok: true, value: [saved.value] } : { ok: false, error: saved.error },
    );
    await expect(reopened.studentProfiles.where("studentId").equals(studentId).count()).resolves.toBe(1);
  });

  it("редактирует ученика без второй записи и обновляет только имя/updatedAt существующего профиля", async () => {
    const { database } = openDatabase();
    await database.students.put(seedStudent());
    const originalProfile = storedProfile();
    await database.studentProfiles.put(originalProfile);
    const students = makeUseCases(database, () => T1, () => {
      throw new Error("id не должен создаваться при редактировании");
    });

    const result = await students.saveStudent({
      id: "student_seed",
      name: "  Мария Новая  ",
      contacts: " synthetic@example.test ",
      notes: "  Обновлённые заметки  ",
      defaultHourlyRate: 2600,
      isActive: true,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        id: "student_seed",
        name: "Мария Новая",
        contacts: "synthetic@example.test",
        notes: "Обновлённые заметки",
        defaultHourlyRate: 2600,
        isActive: true,
        createdAt: "2026-12-01T09:00:00.000Z",
      },
    });
    await expect(database.students.toArray()).resolves.toHaveLength(1);
    await expect(database.students.get("student_seed")).resolves.toEqual(result.ok ? result.value : undefined);
    await expect(database.studentProfiles.toArray()).resolves.toEqual([
      { ...originalProfile, displayName: "Мария Новая", updatedAt: T1 },
    ]);
    await expect(database.studentProfiles.where("studentId").equals("student_seed").count()).resolves.toBe(1);
  });

  it("не создаёт профиль неактивному ученику, но создаёт его при последующей активации с тем же id и createdAt", async () => {
    const { database } = openDatabase();
    let now = T0;
    let idCalls = 0;
    const students = makeUseCases(database, () => now, () => {
      idCalls += 1;
      return "student_archive";
    });

    const created = await students.saveStudent({
      name: "Архивный Синтетический",
      contacts: "",
      notes: "Пока неактивен",
      defaultHourlyRate: 0,
      isActive: false,
    });
    expect(created).toEqual({
      ok: true,
      value: {
        id: "student_archive",
        name: "Архивный Синтетический",
        contacts: "",
        notes: "Пока неактивен",
        defaultHourlyRate: 0,
        isActive: false,
        createdAt: T0,
      },
    });
    await expect(database.studentProfiles.count()).resolves.toBe(0);

    now = T1;
    const activated = await students.saveStudent({
      id: "student_archive",
      name: "  Архивный Активированный ",
      contacts: "",
      notes: "Активирован",
      defaultHourlyRate: 1500,
      isActive: true,
    });
    expect(activated.ok).toBe(true);
    expect(idCalls).toBe(1);
    expect(activated.ok && activated.value.createdAt).toBe(T0);
    await expect(database.students.toArray()).resolves.toEqual(activated.ok ? [activated.value] : []);
    await expect(database.studentProfiles.toArray()).resolves.toEqual([
      createDefaultStudentProfile("student_archive", "Архивный Активированный", T1),
    ]);
  });

  it("откатывает уже записанного ученика при сбое записи профиля и возвращает storage_unavailable", async () => {
    const { database } = openDatabase();
    const students = makeUseCases(database, () => T0, () => "student_failed");
    const failProfile = () => {
      throw new Error("SyntheticQuotaExceeded: профиль не записан");
    };
    database.studentProfiles.hook("creating", failProfile);

    try {
      const result = await students.saveStudent({
        name: "Сбойный Синтетический",
        contacts: "",
        notes: "",
        defaultHourlyRate: 1500,
        isActive: true,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        const error: AppError = result.error;
        expect(error.code).toBe("storage_unavailable");
        expect(error.messageKey).toBe("students.storage_unavailable");
        expect(error.retryable).toBe(true);
        expect(error.cause).toBeInstanceOf(Error);
      }
      await expect(database.students.count()).resolves.toBe(0);
      await expect(database.studentProfiles.count()).resolves.toBe(0);
    } finally {
      database.studentProfiles.hook("creating").unsubscribe(failProfile);
    }
  });

  it("конкурентные сохранения одного ученика не смешивают поля: побеждает последний целый снимок", async () => {
    const { database } = openDatabase();
    await database.students.put(seedStudent());
    await database.studentProfiles.put(storedProfile());
    const students = makeUseCases(database, () => T1, () => {
      throw new Error("id не должен создаваться при редактировании");
    });

    const [first, second] = await Promise.all([
      students.saveStudent({
        id: "student_seed",
        name: "Мария Первая",
        contacts: "first@example.test",
        notes: "Первый снимок",
        defaultHourlyRate: 2100,
        isActive: true,
      }),
      students.saveStudent({
        id: "student_seed",
        name: "Мария Вторая",
        contacts: "second@example.test",
        notes: "Второй снимок",
        defaultHourlyRate: 2200,
        isActive: true,
      }),
    ]);

    expect(first.ok && second.ok).toBe(true);
    await expect(database.students.toArray()).resolves.toEqual([
      {
        id: "student_seed",
        name: "Мария Вторая",
        contacts: "second@example.test",
        notes: "Второй снимок",
        defaultHourlyRate: 2200,
        isActive: true,
        createdAt: "2026-12-01T09:00:00.000Z",
      },
    ]);
    await expect(database.studentProfiles.toArray()).resolves.toEqual([
      { ...storedProfile(), displayName: "Мария Вторая", updatedAt: T1 },
    ]);
  });
});
