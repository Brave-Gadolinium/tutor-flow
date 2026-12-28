import { describe, expect, it, vi } from "vitest";
import { fail, ok, type AppError } from "../../../shared/kernel/result";
import {
  createStudentProfileQueries,
  type StudentProfileOverview,
  type StudentProfileSource,
} from "./studentProfile";

const OVERVIEW: StudentProfileOverview = {
  studentId: "s-1",
  displayName: "Анна Синтетическая",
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
  achievements: { unlocked: 0, total: 0, preview: [] },
};

function source(getOverview: StudentProfileSource["getOverview"]): StudentProfileSource {
  return { getOverview };
}

describe("T05: запрос профиля ученика", () => {
  it("пустой идентификатор — ok(null) без обращения к хранилищу", async () => {
    const getOverview = vi.fn(async () => OVERVIEW);
    const queries = createStudentProfileQueries(source(getOverview));
    expect(await queries.getProfile("   ")).toEqual(ok(null));
    expect(getOverview).not.toHaveBeenCalled();
  });

  it("возвращает фактические null и пустые коллекции без выдуманных уроков", async () => {
    const queries = createStudentProfileQueries(source(async () => OVERVIEW));
    const result = await queries.getProfile("s-1");
    expect(result).toEqual(ok(OVERVIEW));
    if (result.ok && result.value) {
      expect(result.value.course).toBeNull();
      expect(result.value.nextLesson).toBeNull();
      expect(result.value.activeHomework).toEqual([]);
    }
  });

  it("различает отсутствующий профиль и сбой: AppError пробрасывается, прочий — retryable", async () => {
    expect(await createStudentProfileQueries(source(async () => null)).getProfile("s-1")).toEqual(
      ok(null),
    );
    const known: AppError = {
      code: "corrupt_data",
      messageKey: "students.profile_corrupt",
      retryable: false,
    };
    expect(
      await createStudentProfileQueries(
        source(async () => {
          throw known;
        }),
      ).getProfile("s-1"),
    ).toEqual(fail(known));

    const generic = await createStudentProfileQueries(
      source(async () => {
        throw new Error("idb blocked");
      }),
    ).getProfile("s-1");
    expect(generic.ok).toBe(false);
    if (!generic.ok) {
      expect(generic.error.code).toBe("storage_unavailable");
      expect(generic.error.messageKey).toBe("students.profile_unavailable");
      expect(generic.error.retryable).toBe(true);
    }
  });
});
