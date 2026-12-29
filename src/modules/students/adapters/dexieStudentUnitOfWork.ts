import { createDefaultStudentProfile } from "../../../entities/learning/model";
import type { TutorPlannerDb } from "../../../shared/db/appDb";
import { isAppError, type AppError } from "../../../shared/kernel/result";
import type {
  StudentTransaction,
  StudentUnitOfWork,
} from "../application/studentsUseCases";

function storageFailure(cause: unknown): AppError {
  if (isAppError(cause)) {
    return cause;
  }
  return {
    code: "storage_unavailable",
    messageKey: "students.storage_unavailable",
    retryable: true,
    cause,
  };
}

/**
 * Адаптер F01 к существующей Dexie-схеме. Ученик и его учебный профиль
 * записываются в одной транзакции; при сбое профиля ученик не остаётся.
 */
export function createDexieStudentUnitOfWork(
  database: TutorPlannerDb,
): StudentUnitOfWork {
  return {
    async runInTransaction<T>(work: (tx: StudentTransaction) => Promise<T>): Promise<T> {
      try {
        return await database.transaction(
          "rw",
          database.students,
          database.studentProfiles,
          async () => {
            const tx: StudentTransaction = {
              students: {
                list: () => database.students.toArray(),
                findById: (id) => database.students.get(id),
                save: async (student) => {
                  await database.students.put(student);
                },
              },
              learningProfiles: {
                ensureForStudent: async (student, now) => {
                  const existing = await database.studentProfiles
                    .where("studentId")
                    .equals(student.id)
                    .first();

                  if (existing) {
                    if (existing.displayName !== student.name) {
                      await database.studentProfiles.put({
                        ...existing,
                        displayName: student.name,
                        updatedAt: now,
                      });
                    }
                    return;
                  }

                  await database.studentProfiles.put(
                    createDefaultStudentProfile(student.id, student.name, now),
                  );
                },
              },
            };

            return await work(tx);
          },
        );
      } catch (cause) {
        throw storageFailure(cause);
      }
    },
  };
}
