import { randomUUID } from "node:crypto";
import type pg from "pg";
import { withTransaction } from "../db/pool.js";
import { HttpError } from "../http/httpError.js";
import {
  bankQuestionCreateSchema,
  bankQuestionUpdateSchema,
  bankListQuerySchema,
  normalizeBankQuestion,
  type NormalizedBankQuestion,
} from "./validation.js";

/** Stage 57: личный банк вопросов преподавателя. Все операции строго в пределах банка teacherId. */

export interface BankOptionDto {
  id: string;
  position: number;
  text: string;
  isCorrect: boolean;
}
export interface BankQuestionDto {
  id: string;
  position: number;
  prompt: string;
  explanation: string;
  options: BankOptionDto[];
  correctOptionId: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

interface BankRow {
  id: string;
  position: number;
  prompt: string;
  explanation: string;
  revision: number;
  created_at: Date | string;
  updated_at: Date | string;
  options: { id: string; position: number; text: string; isCorrect: boolean }[] | null;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const SELECT_BANK = `
  SELECT q.id, q.position, q.prompt, q.explanation, q.revision, q.created_at, q.updated_at,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'position', o.position, 'text', o.text, 'isCorrect', o.is_correct) ORDER BY o.position, o.id)
                     FROM question_bank_options o WHERE o.question_id = q.id), '[]'::jsonb) AS options
    FROM question_bank_questions q`;

/** ICU-сравнение без учёта регистра (БД создана с locale C; lower()/ILIKE по кириллице там не работают). */
const CI_PROMPT = `lower(q.prompt COLLATE "und-x-icu")`;
const CI_EXPLANATION = `lower(q.explanation COLLATE "und-x-icu")`;
const CI_OPTION = `lower(o.text COLLATE "und-x-icu")`;

function toDto(row: BankRow): BankQuestionDto {
  const options = (row.options ?? []).map((o) => ({ id: o.id, position: o.position, text: o.text, isCorrect: o.isCorrect === true }));
  const correct = options.find((o) => o.isCorrect);
  /* c8 ignore next */
  if (!correct) throw new Error(`bank question ${row.id} has no correct option`);
  return {
    id: row.id,
    position: row.position,
    prompt: row.prompt,
    explanation: row.explanation,
    options,
    correctOptionId: correct.id,
    revision: row.revision,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

async function lockBank(db: pg.Pool | pg.PoolClient, teacherId: string): Promise<void> {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`question-bank:${teacherId}`]);
}

async function loadQuestion(q: pg.Pool | pg.PoolClient, teacherId: string, id: string): Promise<BankQuestionDto | null> {
  const r = await q.query<BankRow>(`${SELECT_BANK} WHERE q.id = $1 AND q.teacher_id = $2`, [id, teacherId]);
  return r.rows[0] ? toDto(r.rows[0]) : null;
}

const NOT_FOUND_MSG = "Вопрос банка не найден";

export async function listBankQuestions(pool: pg.Pool, teacherId: string, rawQuery: unknown): Promise<{ items: BankQuestionDto[]; total: number; query: string }> {
  const parsed = bankListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) throw new HttpError(400, "VALIDATION_ERROR", "query: не длиннее 200 символов");
  const query = (parsed.data ?? "").trim();
  let rows: BankRow[];
  if (!query) {
    const r = await pool.query<BankRow>(`${SELECT_BANK} WHERE q.teacher_id = $1 ORDER BY q.position, q.created_at, q.id`, [teacherId]);
    rows = r.rows;
  } else {
    const needle = query.toLowerCase();
    const r = await pool.query<BankRow>(
      `${SELECT_BANK}
        WHERE q.teacher_id = $1
          AND (strpos(${CI_PROMPT}, $2) > 0
               OR strpos(${CI_EXPLANATION}, $2) > 0
               OR EXISTS (SELECT 1 FROM question_bank_options o WHERE o.question_id = q.id AND strpos(${CI_OPTION}, $2) > 0))
        ORDER BY q.position, q.created_at, q.id`,
      [teacherId, needle],
    );
    rows = r.rows;
  }
  const items = rows.map(toDto);
  return { items, total: items.length, query };
}

export async function getBankQuestion(pool: pg.Pool, teacherId: string, id: string): Promise<BankQuestionDto> {
  const q = await loadQuestion(pool, teacherId, id);
  if (!q) throw new HttpError(404, "BANK_QUESTION_NOT_FOUND", NOT_FOUND_MSG);
  return q;
}

export async function createBankQuestion(pool: pg.Pool, teacherId: string, raw: unknown): Promise<BankQuestionDto> {
  const parsed = bankQuestionCreateSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, "VALIDATION_ERROR", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const data: NormalizedBankQuestion = normalizeBankQuestion(parsed.data);
  return withTransaction(pool, async (client) => {
    await lockBank(client, teacherId);
    const pos = await client.query<{ next: string }>(
      "SELECT COALESCE(max(position), 0) + 1 AS next FROM question_bank_questions WHERE teacher_id = $1",
      [teacherId],
    );
    const id = randomUUID();
    await client.query(
      "INSERT INTO question_bank_questions (id, teacher_id, position, prompt, explanation) VALUES ($1, $2, $3, $4, $5)",
      [id, teacherId, Number(pos.rows[0].next), data.prompt, data.explanation],
    );
    for (let i = 0; i < data.options.length; i++) {
      await client.query(
        "INSERT INTO question_bank_options (id, question_id, position, text, is_correct) VALUES ($1, $2, $3, $4, $5)",
        [randomUUID(), id, i + 1, data.options[i].text, data.options[i].isCorrect],
      );
    }
    const created = await loadQuestion(client, teacherId, id);
    /* c8 ignore next */
    if (!created) throw new Error("bank question was not created");
    return created;
  });
}

export async function updateBankQuestion(pool: pg.Pool, teacherId: string, id: string, raw: unknown): Promise<BankQuestionDto> {
  const parsed = bankQuestionUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, "VALIDATION_ERROR", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const data: NormalizedBankQuestion = normalizeBankQuestion(parsed.data);
  return withTransaction(pool, async (client) => {
    await lockBank(client, teacherId);
    const cur = await client.query<{ revision: number }>(
      "SELECT revision FROM question_bank_questions WHERE id = $1 AND teacher_id = $2 FOR UPDATE",
      [id, teacherId],
    );
    if (!cur.rows[0]) throw new HttpError(404, "BANK_QUESTION_NOT_FOUND", NOT_FOUND_MSG);
    if (cur.rows[0].revision !== parsed.data.expectedRevision) {
      throw new HttpError(409, "VERSION_CONFLICT", `Вопрос банка уже изменён (актуальная ревизия ${cur.rows[0].revision}, передана ${parsed.data.expectedRevision})`);
    }
    await client.query(
      "UPDATE question_bank_questions SET prompt = $3, explanation = $4, revision = revision + 1, updated_at = now() WHERE id = $1 AND teacher_id = $2",
      [id, teacherId, data.prompt, data.explanation],
    );
    await client.query("DELETE FROM question_bank_options WHERE question_id = $1", [id]);
    for (let i = 0; i < data.options.length; i++) {
      await client.query(
        "INSERT INTO question_bank_options (id, question_id, position, text, is_correct) VALUES ($1, $2, $3, $4, $5)",
        [randomUUID(), id, i + 1, data.options[i].text, data.options[i].isCorrect],
      );
    }
    const updated = await loadQuestion(client, teacherId, id);
    /* c8 ignore next */
    if (!updated) throw new Error("bank question was not updated");
    return updated;
  });
}

export interface BankSourceSnapshot {
  id: string;
  revision: number;
  prompt: string;
  explanation: string;
  options: { text: string; isCorrect: boolean }[];
}

/**
 * Читает актуальную версию вопроса ЛИЧНОГО банка teacherId для явного копирования в материал.
 * Чужой или несуществующий вопрос неотличимы: 404 BANK_QUESTION_NOT_FOUND. Одним запросом, чтобы
 * текст, варианты и revision относились к одной версии.
 */
export async function readBankQuestionForCopy(db: pg.Pool | pg.PoolClient, teacherId: string, bankQuestionId: string): Promise<BankSourceSnapshot> {
  const r = await db.query<{
    id: string;
    revision: number;
    prompt: string;
    explanation: string;
    options: { text: string; isCorrect: boolean; position: number }[];
  }>(
    `SELECT q.id, q.revision, q.prompt, q.explanation,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('position', o.position, 'text', o.text, 'isCorrect', o.is_correct) ORDER BY o.position, o.id)
                        FROM question_bank_options o WHERE o.question_id = q.id), '[]'::jsonb) AS options
       FROM question_bank_questions q
      WHERE q.id = $1 AND q.teacher_id = $2
      FOR SHARE OF q`,
    [bankQuestionId, teacherId],
  );
  const row = r.rows[0];
  if (!row) throw new HttpError(404, "BANK_QUESTION_NOT_FOUND", NOT_FOUND_MSG);
  const options = [...row.options].sort((a, b) => a.position - b.position).map((o) => ({ text: o.text, isCorrect: o.isCorrect === true }));
  // Защита от повреждённых данных в БД: копируем только валидный вопрос (ограничения 024 не дают сохранить иной).
  if (options.length < 2 || options.length > 6 || options.filter((o) => o.isCorrect).length !== 1) {
    throw new Error(`bank question ${row.id} violates invariants`);
  }
  return { id: row.id, revision: row.revision, prompt: row.prompt, explanation: row.explanation, options };
}
