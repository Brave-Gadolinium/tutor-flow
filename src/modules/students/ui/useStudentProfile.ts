import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { appStudentProfileQueries } from "../../../app/composition/studentProfile";

export function useStudentProfile(studentId: string) {
  const [attempt, setAttempt] = useState(0);
  const result = useLiveQuery(
    () => appStudentProfileQueries.getProfile(studentId),
    [studentId, attempt],
  );
  return {
    result,
    loading: result === undefined,
    retry: () => setAttempt((value) => value + 1),
  };
}
