import { useCallback, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { appStudentDirectoryQueries } from "../../../app/composition/studentDirectory";

export function useStudentDirectory(query: string) {
  const [attempt, setAttempt] = useState(0);
  const result = useLiveQuery(
    () => appStudentDirectoryQueries.list(query),
    [query, attempt],
  );
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { result, loading: result === undefined, retry };
}

export function useStudentCard(studentId: string | undefined) {
  const [attempt, setAttempt] = useState(0);
  const result = useLiveQuery(
    () =>
      studentId
        ? appStudentDirectoryQueries.getCard(studentId)
        : Promise.resolve({ ok: true as const, value: null }),
    [studentId, attempt],
  );
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { result, loading: result === undefined, retry };
}
