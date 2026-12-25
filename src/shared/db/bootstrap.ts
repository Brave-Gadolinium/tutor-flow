import { createDefaultStudentProfile, type StudentProfile } from "../../entities/learning/model";
import { ensureAppSettings, db } from "./appDb";
import { ensurePaymentsBackfilled } from "../services/billingService";
import { ensureSelfEmploymentBackfilled } from "../services/selfEmploymentService";

export async function ensureAppData() {
  await ensureAppSettings();
  await ensureSelfEmploymentBackfilled();
  await ensurePaymentsBackfilled();
  await ensureLearningProfiles();
  await ensureLearningCatalogs();
}

/** Создает профили обучения только для активных учеников; повторный запуск безопасен. */
export async function ensureLearningProfiles() {
  const [students, profiles] = await Promise.all([db.students.toArray(), db.studentProfiles.toArray()]);
  const existing = new Set(profiles.map((profile) => profile.studentId));
  const now = new Date().toISOString();
  const toCreate: StudentProfile[] = students
    .filter((student) => student.isActive && !existing.has(student.id))
    .map((student) => createDefaultStudentProfile(student.id, student.name, now));
  if (toCreate.length > 0) {
    await db.studentProfiles.bulkPut(toCreate);
  }
}

/** Справочники достижений и косметики. Не является demo-course seed и не создает курсы. */
export async function ensureLearningCatalogs() {
  const { ACHIEVEMENTS, CHARACTER_ITEMS } = await import("../services/learningCatalog");
  await db.transaction("rw", [db.achievements, db.characterItems], async () => {
    for (const achievement of ACHIEVEMENTS) {
      const existing = await db.achievements.get(achievement.id);
      if (!existing) await db.achievements.put(achievement);
    }
    for (const item of CHARACTER_ITEMS) {
      const existing = await db.characterItems.get(item.id);
      if (!existing) await db.characterItems.put(item);
    }
  });
}
