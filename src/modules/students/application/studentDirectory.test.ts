import { describe, expect, it, vi } from "vitest";
import { fail, ok, type AppError } from "../../../shared/kernel/result";
import type { Student } from "../domain/student";
import {
  createStudentDirectoryQueries,
  matchesStudentQuery,
  type StudentDirectoryRow,
  type StudentDirectorySource,
} from "./studentDirectory";

function student(overrides: Partial<Student> & Pick<Student, "id" | "name">): Student {
  return {
    contacts: "",
    notes: "",
    defaultHourlyRate: 1500,
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function row(studentValue: Student): StudentDirectoryRow {
  return {
    student: studentValue,
    profile: null,
    debt: 0,
    paidTotal: 0,
    upcomingCount: 0,
  };
}

function source(rows: StudentDirectoryRow[]): StudentDirectorySource {
  return {
    listRows: vi.fn(async () => rows),
    getCard: vi.fn(async () => null),
  };
}

describe("T05: запросы списка учеников", () => {
  it("ищет без учёта регистра и пробелов по имени, контактам и заметкам", () => {
    const value = student({
      id: "s-1",
      name: "Анна Синтетическая",
      contacts: "anna@example.test",
      notes: "Подготовка к контрольной по физике",
    });
    expect(matchesStudentQuery(value)).toBe(true);
    expect(matchesStudentQuery(value, "   ")).toBe(true);
    expect(matchesStudentQuery(value, "  АННА  ")).toBe(true);
    expect(matchesStudentQuery(value, "EXAMPLE.TEST")).toBe(true);
    expect(matchesStudentQuery(value, "физик")).toBe(true);
    expect(matchesStudentQuery(value, "математика")).toBe(false);
  });

  it("фильтрует и сортирует копию: активные выше паузы, внутри группы по имени", async () => {
    const input = [
      row(student({ id: "paused", name: "Яков Пауза", isActive: false })),
      row(student({ id: "boris", name: "Борис Активный" })),
      row(student({ id: "anna", name: "Анна Активная" })),
      row(student({ id: "paused-2", name: "Вера Пауза", isActive: false })),
    ];
    const orderBefore = input.map((item) => item.student.id);
    const queries = createStudentDirectoryQueries(source(input));

    const all = await queries.list();
    if (!all.ok) throw new Error("ожидался успешный список");
    expect(all.value.map((item) => item.student.name)).toEqual([
      "Анна Активная",
      "Борис Активный",
      "Вера Пауза",
      "Яков Пауза",
    ]);
    expect(input.map((item) => item.student.id)).toEqual(orderBefore);

    const found = await queries.list("  ФИЗИК");
    expect(found.ok).toBe(true);
    if (found.ok) expect(found.value).toEqual([]);

    const pausedOnly = await queries.list("пауза");
    expect(pausedOnly.ok).toBe(true);
    if (pausedOnly.ok) {
      expect(pausedOnly.value.map((item) => item.student.name)).toEqual([
        "Вера Пауза",
        "Яков Пауза",
      ]);
    }
  });

  it("возвращает AppError как есть, а неизвестный сбой — повторяемой ошибкой хранилища", async () => {
    const known: AppError = {
      code: "conflict",
      messageKey: "students.conflict",
      retryable: false,
    };
    const failing = (cause: unknown): StudentDirectorySource => ({
      listRows: vi.fn(async () => {
        throw cause;
      }),
      getCard: vi.fn(async () => {
        throw cause;
      }),
    });
    const knownResult = await createStudentDirectoryQueries(failing(known)).list();
    expect(knownResult).toEqual(fail(known));

    const generic = await createStudentDirectoryQueries(failing(new Error("disc full"))).getCard("s-1");
    expect(generic.ok).toBe(false);
    if (!generic.ok) {
      expect(generic.error.code).toBe("storage_unavailable");
      expect(generic.error.messageKey).toBe("students.directory_unavailable");
      expect(generic.error.retryable).toBe(true);
    }
  });

  it("карточка отсутствующего ученика — ok(null), без подмены данных", async () => {
    const queries = createStudentDirectoryQueries(source([]));
    expect(await queries.getCard("missing")).toEqual(ok(null));
  });
});
