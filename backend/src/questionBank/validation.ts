import { z } from "zod";
import { HttpError } from "../http/httpError.js";

/** Stage 57: серверная валидация личного банка вопросов преподавателя. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function bankText(max: number, label: string) {
  return z
    .string()
    .max(max, `${label}: не длиннее ${max} символов`)
    .refine((v) => !CONTROL_CHARS.test(v), `${label}: недопустимые управляющие символы`)
    .transform((v) => v.replace(/\r\n?/g, "\n").trim())
    .refine((v) => v.length >= 1, `${label}: текст не может быть пустым`)
    .refine((v) => v.length <= max, `${label}: не длиннее ${max} символов`);
}

const explanationField = z
  .string()
  .max(5000, "explanation: не длиннее 5000 символов")
  .refine((v) => !CONTROL_CHARS.test(v), "explanation: недопустимые управляющие символы")
  .transform((v) => v.replace(/\r\n?/g, "\n").trim())
  .optional();

const optionSchema = z
  .object({
    text: bankText(1000, "option text"),
    isCorrect: z.boolean().optional(),
  })
  .strict();

const bodyFields = {
  prompt: bankText(2000, "prompt"),
  explanation: explanationField,
  options: z
    .array(optionSchema)
    .min(2, "в вопросе должно быть 2–6 вариантов")
    .max(6, "в вопросе должно быть 2–6 вариантов"),
};

export const bankQuestionCreateSchema = z.object(bodyFields).strict();
export const bankQuestionUpdateSchema = z
  .object({ ...bodyFields, expectedRevision: z.number().int().min(1, "expectedRevision: целое ≥ 1") })
  .strict();
export const bankListQuerySchema = z.string().max(200, "query: не длиннее 200 символов").optional();

export type BankQuestionCreateInput = z.infer<typeof bankQuestionCreateSchema>;
export type BankQuestionUpdateInput = z.infer<typeof bankQuestionUpdateSchema>;

export interface NormalizedBankQuestion {
  prompt: string;
  explanation: string;
  options: { text: string; isCorrect: boolean }[];
}

/** Ровно один правильный вариант, 2–6 вариантов; тексты уже нормализованы схемой. */
export function normalizeBankQuestion(input: BankQuestionCreateInput): NormalizedBankQuestion {
  const { prompt, options } = input;
  if (options.length < 2 || options.length > 6) {
    throw new HttpError(400, "VALIDATION_ERROR", "в вопросе должно быть 2–6 вариантов");
  }
  const correct = options.filter((o) => o.isCorrect === true).length;
  if (correct !== 1) {
    throw new HttpError(400, "VALIDATION_ERROR", `нужен ровно один правильный вариант (сейчас ${correct})`);
  }
  return {
    prompt,
    explanation: input.explanation ?? "",
    options: options.map((o) => ({ text: o.text, isCorrect: o.isCorrect === true })),
  };
}
