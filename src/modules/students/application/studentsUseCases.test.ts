import { describe, expect, it } from "vitest";
import type { AppError } from "../../../shared/kernel/result";
import type { Student } from "../domain/student";
import {
  createStudentUseCases,
  type Clock,
  type IdGenerator,
  type StudentTransaction,
  type StudentUnitOfWork,
} from "./studentsUseCases";

const NOW = "2026-12-28T10:00:00.000Z";
const LATER = "2026-12-29T11:30:00.000Z";

interface FakeProfile {
  id: string;
  studentId: string;
  displayName: string;
  level: number;
  xp: number;
  coins: number;
  updatedAt: string;
}

interface FakeState {
  students: Student[];
  profiles: FakeProfile[];
}

function cloneState(state: FakeState): FakeState {
  return {
    students: state.students.map((student) => ({ ...student })),
    profiles: state.profiles.map((profile) => ({ ...profile })),
  };
}

class FakeStore implements StudentUnitOfWork {
  state: FakeState = { students: [], profiles: [] };
  transactions = 0;
  failProfileWith: unknown;
  failReadWith: unknown;

  async runInTransaction<T>(work: (tx: StudentTransaction) => Promise<T>): Promise<T> {
    this.transactions += 1;
    const draft = cloneState(this.state);

    const tx: StudentTransaction = {
      students: {
        list: async () => {
          if (this.failReadWith !== undefined) {
            throw this.failReadWith;
          }
          return draft.students.map((student) => ({ ...student }));
        },
        findById: async (id) => {
          if (this.failReadWith !== undefined) {
            throw this.failReadWith;
          }
          const found = draft.students.find((student) => student.id === id);
          return found ? { ...found } : undefined;
        },
        save: async (student) => {
          const index = draft.students.findIndex((entry) => entry.id === student.id);
          if (index >= 0) {
            draft.students[index] = { ...student };
          } else {
            draft.students.push({ ...student });
          }
        },
      },
      learningProfiles: {
        ensureForStudent: async (student, now) => {
          if (this.failProfileWith !== undefined) {
            throw this.failProfileWith;
          }
          const existing = draft.profiles.find((profile) => profile.studentId === student.id);
          if (!existing) {
            draft.profiles.push({
              id: `profile_${student.id}`,
              studentId: student.id,
              displayName: student.name,
              level: 1,
              xp: 0,
              coins: 0,
              updatedAt: now,
            });
          } else if (existing.displayName !== student.name) {
            existing.displayName = student.name;
            existing.updatedAt = now;
          }
        },
      },
    };

    const result = await work(tx);
    this.state = draft;
    return result;
  }
}

function makeIdGenerator() {
  const calls: string[] = [];
  const ids: IdGenerator = {
    next: () => {
      const id = `student_${calls.length + 1}`;
      calls.push(id);
      return id;
    },
  };
  return { ids, calls };
}

function clockAt(value: string): Clock {
  return { nowIso: () => value };
}

function seedStudent(overrides: Partial<Student> = {}): Student {
  return {
    id: "student_seed",
    name: "Мария Синтетическая",
    contacts: "synthetic@example.test",
    notes: "Базовый курс",
    defaultHourlyRate: 2000,
    isActive: true,
    createdAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

describe("F01: ученики — правила без UI и хранилища", () => {
  it("создаёт активного ученика: обрезает поля, задаёт id/createdAt и создаёт стартовый профиль", async () => {
    const store = new FakeStore();
    const { ids, calls } = makeIdGenerator();
    const students = createStudentUseCases(store, clockAt(NOW), ids);

    const result = await students.saveStudent({
      name: "  Анна Павлова  ",
      contacts: "  +7 900 000-00-01  ",
      notes: "  Подготовка к ОГЭ  ",
      defaultHourlyRate: 2300,
      isActive: true,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        id: "student_1",
        name: "Анна Павлова",
        contacts: "+7 900 000-00-01",
        notes: "Подготовка к ОГЭ",
        defaultHourlyRate: 2300,
        isActive: true,
        createdAt: NOW,
      },
    });
    expect(calls).toEqual(["student_1"]);
    expect(store.state.students).toHaveLength(1);
    expect(store.state.profiles).toEqual([
      {
        id: "profile_student_1",
        studentId: "student_1",
        displayName: "Анна Павлова",
        level: 1,
        xp: 0,
        coins: 0,
        updatedAt: NOW,
      },
    ]);
  });

  it("создаёт неактивного ученика без учебного профиля", async () => {
    const store = new FakeStore();
    const students = createStudentUseCases(store, clockAt(NOW), makeIdGenerator().ids);

    const result = await students.saveStudent({
      name: "Архивный Синтетический",
      contacts: "",
      notes: "",
      defaultHourlyRate: 0,
      isActive: false,
    });

    expect(result.ok).toBe(true);
    expect(store.state.students).toHaveLength(1);
    expect(store.state.students[0]).toMatchObject({
      name: "Архивный Синтетический",
      defaultHourlyRate: 0,
      isActive: false,
    });
    expect(store.state.profiles).toEqual([]);
  });

  it("изменяет существующего ученика, сохраняя id, createdAt и учебные показатели профиля", async () => {
    const store = new FakeStore();
    store.state.students.push(seedStudent());
    store.state.profiles.push({
      id: "profile_student_seed",
      studentId: "student_seed",
      displayName: "Мария Синтетическая",
      level: 5,
      xp: 900,
      coins: 3000,
      updatedAt: "2026-12-20T08:00:00.000Z",
    });
    const { ids, calls } = makeIdGenerator();
    const students = createStudentUseCases(store, clockAt(LATER), ids);

    const result = await students.saveStudent({
      id: "student_seed",
      name: "  Мария Новая  ",
      contacts: "  +7 900 000-00-02 ",
      notes: "  Перенос  ",
      defaultHourlyRate: 2600,
      isActive: true,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        id: "student_seed",
        name: "Мария Новая",
        contacts: "+7 900 000-00-02",
        notes: "Перенос",
        defaultHourlyRate: 2600,
        isActive: true,
        createdAt: "2026-12-01T09:00:00.000Z",
      },
    });
    expect(store.state.students).toHaveLength(1);
    expect(store.state.profiles).toEqual([
      {
        id: "profile_student_seed",
        studentId: "student_seed",
        displayName: "Мария Новая",
        level: 5,
        xp: 900,
        coins: 3000,
        updatedAt: LATER,
      },
    ]);
    expect(calls).toEqual([]);
  });

  it("при переводе активного ученика в неактивные сохраняет учебный профиль без изменений", async () => {
    const store = new FakeStore();
    store.state.students.push(seedStudent());
    store.state.profiles.push({
      id: "profile_student_seed",
      studentId: "student_seed",
      displayName: "Мария Синтетическая",
      level: 5,
      xp: 900,
      coins: 3000,
      updatedAt: "2026-12-20T08:00:00.000Z",
    });
    const before = cloneState(store.state);
    const students = createStudentUseCases(store, clockAt(LATER), makeIdGenerator().ids);

    const result = await students.saveStudent({
      id: "student_seed",
      name: "Мария Синтетическая",
      contacts: "synthetic@example.test",
      notes: "В архиве",
      defaultHourlyRate: 2000,
      isActive: false,
    });

    expect(result.ok).toBe(true);
    expect(store.state.students[0]).toMatchObject({ isActive: false, notes: "В архиве" });
    expect(store.state.profiles).toEqual(before.profiles);
  });

  it("отклоняет пустое имя и отрицательную ставку до открытия транзакции", async () => {
    const store = new FakeStore();
    const students = createStudentUseCases(store, clockAt(NOW), makeIdGenerator().ids);

    const result = await students.saveStudent({
      name: "   ",
      contacts: "",
      notes: "",
      defaultHourlyRate: -1,
      isActive: true,
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "validation",
        messageKey: "students.validation",
        fieldErrors: {
          name: "Введите имя ученика",
          defaultHourlyRate: "Ставка не может быть отрицательной",
        },
        retryable: false,
      },
    });
    expect(store.transactions).toBe(0);
    expect(store.state).toEqual({ students: [], profiles: [] });
  });

  it.each([
    { rate: Number.NaN, field: "Введите корректную ставку" },
    { rate: Number.POSITIVE_INFINITY, field: "Введите корректную ставку" },
  ])("отклоняет нечисловую ставку: $rate", async ({ rate, field }) => {
    const store = new FakeStore();
    const students = createStudentUseCases(store, clockAt(NOW), makeIdGenerator().ids);

    const result = await students.saveStudent({
      name: "Ставка Синтетическая",
      contacts: "",
      notes: "",
      defaultHourlyRate: rate,
      isActive: true,
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "validation",
        messageKey: "students.validation",
        fieldErrors: { defaultHourlyRate: field },
        retryable: false,
      },
    });
    expect(store.transactions).toBe(0);
  });

  it("не редактирует отсутствующего ученика и не расходует id", async () => {
    const store = new FakeStore();
    const { ids, calls } = makeIdGenerator();
    const students = createStudentUseCases(store, clockAt(NOW), ids);

    const result = await students.saveStudent({
      id: "student_missing",
      name: "Без Записи",
      contacts: "",
      notes: "",
      defaultHourlyRate: 1500,
      isActive: true,
    });

    expect(result).toEqual({
      ok: false,
      error: { code: "not_found", messageKey: "students.not_found", retryable: false },
    });
    expect(calls).toEqual([]);
    expect(store.state).toEqual({ students: [], profiles: [] });
  });

  it("ищет без учёта регистра и крайних пробелов по имени, контактам и заметкам, сохраняя порядок", async () => {
    const store = new FakeStore();
    store.state.students = [
      seedStudent({ id: "s1", name: "Анна Первая", contacts: "", notes: "" }),
      seedStudent({
        id: "s2",
        name: "Борис Второй",
        contacts: "spb@example.test",
        notes: "",
      }),
      seedStudent({ id: "s3", name: "Вера Третья", contacts: "", notes: "Олимпиадная группа" }),
    ];
    const students = createStudentUseCases(store, clockAt(NOW), makeIdGenerator().ids);

    const byName = await students.listStudents("  аНнА ");
    const byContacts = await students.listStudents("  SPB@EXAMPLE ");
    const byNotes = await students.listStudents("  олимпиадная  ");
    const blank = await students.listStudents("   ");

    expect(byName).toMatchObject({ ok: true });
    expect(byName.ok && byName.value.map((student) => student.id)).toEqual(["s1"]);
    expect(byContacts.ok && byContacts.value.map((student) => student.id)).toEqual(["s2"]);
    expect(byNotes.ok && byNotes.value.map((student) => student.id)).toEqual(["s3"]);
    expect(blank.ok && blank.value.map((student) => student.id)).toEqual(["s1", "s2", "s3"]);
  });

  it("возвращает ученика по id или null", async () => {
    const store = new FakeStore();
    store.state.students = [seedStudent()];
    const students = createStudentUseCases(store, clockAt(NOW), makeIdGenerator().ids);

    await expect(students.getStudent("student_seed")).resolves.toEqual({
      ok: true,
      value: seedStudent(),
    });
    await expect(students.getStudent("student_missing")).resolves.toEqual({
      ok: true,
      value: null,
    });
  });

  it("откатывает ученика, если учебный профиль не сохранился, и возвращает типизированную ошибку", async () => {
    const store = new FakeStore();
    const storageError: AppError = {
      code: "storage_unavailable",
      messageKey: "students.storage_unavailable",
      retryable: true,
    };
    store.failProfileWith = storageError;
    const students = createStudentUseCases(store, clockAt(NOW), makeIdGenerator().ids);

    const result = await students.saveStudent({
      name: "Сбойный Синтетический",
      contacts: "",
      notes: "",
      defaultHourlyRate: 1500,
      isActive: true,
    });

    expect(result).toEqual({ ok: false, error: storageError });
    expect(store.state).toEqual({ students: [], profiles: [] });
    expect(store.transactions).toBe(1);
  });

  it("не раскрывает внутренний сбой профиля: откатывает запись и помечает ошибку unexpected", async () => {
    const store = new FakeStore();
    const internal = new Error("QuotaExceededError: synthetic disk full");
    store.failProfileWith = internal;
    const students = createStudentUseCases(store, clockAt(NOW), makeIdGenerator().ids);

    const result = await students.saveStudent({
      name: "Внутренний Сбой",
      contacts: "",
      notes: "",
      defaultHourlyRate: 1500,
      isActive: true,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toEqual({
        code: "unexpected",
        messageKey: "students.unexpected",
        retryable: false,
        cause: internal,
      });
    }
    expect(store.state).toEqual({ students: [], profiles: [] });
  });

  it("пробрасывает типизированную ошибку чтения из адаптера", async () => {
    const store = new FakeStore();
    const storageError: AppError = {
      code: "storage_unavailable",
      messageKey: "students.storage_unavailable",
      retryable: true,
    };
    store.failReadWith = storageError;
    const students = createStudentUseCases(store, clockAt(NOW), makeIdGenerator().ids);

    await expect(students.listStudents()).resolves.toEqual({
      ok: false,
      error: storageError,
    });
    await expect(students.getStudent("any")).resolves.toEqual({ ok: false, error: storageError });
  });
});
