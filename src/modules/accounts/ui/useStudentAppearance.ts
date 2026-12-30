import { useEffect, useState } from "react";
import { cloudApi, type CloudInventoryEntry } from "../api/client";

export function useStudentAppearance(): CloudInventoryEntry[] {
  const [equipped, setEquipped] = useState<CloudInventoryEntry[]>([]);
  useEffect(() => {
    let active = true;
    let sequence = 0;
    const refresh = () => {
      const request = ++sequence;
      void cloudApi.myShop().then((result) => { if (active && request === sequence) setEquipped(result.equipped); }).catch(() => undefined);
    };
    refresh();
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("tf-student-data-changed", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; window.removeEventListener("tf-student-data-changed", refresh); document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  return equipped;
}
