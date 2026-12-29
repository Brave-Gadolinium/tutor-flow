import { z } from "zod";
import { HttpError } from "../http/httpError.js";

/** F05: серверная валидация теории и мини-теста (structural limits + санитизация текста). */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const blockId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "id: 1..64 символа [A-Za-z0-9_-]");
const codeLanguage = z.string().trim().regex(/^[A-Za-z0-9_+#.-]{1,40}$/, "language: 1..40 символов [A-Za-z0-9_+#.-]");

function cleanText(max: number, label: string) {
  return z
    .string()
    .max(max, `${label}: не длиннее ${max} символов`)
    .refine((v) => !CONTROL_CHARS.test(v), `${label}: недопустимые управляющие символы`)
    .transform((v) => v.replace(/\r\n?/g, "\n").trim())
    .refine((v) => v.length >= 1, `${label}: текст не может быть пустым`)
    .refine((v) => v.length <= max, `${label}: не длиннее ${max} символов`);
}
function optionalTitle(max: number) {
  return cleanText(max, "title").optional();
}

export type TheoryBlock =
  | { id: string; type: "heading"; text: string }
  | { id: string; type: "text"; text: string }
  | { id: string; type: "callout"; title?: string; text: string }
  | { id: string; type: "example"; title?: string; text: string }
  | { id: string; type: "code"; title?: string; language: string; code: string };

export type TheorySection = { id: string; title: string; blockIds: string[] };

export const blockSchema: z.ZodType<TheoryBlock> = z.discriminatedUnion("type", [
  z.object({ id: blockId, type: z.literal("heading"), text: cleanText(300, "text") }).strict(),
  z.object({ id: blockId, type: z.literal("text"), text: cleanText(20000, "text") }).strict(),
  z.object({ id: blockId, type: z.literal("callout"), title: optionalTitle(200), text: cleanText(5000, "text") }).strict(),
  z.object({ id: blockId, type: z.literal("example"), title: optionalTitle(200), text: cleanText(20000, "text") }).strict(),
  z.object({ id: blockId, type: z.literal("code"), title: optionalTitle(200), language: codeLanguage, code: cleanText(20000, "code") }).strict(),
]) as unknown as z.ZodType<TheoryBlock>;

export const sectionSchema = z
  .object({
    id: blockId,
    title: cleanText(200, "title"),
    blockIds: z.array(blockId).min(1, "нужен хотя бы один блок").max(100),
  })
  .strict();

const manualQuestionInputSchema = z
  .object({
    prompt: cleanText(2000, "prompt"),
    explanation: z
      .string()
      .max(5000, "explanation: не длиннее 5000 символов")
      .refine((v) => !CONTROL_CHARS.test(v), "explanation: недопустимые управляющие символы")
      .transform((v) => v.replace(/\r\n?/g, "\n").trim())
      .optional(),
    options: z
      .array(
        z
          .object({
            text: cleanText(1000, "option text"),
            isCorrect: z.boolean().optional(),
          })
          .strict(),
      )
      .min(2, "в вопросе должно быть 2–6 вариантов")
      .max(6, "в вопросе должно быть 2–6 вариантов"),
  })
  .strict();

/**
 * Stage 57 (личный банк вопросов): элемент questions[] — это ЛИБО полный ручной вопрос,
 * ЛИБО строго `{ bankQuestionId }` — императив «скопировать сейчас актуальную версию вопроса
 * из личного банка преподавателя». Смешивать bankQuestionId с полями вопроса нельзя.
 */
export const bankQuestionRefSchema = z
  .object({ bankQuestionId: z.string().uuid("bankQuestionId: нужен UUID вопроса личного банка") })
  .strict();

export const questionInputSchema = z.union([bankQuestionRefSchema, manualQuestionInputSchema]);

export const materialPutSchema = z
  .object({
    title: z
      .string()
      .max(200, "title: не длиннее 200 символов")
      .refine((v) => !CONTROL_CHARS.test(v), "title: недопустимые управляющие символы")
      .transform((v) => v.replace(/\r\n?/g, "\n").trim())
      .optional(),
    blocks: z.array(blockSchema).min(1, "нужен хотя бы один блок").max(100),
    sections: z.array(sectionSchema).min(1).max(50).optional(),
    questions: z.array(questionInputSchema).min(1, "нужен хотя бы один вопрос").max(5, "в мини-тесте должно быть 1–5 вопросов"),
    thresholdPercent: z.number().int().min(1).max(100).optional(),
    requiredForProgression: z.boolean().optional(),
    isPublished: z.boolean().optional(),
    rewardCoins: z.number().int().min(0).max(1_000_000_000).optional(),
    rewardXp: z.number().int().min(0).max(1_000_000_000).optional(),
    expectedRevision: z.number().int().min(0).optional(),
  })
  .strict();

export const optionIdSchema = z.string().uuid();
export const answerInputSchema = z
  .object({ questionId: z.string().uuid(), optionId: z.string().uuid() })
  .strict();
export const progressInputSchema = z
  .union([
    z.object({ sectionId: blockId }).strict(),
    z.object({ blockId }).strict(),
  ]);

export type QuestionInput = z.infer<typeof questionInputSchema>;
export type MaterialPutInput = z.infer<typeof materialPutSchema>;
export type ProgressInput = z.infer<typeof progressInputSchema>;

export interface NormalizedQuestion {
  prompt: string;
  explanation: string;
  options: { text: string; isCorrect: boolean }[];
  /** null — самостоятельный ручной вопрос; иначе — откуда скопировать при сохранении материала. */
  sourceBankQuestionId: string | null;
  /** Для bank-ссылки заполняется сервером при чтении банка (ревизия на момент копирования). */
  sourceBankRevision: number | null;
}

export interface NormalizedSections {
  sections: TheorySection[];
}

function validationError(message: string): never {
  throw new HttpError(400, "VALIDATION_ERROR", message);
}

/**
 * Проверяет ровно один правильный ответ, непустые объяснения не обязательны; чистит структуру.
 * Ручной вопрос сохраняется как самостоятельная копия (provenance не задаётся). Для bank-ссылки
 * содержимое подставит сервер из банка владельца (theory/service.ts) — клиентские поля не принимаются.
 */
export function normalizeQuestions(input: QuestionInput[]): NormalizedQuestion[] {
  if (input.length < 1 || input.length > 5) validationError("В мини-тесте должно быть 1–5 вопросов");
  return input.map((q, qi): NormalizedQuestion => {
    const label = `questions.${qi}`;
    if ("bankQuestionId" in q) {
      return {
        prompt: "",
        explanation: "",
        options: [],
        sourceBankQuestionId: q.bankQuestionId.toLowerCase(),
        sourceBankRevision: null,
      };
    }
    if (q.options.length < 2 || q.options.length > 6) validationError(`${label}: в вопросе должно быть 2–6 вариантов`);
    const correct = q.options.filter((o) => o.isCorrect === true).length;
    if (correct !== 1) validationError(`${label}: нужен ровно один правильный вариант (сейчас ${correct})`);
    return {
      prompt: q.prompt,
      explanation: q.explanation ?? "",
      options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect === true })),
      sourceBankQuestionId: null,
      sourceBankRevision: null,
    };
  });
}

/** Разделы либо приходят явно и покрывают все блоки ровно один раз, либо строится один раздел. */
export function normalizeSections(input: MaterialPutInput): TheorySection[] {
  const blockIds = input.blocks.map((b) => b.id);
  const seenBlocks = new Set<string>();
  for (const id of blockIds) {
    if (seenBlocks.has(id)) validationError(`blocks: повторяющийся id «${id}»`);
    seenBlocks.add(id);
  }
  if (!input.sections || input.sections.length === 0) {
    return [{ id: "section-1", title: input.title?.trim() || "Теория", blockIds: [...blockIds] }];
  }
  const seenSections = new Set<string>();
  const covered = new Set<string>();
  for (const [si, s] of input.sections.entries()) {
    const label = `sections.${si}`;
    if (seenSections.has(s.id)) validationError(`${label}: повторяющийся id раздела «${s.id}»`);
    seenSections.add(s.id);
    if (!s.title.trim()) validationError(`${label}: название раздела не может быть пустым`);
    if (s.blockIds.length < 1) validationError(`${label}: раздел должен содержать хотя бы один блок`);
    for (const bid of s.blockIds) {
      if (!seenBlocks.has(bid)) validationError(`${label}: блок «${bid}» не существует`);
      if (covered.has(bid)) validationError(`${label}: блок «${bid}» уже включён в другой раздел`);
      covered.add(bid);
    }
  }
  if (covered.size !== blockIds.length) validationError("sections: каждый блок должен входить ровно в один раздел");
  return input.sections.map((s) => ({ id: s.id, title: s.title, blockIds: [...s.blockIds] }));
}

export function passScoreFor(thresholdPercent: number, questionCount: number): number {
  return Math.ceil((thresholdPercent * questionCount) / 100);
}
export function scorePercentFor(score: number, questionCount: number): number {
  return Math.round((score * 100) / questionCount);
}
