import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Icon, Spinner } from "../../../shared/design";
import {
  ApiError,
  cloudApi,
  cloudErrorMessage,
  type BankQuestion,
  type BankQuestionInput,
} from "../api/client";
import { CloudGate } from "./CloudWorkspace";
import { ShowMoreButton, useVisibleItems } from "./ShowMore";
import "./cloudQuestionBank.css";

const SEARCH_DEBOUNCE_MS = 350;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;
const MAX_PROMPT = 2000;
const MAX_EXPLANATION = 5000;
const MAX_OPTION_TEXT = 1000;

let optionSeq = 0;
function optionKey(): string {
  optionSeq += 1;
  return `bo-${Date.now().toString(36)}-${optionSeq.toString(36)}`;
}

interface BankFormOption {
  key: string;
  text: string;
  correct: boolean;
}
interface BankForm {
  prompt: string;
  explanation: string;
  options: BankFormOption[];
}
interface EditingRef {
  id: string;
  revision: number;
}

function emptyOption(): BankFormOption {
  return { key: optionKey(), text: "", correct: false };
}
function blankForm(): BankForm {
  return { prompt: "", explanation: "", options: [emptyOption(), emptyOption()] };
}
function formFromQuestion(q: BankQuestion): BankForm {
  return {
    prompt: q.prompt,
    explanation: q.explanation,
    options: q.options.map((o) => ({ key: optionKey(), text: o.text, correct: o.isCorrect })),
  };
}

/** Клиентская проверка повторяет ограничения контракта банка; окончательную проверку делает сервер. */
function validateBankForm(form: BankForm): { errors: string[]; input?: BankQuestionInput } {
  const errors: string[] = [];
  const prompt = form.prompt.replace(/\r\n?/g, "\n").trim();
  const explanation = form.explanation.replace(/\r\n?/g, "\n").trim();
  if (!prompt) errors.push("Введите текст вопроса.");
  else if (prompt.length > MAX_PROMPT) errors.push(`Текст вопроса — не более ${MAX_PROMPT.toLocaleString("ru-RU")} символов.`);
  if (explanation.length > MAX_EXPLANATION) errors.push(`Пояснение — не более ${MAX_EXPLANATION.toLocaleString("ru-RU")} символов.`);
  if (form.options.length < MIN_OPTIONS || form.options.length > MAX_OPTIONS) errors.push("Нужно от 2 до 6 вариантов ответа.");
  const correctCount = form.options.filter((o) => o.correct).length;
  if (correctCount !== 1) errors.push(`Отметьте ровно один правильный вариант (сейчас отмечено: ${correctCount}).`);
  const options = form.options.map((option, oi) => {
    const text = option.text.replace(/\r\n?/g, "\n").trim();
    if (!text) errors.push(`Вариант ${oi + 1}: введите текст варианта.`);
    else if (text.length > MAX_OPTION_TEXT) errors.push(`Вариант ${oi + 1}: текст варианта — не более ${MAX_OPTION_TEXT.toLocaleString("ru-RU")} символов.`);
    return { text, isCorrect: option.correct };
  });
  if (errors.length > 0) return { errors };
  return { errors, input: { prompt, explanation, options } };
}

function QuestionBankWorkspace() {
  // ── Список и поиск (серверный query, debounce + кнопка «Найти») ───────────────────────────
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<BankQuestion[]>([]);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [listReloadToken, setListReloadToken] = useState(0);

  // ── Форма создания/редактирования ────────────────────────────────────────────────────────
  const [form, setForm] = useState<BankForm>(() => blankForm());
  const [editing, setEditing] = useState<EditingRef | null>(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);

  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const savingRef = useRef(false);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadList = useCallback(async (q: string) => {
    const seq = ++seqRef.current;
    setListLoading(true);
    setListError(null);
    try {
      const r = await cloudApi.listBankQuestions(q || undefined);
      if (!mountedRef.current || seq !== seqRef.current) return;
      setItems(r.items);
      setTotal(r.total);
    } catch (e) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setListError(cloudErrorMessage(e, "Не удалось загрузить личный банк вопросов. Попробуйте ещё раз."));
    } finally {
      if (mountedRef.current && seq === seqRef.current) setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList(query);
  }, [loadList, query, listReloadToken]);

  useEffect(() => {
    if (queryInput.trim() === query) return undefined;
    const timer = window.setTimeout(() => setQuery(queryInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [queryInput, query]);

  useEffect(() => {
    if (errors.length > 0) errorSummaryRef.current?.focus();
  }, [errors]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const next = queryInput.trim();
    if (next === query) setListReloadToken((n) => n + 1);
    else setQuery(next);
  };
  const clearSearch = () => {
    setQueryInput("");
    if (query === "") setListReloadToken((n) => n + 1);
    else setQuery("");
  };

  // ── Действия формы ───────────────────────────────────────────────────────────────────────
  const editForm = (updater: (f: BankForm) => BankForm) => {
    setForm((f) => updater(f));
    setNotice(null);
  };
  const setOptionText = (key: string, text: string) => {
    editForm((f) => ({ ...f, options: f.options.map((o) => (o.key === key ? { ...o, text } : o)) }));
  };
  const setCorrect = (key: string) => {
    editForm((f) => ({ ...f, options: f.options.map((o) => ({ ...o, correct: o.key === key })) }));
  };
  const addOption = () => {
    editForm((f) => (f.options.length >= MAX_OPTIONS ? f : { ...f, options: [...f.options, emptyOption()] }));
  };
  const removeOption = (key: string) => {
    editForm((f) => (f.options.length <= MIN_OPTIONS ? f : { ...f, options: f.options.filter((o) => o.key !== key) }));
  };

  const resetToNew = () => {
    setEditing(null);
    setForm(blankForm());
    setErrors([]);
    setSaveError(null);
    setConflict(false);
    setNotFound(false);
    setNotice(null);
  };

  const startEdit = (q: BankQuestion) => {
    setEditing({ id: q.id, revision: q.revision });
    setForm(formFromQuestion(q));
    setErrors([]);
    setSaveError(null);
    setConflict(false);
    setNotFound(false);
    setNotice(null);
    window.requestAnimationFrame(() => promptRef.current?.focus());
  };

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (savingRef.current) return;
    setSaveError(null);
    setConflict(false);
    setNotFound(false);
    setNotice(null);
    const built = validateBankForm(form);
    if (!built.input) {
      setErrors(built.errors);
      return;
    }
    setErrors([]);
    savingRef.current = true;
    setSaving(true);
    try {
      const r = editing
        ? await cloudApi.updateBankQuestion(editing.id, { ...built.input, expectedRevision: editing.revision })
        : await cloudApi.createBankQuestion(built.input);
      if (!mountedRef.current) return;
      setEditing({ id: r.question.id, revision: r.question.revision });
      setForm(formFromQuestion(r.question));
      setNotice(`Вопрос сохранён в личном банке · ревизия ${r.question.revision}.`);
      // Показываем весь банк: сохранённый вопрос может не подходить под прежний поисковый запрос.
      setQueryInput("");
      if (query === "") setListReloadToken((n) => n + 1);
      else setQuery("");
    } catch (e) {
      if (!mountedRef.current) return;
      if (e instanceof ApiError && e.code === "VERSION_CONFLICT") {
        setConflict(true);
        setSaveError(e.message || "Вопрос уже изменён в другом окне. Загрузите актуальную версию и повторите сохранение.");
      } else if (e instanceof ApiError && e.code === "BANK_QUESTION_NOT_FOUND") {
        setNotFound(true);
        setSaveError(cloudErrorMessage(e, "Вопрос не найден в вашем личном банке."));
      } else if (e instanceof ApiError && e.code === "VALIDATION_ERROR") {
        setSaveError(`Сервер не принял вопрос. Проверьте поля и текст ошибки сервера: ${e.message}`);
      } else {
        setSaveError(cloudErrorMessage(e, "Не удалось сохранить вопрос. Попробуйте ещё раз."));
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  /** Конфликт версий: загрузить актуальную версию с сервера (несохранённые правки формы заменяются). */
  const reloadCurrent = async () => {
    if (!editing || reloading) return;
    setReloading(true);
    try {
      const r = await cloudApi.getBankQuestion(editing.id);
      if (!mountedRef.current) return;
      setEditing({ id: r.question.id, revision: r.question.revision });
      setForm(formFromQuestion(r.question));
      setConflict(false);
      setNotFound(false);
      setSaveError(null);
      setErrors([]);
      setNotice(`Загружена актуальная версия вопроса · ревизия ${r.question.revision}. Проверьте поля и сохраните снова.`);
      setListReloadToken((n) => n + 1);
    } catch (e) {
      if (!mountedRef.current) return;
      setConflict(false);
      if (e instanceof ApiError && (e.code === "BANK_QUESTION_NOT_FOUND" || e.code === "NOT_FOUND")) setNotFound(true);
      setSaveError(cloudErrorMessage(e, "Не удалось загрузить актуальную версию вопроса."));
    } finally {
      if (mountedRef.current) setReloading(false);
    }
  };

  const refreshAfterMissing = () => {
    resetToNew();
    setQueryInput("");
    if (query === "") setListReloadToken((n) => n + 1);
    else setQuery("");
  };

  const correctIndex = form.options.findIndex((o) => o.correct);
  const page = useVisibleItems(items, 20);
  const statusText = listLoading
    ? "Загружаем банк вопросов…"
    : listError
      ? "Банк вопросов не загружен."
      : query
        ? `Найдено по запросу «${query}»: ${total}`
        : `Сохранённых вопросов: ${total}`;

  return (
    <div className="tf-bank tf-courses" data-testid="bank-page">
      <div className="tf-page-head tf-bank-head">
        <div>
          <p className="tf-page-eyebrow">Личный банк преподавателя</p>
          <h1 className="tf-page-title">Банк вопросов</h1>
          <p className="tf-page-lead">
            Сохраняйте вопросы с вариантами и пояснением, чтобы затем добавлять их в мини-тесты своих материалов.
            Банк видите только вы: у каждого преподавателя он свой.
          </p>
        </div>
      </div>

      <div className="tf-bank-layout">
        <section className="tf-card tf-bank-listcard" aria-labelledby="bank-list-title">
          <div className="tf-bank-cardhead">
            <div>
              <h2 id="bank-list-title" className="tf-section-title">Сохранённые вопросы</h2>
              <p className="tf-bank-hint">Поиск идёт по тексту вопроса, вариантам ответа и пояснению.</p>
            </div>
          </div>
          <form className="tf-bank-search" role="search" onSubmit={submitSearch}>
            <label className="tf-bank-label" htmlFor="bank-search">Поиск по банку</label>
            <div className="tf-bank-searchrow">
              <input
                id="bank-search"
                type="search"
                className="tf-input tf-bank-search__input"
                data-testid="bank-search-input"
                placeholder="Слово из вопроса, варианта или объяснения"
                value={queryInput}
                maxLength={200}
                onChange={(e) => setQueryInput(e.target.value)}
              />
              <Button type="submit" variant="secondary" size="sm" data-testid="bank-search-submit">Найти</Button>
              {queryInput.trim() || query ? (
                <Button type="button" variant="ghost" size="sm" data-testid="bank-search-clear" onClick={clearSearch}>Сбросить</Button>
              ) : null}
            </div>
          </form>
          <p className="tf-bank-status" role="status" aria-live="polite" data-testid="bank-status">{statusText}</p>

          {listError ? (
            <Alert tone="danger" title="Банк вопросов не загружен">
              <p>{listError}</p>
              <Button type="button" variant="secondary" size="sm" data-testid="bank-list-retry" onClick={() => setListReloadToken((n) => n + 1)}>Повторить</Button>
            </Alert>
          ) : null}

          {listLoading && items.length === 0 ? (
            <div className="tf-bank-state" role="status" aria-live="polite" data-testid="bank-loading">
              <Spinner /><span>Загружаем сохранённые вопросы…</span>
            </div>
          ) : null}

          {!listError && !(listLoading && items.length === 0) && items.length === 0 ? (
            <div className="tf-bank-empty" data-testid="bank-empty">
              {query ? (
                <>
                  <p className="tf-bank-empty__title">Ничего не найдено по запросу «{query}».</p>
                  <p className="tf-bank-hint">Проверьте написание или попробуйте более короткое слово. Поиск ищет подстроку без учёта регистра.</p>
                  <Button type="button" variant="secondary" size="sm" onClick={clearSearch}>Сбросить поиск</Button>
                </>
              ) : (
                <>
                  <p className="tf-bank-empty__title">В личном банке пока нет вопросов.</p>
                  <p className="tf-bank-hint">Создайте первый вопрос в форме справа — он появится здесь, и его можно будет добавить в мини-тест материала.</p>
                </>
              )}
            </div>
          ) : null}

          {items.length > 0 ? (
            <>
              <ol className="tf-bank-list" data-testid="bank-list">
                {page.visibleItems.map((q) => {
                const active = editing?.id === q.id;
                return (
                  <li
                    key={q.id}
                    className={`tf-bank-item${active ? " is-editing" : ""}`}
                    data-testid="bank-card"
                    data-bank-id={q.id}
                    data-revision={q.revision}
                    aria-current={active ? "true" : undefined}
                  >
                    <div className="tf-bank-item__head">
                      <h3 className="tf-bank-item__prompt" data-testid="bank-card-prompt">{q.prompt}</h3>
                      <span className="tf-bank-rev" data-testid="bank-card-revision">Ревизия {q.revision}</span>
                    </div>
                    <ol className="tf-bank-options" aria-label="Варианты ответа">
                      {q.options.map((o) => (
                        <li key={o.id} className={o.isCorrect ? "is-correct" : undefined} data-testid="bank-card-option" data-correct={o.isCorrect ? "true" : "false"}>
                          <span className="tf-bank-option__text">{o.text}</span>
                          {o.isCorrect ? (
                            <span className="tf-bank-correct"><Icon name="check" size={14} /> Правильный</span>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                    {q.explanation ? (
                      <p className="tf-bank-explain" data-testid="bank-card-explanation"><strong>Пояснение:</strong> {q.explanation}</p>
                    ) : null}
                    <div className="tf-bank-item__actions">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        data-testid="bank-edit"
                        aria-pressed={active}
                        onClick={() => startEdit(q)}
                      >Редактировать</Button>
                      {active ? <span className="tf-bank-item__editing">Открыт в форме справа</span> : null}
                    </div>
                  </li>
                );
                })}
              </ol>
              <ShowMoreButton remaining={page.remaining} pageSize={20} onClick={page.showMore} />
            </>
          ) : null}
        </section>

        <section className="tf-card tf-bank-formcard" aria-labelledby="bank-form-title">
          <div className="tf-bank-cardhead">
            <h2 id="bank-form-title" className="tf-section-title" data-testid="bank-form-title">
              {editing ? "Редактирование вопроса" : "Новый вопрос"}
            </h2>
            <span className={`tf-bank-rev${editing ? "" : " is-new"}`} data-testid="bank-form-revision">
              {editing ? `Ревизия: ${editing.revision}` : "Ревизия: ещё не сохранён"}
            </span>
          </div>
          <p className="tf-bank-hint">
            {editing
              ? "Изменения сохраняются в банке с новой ревизией. Уже скопированные в тесты вопросы не изменятся — чтобы получить новую версию, добавьте вопрос из банка в тест повторно."
              : "Заполните текст вопроса, от 2 до 6 вариантов и отметьте ровно один правильный. Пояснение необязательно."}
          </p>

          <form className="tf-bank-form" onSubmit={(e) => void save(e)} noValidate>
            {notice ? (
              <div data-testid="bank-notice" role="status" aria-live="polite">
                <Alert tone="success" title="Сохранено">{notice}</Alert>
              </div>
            ) : null}
            {conflict ? (
              <div className="tf-bank-conflict" data-testid="bank-conflict">
                <Alert tone="warning" title="Конфликт версий">
                  {saveError} Загрузите актуальную версию с сервера — несохранённые правки формы будут заменены.
                </Alert>
                <Button type="button" variant="secondary" size="sm" loading={reloading} disabled={reloading || saving} onClick={() => void reloadCurrent()} data-testid="bank-conflict-reload">Загрузить актуальную версию</Button>
              </div>
            ) : notFound ? (
              <div className="tf-bank-conflict" data-testid="bank-not-found">
                <Alert tone="danger" title="Вопрос не найден">{saveError}</Alert>
                <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={refreshAfterMissing} data-testid="bank-not-found-refresh">Обновить список и начать новый вопрос</Button>
              </div>
            ) : saveError ? (
              <div data-testid="bank-save-error">
                <Alert tone="danger" title="Вопрос не сохранён">{saveError}</Alert>
              </div>
            ) : null}
            {errors.length > 0 ? (
              <div ref={errorSummaryRef} tabIndex={-1} className="tf-bank-errors" role="alert" data-testid="bank-validation-errors">
                <p className="tf-bank-errors__title">Вопрос не сохранён — исправьте:</p>
                <ul>{errors.map((message) => <li key={message}>{message}</li>)}</ul>
              </div>
            ) : null}

            <div className="tf-bank-field">
              <label className="tf-bank-label" htmlFor="bank-prompt">Текст вопроса</label>
              <textarea
                ref={promptRef}
                id="bank-prompt"
                className="tf-input tf-bank-textarea"
                data-testid="bank-prompt"
                rows={3}
                maxLength={MAX_PROMPT}
                placeholder="Например: Что произойдёт при выполнении этого кода?"
                value={form.prompt}
                aria-invalid={errors.length > 0 && !form.prompt.trim() ? true : undefined}
                onChange={(e) => editForm((f) => ({ ...f, prompt: e.target.value }))}
              />
            </div>

            <fieldset className="tf-bank-fieldset">
              <legend className="tf-bank-label">Варианты ответа и один правильный</legend>
              <ol className="tf-bank-formoptions">
                {form.options.map((option, index) => (
                  <li key={option.key} className={`tf-bank-formoption${option.correct ? " is-correct" : ""}`} data-testid={`bank-option-${index}`}>
                    <label className="tf-bank-radio">
                      <input
                        type="radio"
                        name="bank-correct-option"
                        data-testid="bank-option-correct"
                        checked={option.correct}
                        onChange={() => setCorrect(option.key)}
                      />
                      <span>Правильный</span>
                    </label>
                    <input
                      type="text"
                      className="tf-input tf-bank-optioninput"
                      data-testid="bank-option-text"
                      value={option.text}
                      maxLength={MAX_OPTION_TEXT}
                      placeholder={`Вариант ${String.fromCharCode(1040 + index)}`}
                      aria-label={`Текст варианта ${index + 1}`}
                      onChange={(e) => setOptionText(option.key, e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={form.options.length <= MIN_OPTIONS}
                      aria-label={`Удалить вариант ${index + 1}`}
                      data-testid="bank-option-remove"
                      onClick={() => removeOption(option.key)}
                    >Удалить</Button>
                  </li>
                ))}
              </ol>
              <div className="tf-bank-formoptions__foot">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={form.options.length >= MAX_OPTIONS}
                  data-testid="bank-option-add"
                  onClick={addOption}
                >+ Добавить вариант</Button>
                <span className="tf-bank-hint" data-testid="bank-options-count">
                  Вариантов: {form.options.length} из {MAX_OPTIONS} · правильный: {correctIndex >= 0 ? `вариант ${correctIndex + 1}` : "не выбран"}
                </span>
              </div>
            </fieldset>

            <div className="tf-bank-field">
              <label className="tf-bank-label" htmlFor="bank-explanation">Пояснение к ответу (необязательно)</label>
              <textarea
                id="bank-explanation"
                className="tf-input tf-bank-textarea"
                data-testid="bank-explanation"
                rows={3}
                maxLength={MAX_EXPLANATION}
                placeholder="Показывается ученику после проверки ответа и используется в поиске по банку"
                value={form.explanation}
                onChange={(e) => editForm((f) => ({ ...f, explanation: e.target.value }))}
              />
            </div>

            <div className="tf-bank-formfoot">
              <p className="tf-bank-formfoot__note">
                {editing
                  ? "Сохранение обновит вопрос в банке. При одновременном редактировании сервер сообщит о конфликте версий."
                  : "Новый вопрос получит ревизию 1."}
              </p>
              <div className="tf-bank-formfoot__actions">
                <Button type="button" variant="ghost" disabled={saving} data-testid="bank-reset" onClick={resetToNew}>Новый вопрос</Button>
                <Button type="submit" variant="primary" loading={saving} disabled={saving} data-testid="bank-save">
                  {saving ? "Сохраняем…" : editing ? "Сохранить изменения" : "Сохранить вопрос"}
                </Button>
              </div>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}

/** Страница `/app/teacher/question-bank`: личный банк вопросов преподавателя. */
export function CloudQuestionBankTeacherPage() {
  return (
    <CloudGate role="teacher">
      <QuestionBankWorkspace />
    </CloudGate>
  );
}
