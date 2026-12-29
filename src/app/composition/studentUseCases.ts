import { createId } from "../../shared/lib/id";
import { db } from "../../shared/db/appDb";
import { createDexieStudentUnitOfWork } from "../../modules/students/adapters/dexieStudentUnitOfWork";
import {
  createStudentUseCases,
  type StudentUseCases,
} from "../../modules/students/application/studentsUseCases";

/** Единственная точка сборки F01 для UI: та же база tutor-flow-db, что у старой версии. */
export const appStudentUseCases: StudentUseCases = createStudentUseCases(
  createDexieStudentUnitOfWork(db),
  { nowIso: () => new Date().toISOString() },
  { next: createId },
);
