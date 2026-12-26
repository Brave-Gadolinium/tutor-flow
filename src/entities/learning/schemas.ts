import { z } from "zod";

const isoString = z.string().min(1);
const optionalIso = isoString.nullable().optional();
const tierConfigSchema = z.object({
  low: z.number().finite().nonnegative(),
  standard: z.number().finite().nonnegative(),
  high: z.number().finite().nonnegative(),
});

export const rewardTierConfigSchema = tierConfigSchema;

export const studentProfileSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  displayName: z.string(),
  avatarId: z.string(),
  characterClass: z.string(),
  level: z.number().int().min(1),
  xp: z.number().finite().nonnegative(),
  coinsBalance: z.number().finite().nonnegative(),
  currentCourseId: z.string().nullable(),
  currentNodeId: z.string().nullable(),
  createdAt: isoString,
  updatedAt: isoString,
});

export const courseSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  isActive: z.boolean(),
  rewardConfig: z.object({
    lesson: tierConfigSchema,
    homework: tierConfigSchema,
    boss: tierConfigSchema,
    xp: z.object({
      lesson: tierConfigSchema,
      homework: tierConfigSchema,
      boss: tierConfigSchema,
    }),
  }),
  createdAt: isoString,
  updatedAt: isoString,
});

export const courseNodeSchema = z.object({
  id: z.string().min(1),
  courseId: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  kind: z.enum(["lesson", "practice", "checkpoint", "boss"]),
  position: z.number().int(),
  prerequisiteNodeIds: z.array(z.string()),
  requiredLevel: z.number().int().min(1),
  bossConfig: z
    .object({
      attemptsAllowed: z.number().int().min(1).nullable(),
      reward: tierConfigSchema,
      xp: tierConfigSchema,
      topics: z.array(z.string()).optional(),
      requirements: z.array(z.string()).optional(),
      preparation: z.array(z.string()).optional(),
    })
    .optional(),
});

export const studentNodeProgressSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  nodeId: z.string().min(1),
  status: z.enum(["locked", "available", "in_progress", "completed"]),
  startedAt: optionalIso,
  completedAt: optionalIso,
  attempts: z.number().int().min(0),
  updatedAt: isoString,
});

export const lessonAttendanceSchema = z.object({
  id: z.string().min(1),
  lessonOverrideId: z.string().min(1),
  studentId: z.string().min(1),
  status: z.enum(["present", "absent", "late", "excused"]),
  note: z.string(),
  updatedAt: isoString,
});

export const homeworkAssignmentSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  lessonOverrideId: z.string().nullable(),
  courseNodeId: z.string().nullable(),
  title: z.string().min(1),
  description: z.string(),
  dueAt: z.string().nullable(),
  status: z.enum(["assigned", "submitted", "reviewed", "returned"]),
  submissionText: z.string(),
  submissionUrl: z.string(),
  teacherComment: z.string(),
  reviewedAt: z.string().nullable(),
  createdAt: isoString,
  updatedAt: isoString,
  /** Поля версии 4: старые резервные копии могут их не содержать. */
  revision: z.number().int().min(0).optional(),
  rewardRevision: z.number().int().min(0).nullable().optional(),
  attachments: z
    .array(
      z.object({
        name: z.string().min(1),
        mimeType: z.string().min(1),
        size: z.number().int().nonnegative(),
        dataUrl: z.string().startsWith("data:"),
      }),
    )
    .optional(),
  coinsAwarded: z.number().finite().nonnegative().optional(),
  xpAwarded: z.number().finite().nonnegative().optional(),
  rewardTier: z.enum(["low", "standard", "high"]).nullable().optional(),
  submittedAt: isoString.nullable().optional(),
});

export const homeworkSubmissionSchema = z.object({
  id: z.string().min(1),
  assignmentId: z.string().min(1),
  revision: z.number().int().min(1),
  submissionText: z.string(),
  submissionUrl: z.string(),
  attachments: z
    .array(
      z.object({
        name: z.string().min(1),
        mimeType: z.string().min(1),
        size: z.number().int().nonnegative(),
        dataUrl: z.string().startsWith("data:"),
      }),
    )
    .optional(),
  submittedAt: isoString,
  reviewedAt: optionalIso,
  teacherComment: z.string(),
  rewardTier: z.enum(["low", "standard", "high"]).nullable(),
  coinsAwarded: z.number().finite().nonnegative(),
  xpAwarded: z.number().finite().nonnegative(),
});

export const rewardTransactionSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  source: z.enum([
    "lesson_attendance",
    "homework",
    "boss",
    "achievement",
    "manual_adjustment",
  ]),
  sourceId: z.string().min(1),
  rewardKind: z.enum(["coins", "xp"]),
  amount: z.number().int().finite(),
  tier: z.enum(["low", "standard", "high"]).nullable(),
  reason: z.string(),
  reversalOfId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: isoString,
  levelBefore: z.number().int().min(1).nullable().optional(),
  levelAfter: z.number().int().min(1).nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
  correctionKind: z.string().nullable().optional(),
});

export const achievementSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  iconId: z.string(),
  criteriaVersion: z.number().int().min(1),
});

export const studentAchievementSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  achievementId: z.string().min(1),
  unlockedAt: isoString,
  rewardTransactionId: z.string().nullable(),
});

export const characterItemSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  title: z.string().min(1),
  slot: z.enum(["avatar", "background", "badge", "frame", "accessory"]),
  priceCoins: z.number().finite().nonnegative(),
  isActive: z.boolean(),
  description: z.string().optional(),
  icon: z.string().optional(),
});

export const studentInventoryItemSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  itemId: z.string().min(1),
  purchasedAt: isoString,
  equipped: z.boolean(),
});

export const bossAttemptSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  nodeId: z.string().min(1),
  lessonOverrideId: z.string().nullable(),
  result: z.enum(["failed", "passed", "passed_with_bonus"]),
  createdAt: isoString,
});

export const levelUpEventSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  fromLevel: z.number().int().min(1),
  toLevel: z.number().int().min(1),
  xpTransactionId: z.string().min(1),
  createdAt: isoString,
});
