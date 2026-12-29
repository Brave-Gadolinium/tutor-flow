import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Alert, Button, Dialog, Icon, IconButton, Spinner } from "../../../shared/design";
import {
  ApiError,
  cloudApi,
  cloudErrorMessage,
  type CloudTeacherTheoryAttempt,
  type CloudTeacherTheoryMaterial,
  type CloudTheoryBlock,
  type CloudTheoryBlockType,
  type CloudTheoryMaterialInput,
  type CloudTheoryQuestionDraftInput,
  type CloudTheorySection,
  type BankQuestion,
} from "../api/client";
import { fmtTheoryTime } from "./StudentTheory";
import { QuestionBankPicker } from "./QuestionBankPicker";
import "./cloudTheory.css";

const BLOCK_TYPE_LABEL: Record<CloudTheoryBlockType, string> = {
  heading: "Заголовок",
  text: "Текст",
  callout: "Заметка (callout)",
  example: "Пример",
  code: "Код",
};
const BLOCK_TYPES = Object.keys(BLOCK_TYPE_LABEL) as CloudTheoryBlockType[];
const BLOCK_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const LANGUAGE_RE = /^[A-Za-z0-9_+#.-]{1,40}$/;
const MAX_REWARD = 1_000_000_000;
const QUESTION_STATUS_LABEL: Record<CloudTeacherTheoryAttempt["status"], string> = { passed: "Пройден", failed: "Не пройден", in_progress: "В процессе" };

let localSeq = 0;
function localKey(prefix: string): string {
  localSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${localSeq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

interface EditBlock {
  id: string;
  type: CloudTheoryBlockType;
  text: string;
  title: string;
  language: string;
  code: string;
}
interface EditSection {
  id: string;
  title: string;
  blocks: EditBlock[];
}
interface EditOption {
  key: string;
  text: string;
  correct: boolean;
}
interface EditQuestion {
  key: string;
  prompt: string;
  explanation: string;
  options: EditOption[];
  /** Черновик, выбранный из личного банка и ещё не сохранённый: в PUT уходит только {bankQuestionId}. */
  bank?: { bankQuestionId: string; revision: number };
}
interface EditForm {
  title: string;
  published: boolean;
  threshold: string;
  required: boolean;
  coins: string;
  xp: string;
  sections: EditSection[];
  questions: EditQuestion[];
}

function emptyBlock(type: CloudTheoryBlockType): EditBlock {
  return { id: localKey("b"), type, text: "", title: "", language: type === "code" ? "text" : "", code: "" };
}
function emptyOption(): EditOption {
  return { key: localKey("o"), text: "", correct: false };
}
function emptyQuestion(): EditQuestion {
  return { key: localKey("q"), prompt: "", explanation: "", options: [emptyOption(), emptyOption()] };
}
/** Чистый пустой вопрос, который форма создаёт по умолчанию: его можно заменить вопросом из банка. */
function isPristineEmptyQuestion(q: EditQuestion): boolean {
  return !q.bank && !q.prompt.trim() && !q.explanation.trim()
    && q.options.every((o) => !o.text.trim() && !o.correct);
}
function defaultForm(): EditForm {
  return {
    title: "",
    published: true,
    threshold: "70",
    required: true,
    coins: "10",
    xp: "10",
    sections: [{ id: localKey("s"), title: "Теория", blocks: [emptyBlock("text")] }],
    questions: [emptyQuestion()],
  };
}
function blockToEdit(block: CloudTheoryBlock): EditBlock {
  return {
    id: block.id,
    type: block.type,
    text: block.type === "code" ? "" : block.text,
    title: block.type === "callout" || block.type === "example" || block.type === "code" ? (block.title ?? "") : "",
    language: block.type === "code" ? block.language : "",
    code: block.type === "code" ? block.code : "",
  };
}
function formFromMaterial(material: CloudTeacherTheoryMaterial | null): EditForm {
  if (!material) return defaultForm();
  const blocksById = new Map(material.blocks.map((b) => [b.id, b]));
  const sections: EditSection[] = material.sections
    .map((section) => ({
      id: section.id,
      title: section.title,
      blocks: section.blockIds.map((id) => blocksById.get(id)).filter((b): b is CloudTheoryBlock => Boolean(b)).map(blockToEdit),
    }))
    .filter((section) => section.blocks.length > 0);
  return {
    title: material.title,
    published: material.isPublished,
    threshold: String(material.thresholdPercent),
    required: material.requiredForProgression,
    coins: String(material.rewardCoins),
    xp: String(material.rewardXp),
    sections: sections.length > 0 ? sections : [{ id: localKey("s"), title: "Теория", blocks: [emptyBlock("text")] }],
    questions: material.questions.length > 0
      ? material.questions.map((q) => ({
          key: localKey("q"),
          prompt: q.prompt,
          explanation: q.explanation,
          options: q.options.map((o) => ({ key: localKey("o"), text: o.text, correct: o.isCorrect })),
        }))
      : [emptyQuestion()],
  };
}

/** Клиентская проверка повторяет ограничения контракта, чтобы преподаватель сразу видел, что исправить. Окончательную проверку делает сервер. */
function buildMaterialInput(form: EditForm, expectedRevision: number): { input?: CloudTheoryMaterialInput; errors: string[] } {
  const errors: string[] = [];
  const title = form.title.trim();
  if (title.length > 200) errors.push("Заголовок материала: не более 200 символов (можно оставить пустым).");

  const blocksOut: CloudTheoryBlock[] = [];
  const sectionsOut: CloudTheorySection[] = [];
  const seenBlockIds = new Set<string>();
  let blockCount = 0;

  if (form.sections.length === 0) errors.push("Добавьте хотя бы один раздел теории с блоками.");
  if (form.sections.length > 50) errors.push("Разделов может быть не больше 50.");
  form.sections.forEach((section, si) => {
    const sectionName = section.title.trim();
    const sectionLabel = `Раздел ${si + 1}${sectionName ? ` «${sectionName}»` : ""}`;
    const sid = section.id.trim();
    if (!BLOCK_ID_RE.test(sid)) errors.push(`${sectionLabel}: некорректный идентификатор раздела.`);
    if (!sectionName) errors.push(`${sectionLabel}: укажите название раздела.`);
    else if (sectionName.length > 200) errors.push(`${sectionLabel}: название раздела — не более 200 символов.`);
    if (section.blocks.length === 0) errors.push(`${sectionLabel}: добавьте хотя бы один блок.`);
    const ids: string[] = [];
    section.blocks.forEach((block, bi) => {
      blockCount += 1;
      const label = `${sectionLabel}, блок ${bi + 1} (${BLOCK_TYPE_LABEL[block.type]})`;
      const id = block.id.trim();
      if (!BLOCK_ID_RE.test(id)) errors.push(`${label}: некорректный идентификатор блока.`);
      if (seenBlockIds.has(id)) errors.push(`${label}: идентификатор блока повторяется.`);
      seenBlockIds.add(id);
      ids.push(id);
      const text = block.text.replace(/\r\n?/g, "\n").trim();
      const blockTitle = block.title.replace(/\r\n?/g, "\n").trim();
      const code = block.code.replace(/\r\n?/g, "\n").trim();
      const language = block.language.trim();
      if (blockTitle.length > 200) errors.push(`${label}: заголовок блока — не более 200 символов (или оставьте пустым).`);
      switch (block.type) {
        case "heading":
          if (!text) errors.push(`${label}: введите текст заголовка.`);
          else if (text.length > 300) errors.push(`${label}: заголовок — не более 300 символов.`);
          blocksOut.push({ id, type: "heading", text });
          break;
        case "text":
          if (!text) errors.push(`${label}: введите текст.`);
          else if (text.length > 20000) errors.push(`${label}: текст — не более 20 000 символов.`);
          blocksOut.push({ id, type: "text", text });
          break;
        case "callout":
          if (!text) errors.push(`${label}: введите текст заметки.`);
          else if (text.length > 5000) errors.push(`${label}: текст заметки — не более 5 000 символов.`);
          blocksOut.push({ id, type: "callout", ...(blockTitle ? { title: blockTitle } : {}), text });
          break;
        case "example":
          if (!text) errors.push(`${label}: введите текст примера.`);
          else if (text.length > 20000) errors.push(`${label}: текст примера — не более 20 000 символов.`);
          blocksOut.push({ id, type: "example", ...(blockTitle ? { title: blockTitle } : {}), text });
          break;
        case "code":
          if (!language) errors.push(`${label}: укажите язык (например, ts, python, sql).`);
          else if (!LANGUAGE_RE.test(language)) errors.push(`${label}: язык — до 40 латинских букв, цифр или символов _ + # . -`);
          if (!code) errors.push(`${label}: введите код.`);
          else if (code.length > 20000) errors.push(`${label}: код — не более 20 000 символов.`);
          blocksOut.push({ id, type: "code", ...(blockTitle ? { title: blockTitle } : {}), language, code });
          break;
      }
    });
    sectionsOut.push({ id: sid, title: sectionName, blockIds: ids });
  });
  if (blockCount < 1) errors.push("Добавьте хотя бы один блок теории.");
  if (blockCount > 100) errors.push("Блоков может быть не больше 100.");

  const questionsOut: CloudTheoryQuestionDraftInput[] = [];
  if (form.questions.length < 1) errors.push("Добавьте хотя бы один вопрос мини-теста.");
  if (form.questions.length > 5) errors.push("В мини-тесте может быть от 1 до 5 вопросов.");
  form.questions.forEach((question, qi) => {
    // Вопрос, выбранный из банка и ещё не сохранённый: по контракту уходит строго команда копирования.
    // Никаких полей prompt/options рядом с bankQuestionId — иначе сервер отклонит тело.
    if (question.bank) {
      questionsOut.push({ bankQuestionId: question.bank.bankQuestionId });
      return;
    }
    // Ручной вопрос или уже скопированный ранее (bank не выставляется): полный объект БЕЗ bankQuestionId,
    // чтобы сервер не подтянул молча новую версию банка.
    const label = `Вопрос ${qi + 1}`;
    const prompt = question.prompt.replace(/\r\n?/g, "\n").trim();
    const explanation = question.explanation.replace(/\r\n?/g, "\n").trim();
    if (!prompt) errors.push(`${label}: введите текст вопроса.`);
    else if (prompt.length > 2000) errors.push(`${label}: текст вопроса — не более 2 000 символов.`);
    if (explanation.length > 5000) errors.push(`${label}: пояснение — не более 5 000 символов.`);
    if (question.options.length < 2 || question.options.length > 6) errors.push(`${label}: нужно от 2 до 6 вариантов ответа.`);
    const correctCount = question.options.filter((o) => o.correct).length;
    if (correctCount !== 1) errors.push(`${label}: отметьте ровно один правильный вариант (сейчас отмечено: ${correctCount}).`);
    const optionsOut = question.options.map((option, oi) => {
      const text = option.text.replace(/\r\n?/g, "\n").trim();
      if (!text) errors.push(`${label}, вариант ${oi + 1}: введите текст варианта.`);
      else if (text.length > 1000) errors.push(`${label}, вариант ${oi + 1}: текст варианта — не более 1 000 символов.`);
      return { text, isCorrect: option.correct };
    });
    questionsOut.push({ prompt, explanation, options: optionsOut });
  });

  const thresholdRaw = form.threshold.trim();
  const threshold = Number(thresholdRaw);
  if (!/^\d+$/.test(thresholdRaw) || !Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
    errors.push("Порог прохождения: целое число от 1 до 100.");
  }
  const coinsRaw = form.coins.trim();
  const coins = Number(coinsRaw);
  if (!/^\d+$/.test(coinsRaw) || !Number.isInteger(coins) || coins < 0 || coins > MAX_REWARD) {
    errors.push("Награда в монетах: целое число от 0 до 1 000 000 000.");
  }
  const xpRaw = form.xp.trim();
  const xp = Number(xpRaw);
  if (!/^\d+$/.test(xpRaw) || !Number.isInteger(xp) || xp < 0 || xp > MAX_REWARD) {
    errors.push("Награда в опыте (XP): целое число от 0 до 1 000 000 000.");
  }

  if (errors.length > 0) return { errors };
  return {
    errors,
    input: {
      title,
      blocks: blocksOut,
      sections: sectionsOut,
      questions: questionsOut,
      thresholdPercent: threshold,
      requiredForProgression: form.required,
      isPublished: form.published,
      rewardCoins: coins,
      rewardXp: xp,
      expectedRevision,
    },
  };
}

export interface TheoryEditorDialogProps {
  courseId: string;
  node: { id: string; title: string };
  onClose: () => void;
  onSaved?: (material: CloudTeacherTheoryMaterial) => void;
}

/**
 * Редактор теории и мини-теста для узла курса. Открывается по кнопке «Теория и мини-тест»
 * у узла и не перегружает страницу курсов. Сохранение — полная замена материала (PUT).
 */
export function TheoryEditorDialog({ courseId, node, onClose, onSaved }: TheoryEditorDialogProps) {
  const uid = useId();
  const titleId = `${uid}-dialog-title`;
  const descId = `${uid}-dialog-desc`;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [material, setMaterial] = useState<CloudTeacherTheoryMaterial | null>(null);
  const [form, setForm] = useState<EditForm>(() => defaultForm());
  const [tab, setTab] = useState<"editor" | "history">("editor");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [addTypes, setAddTypes] = useState<Record<string, CloudTheoryBlockType>>({});
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const bankAddRef = useRef<HTMLButtonElement | null>(null);
  const questionsRef = useRef<HTMLDivElement | null>(null);
  const [attempts, setAttempts] = useState<CloudTeacherTheoryAttempt[]>([]);
  const [studentOptions, setStudentOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [studentFilter, setStudentFilter] = useState("");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const tabEditorRef = useRef<HTMLButtonElement>(null);
  const tabHistoryRef = useRef<HTMLButtonElement>(null);

  const fetchAttempts = useCallback(async (studentId: string) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const r = await cloudApi.getTeacherTheoryAttempts(courseId, node.id, studentId || undefined);
      if (!mountedRef.current) return;
      setAttempts(r.attempts);
      if (!studentId) {
        const map = new Map<string, string>();
        for (const a of r.attempts) map.set(a.studentId, a.studentName);
        setStudentOptions(Array.from(map, ([id, name]) => ({ id, name })));
      }
    } catch (e) {
      if (mountedRef.current) setHistoryError(cloudErrorMessage(e, "Не удалось загрузить историю попыток"));
    } finally {
      if (mountedRef.current) setHistoryLoading(false);
    }
  }, [courseId, node.id]);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const r = await cloudApi.getTeacherTheory(courseId, node.id);
      if (!mountedRef.current) return;
      setMaterial(r.material);
      setForm(formFromMaterial(r.material));
      setErrors([]);
      setSaveError(null);
      setConflict(false);
      setNotice(null);
    } catch (e) {
      if (mountedRef.current) setLoadError(cloudErrorMessage(e, "Не удалось загрузить материал теории"));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [courseId, node.id]);

  useEffect(() => {
    mountedRef.current = true;
    void reload();
    void fetchAttempts("");
    return () => {
      mountedRef.current = false;
    };
  }, [reload, fetchAttempts]);

  useEffect(() => {
    if (errors.length > 0) errorSummaryRef.current?.focus();
  }, [errors]);

  const edit = (updater: (f: EditForm) => EditForm) => {
    setForm((f) => updater(f));
    setNotice(null);
  };

  const updateSection = (sectionId: string, patch: Partial<Pick<EditSection, "title">>) => {
    edit((f) => ({ ...f, sections: f.sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s)) }));
  };
  const addSection = () => {
    edit((f) => ({ ...f, sections: [...f.sections, { id: localKey("s"), title: f.sections.length === 0 ? "Теория" : `Раздел ${f.sections.length + 1}`, blocks: [emptyBlock("text")] }] }));
  };
  const removeSection = (sectionId: string) => {
    edit((f) => (f.sections.length <= 1 ? f : { ...f, sections: f.sections.filter((s) => s.id !== sectionId) }));
  };
  const addBlock = (sectionId: string, type: CloudTheoryBlockType) => {
    edit((f) => ({ ...f, sections: f.sections.map((s) => (s.id === sectionId ? { ...s, blocks: [...s.blocks, emptyBlock(type)] } : s)) }));
  };
  const updateBlock = (sectionId: string, blockId: string, patch: Partial<EditBlock>) => {
    edit((f) => ({
      ...f,
      sections: f.sections.map((s) => (s.id === sectionId ? { ...s, blocks: s.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)) } : s)),
    }));
  };
  const removeBlock = (sectionId: string, blockId: string) => {
    edit((f) => {
      const total = f.sections.reduce((n, s) => n + s.blocks.length, 0);
      if (total <= 1) return f;
      return {
        ...f,
        sections: f.sections
          .map((s) => (s.id === sectionId ? { ...s, blocks: s.blocks.filter((b) => b.id !== blockId) } : s))
          .filter((s) => s.blocks.length > 0),
      };
    });
  };
  const moveBlock = (sectionId: string, blockId: string, direction: -1 | 1) => {
    edit((f) => ({
      ...f,
      sections: f.sections.map((s) => {
        if (s.id !== sectionId) return s;
        const index = s.blocks.findIndex((b) => b.id === blockId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= s.blocks.length) return s;
        const blocks = [...s.blocks];
        [blocks[index], blocks[target]] = [blocks[target], blocks[index]];
        return { ...s, blocks };
      }),
    }));
  };
  const moveBlockToSection = (fromSectionId: string, blockId: string, toSectionId: string) => {
    if (fromSectionId === toSectionId) return;
    edit((f) => {
      const moved = f.sections.find((s) => s.id === fromSectionId)?.blocks.find((b) => b.id === blockId);
      if (!moved) return f;
      return {
        ...f,
        sections: f.sections
          .map((s) => {
            if (s.id === fromSectionId) return { ...s, blocks: s.blocks.filter((b) => b.id !== blockId) };
            if (s.id === toSectionId) return { ...s, blocks: [...s.blocks, moved] };
            return s;
          })
          .filter((s) => s.blocks.length > 0),
      };
    });
  };
  const changeBlockType = (sectionId: string, blockId: string, type: CloudTheoryBlockType) => {
    edit((f) => ({
      ...f,
      sections: f.sections.map((s) => {
        if (s.id !== sectionId) return s;
        return {
          ...s,
          blocks: s.blocks.map((b) => {
            if (b.id !== blockId || b.type === type) return b;
            const next: EditBlock = { ...b, type };
            if (type === "code") {
              next.language = b.language || "text";
              if (!b.code && b.text.trim()) next.code = b.text;
              next.text = "";
            } else if (b.type === "code" && !b.text.trim()) {
              next.text = b.code;
              next.code = "";
              next.language = "";
            } else if (type === "heading" || type === "text") {
              next.title = "";
              if (type === "heading" && b.text.length > 300) next.text = b.text.slice(0, 300);
            } else {
              next.code = "";
              next.language = "";
            }
            return next;
          }),
        };
      }),
    }));
  };

  const updateQuestion = (key: string, patch: Partial<Pick<EditQuestion, "prompt" | "explanation">>) => {
    edit((f) => ({ ...f, questions: f.questions.map((q) => (q.key === key ? { ...q, ...patch } : q)) }));
  };
  const addQuestion = () => {
    edit((f) => (f.questions.length >= 5 ? f : { ...f, questions: [...f.questions, emptyQuestion()] }));
  };
  const removeQuestion = (key: string) => {
    edit((f) => (f.questions.length <= 1 ? f : { ...f, questions: f.questions.filter((q) => q.key !== key) }));
  };
  const addOption = (questionKey: string) => {
    edit((f) => ({ ...f, questions: f.questions.map((q) => (q.key === questionKey && q.options.length < 6 ? { ...q, options: [...q.options, emptyOption()] } : q)) }));
  };
  const updateOption = (questionKey: string, optionKey: string, text: string) => {
    edit((f) => ({ ...f, questions: f.questions.map((q) => (q.key === questionKey ? { ...q, options: q.options.map((o) => (o.key === optionKey ? { ...o, text } : o)) } : q)) }));
  };
  const removeOption = (questionKey: string, optionKey: string) => {
    edit((f) => ({ ...f, questions: f.questions.map((q) => (q.key === questionKey && q.options.length > 2 ? { ...q, options: q.options.filter((o) => o.key !== optionKey) } : q)) }));
  };
  const setCorrectOption = (questionKey: string, optionKey: string) => {
    edit((f) => ({ ...f, questions: f.questions.map((q) => (q.key === questionKey ? { ...q, options: q.options.map((o) => ({ ...o, correct: o.key === optionKey })) } : q)) }));
  };
  // Сколько вопросов реально заполнено (пустой вопрос по умолчанию заменяется первым выбранным из банка).
  const filledQuestionsCount = form.questions.filter((q) => !isPristineEmptyQuestion(q)).length;
  const bankLimitReached = filledQuestionsCount >= 5;
  const addFromBank = (picked: BankQuestion) => {
    let added = false;
    setForm((f) => {
      const base = f.questions.filter((q) => !isPristineEmptyQuestion(q));
      if (base.length >= 5) return f;
      added = true;
      // Черновик из банка до первого сохранения — только команда копирования + read-only превью.
      // Никаких правок текста/вариантов здесь: чтобы отредактировать, пользователь делает ручную копию.
      const draft: EditQuestion = {
        key: localKey("q"),
        prompt: picked.prompt,
        explanation: picked.explanation,
        options: picked.options.map((o) => ({ key: localKey("o"), text: o.text, correct: o.isCorrect })),
        bank: { bankQuestionId: picked.id, revision: picked.revision },
      };
      return { ...f, questions: [...base, draft] };
    });
    setNotice(null);
    setBankPickerOpen(false);
    if (added) {
      window.requestAnimationFrame(() => {
        const list = questionsRef.current;
        const last = list?.lastElementChild as HTMLElement | null;
        last?.scrollIntoView({ block: "nearest" });
      });
    }
  };
  const makeManualCopy = (questionKey: string) => {
    edit((f) => ({
      ...f,
      questions: f.questions.map((q) => {
        if (q.key !== questionKey || !q.bank) return q;
        // Снимаем bank-метку: теперь вопрос редактируется как ручной, и при сохранении уйдёт полный объект
        // {prompt, explanation, options:[{text,isCorrect}]} БЕЗ bankQuestionId — сервер просто создаст ручную копию.
        const copy: EditQuestion = { ...q };
        delete copy.bank;
        return copy;
      }),
    }));
  };
  const closeBankPicker = () => {
    setBankPickerOpen(false);
    window.requestAnimationFrame(() => bankAddRef.current?.focus());
  };

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (savingRef.current) return;
    const expectedRevision = material?.revision ?? 0;
    const built = buildMaterialInput(form, expectedRevision);
    setSaveError(null);
    setConflict(false);
    if (!built.input) {
      setErrors(built.errors);
      setNotice(null);
      return;
    }
    setErrors([]);
    savingRef.current = true;
    setSaving(true);
    try {
      const r = await cloudApi.saveTeacherTheory(courseId, node.id, built.input);
      if (!mountedRef.current) return;
      setMaterial(r.material);
      setForm(formFromMaterial(r.material));
      setBankPickerOpen(false);
      const publishedNote = r.material.isPublished ? "Материал опубликован — ученики увидят его в карточке узла." : "Материал сохранён как черновик и пока не показывается ученикам.";
      setNotice(`Сохранено на сервере · ревизия ${r.material.revision}. ${publishedNote}`);
      onSaved?.(r.material);
      void fetchAttempts(studentFilter);
    } catch (e) {
      if (!mountedRef.current) return;
      if (e instanceof ApiError && e.code === "VERSION_CONFLICT") {
        setConflict(true);
        setSaveError("Материал уже изменён в другом окне или другим преподавателем. Загрузите актуальную версию с сервера — несохранённые правки формы будут заменены.");
      } else if (e instanceof ApiError && e.code === "BANK_QUESTION_NOT_FOUND") {
        setSaveError("Выбранный вопрос не найден в вашем личном банке: возможно, он уже удалён. Удалите его из теста или выберите другой вопрос из банка.");
      } else if (e instanceof ApiError && e.code === "VALIDATION_ERROR") {
        setSaveError(`Сервер не принял материал. Проверьте поля и текст ошибки сервера: ${e.message}`);
      } else {
        setSaveError(cloudErrorMessage(e, "Не удалось сохранить теорию. Попробуйте ещё раз."));
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const reloadFromServer = async () => {
    if (savingRef.current) return;
    setConflictsReset();
    setBankPickerOpen(false);
    await reload();
    void fetchAttempts(studentFilter);
  };
  function setConflictsReset() {
    setConflict(false);
    setSaveError(null);
    setErrors([]);
  }

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next = event.key === "ArrowRight" || event.key === "End" ? "history" : "editor";
      setTab(next);
      (next === "history" ? tabHistoryRef : tabEditorRef).current?.focus();
    }
  };

  const close = () => {
    if (savingRef.current) return;
    onClose();
  };

  const totalBlocks = form.sections.reduce((n, s) => n + s.blocks.length, 0);
  const thresholdPreview = (() => {
    const n = Number(form.threshold);
    return /^\d+$/.test(form.threshold.trim()) && Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
  })();

  return (
    <Dialog
      open
      onClose={close}
      labelledBy={titleId}
      describedBy={descId}
      dismissible={!saving}
      initialFocusRef={titleRef}
      focusKey={loading ? "loading" : "ready"}
      className="tf-theory-dialog"
      overlayTestId="theory-editor-overlay"
    >
      <div className="tf-dialog__header">
        <div className="tf-dialog__heading">
          <p className="tf-dialog__eyebrow">Курс · узел «{node.title}»</p>
          <h2 id={titleId} className="tf-dialog__title">Теория и мини-тест</h2>
          <p id={descId} className="tf-dialog__subtitle">Материал для ученика и проверочный тест. Изменения увидят ученики после сохранения опубликованного материала.</p>
        </div>
        <IconButton label="Закрыть редактор теории" onClick={close} disabled={saving}>
          <Icon name="close" size={20} />
        </IconButton>
      </div>

      <div className="tf-theory-tabs" role="tablist" aria-label="Разделы редактора теории">
        <button
          ref={tabEditorRef}
          type="button"
          role="tab"
          id={`${uid}-tab-editor`}
          aria-selected={tab === "editor"}
          aria-controls={`${uid}-panel-editor`}
          tabIndex={tab === "editor" ? 0 : -1}
          className="tf-theory-tab"
          data-testid="theory-tab-editor"
          onClick={() => setTab("editor")}
          onKeyDown={onTabKeyDown}
        >
          Редактор материала
        </button>
        <button
          ref={tabHistoryRef}
          type="button"
          role="tab"
          id={`${uid}-tab-history`}
          aria-selected={tab === "history"}
          aria-controls={`${uid}-panel-history`}
          tabIndex={tab === "history" ? 0 : -1}
          className="tf-theory-tab"
          data-testid="theory-tab-history"
          onClick={() => { setTab("history"); void fetchAttempts(studentFilter); }}
          onKeyDown={onTabKeyDown}
        >
          История попыток{attempts.length > 0 ? ` · ${attempts.length}` : ""}
        </button>
      </div>

      {loading ? (
        <div className="tf-dialog__loading" role="status" aria-live="polite">
          <Spinner />
          <div>
            <p className="tf-dialog__loading-title">Загружаем материал теории…</p>
            <p className="tf-dialog__loading-text">Обычно это занимает мгновение.</p>
          </div>
        </div>
      ) : loadError ? (
        <div className="tf-dialog__body">
          <Alert tone="danger" title="Материал не загружен">{loadError}</Alert>
          <div className="tf-theory-ed-recover">
            <Button variant="secondary" onClick={() => void reloadFromServer()}>Повторить загрузку</Button>
            <Button variant="ghost" onClick={close}>Закрыть</Button>
          </div>
        </div>
      ) : tab === "editor" ? (
        <form
          className="tf-theory-form"
          onSubmit={(e) => {
            // Защита от всплытия submit вложенных форм (поиск в пикере банка вопросов): сохраняем только при submit самой формы редактора.
            if (e.target !== e.currentTarget) { e.stopPropagation(); return; }
            void save(e);
          }}
          noValidate
        >
          <div className="tf-dialog__body tf-theory-body" id={`${uid}-panel-editor`} role="tabpanel" aria-labelledby={`${uid}-tab-editor`}>
            {notice ? <Alert tone="success" title="Материал сохранён">{notice}</Alert> : null}
            {conflict ? (
              <div className="tf-theory-ed-conflict">
                <Alert tone="warning" title="Конфликт версий">{saveError}</Alert>
                <Button variant="secondary" size="sm" disabled={saving} onClick={() => void reloadFromServer()} data-testid="theory-conflict-reload">Загрузить актуальную версию</Button>
              </div>
            ) : saveError ? <Alert tone="danger" title="Материал не сохранён">{saveError}</Alert> : null}
            {errors.length > 0 ? (
              <div ref={errorSummaryRef} tabIndex={-1} className="tf-theory-ed-errors" role="alert" data-testid="theory-validation-errors">
                <p className="tf-theory-ed-errors__title">Материал не сохранён — исправьте:</p>
                <ul>{errors.map((message) => <li key={message}>{message}</li>)}</ul>
              </div>
            ) : null}

            <section className="tf-theory-ed-section" aria-label="Основные настройки материала">
              <h3 className="tf-theory-ed-heading">Материал</h3>
              <div className="tf-theory-ed-field">
                <label className="tf-theory-ed-label" htmlFor={`${uid}-material-title`}>Заголовок материала (необязательно)</label>
                <input ref={titleRef} id={`${uid}-material-title`} className="tf-input" data-testid="theory-material-title" value={form.title} maxLength={200} placeholder="Например, Введение в дроби" onChange={(e) => edit((f) => ({ ...f, title: e.target.value }))} />
              </div>
              <div className="tf-theory-ed-grid">
                <div className="tf-theory-ed-field">
                  <label className="tf-theory-ed-check" htmlFor={`${uid}-published`}>
                    <input id={`${uid}-published`} type="checkbox" checked={form.published} data-testid="theory-published" onChange={(e) => edit((f) => ({ ...f, published: e.target.checked }))} />
                    <span><strong>Опубликован</strong><small>Ученики видят теорию и могут проходить тест. Снимите флажок, чтобы сохранить черновик.</small></span>
                  </label>
                </div>
                <div className="tf-theory-ed-field">
                  <label className="tf-theory-ed-check" htmlFor={`${uid}-required`}>
                    <input id={`${uid}-required`} type="checkbox" checked={form.required} data-testid="theory-required" onChange={(e) => edit((f) => ({ ...f, required: e.target.checked }))} />
                    <span><strong>Обязательный тест для практики</strong><small>Без успешного прохождения зависимые узлы остаются закрыты. Тест не завершает урок.</small></span>
                  </label>
                </div>
              </div>
              <div className="tf-theory-ed-grid tf-theory-ed-grid--four">
                <div className="tf-theory-ed-field">
                  <label className="tf-theory-ed-label" htmlFor={`${uid}-threshold`}>Порог прохождения, %</label>
                  <input id={`${uid}-threshold`} className="tf-input" type="number" inputMode="numeric" min={1} max={100} step={1} data-testid="theory-threshold" value={form.threshold} onChange={(e) => edit((f) => ({ ...f, threshold: e.target.value }))} />
                </div>
                <div className="tf-theory-ed-field">
                  <label className="tf-theory-ed-label" htmlFor={`${uid}-coins`}>Монеты за первое прохождение</label>
                  <input id={`${uid}-coins`} className="tf-input" type="number" inputMode="numeric" min={0} max={MAX_REWARD} step={1} data-testid="theory-coins" value={form.coins} onChange={(e) => edit((f) => ({ ...f, coins: e.target.value }))} />
                </div>
                <div className="tf-theory-ed-field">
                  <label className="tf-theory-ed-label" htmlFor={`${uid}-xp`}>XP за первое прохождение</label>
                  <input id={`${uid}-xp`} className="tf-input" type="number" inputMode="numeric" min={0} max={MAX_REWARD} step={1} data-testid="theory-xp" value={form.xp} onChange={(e) => edit((f) => ({ ...f, xp: e.target.value }))} />
                </div>
                <div className="tf-theory-ed-field">
                  <label className="tf-theory-ed-label" htmlFor={`${uid}-revision`}>Ревизия материала</label>
                  <input id={`${uid}-revision`} className="tf-input" readOnly value={material ? `ревизия ${material.revision}` : "новый материал"} aria-readonly="true" tabIndex={-1} />
                </div>
              </div>
              <p className="tf-theory-ed-help">
                Порог и проходной балл рассчитывает сервер: для порога {thresholdPreview ?? "—"}% и {form.questions.length} вопр. нужно набрать не меньше {thresholdPreview !== null && form.questions.length > 0 ? Math.ceil((thresholdPreview * form.questions.length) / 100) : "—"} верных ответов. Награды начисляются только один раз — за первое успешное прохождение.
              </p>
            </section>

            <section className="tf-theory-ed-section" aria-label="Разделы и блоки теории">
              <div className="tf-theory-ed-sectionbar">
                <h3 className="tf-theory-ed-heading">Разделы теории</h3>
                <Button size="sm" variant="secondary" disabled={form.sections.length >= 50} onClick={addSection} data-testid="theory-add-section">Добавить раздел</Button>
              </div>
              <p className="tf-theory-ed-help">Блоки группируются в разделы с названиями. Порядок блоков внутри раздела меняется кнопками «Выше»/«Ниже», перенос в другой раздел — списком «Раздел блока». Ученик отмечает разделы как изученные именно по этим названиям.</p>
              <div className="tf-theory-ed-sections">
                {form.sections.map((section, sIndex) => (
                  <fieldset key={section.id} className="tf-theory-ed-sectioncard" data-testid={`theory-section-${sIndex}`}>
                    <legend className="tf-theory-ed-legend">Раздел {sIndex + 1}</legend>
                    <div className="tf-theory-ed-sectioncard__top">
                      <div className="tf-theory-ed-field">
                        <label className="tf-theory-ed-label" htmlFor={`${uid}-sec-title-${section.id}`}>Название раздела</label>
                        <input id={`${uid}-sec-title-${section.id}`} className="tf-input" data-testid="theory-section-title" value={section.title} maxLength={200} placeholder="Например, Основные понятия" onChange={(e) => updateSection(section.id, { title: e.target.value })} />
                      </div>
                      <Button size="sm" variant="danger" disabled={form.sections.length <= 1} aria-label={`Удалить раздел ${sIndex + 1} вместе с блоками`} data-testid="theory-section-remove" onClick={() => removeSection(section.id)}>Удалить раздел</Button>
                    </div>

                    <ol className="tf-theory-ed-blocks">
                      {section.blocks.map((block, bIndex) => {
                        const fbase = `${uid}-blk-${block.id}`;
                        const blockLabel = `раздел ${sIndex + 1}, блок ${bIndex + 1}`;
                        return (
                          <li key={block.id} className="tf-theory-ed-block" data-testid={`theory-block-${sIndex}-${bIndex}`}>
                            <div className="tf-theory-ed-block__head">
                              <span className="tf-theory-ed-block__pos">Блок {bIndex + 1}</span>
                              <div className="tf-theory-ed-field tf-theory-ed-field--type">
                                <label className="tf-theory-ed-label" htmlFor={`${fbase}-type`}>Тип блока</label>
                                <select id={`${fbase}-type`} className="tf-input" data-testid="theory-block-type" aria-label={`Тип блока (${blockLabel})`} value={block.type} onChange={(e) => changeBlockType(section.id, block.id, e.target.value as CloudTheoryBlockType)}>
                                  {BLOCK_TYPES.map((t) => <option key={t} value={t}>{BLOCK_TYPE_LABEL[t]}</option>)}
                                </select>
                              </div>
                              <div className="tf-theory-ed-block__tools">
                                <Button size="sm" variant="secondary" disabled={bIndex === 0} aria-label={`Переместить блок ${bIndex + 1} выше (${blockLabel})`} data-testid="theory-block-up" onClick={() => moveBlock(section.id, block.id, -1)}>↑ Выше</Button>
                                <Button size="sm" variant="secondary" disabled={bIndex === section.blocks.length - 1} aria-label={`Переместить блок ${bIndex + 1} ниже (${blockLabel})`} data-testid="theory-block-down" onClick={() => moveBlock(section.id, block.id, 1)}>↓ Ниже</Button>
                                <Button size="sm" variant="danger" disabled={totalBlocks <= 1} aria-label={`Удалить блок ${bIndex + 1} (${blockLabel})`} data-testid="theory-block-remove" onClick={() => removeBlock(section.id, block.id)}>Удалить блок</Button>
                              </div>
                            </div>

                            {form.sections.length > 1 ? (
                              <div className="tf-theory-ed-field tf-theory-ed-field--move">
                                <label className="tf-theory-ed-label" htmlFor={`${fbase}-section`}>Раздел блока</label>
                                <select id={`${fbase}-section`} className="tf-input" data-testid="theory-block-move-section" value={section.id} onChange={(e) => moveBlockToSection(section.id, block.id, e.target.value)}>
                                  {form.sections.map((s, si) => <option key={s.id} value={s.id}>Раздел {si + 1}{s.title.trim() ? ` · ${s.title.trim()}` : ""}</option>)}
                                </select>
                              </div>
                            ) : null}

                            {block.type === "callout" || block.type === "example" || block.type === "code" ? (
                              <div className="tf-theory-ed-field">
                                <label className="tf-theory-ed-label" htmlFor={`${fbase}-title`}>Заголовок блока (необязательно)</label>
                                <input id={`${fbase}-title`} className="tf-input" data-testid="theory-block-title" value={block.title} maxLength={200} placeholder={block.type === "callout" ? "Например, Важно запомнить" : block.type === "example" ? "Например, Разбор примера" : "Например, Пример запроса"} onChange={(e) => updateBlock(section.id, block.id, { title: e.target.value })} />
                              </div>
                            ) : null}

                            {block.type === "heading" ? (
                              <div className="tf-theory-ed-field">
                                <label className="tf-theory-ed-label" htmlFor={`${fbase}-text`}>Текст заголовка</label>
                                <input id={`${fbase}-text`} className="tf-input" data-testid="theory-block-text" value={block.text} maxLength={300} placeholder="Короткий подзаголовок внутри раздела" onChange={(e) => updateBlock(section.id, block.id, { text: e.target.value })} />
                              </div>
                            ) : block.type === "text" ? (
                              <div className="tf-theory-ed-field">
                                <label className="tf-theory-ed-label" htmlFor={`${fbase}-text`}>Текст</label>
                                <textarea id={`${fbase}-text`} className="tf-input" data-testid="theory-block-text" rows={4} maxLength={20000} value={block.text} placeholder="Основной текст теории. Абзацы и переносы строк сохраняются." onChange={(e) => updateBlock(section.id, block.id, { text: e.target.value })} />
                              </div>
                            ) : block.type === "callout" ? (
                              <div className="tf-theory-ed-field">
                                <label className="tf-theory-ed-label" htmlFor={`${fbase}-text`}>Текст заметки</label>
                                <textarea id={`${fbase}-text`} className="tf-input" data-testid="theory-block-text" rows={3} maxLength={5000} value={block.text} placeholder="Короткое важное замечание или правило" onChange={(e) => updateBlock(section.id, block.id, { text: e.target.value })} />
                              </div>
                            ) : block.type === "example" ? (
                              <div className="tf-theory-ed-field">
                                <label className="tf-theory-ed-label" htmlFor={`${fbase}-text`}>Текст примера</label>
                                <textarea id={`${fbase}-text`} className="tf-input" data-testid="theory-block-text" rows={4} maxLength={20000} value={block.text} placeholder="Пример решения или рассуждения" onChange={(e) => updateBlock(section.id, block.id, { text: e.target.value })} />
                              </div>
                            ) : (
                              <div className="tf-theory-ed-code">
                                <div className="tf-theory-ed-field">
                                  <label className="tf-theory-ed-label" htmlFor={`${fbase}-language`}>Язык</label>
                                  <input id={`${fbase}-language`} className="tf-input" data-testid="theory-block-language" list={`${uid}-langs`} value={block.language} maxLength={40} placeholder="ts" spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(e) => updateBlock(section.id, block.id, { language: e.target.value })} />
                                </div>
                                <div className="tf-theory-ed-field">
                                  <label className="tf-theory-ed-label" htmlFor={`${fbase}-code`}>Код</label>
                                  <textarea id={`${fbase}-code`} className="tf-input tf-theory-ed-textarea-code" data-testid="theory-block-code" rows={6} maxLength={20000} value={block.code} placeholder="Вставьте фрагмент кода — отступы сохранятся" spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(e) => updateBlock(section.id, block.id, { code: e.target.value })} />
                                </div>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                    {section.blocks.length === 0 ? <p className="tf-theory-ed-help">В разделе нет блоков — добавьте хотя бы один.</p> : null}
                    <div className="tf-theory-ed-add">
                      <div className="tf-theory-ed-field">
                        <label className="tf-theory-ed-label" htmlFor={`${uid}-add-${section.id}`}>Новый блок в раздел {sIndex + 1}</label>
                        <select id={`${uid}-add-${section.id}`} className="tf-input" data-testid="theory-add-block-type" value={addTypes[section.id] ?? "text"} onChange={(e) => setAddTypes((m) => ({ ...m, [section.id]: e.target.value as CloudTheoryBlockType }))}>
                          {BLOCK_TYPES.map((t) => <option key={t} value={t}>{BLOCK_TYPE_LABEL[t]}</option>)}
                        </select>
                      </div>
                      <Button variant="secondary" size="sm" disabled={totalBlocks >= 100} data-testid="theory-add-block" onClick={() => addBlock(section.id, addTypes[section.id] ?? "text")}>Добавить блок</Button>
                    </div>
                  </fieldset>
                ))}
              </div>
              <datalist id={`${uid}-langs`}>
                {["text", "ts", "tsx", "js", "jsx", "python", "html", "css", "sql", "bash", "json"].map((lang) => <option key={lang} value={lang} />)}
              </datalist>
            </section>

            <section className="tf-theory-ed-section" aria-label="Вопросы мини-теста">
              <div className="tf-theory-ed-sectionbar">
                <h3 className="tf-theory-ed-heading">Мини-тест · вопросов: {form.questions.length} из 5</h3>
                <div className="tf-theory-ed-bankactions">
                  <Button
                    ref={bankAddRef}
                    size="sm"
                    variant="secondary"
                    disabled={bankLimitReached}
                    aria-expanded={bankPickerOpen}
                    data-testid="theory-add-from-bank"
                    onClick={() => setBankPickerOpen((v) => !v)}
                  >
                    {bankPickerOpen ? "Скрыть банк" : "Добавить из банка"}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={form.questions.length >= 5} data-testid="theory-add-question" onClick={addQuestion}>Добавить вопрос</Button>
                </div>
              </div>
              {bankLimitReached ? (
                <p className="tf-theory-ed-help" data-testid="theory-bank-limit-note" role="status">В тесте уже 5 вопросов — добавление из банка недоступно. Удалите один вопрос, чтобы добавить новый.</p>
              ) : null}
              {bankPickerOpen && !bankLimitReached ? (
                <QuestionBankPicker full={bankLimitReached} onPick={addFromBank} onClose={closeBankPicker} />
              ) : null}
              <p className="tf-theory-ed-help">В каждом вопросе от 2 до 6 вариантов и ровно один правильный. Правильный ответ и пояснение ученик увидит только после того, как сервер проверит его ответ. Вопросы из личного банка при сохранении становятся независимой копией в этом материале.</p>
              <div className="tf-theory-ed-questions" ref={questionsRef}>
                {form.questions.map((question, qIndex) => (
                  <fieldset key={question.key} className="tf-theory-ed-questioncard" data-testid={`theory-question-${qIndex}`}>
                    <legend className="tf-theory-ed-legend">Вопрос {qIndex + 1}</legend>
                    {question.bank ? (
                      <>
                        <div className="tf-theory-ed-questioncard__top">
                          <p className="tf-theory-ed-help">Из личного банка · ревизия {question.bank.revision} · при сохранении появится независимая копия</p>
                          <Button size="sm" variant="danger" disabled={form.questions.length <= 1} aria-label={`Удалить вопрос ${qIndex + 1}`} data-testid="theory-remove-question" onClick={() => removeQuestion(question.key)}>Удалить вопрос</Button>
                        </div>
                        <div className="tf-theory-ed-bankpreview" data-testid="theory-bank-preview" data-bank-id={question.bank.bankQuestionId} data-bank-revision={question.bank.revision} data-question-index={qIndex}>
                          <p className="tf-theory-ed-bankpreview__badge">Копия из банка при сохранении</p>
                          <p className="tf-theory-ed-bankpreview__warn">При сохранении материала будет создана независимая копия вопроса. Дальнейшие правки вопроса в банке этот тест не изменят. Чтобы отредактировать текст или варианты здесь, сделайте ручную копию.</p>
                          <p className="tf-theory-ed-bankpreview__label">Текст вопроса</p>
                          <p className="tf-theory-ed-bankpreview__prompt" data-testid="theory-bank-preview-prompt">{question.prompt}</p>
                          <p className="tf-theory-ed-bankpreview__label">Варианты ответа</p>
                          <ol className="tf-theory-ed-bankpreview__options">
                            {question.options.map((option, oIndex) => (
                              <li key={option.key} className={option.correct ? "is-correct" : undefined} data-testid={`theory-bank-preview-option-${oIndex}`}>
                                <span className="tf-theory-ed-bankpreview__optiontext">{option.text}</span>
                                {option.correct ? <span className="tf-theory-ed-bankpreview__correct"><Icon name="check" size={14} aria-hidden="true" /> Правильный</span> : null}
                              </li>
                            ))}
                          </ol>
                          {question.explanation ? (
                            <>
                              <p className="tf-theory-ed-bankpreview__label">Пояснение</p>
                              <p className="tf-theory-ed-bankpreview__explain" data-testid="theory-bank-preview-explanation">{question.explanation}</p>
                            </>
                          ) : null}
                          <div className="tf-theory-ed-bankpreview__actions">
                            <Button size="sm" variant="secondary" data-testid="theory-bank-make-manual" onClick={() => makeManualCopy(question.key)}>Сделать ручной копией для редактирования</Button>
                          </div>
                        </div>
                      </>
                    ) : (
                    <>
                    <div className="tf-theory-ed-questioncard__top">
                      <p className="tf-theory-ed-help">Вариантов: {question.options.length} из 6 · правильный: {question.options.find((o) => o.correct) ? "выбран" : "не выбран"}</p>
                      <Button size="sm" variant="danger" disabled={form.questions.length <= 1} aria-label={`Удалить вопрос ${qIndex + 1}`} data-testid="theory-remove-question" onClick={() => removeQuestion(question.key)}>Удалить вопрос</Button>
                    </div>
                    <div className="tf-theory-ed-field">
                      <label className="tf-theory-ed-label" htmlFor={`${uid}-q-prompt-${question.key}`}>Текст вопроса</label>
                      <textarea id={`${uid}-q-prompt-${question.key}`} className="tf-input" data-testid="theory-question-prompt" rows={2} maxLength={2000} value={question.prompt} placeholder="Сформулируйте вопрос" onChange={(e) => updateQuestion(question.key, { prompt: e.target.value })} />
                    </div>
                    <fieldset className="tf-theory-ed-options">
                      <legend className="tf-theory-ed-label">Варианты ответа и один правильный</legend>
                      <ol>
                        {question.options.map((option, oIndex) => (
                          <li key={option.key} className={`tf-theory-ed-option${option.correct ? " is-correct" : ""}`} data-testid={`theory-option-${qIndex}-${oIndex}`}>
                            <label className="tf-theory-ed-option__radio">
                              <input type="radio" data-testid="theory-option-correct" name={`${uid}-correct-${question.key}`} checked={option.correct} onChange={() => setCorrectOption(question.key, option.key)} />
                              <span>Правильный</span>
                            </label>
                            <input type="text" className="tf-input tf-theory-ed-option__input" data-testid="theory-option-text" value={option.text} maxLength={1000} placeholder={`Вариант ${String.fromCharCode(1040 + oIndex)}`} aria-label={`Текст варианта ${oIndex + 1} вопроса ${qIndex + 1}`} onChange={(e) => updateOption(question.key, option.key, e.target.value)} />
                            <Button size="sm" variant="ghost" disabled={question.options.length <= 2} aria-label={`Удалить вариант ${oIndex + 1} вопроса ${qIndex + 1}`} data-testid="theory-option-remove" onClick={() => removeOption(question.key, option.key)}>Удалить</Button>
                          </li>
                        ))}
                      </ol>
                      <Button size="sm" variant="ghost" disabled={question.options.length >= 6} data-testid="theory-option-add" onClick={() => addOption(question.key)}>+ Добавить вариант</Button>
                    </fieldset>
                    <div className="tf-theory-ed-field">
                      <label className="tf-theory-ed-label" htmlFor={`${uid}-q-explain-${question.key}`}>Пояснение к ответу (необязательно)</label>
                      <textarea id={`${uid}-q-explain-${question.key}`} className="tf-input" data-testid="theory-question-explanation" rows={2} maxLength={5000} value={question.explanation} placeholder="Показывается ученику после проверки ответа" onChange={(e) => updateQuestion(question.key, { explanation: e.target.value })} />
                    </div>
                    </>
                    )}
                  </fieldset>
                ))}
              </div>
            </section>
          </div>
          <footer className="tf-dialog__footer tf-theory-footer">
            <p className="tf-dialog__note">
              {material ? `Сохранённая ревизия: ${material.revision}.` : "Материал ещё не сохранялся."} Сохранение заменяет материал целиком; при одновременном редактировании сервер сообщит о конфликте версий.
            </p>
            <div className="tf-dialog__actions">
              <Button variant="ghost" disabled={saving} onClick={close} data-testid="theory-cancel">Отмена</Button>
              <Button type="submit" variant="primary" loading={saving} disabled={saving} data-testid="theory-save">{saving ? "Сохраняем…" : material ? "Сохранить изменения" : "Сохранить материал"}</Button>
            </div>
          </footer>
        </form>
      ) : (
        <div className="tf-dialog__body tf-theory-body" id={`${uid}-panel-history`} role="tabpanel" aria-labelledby={`${uid}-tab-history`}>
          <div className="tf-theory-history-toolbar">
            <div className="tf-theory-ed-field">
              <label className="tf-theory-ed-label" htmlFor={`${uid}-hist-student`}>Ученик</label>
              <select
                id={`${uid}-hist-student`}
                className="tf-input"
                data-testid="theory-history-student"
                value={studentFilter}
                onChange={(e) => { const value = e.target.value; setStudentFilter(value); void fetchAttempts(value); }}
              >
                <option value="">Все ученики</option>
                {studentOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                {studentFilter && !studentOptions.some((s) => s.id === studentFilter) ? <option value={studentFilter}>{attempts[0]?.studentName ?? "Выбранный ученик"}</option> : null}
              </select>
            </div>
            <Button size="sm" variant="secondary" loading={historyLoading} disabled={historyLoading} data-testid="theory-history-refresh" onClick={() => void fetchAttempts(studentFilter)}>Обновить историю</Button>
          </div>
          {historyError ? <Alert tone="danger" title="История не загружена">{historyError}</Alert> : null}
          {historyLoading && attempts.length === 0 ? (
            <div className="tf-dialog__loading" role="status" aria-live="polite">
              <Spinner />
              <div><p className="tf-dialog__loading-title">Загружаем попытки учеников…</p></div>
            </div>
          ) : null}
          {!historyLoading && !historyError && attempts.length === 0 ? (
            <p className="tf-theory__muted">{studentFilter ? "У выбранного ученика попыток пока нет." : material ? "Ученики ещё не проходили мини-тест по этому материалу. Первая попытка появится здесь." : "Материал ещё не сохранён. История попыток появится после публикации."}</p>
          ) : null}
          {attempts.length > 0 ? (
            <ol className="tf-theory-attempts" data-testid="theory-teacher-attempts">
              {attempts.map((a) => (
                <li key={a.id}>
                  <details className="tf-theory-attempt">
                    <summary className="tf-theory-attempt__summary">
                      <strong className="tf-theory-attempt__student">{a.studentName || "Ученик"}</strong>
                      <span className="tf-theory-attempt__num">Попытка №{a.attemptNumber}</span>
                      <span className={`tf-theory-attempt__badge is-${a.status}`}>{QUESTION_STATUS_LABEL[a.status]}</span>
                      <span className="tf-theory-attempt__score">{a.status === "in_progress" ? `отвечено ${a.answers.length} из ${a.maxScore}` : `${a.score} из ${a.maxScore} · ${a.scorePercent ?? 0}%`}</span>
                      <span className="tf-theory-attempt__date">{fmtTheoryTime(a.completedAt ?? a.startedAt)}</span>
                      {a.rewardGranted ? <span className="tf-theory-attempt__reward">Награда: +{a.rewardCoins} монет, +{a.rewardXp} XP</span> : null}
                    </summary>
                    <div className="tf-theory-attempt__body">
                      <p className="tf-theory-attempt__meta">
                        Начата: {fmtTheoryTime(a.startedAt)}{a.completedAt ? ` · Завершена: ${fmtTheoryTime(a.completedAt)}` : ""} · Порог: {a.thresholdPercent}% ({a.passScore} из {a.maxScore})
                        {" · "}Награда: {a.rewardGranted ? `начислена (+${a.rewardCoins} монет, +${a.rewardXp} XP)` : a.status === "in_progress" ? "ещё не начислялась — попытка идёт" : "не начислена"}
                      </p>
                      {a.answers.length > 0 ? (
                        <ol className="tf-theory-history-answers">
                          {a.answers.map((x) => (
                            <li key={x.questionId} className={x.correct ? "is-correct" : "is-wrong"}>
                              <p className="tf-theory-history-answers__prompt">{x.questionPosition}. {x.prompt}</p>
                              <p><span className="tf-theory-history-answers__verdict">{x.correct ? "Верно" : "Неверно"}</span> · Выбрано: {x.selectedOptionText} · Правильный ответ: {x.correctOptionText}</p>
                              {x.explanation ? <p className="tf-theory-history-answers__explain">Пояснение: {x.explanation}</p> : null}
                              <p className="tf-theory-history-answers__time">{fmtTheoryTime(x.answeredAt)}</p>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="tf-theory__muted">Ответов в этой попытке пока нет.</p>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
