import { getAchievementStates } from "../../../shared/services/achievementService";
import {
  getStudentLearningSummary,
  getUpcomingStudentLessons,
} from "../../../shared/services/learningService";
import type {
  StudentAchievementPreview,
  StudentHomeworkPreview,
  StudentProfileOverview,
  StudentProfileSource,
} from "../application/studentProfile";

const ACHIEVEMENT_PREVIEW_LIMIT = 4;

/**
 * T05: read-adapter F13. Уровень, XP, монеты, серия, следующий урок, задания,
 * курс и достижения читаются существующими сервисами, без пересчёта наград.
 */
export function createDexieStudentProfileSource(): StudentProfileSource {
  return {
    async getOverview(studentId: string): Promise<StudentProfileOverview | null> {
      const summary = await getStudentLearningSummary(studentId);
      const [upcoming, achievementStates] = await Promise.all([
        getUpcomingStudentLessons(studentId),
        getAchievementStates(studentId),
      ]);
      const completedNodes = Object.values(summary.statuses).filter(
        (status) => status === "completed",
      ).length;
      const nextLesson = upcoming[0];
      const activeHomework: StudentHomeworkPreview[] = summary.activeHomework.map((item) => ({
        id: item.id,
        title: item.title,
        status: item.status,
        dueAt: item.dueAt,
      }));
      const achievementPreview: StudentAchievementPreview[] = achievementStates
        .slice(0, ACHIEVEMENT_PREVIEW_LIMIT)
        .map((state) => ({
          id: state.achievement.id,
          title: state.achievement.title,
          unlocked: state.studentAchievement !== null,
        }));
      return {
        studentId: summary.profile.studentId,
        displayName: summary.profile.displayName,
        level: summary.profile.level,
        xp: summary.profile.xp,
        coins: summary.profile.coinsBalance,
        streak: Math.max(0, summary.streak),
        course: summary.course
          ? { id: summary.course.id, title: summary.course.title }
          : null,
        currentNodeTitle: summary.currentNode?.title ?? null,
        nextNodeTitle: summary.nextNode?.title ?? null,
        completedNodes,
        totalNodes: summary.nodes.length,
        nextLesson: nextLesson
          ? {
              id: nextLesson.id,
              title: nextLesson.title,
              startsAt: nextLesson.startsAt,
              durationMin: nextLesson.durationMin,
            }
          : null,
        activeHomework,
        achievements: {
          unlocked: achievementStates.filter((state) => state.studentAchievement !== null).length,
          total: achievementStates.length,
          preview: achievementPreview,
        },
      };
    },
  };
}
