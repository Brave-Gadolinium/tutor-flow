import type {
  Achievement,
  Course,
  CourseNode,
  HomeworkAssignment,
  HomeworkSubmission,
  StudentAchievement,
  StudentInventoryItem,
  StudentNodeProgress,
  StudentProfile,
} from "../../entities/learning/model";
import type { LessonAttendance, RewardTransaction } from "../../entities/learning/model";
import type { LessonOverride, ParticipantCharge } from "../../entities/lesson/model";
import type { Student } from "../../entities/student/model";
import { db } from "./appDb";

export const SHOWCASE = {
  courseId: "showcase-course-math7",
  artemId: "showcase-artem",
  sofiaId: "showcase-sofia",
  maximId: "showcase-maxim",
  evaId: "showcase-eva",
  nodeIds: [1, 2, 3, 4, 5, 6, 7].map((n) => `showcase-node-${n}`),
  artemLessonId: "showcase-lesson-artem",
};

function startOfTodayAt(hours: number, minutes = 0, dayOffset = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
}

function charge(studentId: string, rate: number, durationMin: number, paid = false): ParticipantCharge {
  return {
    studentId,
    hourlyRateSnapshot: rate,
    finalPrice: Math.round((rate * durationMin) / 60),
    isPaid: paid,
    paidAt: paid ? new Date().toISOString() : null,
    paymentId: null,
  };
}

function baseLesson(
  id: string,
  title: string,
  startsAt: string,
  status: LessonOverride["status"],
  participants: ParticipantCharge[],
  durationMin = 50,
): LessonOverride {
  return {
    id,
    title,
    startsAt,
    durationMin,
    status,
    isRegisteredInSelfEmployment: true,
    notes: "",
    participantCharges: participants,
    createdAt: startsAt,
    updatedAt: startsAt,
    seriesId: null,
    occurrenceKey: null,
    learningNodeId: null,
    lessonKind: "regular",
  };
}

/**
 * Демо-профили задают стартовые монеты и XP напрямую. Чтобы ledger-операции
 * (награды, покупки, корректировки) не теряли этот баланс, создаём для каждого
 * демо-ученика стартовую пару транзакций. Для реальных учеников ничего не делает.
 */
export async function ensureShowcaseLedgerBaseline(): Promise<void> {
  const demoIds = [SHOWCASE.artemId, SHOWCASE.sofiaId, SHOWCASE.maximId, SHOWCASE.evaId];
  await db.transaction("rw", [db.studentProfiles, db.rewardTransactions], async () => {
    for (const studentId of demoIds) {
      const profile = await db.studentProfiles.get(`profile_${studentId}`);
      if (!profile) continue;
      const existing = await db.rewardTransactions.where("studentId").equals(studentId).count();
      if (existing > 0) continue;
      const base = {
        studentId,
        source: "manual_adjustment" as const,
        sourceId: `showcase-baseline-${studentId}`,
        tier: null,
        reason: "Стартовый баланс демонстрационного ученика",
        reversalOfId: null,
        createdBy: "Демо-данные",
        createdAt: profile.createdAt,
        idempotencyKey: null,
        correctionKind: "manual" as const,
      };
      const baseline: RewardTransaction[] = [
        { ...base, id: `showcase-baseline-coins-${studentId}`, rewardKind: "coins", amount: profile.coinsBalance },
        { ...base, id: `showcase-baseline-xp-${studentId}`, rewardKind: "xp", amount: profile.xp },
      ];
      await db.rewardTransactions.bulkPut(baseline);
    }
  });
}

/**
 * Восстанавливает снимок отправленной ревизии для демонстрационных работ.
 * Проверка ДЗ работает именно с записью homeworkSubmissions, а не только с полями
 * назначения, поэтому старые демо-базы без снимка не могли выдать награду.
 * Реальные работы не затрагиваются: функция касается только showcase-назначений.
 */
export async function ensureShowcaseHomeworkSubmissions(): Promise<void> {
  const demoIds = [SHOWCASE.artemId, SHOWCASE.sofiaId, SHOWCASE.maximId, SHOWCASE.evaId];
  const assignments = await db.homeworkAssignments
    .filter((item) => demoIds.includes(item.studentId) && item.revision >= 1)
    .toArray();
  if (assignments.length === 0) return;
  await db.transaction("rw", [db.homeworkAssignments, db.homeworkSubmissions], async () => {
    for (const item of assignments) {
      const existing = await db.homeworkSubmissions
        .where("assignmentId")
        .equals(item.id)
        .filter((submission) => submission.revision === item.revision)
        .first();
      if (existing) continue;
      const submittedAt = item.submittedAt ?? item.updatedAt ?? new Date().toISOString();
      const submission: HomeworkSubmission = {
        id: `${item.id}-rev${item.revision}`,
        assignmentId: item.id,
        revision: item.revision,
        submissionText: item.submissionText,
        submissionUrl: item.submissionUrl,
        submittedAt,
        reviewedAt: item.reviewedAt,
        teacherComment: item.teacherComment,
        rewardTier: item.rewardTier,
        coinsAwarded: item.coinsAwarded,
        xpAwarded: item.xpAwarded,
      };
      await db.homeworkSubmissions.put(submission);
    }
  });
}

/**
 * Наполняет пустую локальную базу демонстрационным учебным миром Tutor Flow.
 * Вызывается только когда в базе ещё нет учеников и курсов, поэтому не затрагивает
 * реальные данные пользователя и не дублирует записи при повторном запуске.
 */
export async function ensureShowcaseSeed(): Promise<void> {
  const [studentCount, courseCount] = await Promise.all([db.students.count(), db.courses.count()]);
  if (studentCount > 0 || courseCount > 0) {
    await ensureShowcaseLedgerBaseline();
    await ensureShowcaseHomeworkSubmissions();
    return;
  }

  const now = new Date().toISOString();
  const students: Student[] = [
    {
      id: SHOWCASE.artemId,
      name: "Артём",
      contacts: "",
      notes: "Любит математику и мини-проекты.",
      defaultHourlyRate: 1600,
      isActive: true,
      createdAt: now,
    },
    {
      id: SHOWCASE.sofiaId,
      name: "София",
      contacts: "",
      notes: "",
      defaultHourlyRate: 1500,
      isActive: true,
      createdAt: now,
    },
    {
      id: SHOWCASE.maximId,
      name: "Максим",
      contacts: "",
      notes: "",
      defaultHourlyRate: 1500,
      isActive: true,
      createdAt: now,
    },
    {
      id: SHOWCASE.evaId,
      name: "Ева",
      contacts: "",
      notes: "",
      defaultHourlyRate: 1500,
      isActive: true,
      createdAt: now,
    },
  ];

  const course: Course = {
    id: SHOWCASE.courseId,
    title: "Математика. 7 класс",
    description: "Увлекательное путешествие по островам математических знаний.",
    isActive: true,
    rewardConfig: {
      lesson: { low: 10, standard: 25, high: 40 },
      homework: { low: 10, standard: 25, high: 40 },
      boss: { low: 50, standard: 100, high: 150 },
      xp: {
        lesson: { low: 50, standard: 125, high: 200 },
        homework: { low: 25, standard: 75, high: 120 },
        boss: { low: 40, standard: 100, high: 150 },
      },
    },
    createdAt: now,
    updatedAt: now,
  };

  const nodeTitles = [
    "Числа и действия",
    "Выражения и формулы",
    "Уравнения",
    "Неравенства",
    "Системы уравнений",
    "Геометрия",
    "Контрольная: Ледяной босс",
  ];
  const nodes: CourseNode[] = nodeTitles.map((title, index) => {
    const position = index + 1;
    const isBoss = position === 7;
    const kind: CourseNode["kind"] = isBoss ? "boss" : position === 3 || position === 5 ? "practice" : "lesson";
    const previous = position > 1 ? [SHOWCASE.nodeIds[position - 2]] : [];
    return {
      id: SHOWCASE.nodeIds[index],
      courseId: course.id,
      title,
      description: isBoss
        ? "Испытание на ледяном пике: покажи всё, чему научился."
        : "Исследуй новую тему, реши задачи и закрепи навык на практике.",
      kind,
      position,
      prerequisiteNodeIds: isBoss ? [SHOWCASE.nodeIds[5]] : previous,
      requiredLevel: Math.min(6, position),
      ...(isBoss
        ? {
            bossConfig: {
              attemptsAllowed: 3,
              reward: { low: 50, standard: 100, high: 150 },
              xp: { low: 40, standard: 100, high: 150 },
              topics: [
                "Линейные уравнения",
                "Системы уравнений",
                "Функции и графики",
                "Квадратные уравнения",
              ],
              requirements: [
                "Пройти модули 1–3",
                "Повторить тему уравнений",
                "Набрать не менее 70% на тренировке",
              ],
              preparation: [
                "Решить линейные уравнения",
                "Потренировать графики функций",
                "Разобрать квадратные уравнения",
              ],
            },
          }
        : {}),
    };
  });

  const profiles: StudentProfile[] = [
    {
      id: `profile_${SHOWCASE.artemId}`,
      studentId: SHOWCASE.artemId,
      displayName: "Артём",
      avatarId: "default",
      characterClass: "Исследователь",
      level: 12,
      xp: 7480,
      coinsBalance: 2430,
      currentCourseId: course.id,
      currentNodeId: SHOWCASE.nodeIds[3],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `profile_${SHOWCASE.sofiaId}`,
      studentId: SHOWCASE.sofiaId,
      displayName: "София",
      avatarId: "default",
      characterClass: "Исследователь",
      level: 8,
      xp: 3420,
      coinsBalance: 1260,
      currentCourseId: course.id,
      currentNodeId: SHOWCASE.nodeIds[0],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `profile_${SHOWCASE.maximId}`,
      studentId: SHOWCASE.maximId,
      displayName: "Максим",
      avatarId: "default",
      characterClass: "Исследователь",
      level: 5,
      xp: 850,
      coinsBalance: 780,
      currentCourseId: course.id,
      currentNodeId: SHOWCASE.nodeIds[0],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `profile_${SHOWCASE.evaId}`,
      studentId: SHOWCASE.evaId,
      displayName: "Ева",
      avatarId: "default",
      characterClass: "Исследователь",
      level: 4,
      xp: 420,
      coinsBalance: 540,
      currentCourseId: course.id,
      currentNodeId: SHOWCASE.nodeIds[0],
      createdAt: now,
      updatedAt: now,
    },
  ];

  const progress: StudentNodeProgress[] = SHOWCASE.nodeIds.slice(0, 4).map((nodeId, index) => ({
    id: `showcase-progress-${index + 1}`,
    studentId: SHOWCASE.artemId,
    nodeId,
    status: index < 3 ? "completed" : "in_progress",
    startedAt: now,
    completedAt: index < 3 ? now : null,
    attempts: index < 3 ? 2 : 1,
    updatedAt: now,
  }));

  const homework: HomeworkAssignment[] = [
    {
      id: "showcase-hw-project",
      studentId: SHOWCASE.artemId,
      lessonOverrideId: SHOWCASE.artemLessonId,
      courseNodeId: SHOWCASE.nodeIds[3],
      title: "Собрать мини-проект",
      description:
        "Создай небольшой проект, который применяет изученные знания. Это может быть сайт, программа или интерактивный прототип.",
      dueAt: startOfTodayAt(23, 59, 4),
      status: "assigned",
      submissionText: "",
      submissionUrl: "",
      teacherComment: "",
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
      revision: 0,
      rewardRevision: null,
      coinsAwarded: 0,
      xpAwarded: 0,
      rewardTier: null,
      submittedAt: null,
    },
    {
      id: "showcase-hw-algorithms",
      studentId: SHOWCASE.artemId,
      lessonOverrideId: SHOWCASE.artemLessonId,
      courseNodeId: SHOWCASE.nodeIds[2],
      title: "Алгоритмы на практике",
      description: "Составь алгоритм решения задачи и потренируйся на трёх примерах.",
      dueAt: startOfTodayAt(23, 59, 3),
      status: "submitted",
      submissionText: "Разобрал алгоритмы сортировки и составил блок-схему.",
      submissionUrl: "",
      teacherComment: "",
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
      revision: 1,
      rewardRevision: null,
      coinsAwarded: 0,
      xpAwarded: 0,
      rewardTier: null,
      submittedAt: now,
    },
    {
      id: "showcase-hw-data",
      studentId: SHOWCASE.artemId,
      lessonOverrideId: null,
      courseNodeId: SHOWCASE.nodeIds[3],
      title: "Анализ данных",
      description: "Собери небольшую таблицу наблюдений и сделай вывод.",
      dueAt: startOfTodayAt(23, 59, 1),
      status: "returned",
      submissionText: "Посчитал среднее и медиану.",
      submissionUrl: "",
      teacherComment: "Отличное начало! Добавь, пожалуйста, наглядный график и вывод.",
      reviewedAt: now,
      createdAt: now,
      updatedAt: now,
      revision: 1,
      rewardRevision: null,
      coinsAwarded: 0,
      xpAwarded: 0,
      rewardTier: null,
      submittedAt: now,
    },
    {
      id: "showcase-hw-html",
      studentId: SHOWCASE.artemId,
      lessonOverrideId: null,
      courseNodeId: SHOWCASE.nodeIds[1],
      title: "Основы HTML и CSS",
      description: "Сверстай личную карточку с заголовком, текстом и картинкой.",
      dueAt: startOfTodayAt(23, 59, -2),
      status: "reviewed",
      submissionText: "Сверстал страницу-визитку.",
      submissionUrl: "https://example.com",
      teacherComment: "Аккуратная вёрстка! Так держать.",
      reviewedAt: now,
      createdAt: now,
      updatedAt: now,
      revision: 1,
      rewardRevision: 1,
      coinsAwarded: 25,
      xpAwarded: 250,
      rewardTier: "standard",
      submittedAt: now,
    },
    {
      id: "showcase-hw-theory",
      studentId: SHOWCASE.artemId,
      lessonOverrideId: null,
      courseNodeId: SHOWCASE.nodeIds[2],
      title: "Теория: краткий концепт",
      description: "Коротко объясни новое понятие своими словами.",
      dueAt: startOfTodayAt(23, 59, -4),
      status: "reviewed",
      submissionText: "Записал конспект и пример.",
      submissionUrl: "",
      teacherComment: "Хорошо, что добавил пример.",
      reviewedAt: now,
      createdAt: now,
      updatedAt: now,
      revision: 1,
      rewardRevision: 1,
      coinsAwarded: 15,
      xpAwarded: 150,
      rewardTier: "low",
      submittedAt: now,
    },
  ];

  const lessons: LessonOverride[] = [
    baseLesson(
      SHOWCASE.artemLessonId,
      "Английский язык: времена",
      startOfTodayAt(15),
      "completed",
      [charge(SHOWCASE.artemId, 1600, 50, true)],
    ),
    baseLesson("showcase-lesson-sofia", "Математика: уравнения", startOfTodayAt(16), "scheduled", [
      charge(SHOWCASE.sofiaId, 1500, 50, false),
    ]),
    baseLesson("showcase-lesson-maxim", "Математика: дроби", startOfTodayAt(17), "scheduled", [
      charge(SHOWCASE.maximId, 1500, 50, false),
    ]),
    baseLesson("showcase-lesson-eva", "Русский язык: сочинение", startOfTodayAt(18), "scheduled", [
      charge(SHOWCASE.evaId, 1500, 50, false),
    ]),
    baseLesson(
      "showcase-lesson-artem-next",
      "Времена в английском: практика и реальные примеры",
      startOfTodayAt(10, 30, 1),
      "scheduled",
      [charge(SHOWCASE.artemId, 1600, 45, false)],
      45,
    ),
  ];

  const pastLessons: LessonOverride[] = [];
  const attendances: LessonAttendance[] = [
    {
      id: "showcase-attendance-artem-today",
      lessonOverrideId: SHOWCASE.artemLessonId,
      studentId: SHOWCASE.artemId,
      status: "present",
      note: "",
      updatedAt: now,
    },
  ];
  for (let day = 1; day <= 6; day += 1) {
    const id = `showcase-past-lesson-${day}`;
    pastLessons.push(
      baseLesson(
        id,
        day % 2 === 1 ? "Английский язык: практика речи" : "Математика: решение задач",
        startOfTodayAt(15, 0, -day),
        "completed",
        [charge(SHOWCASE.artemId, 1600, 50, true)],
      ),
    );
    attendances.push({
      id: `showcase-attendance-artem-past-${day}`,
      lessonOverrideId: id,
      studentId: SHOWCASE.artemId,
      status: "present",
      note: "",
      updatedAt: now,
    });
  }

  const unlockedAchievementIds = [
    "ach_first_lesson",
    "ach_five_lessons",
    "ach_first_boss",
    "ach_level_5",
  ];
  const studentAchievements: StudentAchievement[] = unlockedAchievementIds.map((achievementId) => ({
    id: `showcase-sa-${achievementId}`,
    studentId: SHOWCASE.artemId,
    achievementId,
    unlockedAt: now,
    rewardTransactionId: null,
  }));

  const inventory: StudentInventoryItem[] = [
    {
      id: "showcase-inv-frame",
      studentId: SHOWCASE.artemId,
      itemId: "item_frame_gold",
      purchasedAt: now,
      equipped: true,
    },
    {
      id: "showcase-inv-space",
      studentId: SHOWCASE.artemId,
      itemId: "item_bg_space",
      purchasedAt: now,
      equipped: true,
    },
    {
      id: "showcase-inv-star",
      studentId: SHOWCASE.artemId,
      itemId: "item_badge_star",
      purchasedAt: now,
      equipped: false,
    },
    {
      id: "showcase-inv-flame",
      studentId: SHOWCASE.artemId,
      itemId: "item_badge_flame",
      purchasedAt: now,
      equipped: true,
    },
    {
      id: "showcase-inv-owl",
      studentId: SHOWCASE.artemId,
      itemId: "item_avatar_owl",
      purchasedAt: now,
      equipped: false,
    },
  ];

  await db.transaction(
    "rw",
    [
      db.students,
      db.studentProfiles,
      db.courses,
      db.courseNodes,
      db.studentNodeProgress,
      db.homeworkAssignments,
      db.lessonOverrides,
      db.lessonAttendances,
      db.studentAchievements,
      db.studentInventoryItems,
    ],
    async () => {
      await db.students.bulkPut(students);
      await db.studentProfiles.bulkPut(profiles);
      await db.courses.put(course);
      await db.courseNodes.bulkPut(nodes);
      await db.studentNodeProgress.bulkPut(progress);
      await db.homeworkAssignments.bulkPut(homework);
      await db.lessonOverrides.bulkPut([...lessons, ...pastLessons]);
      await db.lessonAttendances.bulkPut(attendances);
      await db.studentAchievements.bulkPut(studentAchievements);
      await db.studentInventoryItems.bulkPut(inventory);
    },
  );

  await ensureShowcaseLedgerBaseline();
  await ensureShowcaseHomeworkSubmissions();

  // Пополняем справочник достижений актуальными текстами, не меняя id.
  const achievementCopy: Array<Pick<Achievement, "id" | "title" | "description" | "iconId" | "rewardCoins">> = [
    { id: "ach_first_lesson", title: "Первый урок", description: "Ты провёл(а) свой первый урок в Tutor Flow.", iconId: "📖", rewardCoins: 100 },
    { id: "ach_five_lessons", title: "Серия 3 дня", description: "Ты занимался(ась) 3 дня подряд. Отличный темп!", iconId: "🔥", rewardCoins: 200 },
    { id: "ach_first_boss", title: "Победитель босса", description: "Ты победил(а) своего первого босса!", iconId: "🐉", rewardCoins: 300 },
    { id: "ach_level_5", title: "Уровень 5", description: "Ты достиг(ла) 5 уровня! Продолжай развиваться!", iconId: "🛡️", rewardCoins: 500 },
  ];
  for (const copy of achievementCopy) {
    const existing = await db.achievements.get(copy.id);
    if (existing) await db.achievements.put({ ...existing, ...copy });
  }
}
