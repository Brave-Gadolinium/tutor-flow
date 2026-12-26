export type RewardTier = "low" | "standard" | "high";

export type RewardSource =
  | "lesson_attendance"
  | "homework"
  | "boss"
  | "achievement"
  | "manual_adjustment";

export type RewardKind = "coins" | "xp";

export interface RewardTierConfig {
  low: number;
  standard: number;
  high: number;
}

export type CourseNodeKind = "lesson" | "practice" | "checkpoint" | "boss";
export type CourseNodeStatus = "locked" | "available" | "in_progress" | "completed";
export type AttendanceStatus = "present" | "absent" | "late" | "excused";
export type HomeworkStatus = "assigned" | "submitted" | "reviewed" | "returned";
export type BossResult = "failed" | "passed" | "passed_with_bonus";

export interface BossConfig {
  attemptsAllowed: number | null;
  reward: RewardTierConfig;
  xp: RewardTierConfig;
  /** Темы контрольной: checklist для ученика. */
  topics?: string[];
  /** Минимальные требования для допуска. */
  requirements?: string[];
  /** Рекомендуемая подготовка. */
  preparation?: string[];
}

export interface CourseRewardConfig {
  lesson: RewardTierConfig;
  homework: RewardTierConfig;
  boss: RewardTierConfig;
  xp: {
    lesson: RewardTierConfig;
    homework: RewardTierConfig;
    boss: RewardTierConfig;
  };
}

export interface StudentProfile {
  id: string;
  studentId: string;
  displayName: string;
  avatarId: string;
  characterClass: string;
  level: number;
  xp: number;
  coinsBalance: number;
  currentCourseId: string | null;
  currentNodeId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Course {
  id: string;
  title: string;
  description: string;
  isActive: boolean;
  rewardConfig: CourseRewardConfig;
  createdAt: string;
  updatedAt: string;
}

export interface CourseNode {
  id: string;
  courseId: string;
  title: string;
  description: string;
  kind: CourseNodeKind;
  position: number;
  prerequisiteNodeIds: string[];
  requiredLevel: number;
  bossConfig?: BossConfig;
}

export interface StudentNodeProgress {
  id: string;
  studentId: string;
  nodeId: string;
  status: CourseNodeStatus;
  startedAt?: string | null;
  completedAt?: string | null;
  attempts: number;
  updatedAt: string;
}

export interface LessonAttendance {
  id: string;
  lessonOverrideId: string;
  studentId: string;
  status: AttendanceStatus;
  note: string;
  updatedAt: string;
}

export interface HomeworkAssignment {
  id: string;
  studentId: string;
  lessonOverrideId: string | null;
  courseNodeId: string | null;
  title: string;
  description: string;
  dueAt: string | null;
  status: HomeworkStatus;
  submissionText: string;
  submissionUrl: string;
  teacherComment: string;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Номер ревизии отправки. На каждую ревизию выдается не более одной награды. */
  revision: number;
  /** Ревизия, за которую выдана награда (для идемпотентности review). */
  rewardRevision: number | null;
  /** Файлы текущей отправленной ревизии в local-first формате data URL. */
  attachments?: HomeworkAttachment[];
  coinsAwarded: number;
  xpAwarded: number;
  rewardTier: RewardTier | null;
  submittedAt: string | null;
}

export interface HomeworkAttachment {
  name: string;
  mimeType: string;
  size: number;
  dataUrl: string;
}

/** История отправок и проверок домашней работы (не перезаписывается при новой ревизии). */
export interface HomeworkSubmission {
  id: string;
  assignmentId: string;
  revision: number;
  submissionText: string;
  submissionUrl: string;
  attachments?: HomeworkAttachment[];
  submittedAt: string;
  reviewedAt: string | null;
  teacherComment: string;
  rewardTier: RewardTier | null;
  coinsAwarded: number;
  xpAwarded: number;
}

export interface RewardTransaction {
  id: string;
  studentId: string;
  source: RewardSource;
  sourceId: string;
  rewardKind: RewardKind;
  amount: number;
  tier: RewardTier | null;
  reason: string;
  reversalOfId: string | null;
  createdBy: string;
  createdAt: string;
  /** Уровень после применения события (только для XP-транзакций). */
  levelAfter?: number | null;
  levelBefore?: number | null;
  /** Идемпотентный ключ для активных (не реверсивных) начислений. */
  idempotencyKey?: string | null;
  /** Для ручных корректировок: тип корректируемой транзакции. */
  correctionKind?: string | null;
}

export interface Achievement {
  id: string;
  code: string;
  title: string;
  description: string;
  iconId: string;
  criteriaVersion: number;
  rewardCoins: number;
  rewardXp: number;
}

export interface StudentAchievement {
  id: string;
  studentId: string;
  achievementId: string;
  unlockedAt: string;
  rewardTransactionId: string | null;
}

export interface CharacterItem {
  id: string;
  code: string;
  title: string;
  description: string;
  slot: "avatar" | "background" | "badge" | "frame" | "accessory";
  priceCoins: number;
  isActive: boolean;
  icon: string;
}

export interface StudentInventoryItem {
  id: string;
  studentId: string;
  itemId: string;
  purchasedAt: string;
  equipped: boolean;
}

export interface BossAttempt {
  id: string;
  studentId: string;
  nodeId: string;
  lessonOverrideId: string | null;
  result: BossResult;
  createdAt: string;
}

/** Отдельное событие повышения уровня: показывается в поздравлении и не дублируется. */
export interface LevelUpEvent {
  id: string;
  studentId: string;
  fromLevel: number;
  toLevel: number;
  xpTransactionId: string;
  createdAt: string;
}

export const DEFAULT_REWARD_CONFIG: CourseRewardConfig = {
  lesson: { low: 10, standard: 25, high: 40 },
  homework: { low: 10, standard: 25, high: 40 },
  boss: { low: 50, standard: 100, high: 150 },
  xp: {
    lesson: { low: 10, standard: 20, high: 30 },
    homework: { low: 10, standard: 20, high: 30 },
    boss: { low: 20, standard: 40, high: 60 },
  },
};

export const DEFAULT_AVATAR_ID = "default";
export const DEFAULT_CHARACTER_CLASS = "Исследователь";

/** Чистая функция для миграции/создания профиля. */
export function createDefaultStudentProfile(
  studentId: string,
  displayName: string,
  now = new Date().toISOString(),
): StudentProfile {
  return {
    id: `profile_${studentId}`,
    studentId,
    displayName,
    avatarId: DEFAULT_AVATAR_ID,
    characterClass: DEFAULT_CHARACTER_CLASS,
    level: 1,
    xp: 0,
    coinsBalance: 0,
    currentCourseId: null,
    currentNodeId: null,
    createdAt: now,
    updatedAt: now,
  };
}
