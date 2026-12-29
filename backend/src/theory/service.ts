import crypto from "node:crypto";
import type pg from "pg";
import { HttpError } from "../http/httpError.js";
import { withTransaction } from "../db/pool.js";
import { awardPair } from "../rewards/service.js";
import { readBankQuestionForCopy } from "../questionBank/service.js";
import {
  materialPutSchema,
  passScoreFor,
  scorePercentFor,
  normalizeQuestions,
  normalizeSections,
  type MaterialPutInput,
  type NormalizedQuestion,
  type ProgressInput,
  type TheoryBlock,
  type TheorySection,
} from "./validation.js";

/** F05: теория + мини-тест. Правильные ответы хранятся только на сервере/в снапшоте попытки. */
export type Queryable = pg.Pool | pg.PoolClient;

interface MaterialRow {
  id: string;
  course_node_id: string;
  title: string;
  blocks: TheoryBlock[];
  sections: TheorySection[];
  threshold_percent: number;
  required_for_progression: boolean;
  is_published: boolean;
  reward_coins: number;
  reward_xp: number;
  revision: number;
  created_at: Date | string;
  updated_at: Date | string;
}

interface QuestionRow {
  id: string;
  position: number;
  prompt: string;
  explanation: string;
  source_bank_question_id: string | null;
  source_bank_revision: number | null;
  options: { id: string; position: number; text: string; isCorrect: boolean }[];
}

interface QuestionOutput {
  id: string;
  position: number;
  prompt: string;
  explanation: string;
  options: { id: string; position: number; text: string; isCorrect: boolean }[];
  correctOptionId: string;
  /** Stage 57: информационная provenance-ссылка (не источник повторного копирования; в снапшоты не входит). */
  copiedFromBankQuestionId: string | null;
  copiedFromBankRevision: number | null;
}

interface SnapshotQuestion {
  id: string;
  position: number;
  prompt: string;
  explanation: string;
  options: { id: string; position: number; text: string; isCorrect: boolean }[];
  correctOptionId: string;
}

interface ContentSnapshot {
  title: string;
  blocks: TheoryBlock[];
  sections: TheorySection[];
}

interface AttemptRow {
  id: string;
  material_id: string;
  course_node_id: string;
  student_id: string;
  attempt_number: number;
  status: "in_progress" | "passed" | "failed";
  score: number;
  question_count: number;
  threshold_percent: number;
  pass_score: number;
  score_percent: number | null;
  content_snapshot: ContentSnapshot;
  questions_snapshot: SnapshotQuestion[];
  reward_coins: number;
  reward_xp: number;
  reward_granted: boolean;
  started_at: Date | string;
  completed_at: Date | string | null;
  updated_at: Date | string;
}

interface AnswerRow {
  id: string;
  attempt_id: string;
  question_id: string;
  selected_option_id: string;
  is_correct: boolean;
  correct_option_id: string;
  explanation: string;
  answered_at: Date | string;
}

interface ProgressRow {
  section_id: string;
  studied_at: Date | string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function iso(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function requireUuid(value: string, message = "Ресурс не найден"): string {
  if (!UUID_RE.test(value)) throw new HttpError(404, "NOT_FOUND", message);
  return value;
}

// ---------------------------------------------------------------- materials

async function loadMaterial(db: Queryable, nodeId: string): Promise<{ material: MaterialRow; questions: QuestionOutput[] } | null> {
  const mr = await db.query<MaterialRow>("SELECT * FROM learning_theory_materials WHERE course_node_id=$1", [nodeId]);
  const material = mr.rows[0];
  if (!material) return null;
  const qr = await db.query<QuestionRow>(
    `SELECT q.id, q.position, q.prompt, q.explanation, q.source_bank_question_id, q.source_bank_revision,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'position', o.position, 'text', o.text, 'isCorrect', o.is_correct) ORDER BY o.position, o.id)
                 FROM learning_theory_options o WHERE o.question_id=q.id), '[]'::jsonb) AS options
     FROM learning_theory_questions q WHERE q.material_id=$1 ORDER BY q.position`,
    [material.id],
  );
  const questions: QuestionOutput[] = qr.rows.map((q) => {
    const correct = q.options.find((o) => o.isCorrect === true);
    if (!correct) throw new HttpError(500, "INTERNAL_ERROR", "Вопрос материала повреждён: нет правильного варианта");
    return {
      id: q.id,
      position: q.position,
      prompt: q.prompt,
      explanation: q.explanation,
      options: q.options,
      correctOptionId: correct.id,
      copiedFromBankQuestionId: q.source_bank_question_id,
      copiedFromBankRevision: q.source_bank_revision,
    };
  });
  return { material, questions };
}

function materialMeta(m: MaterialRow, questions: QuestionOutput[]) {
  return {
    thresholdPercent: m.threshold_percent,
    passScore: passScoreFor(m.threshold_percent, questions.length),
    questionCount: questions.length,
    maxScore: questions.length,
    requiredForProgression: m.required_for_progression,
    isPublished: m.is_published,
    rewardCoins: m.reward_coins,
    rewardXp: m.reward_xp,
  };
}

function teacherMaterialDto(m: MaterialRow, questions: QuestionOutput[]) {
  return {
    id: m.id,
    courseId: "",
    nodeId: m.course_node_id,
    title: m.title,
    blocks: m.blocks,
    sections: m.sections,
    questions: questions.map((q) => ({
      id: q.id,
      position: q.position,
      prompt: q.prompt,
      explanation: q.explanation,
      options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text, isCorrect: o.isCorrect })),
      correctOptionId: q.correctOptionId,
      copiedFromBankQuestionId: q.copiedFromBankQuestionId,
      copiedFromBankRevision: q.copiedFromBankRevision,
    })),
    ...materialMeta(m, questions),
    revision: m.revision,
    createdAt: iso(m.created_at),
    updatedAt: iso(m.updated_at),
  };
}

async function assertTeacherNode(db: Queryable, teacherId: string, courseId: string, nodeId: string): Promise<void> {
  requireUuid(courseId);
  requireUuid(nodeId);
  const r = await db.query(
    "SELECT 1 FROM course_nodes n JOIN courses c ON c.id=n.course_id WHERE c.teacher_id=$1 AND c.id=$2 AND n.id=$3",
    [teacherId, courseId, nodeId],
  );
  if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Узел курса не найден");
}

export async function getTeacherMaterial(pool: pg.Pool, teacherId: string, courseId: string, nodeId: string) {
  await assertTeacherNode(pool, teacherId, courseId, nodeId);
  const loaded = await loadMaterial(pool, nodeId);
  if (!loaded) return { courseId, nodeId, material: null };
  return { courseId, nodeId, material: { ...teacherMaterialDto(loaded.material, loaded.questions), courseId } };
}

export async function putTeacherMaterial(pool: pg.Pool, teacherId: string, courseId: string, nodeId: string, raw: unknown) {
  const parsed = materialPutSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, "VALIDATION_ERROR", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const input: MaterialPutInput = parsed.data;
  const blocks = input.blocks;
  const sections = normalizeSections(input);
  const questions: NormalizedQuestion[] = normalizeQuestions(input.questions);
  const title = input.title ?? "";
  const threshold = input.thresholdPercent ?? 70;
  const required = input.requiredForProgression ?? true;
  const published = input.isPublished ?? true;
  const coins = input.rewardCoins ?? 10;
  const xp = input.rewardXp ?? 10;
  await assertTeacherNode(pool, teacherId, courseId, nodeId);
  const material = await withTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`theory-material:${nodeId}`]);
    // Stage 57: { bankQuestionId } — явное копирование актуальной версии вопроса ЛИЧНОГО банка преподавателя.
    // Содержимое берётся только из банка (клиентские поля не принимаются), в собственные строки материала.
    for (const q of questions) {
      if (!q.sourceBankQuestionId) continue;
      const src = await readBankQuestionForCopy(client, teacherId, q.sourceBankQuestionId);
      q.prompt = src.prompt;
      q.explanation = src.explanation;
      q.options = src.options;
      q.sourceBankRevision = src.revision;
    }
    const cur = (await client.query<MaterialRow>("SELECT * FROM learning_theory_materials WHERE course_node_id=$1", [nodeId])).rows[0];
    if (input.expectedRevision !== undefined && input.expectedRevision !== (cur?.revision ?? 0)) {
      throw new HttpError(409, "VERSION_CONFLICT", "Материал уже изменён другим запросом; обновите данные и повторите");
    }
    let materialId: string;
    if (cur) {
      materialId = cur.id;
      await client.query(
        `UPDATE learning_theory_materials
           SET title=$2, blocks=$3::jsonb, sections=$4::jsonb, threshold_percent=$5, required_for_progression=$6, is_published=$7,
               reward_coins=$8, reward_xp=$9, revision=revision+1, updated_at=now()
         WHERE id=$1`,
        [materialId, title, JSON.stringify(blocks), JSON.stringify(sections), threshold, required, published, coins, xp],
      );
    } else {
      materialId = crypto.randomUUID();
      await client.query(
        `INSERT INTO learning_theory_materials
           (id, course_node_id, title, blocks, sections, threshold_percent, required_for_progression, is_published, reward_coins, reward_xp, revision)
         VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,$10,1)`,
        [materialId, nodeId, title, JSON.stringify(blocks), JSON.stringify(sections), threshold, required, published, coins, xp],
      );
    }
    await client.query("DELETE FROM learning_theory_questions WHERE material_id=$1", [materialId]);
    for (const [qi, q] of questions.entries()) {
      const qid = crypto.randomUUID();
      await client.query(
        `INSERT INTO learning_theory_questions (id, material_id, position, prompt, explanation, source_bank_question_id, source_bank_revision)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [qid, materialId, qi + 1, q.prompt, q.explanation, q.sourceBankQuestionId, q.sourceBankRevision],
      );
      for (const [oi, o] of q.options.entries()) {
        await client.query(
          "INSERT INTO learning_theory_options (id, question_id, position, text, is_correct) VALUES ($1,$2,$3,$4,$5)",
          [crypto.randomUUID(), qid, oi + 1, o.text, o.isCorrect],
        );
      }
    }
    const loaded = await loadMaterial(client, nodeId);
    if (!loaded) throw new HttpError(500, "INTERNAL_ERROR", "Материал не сохранился");
    return { ...teacherMaterialDto(loaded.material, loaded.questions), courseId };
  });
  return { material, replayed: false };
}

// ---------------------------------------------------------------- attempts helpers

function summary(a: AttemptRow) {
  return {
    id: a.id,
    materialId: a.material_id,
    courseNodeId: a.course_node_id,
    studentId: a.student_id,
    attemptNumber: a.attempt_number,
    status: a.status,
    score: a.score,
    maxScore: a.question_count,
    passScore: a.pass_score,
    thresholdPercent: a.threshold_percent,
    scorePercent: a.score_percent,
    passed: a.status === "passed",
    rewardGranted: a.reward_granted,
    rewardCoins: a.reward_coins,
    rewardXp: a.reward_xp,
    startedAt: iso(a.started_at),
    completedAt: iso(a.completed_at),
    updatedAt: iso(a.updated_at),
  };
}

function sortedQuestions(a: AttemptRow): SnapshotQuestion[] {
  return [...a.questions_snapshot].sort((x, y) => x.position - y.position);
}

function sortedAnswers(a: AttemptRow, answers: AnswerRow[]): AnswerRow[] {
  const pos = new Map(a.questions_snapshot.map((q) => [q.id, q.position]));
  return [...answers].sort((x, y) => (pos.get(x.question_id) ?? 99) - (pos.get(y.question_id) ?? 99));
}

function revealAnswer(a: AttemptRow, ans: AnswerRow) {
  const q = a.questions_snapshot.find((x) => x.id === ans.question_id);
  if (!q) throw new HttpError(500, "INTERNAL_ERROR", "Ответ ссылается на отсутствующий вопрос снапшота");
  const selected = q.options.find((o) => o.id === ans.selected_option_id);
  const correct = q.options.find((o) => o.id === ans.correct_option_id);
  return {
    questionId: q.id,
    questionPosition: q.position,
    prompt: q.prompt,
    selectedOptionId: ans.selected_option_id,
    selectedOptionText: selected?.text ?? "",
    correctOptionId: ans.correct_option_id,
    correctOptionText: correct?.text ?? "",
    correct: ans.is_correct,
    explanation: ans.explanation,
    answeredAt: iso(ans.answered_at),
  };
}

/** Активная попытка: вопросы без правильных ответов и без объяснений. */
function activeAttemptDto(a: AttemptRow, answers: AnswerRow[]) {
  return {
    id: a.id,
    attemptNumber: a.attempt_number,
    status: "in_progress" as const,
    startedAt: iso(a.started_at),
    thresholdPercent: a.threshold_percent,
    passScore: a.pass_score,
    questionCount: a.question_count,
    maxScore: a.question_count,
    rewardCoins: a.reward_coins,
    rewardXp: a.reward_xp,
    answeredCount: answers.length,
    questions: sortedQuestions(a).map((q) => ({
      id: q.id,
      position: q.position,
      prompt: q.prompt,
      options: [...q.options].sort((x, y) => x.position - y.position).map((o) => ({ id: o.id, position: o.position, text: o.text })),
    })),
    answers: sortedAnswers(a, answers).map((ans) => revealAnswer(a, ans)),
  };
}

function progressDto(sections: TheorySection[], rows: ProgressRow[]) {
  const studiedAt = new Map(rows.map((r) => [r.section_id, iso(r.studied_at)]));
  const items = sections.map((s) => ({ id: s.id, title: s.title, studied: studiedAt.has(s.id), studiedAt: studiedAt.get(s.id) ?? null }));
  const studiedCount = items.filter((i) => i.studied).length;
  const totalSections = items.length;
  return {
    studiedSectionIds: items.filter((i) => i.studied).map((i) => i.id),
    studiedCount,
    totalSections,
    percent: totalSections ? Math.round((studiedCount * 100) / totalSections) : 0,
    complete: totalSections > 0 && studiedCount === totalSections,
    sections: items,
  };
}

async function answersOf(db: Queryable, attemptId: string): Promise<AnswerRow[]> {
  return (await db.query<AnswerRow>("SELECT * FROM learning_theory_answers WHERE attempt_id=$1", [attemptId])).rows;
}

async function assertStudentCourse(db: Queryable, studentId: string, courseId: string): Promise<void> {
  requireUuid(courseId);
  const r = await db.query(
    "SELECT 1 FROM courses c JOIN course_assignments a ON a.course_id=c.id WHERE a.student_id=$1 AND c.id=$2 AND a.teacher_id=c.teacher_id AND c.is_active=true",
    [studentId, courseId],
  );
  if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Курс не найден");
}

async function assertNodeInCourse(db: Queryable, courseId: string, nodeId: string): Promise<void> {
  requireUuid(nodeId);
  const r = await db.query("SELECT 1 FROM course_nodes WHERE id=$1 AND course_id=$2", [nodeId, courseId]);
  if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Узел не найден");
}

// ---------------------------------------------------------------- student read

export async function getStudentTheory(pool: pg.Pool, studentId: string, courseId: string, nodeId: string) {
  await assertStudentCourse(pool, studentId, courseId);
  await assertNodeInCourse(pool, courseId, nodeId);
  const loaded = await loadMaterial(pool, nodeId);
  const material = loaded?.material ?? null;
  const active = material
    ? (await pool.query<AttemptRow>("SELECT * FROM learning_theory_attempts WHERE student_id=$1 AND material_id=$2 AND status='in_progress'", [studentId, material.id])).rows[0]
    : undefined;

  let mode: "active" | "current" | "snapshot";
  let attemptForContent: AttemptRow | null = active ?? null;
  if (active) {
    mode = "active";
  } else if (material && material.is_published) {
    mode = "current";
  } else if (material) {
    const latest = (await pool.query<AttemptRow>("SELECT * FROM learning_theory_attempts WHERE student_id=$1 AND material_id=$2 ORDER BY attempt_number DESC LIMIT 1", [studentId, material.id])).rows[0];
    if (!latest) throw new HttpError(404, "THEORY_NOT_FOUND", "Материал теории не опубликован");
    mode = "snapshot";
    attemptForContent = latest;
  } else {
    throw new HttpError(404, "THEORY_NOT_FOUND", "Материал теории не найден");
  }

  let materialId: string;
  let revision: number | null;
  let content: ContentSnapshot;
  let questions: { id: string; position: number; prompt: string; options: { id: string; position: number; text: string }[] }[];
  let meta: ReturnType<typeof materialMeta>;
  let isPublished: boolean;
  let required: boolean;

  if (mode === "current" && material && loaded) {
    materialId = material.id;
    revision = material.revision;
    content = { title: material.title, blocks: material.blocks, sections: material.sections };
    questions = loaded.questions.map((q) => ({
      id: q.id,
      position: q.position,
      prompt: q.prompt,
      options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text })),
    }));
    meta = materialMeta(material, loaded.questions);
    isPublished = material.is_published;
    required = material.required_for_progression;
  } else {
    // Активная попытка продолжается на исходном материале; история после снятия с публикации — на снапшоте последней попытки.
    const a = attemptForContent!;
    materialId = a.material_id;
    revision = material?.revision ?? null;
    content = a.content_snapshot;
    questions = sortedQuestions(a).map((q) => ({
      id: q.id,
      position: q.position,
      prompt: q.prompt,
      options: [...q.options].sort((x, y) => x.position - y.position).map((o) => ({ id: o.id, position: o.position, text: o.text })),
    }));
    isPublished = mode === "active" ? (material?.is_published ?? false) : false;
    required = mode === "active" ? (material?.required_for_progression ?? false) : false;
    meta = {
      thresholdPercent: a.threshold_percent,
      passScore: a.pass_score,
      questionCount: a.question_count,
      maxScore: a.question_count,
      requiredForProgression: required,
      isPublished,
      rewardCoins: a.reward_coins,
      rewardXp: a.reward_xp,
    };
  }

  const activeAnswers = active ? await answersOf(pool, active.id) : [];
  const progRows = (await pool.query<ProgressRow>("SELECT section_id, studied_at FROM learning_theory_progress WHERE student_id=$1 AND material_id=$2", [studentId, materialId])).rows;
  const attemptRows = (await pool.query<AttemptRow>("SELECT * FROM learning_theory_attempts WHERE student_id=$1 AND material_id=$2 ORDER BY attempt_number ASC", [studentId, materialId])).rows;
  const passed = attemptRows.find((a) => a.status === "passed");
  const completed = attemptRows.filter((a) => a.status !== "in_progress");
  const lastAttempt = attemptRows.length ? attemptRows[attemptRows.length - 1] : null;
  const gating = isPublished && required;

  return {
    courseId,
    nodeId,
    materialId,
    content,
    questions,
    material: {
      id: materialId,
      revision,
      title: content.title,
      isPublished,
      requiredForProgression: required,
      thresholdPercent: meta.thresholdPercent,
      passScore: meta.passScore,
      questionCount: meta.questionCount,
      maxScore: meta.maxScore,
      rewardCoins: meta.rewardCoins,
      rewardXp: meta.rewardXp,
      canStart: Boolean(active) || isPublished,
      updatedAt: iso(material?.updated_at),
    },
    progress: progressDto(content.sections, progRows),
    test: {
      requiredForProgression: required,
      isPublished,
      gating,
      passed: Boolean(passed),
      passedAt: passed ? iso(passed.completed_at) : null,
      attemptsCount: attemptRows.length,
      bestScore: completed.length ? Math.max(...completed.map((a) => a.score)) : null,
      lastAttempt: lastAttempt ? summary(lastAttempt) : null,
    },
    activeAttempt: active ? activeAttemptDto(active, activeAnswers) : null,
  };
}

// ---------------------------------------------------------------- start attempt

export async function startTheoryAttempt(pool: pg.Pool, studentId: string, courseId: string, nodeId: string) {
  await assertStudentCourse(pool, studentId, courseId);
  await assertNodeInCourse(pool, courseId, nodeId);
  return withTransaction(pool, async (client) => {
    const loaded = await loadMaterial(client, nodeId);
    if (!loaded) throw new HttpError(404, "THEORY_NOT_FOUND", "Материал теории не найден");
    const { material, questions } = loaded;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`theory-attempt:${studentId}:${material.id}`]);
    const active = (await client.query<AttemptRow>("SELECT * FROM learning_theory_attempts WHERE student_id=$1 AND material_id=$2 AND status='in_progress' FOR UPDATE", [studentId, material.id])).rows[0];
    if (active) return { status: 200, body: { attempt: activeAttemptDto(active, await answersOf(client, active.id)), resumed: true } };
    if (!material.is_published) throw new HttpError(409, "THEORY_NOT_PUBLISHED", "Материал теории ещё не опубликован");
    if (questions.length < 1 || questions.length > 5) throw new HttpError(422, "THEORY_INVALID", "В материале должно быть 1–5 вопросов");
    const maxNumber = (await client.query<{ n: number }>("SELECT COALESCE(MAX(attempt_number),0)::int AS n FROM learning_theory_attempts WHERE student_id=$1 AND material_id=$2", [studentId, material.id])).rows[0].n;
    const questionCount = questions.length;
    const passScore = passScoreFor(material.threshold_percent, questionCount);
    const snapshotQuestions: SnapshotQuestion[] = questions.map((q) => ({
      id: q.id,
      position: q.position,
      prompt: q.prompt,
      explanation: q.explanation,
      options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text, isCorrect: o.isCorrect })),
      correctOptionId: q.correctOptionId,
    }));
    const contentSnapshot: ContentSnapshot = { title: material.title, blocks: material.blocks, sections: material.sections };
    const inserted = await client.query<AttemptRow>(
      `INSERT INTO learning_theory_attempts
         (id, material_id, course_node_id, student_id, attempt_number, status, score, question_count, threshold_percent, pass_score,
          content_snapshot, questions_snapshot, reward_coins, reward_xp, started_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,'in_progress',0,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,now(),now())
       RETURNING *`,
      [crypto.randomUUID(), material.id, nodeId, studentId, maxNumber + 1, questionCount, material.threshold_percent, passScore, JSON.stringify(contentSnapshot), JSON.stringify(snapshotQuestions), material.reward_coins, material.reward_xp],
    );
    return { status: 201, body: { attempt: activeAttemptDto(inserted.rows[0], []), resumed: false } };
  });
}

// ---------------------------------------------------------------- answer

export async function submitTheoryAnswer(pool: pg.Pool, studentId: string, courseId: string, nodeId: string, attemptId: string, input: { questionId: string; optionId: string }) {
  await assertStudentCourse(pool, studentId, courseId);
  await assertNodeInCourse(pool, courseId, nodeId);
  requireUuid(attemptId);
  return withTransaction(pool, async (client) => {
    const a = (await client.query<AttemptRow>("SELECT * FROM learning_theory_attempts WHERE id=$1 FOR UPDATE", [attemptId])).rows[0];
    if (!a || a.student_id !== studentId || a.course_node_id !== nodeId) throw new HttpError(404, "ATTEMPT_NOT_FOUND", "Попытка не найдена");
    const q = a.questions_snapshot.find((x) => x.id === input.questionId);
    if (!q) throw new HttpError(404, "QUESTION_NOT_FOUND", "Вопрос не найден в этой попытке");
    const option = q.options.find((o) => o.id === input.optionId);
    if (!option) throw new HttpError(400, "INVALID_OPTION", "Вариант ответа не относится к этому вопросу");
    const existing = (await answersOf(client, a.id)).find((x) => x.question_id === q.id);
    const correctOption = q.options.find((o) => o.id === q.correctOptionId);
    if (!correctOption) throw new HttpError(500, "INTERNAL_ERROR", "Снапшот вопроса повреждён");

    if (existing) {
      if (existing.selected_option_id !== option.id) throw new HttpError(409, "ANSWER_ALREADY_SUBMITTED", "Ответ на этот вопрос уже принят с другим вариантом");
      return { status: 200, body: replayBody(a, existing, await answersOf(client, a.id)) };
    }
    if (a.status !== "in_progress") throw new HttpError(409, "ATTEMPT_FINISHED", "Попытка уже завершена");

    const isCorrect = option.id === correctOption.id;
    const ins = await client.query<AnswerRow>(
      `INSERT INTO learning_theory_answers (id, attempt_id, question_id, selected_option_id, is_correct, correct_option_id, explanation)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [crypto.randomUUID(), a.id, q.id, option.id, isCorrect, correctOption.id, q.explanation],
    );
    const answer = ins.rows[0];
    const answersCount = existing ? 0 : (await answersOf(client, a.id)).length;
    const newScore = a.score + (answer.is_correct ? 1 : 0);
    const revealed = revealAnswer(a, answer);
    const answerOut = {
      questionId: revealed.questionId,
      selectedOptionId: revealed.selectedOptionId,
      correct: revealed.correct,
      correctOptionId: revealed.correctOptionId,
      explanation: revealed.explanation,
      answeredAt: revealed.answeredAt,
      replayed: false,
    };

    if (answersCount < a.question_count) {
      await client.query("UPDATE learning_theory_attempts SET score=$2, updated_at=now() WHERE id=$1", [a.id, newScore]);
      return {
        status: 200,
        body: {
          answer: answerOut,
          progress: { answeredCount: answersCount, questionCount: a.question_count, score: newScore, status: "in_progress", finished: false, passed: false, passScore: a.pass_score, thresholdPercent: a.threshold_percent },
          result: null,
        },
      };
    }

    // Последний ответ: итог и (при первом успешном прохождении) награда в том же transaction.
    const passed = newScore >= a.pass_score;
    const status = passed ? "passed" : "failed";
    const percent = scorePercentFor(newScore, a.question_count);
    let reward = { coins: 0, xp: 0, granted: false, alreadyGranted: false };
    if (passed) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards:${studentId}`]);
      const owner = (await client.query<{ teacher_id: string }>("SELECT c.teacher_id FROM learning_theory_materials m JOIN course_nodes n ON n.id=m.course_node_id JOIN courses c ON c.id=n.course_id WHERE m.id=$1", [a.material_id])).rows[0];
      if (!owner) throw new HttpError(409, "NOT_FOUND", "Владелец курса не найден");
      const materialTitle = (a.content_snapshot.title || "").trim().slice(0, 100);
      const reason = `Награда за тест по материалу «${materialTitle || "Без названия"}»`.slice(0, 500);
      const award = await awardPair(client, owner.teacher_id, studentId, { source: "theory_test", sourceId: a.material_id, tier: null, coins: a.reward_coins, xp: a.reward_xp, reason });
      reward = { coins: a.reward_coins, xp: a.reward_xp, granted: !award.existing, alreadyGranted: award.existing };
    }
    await client.query(
      "UPDATE learning_theory_attempts SET status=$2, score=$3, score_percent=$4, reward_granted=$5, completed_at=now(), updated_at=now() WHERE id=$1",
      [a.id, status, newScore, percent, passed && reward.granted],
    );
    return {
      status: 200,
      body: {
        answer: answerOut,
        progress: { answeredCount: answersCount, questionCount: a.question_count, score: newScore, status, finished: true, passed, passScore: a.pass_score, thresholdPercent: a.threshold_percent },
        result: {
          finished: true,
          status,
          passed,
          score: newScore,
          maxScore: a.question_count,
          passScore: a.pass_score,
          thresholdPercent: a.threshold_percent,
          scorePercent: percent,
          reward,
        },
      },
    };
  });
}

function replayBody(a: AttemptRow, answer: AnswerRow, answers: AnswerRow[]) {
  const revealed = revealAnswer(a, answer);
  const finished = a.status !== "in_progress";
  const passed = a.status === "passed";
  return {
    answer: {
      questionId: revealed.questionId,
      selectedOptionId: revealed.selectedOptionId,
      correct: revealed.correct,
      correctOptionId: revealed.correctOptionId,
      explanation: revealed.explanation,
      answeredAt: revealed.answeredAt,
      replayed: true,
    },
    progress: { answeredCount: answers.length, questionCount: a.question_count, score: a.score, status: a.status, finished, passed, passScore: a.pass_score, thresholdPercent: a.threshold_percent },
    result: finished
      ? {
          finished: true,
          status: a.status,
          passed,
          score: a.score,
          maxScore: a.question_count,
          passScore: a.pass_score,
          thresholdPercent: a.threshold_percent,
          scorePercent: a.score_percent,
          reward: passed
            ? { coins: a.reward_coins, xp: a.reward_xp, granted: a.reward_granted, alreadyGranted: true }
            : { coins: 0, xp: 0, granted: false, alreadyGranted: false },
        }
      : null,
  };
}

// ---------------------------------------------------------------- progress

export async function markTheoryProgress(pool: pg.Pool, studentId: string, courseId: string, nodeId: string, input: ProgressInput) {
  await assertStudentCourse(pool, studentId, courseId);
  await assertNodeInCourse(pool, courseId, nodeId);
  return withTransaction(pool, async (client) => {
    const loaded = await loadMaterial(client, nodeId);
    if (!loaded) throw new HttpError(404, "THEORY_NOT_FOUND", "Материал теории не найден");
    const material = loaded.material;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`theory-progress:${studentId}:${material.id}`]);
    const active = (await client.query<AttemptRow>("SELECT * FROM learning_theory_attempts WHERE student_id=$1 AND material_id=$2 AND status='in_progress'", [studentId, material.id])).rows[0];
    let sections: TheorySection[];
    if (active) sections = active.content_snapshot.sections;
    else if (material.is_published) sections = material.sections;
    else throw new HttpError(409, "THEORY_NOT_PUBLISHED", "Материал теории ещё не опубликован");
    let sectionId: string;
    if ("sectionId" in input) {
      if (!sections.some((s) => s.id === input.sectionId)) throw new HttpError(404, "SECTION_NOT_FOUND", "Раздел не найден");
      sectionId = input.sectionId;
    } else {
      const sec = sections.find((s) => s.blockIds.includes(input.blockId));
      if (!sec) throw new HttpError(404, "BLOCK_NOT_FOUND", "Блок не найден");
      sectionId = sec.id;
    }
    const ins = await client.query<{ studied_at: Date | string }>(
      "INSERT INTO learning_theory_progress (student_id, material_id, section_id) VALUES ($1,$2,$3) ON CONFLICT (student_id, material_id, section_id) DO NOTHING RETURNING studied_at",
      [studentId, material.id, sectionId],
    );
    const alreadyStudied = ins.rows.length === 0;
    const rows = (await client.query<ProgressRow>("SELECT section_id, studied_at FROM learning_theory_progress WHERE student_id=$1 AND material_id=$2", [studentId, material.id])).rows;
    return { sectionId, alreadyStudied, progress: progressDto(sections, rows) };
  });
}

// ---------------------------------------------------------------- history

export async function getStudentTheoryHistory(pool: pg.Pool, studentId: string, courseId: string, nodeId: string) {
  await assertStudentCourse(pool, studentId, courseId);
  await assertNodeInCourse(pool, courseId, nodeId);
  const loaded = await loadMaterial(pool, nodeId);
  if (!loaded) throw new HttpError(404, "THEORY_NOT_FOUND", "Материал теории не найден");
  const material = loaded.material;
  const attempts = (await pool.query<AttemptRow>("SELECT * FROM learning_theory_attempts WHERE student_id=$1 AND material_id=$2 ORDER BY started_at DESC, attempt_number DESC", [studentId, material.id])).rows;
  if (attempts.length === 0 && !material.is_published) throw new HttpError(404, "THEORY_NOT_FOUND", "Материал теории не опубликован");
  const out = [];
  for (const a of attempts) {
    const answers = await answersOf(pool, a.id);
    out.push({ ...summary(a), answers: sortedAnswers(a, answers).map((ans) => revealAnswer(a, ans)) });
  }
  return { courseId, nodeId, materialId: material.id, attempts: out };
}

export async function getTeacherTheoryHistory(pool: pg.Pool, teacherId: string, courseId: string, nodeId: string, studentIdFilter: string | null) {
  await assertTeacherNode(pool, teacherId, courseId, nodeId);
  let filterId: string | null = null;
  if (studentIdFilter !== null && studentIdFilter !== "") {
    if (!UUID_RE.test(studentIdFilter)) throw new HttpError(400, "VALIDATION_ERROR", "studentId: некорректный идентификатор");
    filterId = studentIdFilter;
  }
  const loaded = await loadMaterial(pool, nodeId);
  if (!loaded) return { courseId, nodeId, materialId: null, attempts: [] };
  const material = loaded.material;
  const rows = filterId
    ? await pool.query<AttemptRow & { student_name: string }>(
        `SELECT a.*, p.name AS student_name FROM learning_theory_attempts a JOIN student_profiles p ON p.id=a.student_id
         WHERE a.material_id=$1 AND a.student_id=$2 ORDER BY a.started_at DESC, a.attempt_number DESC`,
        [material.id, filterId],
      )
    : await pool.query<AttemptRow & { student_name: string }>(
        `SELECT a.*, p.name AS student_name FROM learning_theory_attempts a JOIN student_profiles p ON p.id=a.student_id
         WHERE a.material_id=$1 ORDER BY a.started_at DESC, a.attempt_number DESC`,
        [material.id],
      );
  const out = [];
  for (const a of rows.rows) {
    const answers = await answersOf(pool, a.id);
    out.push({ ...summary(a), studentName: a.student_name, answers: sortedAnswers(a, answers).map((ans) => revealAnswer(a, ans)) });
  }
  return { courseId, nodeId, materialId: material.id, attempts: out };
}

// ---------------------------------------------------------------- gating helper for courses

export interface TheoryGateInfo {
  materialId: string;
  isPublished: boolean;
  requiredForProgression: boolean;
  testPassed: boolean;
  passedAt: string | null;
  attemptsCount: number;
  gatingActive: boolean;
}

/** Сводка по материалам узлов курса и попыткам ученика для studentCourseView/startNode. */
export async function loadTheoryGateInfo(db: Queryable, studentId: string, courseId: string, nodeIds: string[]): Promise<Map<string, TheoryGateInfo>> {
  const out = new Map<string, TheoryGateInfo>();
  if (nodeIds.length === 0) return out;
  const mats = await db.query<{ id: string; course_node_id: string; is_published: boolean; required_for_progression: boolean }>(
    "SELECT id, course_node_id, is_published, required_for_progression FROM learning_theory_materials WHERE course_node_id = ANY($1::uuid[])",
    [nodeIds],
  );
  for (const m of mats.rows) {
    out.set(m.course_node_id, {
      materialId: m.id,
      isPublished: m.is_published,
      requiredForProgression: m.required_for_progression,
      testPassed: false,
      passedAt: null,
      attemptsCount: 0,
      gatingActive: m.is_published && m.required_for_progression,
    });
  }
  if (out.size === 0) return out;
  const ids = [...out.values()].map((v) => v.materialId);
  const attempts = await db.query<{ material_id: string; status: string; completed_at: Date | string | null }>(
    "SELECT material_id, status, completed_at FROM learning_theory_attempts WHERE student_id=$1 AND material_id = ANY($2::uuid[]) ORDER BY completed_at ASC NULLS LAST, attempt_number ASC",
    [studentId, ids],
  );
  for (const a of attempts.rows) {
    for (const info of out.values()) {
      if (info.materialId !== a.material_id) continue;
      info.attemptsCount += 1;
      if (a.status === "passed" && !info.testPassed) {
        info.testPassed = true;
        info.passedAt = iso(a.completed_at);
      }
    }
  }
  return out;
}
