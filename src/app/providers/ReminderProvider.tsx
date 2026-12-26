import { addDays } from "date-fns";
import { useEffect, useRef } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { defaultSettings } from "../../entities/settings/model";
import { db } from "../../shared/db/appDb";
import { formatDateTime } from "../../shared/lib/date";
import { createId } from "../../shared/lib/id";
import { getReminderCandidates } from "../../shared/services/reminderService";
import { getCalendarEventsForRange } from "../../shared/services/scheduleService";
import { useUiStore } from "../stores/uiStore";

export function ReminderProvider() {
  const settings = useLiveQuery(() => db.settings.get("app"), []);
  const pushReminderBanner = useUiStore((state) => state.pushReminderBanner);
  const shownKeysRef = useRef(new Set<string>());

  useEffect(() => {
    let disposed = false;

    const tick = async () => {
      const resolvedSettings = settings ?? defaultSettings;
      const lessons = await getCalendarEventsForRange({
        start: new Date(),
        end: addDays(new Date(), 1),
      });

      const candidates = getReminderCandidates(
        lessons,
        shownKeysRef.current,
        new Date(),
        resolvedSettings.reminderMinutes,
      );

      candidates.forEach((candidate) => {
        if (disposed) {
          return;
        }

        shownKeysRef.current.add(candidate.key);
        if (resolvedSettings.reminderMode !== "browser") {
          pushReminderBanner({
            id: createId(),
            title: `Через ${candidate.minutesLeft} минут: ${candidate.lesson.title}`,
            description: formatDateTime(candidate.lesson.startsAt, resolvedSettings.timeFormat),
          });
        }

        if (
          typeof window !== "undefined" &&
          "Notification" in window &&
          Notification.permission === "granted" &&
          resolvedSettings.reminderMode !== "banner"
        ) {
          const participantsCount = candidate.lesson.participantCharges.length;
          new Notification(candidate.lesson.title, {
            body: `${formatDateTime(candidate.lesson.startsAt, resolvedSettings.timeFormat)} · ${participantsCount} учен.`,
          });
        }
      });
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 60_000);

    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [pushReminderBanner, settings]);

  return null;
}

