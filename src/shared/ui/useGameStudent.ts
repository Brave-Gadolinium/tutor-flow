import { useEffect, useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/appDb";
import { SHOWCASE } from "../db/showcaseSeed";
import { useUiStore } from "../../app/stores/uiStore";
import type { StudentProfile } from "../../entities/learning/model";
import type { Student } from "../../entities/student/model";

export interface GameStudentContext {
  selectedId: string;
  profile: StudentProfile | null;
  profiles: StudentProfile[];
  students: Student[];
  isLoading: boolean;
  setStudent: (id: string) => void;
}

/**
 * Выбирает ученика для игрового интерфейса: сохранённый demoStudentId,
 * затем Артёма из демо-мира, затем первого активного ученика.
 */
export function useGameStudent(): GameStudentContext {
  const savedId = useUiStore((state) => state.demoStudentId);
  const setDemoStudentId = useUiStore((state) => state.setDemoStudentId);
  const profiles = useLiveQuery(async () => {
    const [allProfiles, allStudents] = await Promise.all([db.studentProfiles.toArray(), db.students.toArray()]);
    const activeIds = new Set(allStudents.filter((student) => student.isActive).map((student) => student.id));
    return allProfiles
      .filter((profile) => activeIds.has(profile.studentId))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, "ru"));
  }, []);
  const students = useLiveQuery(
    async () => (await db.students.toArray()).filter((student) => student.isActive),
    [],
  );

  const selectedId = useMemo(() => {
    const list = profiles ?? [];
    if (savedId && list.some((profile) => profile.studentId === savedId)) return savedId;
    return (
      list.find((profile) => profile.studentId === SHOWCASE.artemId)?.studentId ??
      list[0]?.studentId ??
      ""
    );
  }, [profiles, savedId]);

  useEffect(() => {
    if (selectedId && selectedId !== savedId) setDemoStudentId(selectedId);
  }, [savedId, selectedId, setDemoStudentId]);

  const list = profiles ?? [];
  return {
    selectedId,
    profile: list.find((profile) => profile.studentId === selectedId) ?? null,
    profiles: list,
    students: students ?? [],
    isLoading: profiles === undefined || students === undefined,
    setStudent: setDemoStudentId,
  };
}
