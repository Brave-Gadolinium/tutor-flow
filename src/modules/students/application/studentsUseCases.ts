import {
  fail,
  isAppError,
  ok,
  type AppError,
  type Result,
} from "../../../shared/kernel/result";
import type { SaveStudentInput, Student } from "../domain/student";

export interface StudentRepository {
  list(): Promise<Student[]>;
  findById(id: string): Promise<Student | undefined>;
  save(student: Student): Promise<void>;
}

export interface LearningProfilePort {
  ensureForStudent(student: Student, now: string): Promise<void>;
}

export interface StudentTransaction {
  students: StudentRepository;
  learningProfiles: LearningProfilePort;
}

export interface StudentUnitOfWork {
  runInTransaction<T>(work: (tx: StudentTransaction) => Promise<T>): Promise<T>;
}

export interface Clock {
  nowIso(): string;
}

export interface IdGenerator {
  next(): string;
}

export interface StudentUseCases {
  listStudents(query?: string): Promise<Result<Student[]>>;
  getStudent(id: string): Promise<Result<Student | null>>;
  saveStudent(input: SaveStudentInput): Promise<Result<Student>>;
}

const NAME_REQUIRED = "Введите имя ученика";
const RATE_NEGATIVE = "Ставка не может быть отрицательной";
const RATE_INVALID = "Введите корректную ставку";

function unexpected(cause: unknown): AppError {
  return {
    code: "unexpected",
    messageKey: "students.unexpected",
    retryable: false,
    cause,
  };
}

function failure(cause: unknown): Result<never> {
  return fail(isAppError(cause) ? cause : unexpected(cause));
}

function validate(input: SaveStudentInput): Result<SaveStudentInput> {
  const name = input.name.trim();
  const contacts = input.contacts.trim();
  const notes = input.notes.trim();
  const rate = input.defaultHourlyRate;
  const fieldErrors: Record<string, string> = {};

  if (name.length === 0) {
    fieldErrors.name = NAME_REQUIRED;
  }
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) {
    fieldErrors.defaultHourlyRate =
      typeof rate === "number" && Number.isFinite(rate) && rate < 0
        ? RATE_NEGATIVE
        : RATE_INVALID;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return fail({
      code: "validation",
      messageKey: "students.validation",
      fieldErrors,
      retryable: false,
    });
  }

  return ok({
    id: input.id,
    name,
    contacts,
    notes,
    defaultHourlyRate: rate,
    isActive: input.isActive,
  });
}

function matches(student: Student, query: string): boolean {
  if (query.length === 0) {
    return true;
  }
  return (
    student.name.toLowerCase().includes(query) ||
    student.contacts.toLowerCase().includes(query) ||
    student.notes.toLowerCase().includes(query)
  );
}

/** Правила F01 без привязки к React, Dexie или UI. */
export function createStudentUseCases(
  unitOfWork: StudentUnitOfWork,
  clock: Clock,
  ids: IdGenerator,
): StudentUseCases {
  return {
    async listStudents(query = ""): Promise<Result<Student[]>> {
      try {
        const students = await unitOfWork.runInTransaction((tx) => tx.students.list());
        const normalized = query.trim().toLowerCase();
        return ok(students.filter((student) => matches(student, normalized)));
      } catch (cause) {
        return failure(cause);
      }
    },

    async getStudent(id: string): Promise<Result<Student | null>> {
      try {
        const student = await unitOfWork.runInTransaction((tx) => tx.students.findById(id));
        return ok(student ?? null);
      } catch (cause) {
        return failure(cause);
      }
    },

    async saveStudent(rawInput: SaveStudentInput): Promise<Result<Student>> {
      const validated = validate(rawInput);
      if (!validated.ok) {
        return validated;
      }

      try {
        const saved = await unitOfWork.runInTransaction(async (tx) => {
          const existing =
            validated.value.id === undefined
              ? undefined
              : await tx.students.findById(validated.value.id);

          if (validated.value.id !== undefined && !existing) {
            throw {
              code: "not_found",
              messageKey: "students.not_found",
              retryable: false,
            } satisfies AppError;
          }

          const now = clock.nowIso();
          const student: Student = {
            id: existing?.id ?? ids.next(),
            createdAt: existing?.createdAt ?? now,
            name: validated.value.name,
            contacts: validated.value.contacts,
            notes: validated.value.notes,
            defaultHourlyRate: validated.value.defaultHourlyRate,
            isActive: validated.value.isActive,
          };

          await tx.students.save(student);
          if (student.isActive) {
            await tx.learningProfiles.ensureForStudent(student, now);
          }
          return student;
        });
        return ok(saved);
      } catch (cause) {
        return failure(cause);
      }
    },
  };
}
