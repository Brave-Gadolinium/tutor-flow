import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Icon, IconButton, Spinner } from "../../../shared/design";
import { cloudApi, cloudErrorMessage, type BankQuestion } from "../api/client";
import "./cloudQuestionBank.css";

export interface QuestionBankPickerProps {
  /** В тесте уже 5 вопросов: добавлять больше нельзя (сервер тоже отклонит). */
  full: boolean;
  onPick: (question: BankQuestion) => void;
  onClose: () => void;
}

const SEARCH_DEBOUNCE_MS = 300;

/**
 * Выбор вопроса из ЛИЧНОГО банка преподавателя для мини-теста. Встраивается в редактор теории
 * (не отдельный модальный диалог, чтобы не конфликтовать с фокус-ловушкой родительского Dialog).
 * Показывает правильный вариант и пояснение: это кабинет преподавателя, ученик их не видит.
 */
export function QuestionBankPicker({ full, onPick, onClose }: QuestionBankPickerProps) {
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<BankQuestion[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    searchRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Debounce: ввод в поиск уходит на сервер отдельным query не чаще, чем раз в 300 мс.
  useEffect(() => {
    if (queryInput.trim() === query) return undefined;
    const timer = window.setTimeout(() => setQuery(queryInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [queryInput, query]);

  const load = useCallback(async (q: string) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const r = await cloudApi.listBankQuestions(q || undefined);
      if (!mountedRef.current || seq !== seqRef.current) return;
      setItems(r.items);
      setTotal(r.total);
    } catch (e) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setItems([]);
      setTotal(0);
      setError(cloudErrorMessage(e, "Не удалось загрузить личный банк вопросов. Попробуйте ещё раз."));
    } finally {
      if (mountedRef.current && seq === seqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(query);
  }, [load, query, reloadToken]);

  // Пикер вложен в форму редактора теории, поэтому здесь НЕТ своей <form>: вложенные формы браузер
  // разбирает непредсказуемо (кнопка «Найти» отправляла внешнюю форму и закрывала редактор).
  // Кнопка — type="button", Enter в поле поиска обрабатывается в onKeyDown.
  const runSearch = () => {
    const next = queryInput.trim();
    if (next === query) void load(next);
    else setQuery(next);
  };

  const clearSearch = () => {
    setQueryInput("");
    setQuery("");
    if (query === "") void load("");
  };

  return (
    <section className="tf-qbpick" aria-label="Выбор вопроса из личного банка" data-testid="bank-picker">
      <div className="tf-qbpick__head">
        <div>
          <p className="tf-qbpick__eyebrow">Личный банк преподавателя</p>
          <h3 className="tf-qbpick__title">Добавить из банка</h3>
        </div>
        <IconButton label="Закрыть выбор из банка" onClick={onClose} data-testid="bank-picker-close">
          <Icon name="close" size={18} />
        </IconButton>
      </div>
      <Alert tone="info" title="При сохранении будет создана независимая копия">
        Вопрос из банка вставляется в тест как заготовка. При сохранении материала сервер запишет в тест отдельную копию
        актуальной версии вопроса; дальнейшие правки вопроса в банке этот тест не изменят. Пока черновик не сохранён,
        вопрос можно заменить ручной копией для редактирования.
      </Alert>
      <div className="tf-qbpick__search" role="search">
        <label className="tf-qbpick__label" htmlFor="bank-picker-search">Поиск по личному банку</label>
        <div className="tf-qbpick__searchrow">
          <input
            ref={searchRef}
            id="bank-picker-search"
            type="search"
            className="tf-input tf-qbpick__input"
            data-testid="bank-picker-search"
            placeholder="Слово из вопроса, варианта или объяснения"
            value={queryInput}
            maxLength={200}
            onChange={(e) => setQueryInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                runSearch();
              }
            }}
          />
          <Button type="button" size="sm" variant="secondary" data-testid="bank-picker-search-submit" onClick={runSearch}>Найти</Button>
          {queryInput.trim() || query ? (
            <Button type="button" size="sm" variant="ghost" data-testid="bank-picker-search-clear" onClick={clearSearch}>Сбросить</Button>
          ) : null}
        </div>
      </div>
      <p className="tf-qbpick__status" role="status" aria-live="polite" data-testid="bank-picker-status">
        {loading ? "Загружаем банк вопросов…" : error ? "Банк вопросов не загружен." : query ? `Найдено по запросу «${query}»: ${total}` : `Вопросов в банке: ${total}`}
      </p>
      {error ? (
        <Alert tone="danger" title="Банк вопросов не загружен">
          <p>{error}</p>
          <Button type="button" size="sm" variant="secondary" data-testid="bank-picker-retry" onClick={() => setReloadToken((n) => n + 1)}>Повторить</Button>
        </Alert>
      ) : loading && items.length === 0 ? (
        <div className="tf-qbpick__loading" role="status" aria-live="polite">
          <Spinner /><span>Загружаем вопросы…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="tf-qbpick__empty" data-testid="bank-picker-empty">
          {query ? (
            <>
              <p>По запросу «{query}» в вашем банке ничего не найдено.</p>
              <Button type="button" size="sm" variant="secondary" onClick={clearSearch}>Сбросить поиск</Button>
            </>
          ) : (
            <p>В вашем личном банке пока нет вопросов. Создайте вопрос на странице «Банк вопросов» в меню слева, затем вернитесь сюда.</p>
          )}
        </div>
      ) : (
        <ol className="tf-qbpick__list" data-testid="bank-picker-list">
          {items.map((q) => (
            <li key={q.id} className="tf-qbpick__card" data-testid="bank-picker-card" data-bank-id={q.id} data-revision={q.revision}>
              <div className="tf-qbpick__cardhead">
                <h4 className="tf-qbpick__prompt">{q.prompt}</h4>
                <span className="tf-qbpick__rev">Ревизия {q.revision}</span>
              </div>
              <ol className="tf-qbpick__options">
                {q.options.map((o) => (
                  <li key={o.id} className={o.isCorrect ? "is-correct" : undefined}>
                    <span className="tf-qbpick__optiontext">{o.text}</span>
                    {o.isCorrect ? <span className="tf-qbpick__correct">Правильный</span> : null}
                  </li>
                ))}
              </ol>
              {q.explanation ? <p className="tf-qbpick__explain"><strong>Пояснение:</strong> {q.explanation}</p> : null}
              <div className="tf-qbpick__actions">
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={full}
                  data-testid="bank-picker-add"
                  onClick={() => onPick(q)}
                >Добавить в тест</Button>
                {full ? <span className="tf-qbpick__full">В тесте уже 5 вопросов — добавление недоступно.</span> : null}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
