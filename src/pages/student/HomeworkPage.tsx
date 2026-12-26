import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import {
  getHomeworkAssignments,
  MAX_HOMEWORK_ATTACHMENT_BYTES,
  submitHomework,
} from "../../shared/services/homeworkService";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { useUiStore } from "../../app/stores/uiStore";
import { GameIcon } from "../../shared/ui/GameIcon";
import { formatLongDate, formatNumber, formatDueShort, xpViewModel } from "../../shared/lib/gameFormat";
import type { HomeworkAssignment, HomeworkAttachment, HomeworkStatus } from "../../entities/learning/model";

const SHORT_MONTHS = ["янв.", "февр.", "мар.", "апр.", "мая", "июн.", "июл.", "авг.", "сент.", "окт.", "нояб.", "дек."];

const STEPS = ["Изучи задание", "Реализуй проект", "Добавь описание", "Отправь на проверку"];

const STATUS_LABEL: Record<HomeworkStatus, string> = {
  assigned: "В работе",
  submitted: "Проверяется",
  returned: "Требуются правки",
  reviewed: "Готово",
};

function currentStep(item: HomeworkAssignment): number {
  if (item.status === "reviewed" || item.status === "submitted") return 4;
  if (item.status === "returned") return 4;
  return item.submissionText.trim() || item.submissionUrl.trim() || item.attachments?.length ? 4 : 2;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Не удалось прочитать файл."));
    };
    reader.onerror = () => reject(new Error("Не удалось прочитать файл."));
    reader.readAsDataURL(file);
  });
}

export function HomeworkPage() {
  const { selectedId: studentId, profile } = useGameStudent();
  const assignments = useLiveQuery(
    () => (studentId ? getHomeworkAssignments(studentId) : Promise.resolve([])),
    [studentId],
  );
  const summary = useLiveQuery(
    () => (studentId ? getStudentLearningSummary(studentId) : Promise.resolve(null)),
    [studentId],
  );
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const navigate = useNavigate();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [attachment, setAttachment] = useState<HomeworkAttachment | null>(null);
  const [attachmentError, setAttachmentError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showDraftHint, setShowDraftHint] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const focusRange = (el: HTMLTextAreaElement | null, start: number, end: number) => {
    window.requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(start, end);
    });
  };

  const wrapSelection = (before: string, after: string, placeholder: string) => {
    const el = textareaRef.current;
    const value = text;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || placeholder;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    setText(next);
    setShowDraftHint(true);
    const from = start + before.length;
    focusRange(el, from, from + selected.length);
  };

  const prefixLines = (prefix: string, placeholder: string) => {
    const el = textareaRef.current;
    const value = text;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || placeholder;
    const insert = selected
      .split("\n")
      .map((line, index) => `${prefix === "1. " ? `${index + 1}. ` : prefix}${line}`)
      .join("\n");
    const needsBreak = start === end && start > 0 && value[start - 1] !== "\n";
    const addition = `${needsBreak ? "\n" : ""}${insert}`;
    const next = value.slice(0, start) + addition + value.slice(end);
    setText(next);
    setShowDraftHint(true);
    const to = start + addition.length;
    focusRange(el, to, to);
  };

  const items = assignments ?? [];
  const activeItem = useMemo(() => {
    return items.find((item) => item.id === activeId) ?? items.find((item) => item.status === "assigned") ?? items[0];
  }, [items, activeId]);

  useEffect(() => {
    if (!activeItem) return;
    setText(activeItem.submissionText ?? "");
    setLink(activeItem.submissionUrl ?? "");
    setLinkOpen(Boolean(activeItem.submissionUrl));
    setAttachment(activeItem.attachments?.[0] ?? null);
    setAttachmentError("");
    setShowDraftHint(false);
  }, [activeItem?.id]);

  const stepsDone = activeItem ? currentStep(activeItem) : 1;
  const config = summary?.course?.rewardConfig;
  const xp = xpViewModel(profile?.xp ?? 0);
  const dueDate = activeItem?.dueAt ? new Date(activeItem.dueAt) : null;
  const weekday = dueDate ? dueDate.toLocaleDateString("ru-RU", { weekday: "long" }) : "";
  const dueLabel = dueDate && !Number.isNaN(dueDate.getTime())
    ? `${dueDate.getDate()} ${SHORT_MONTHS[dueDate.getMonth()]}`
    : "без срока";
  const locked = activeItem?.status === "submitted" || activeItem?.status === "reviewed";
  const canSubmit = Boolean(activeItem && (text.trim() || link.trim() || attachment) && !locked);

  const groups: Array<{ status: HomeworkStatus; title: string; icon: string }> = [
    { status: "assigned", title: "В работе", icon: "edit" },
    { status: "submitted", title: "Проверяется", icon: "clock" },
    { status: "returned", title: "Доработать", icon: "arrowRight" },
    { status: "reviewed", title: "Готово", icon: "check" },
  ];

  const handleSubmit = async () => {
    if (!activeItem || !canSubmit || busy) return;
    setBusy(true);
    const submittedId = activeItem.id;
    try {
      await submitHomework(submittedId, {
        submissionText: text,
        submissionUrl: link,
        attachments: attachment ? [attachment] : [],
      });
      // Фиксируем выбранную работу: иначе после смены статуса список пересортируется,
      // и ученик неожиданно увидит чужое (уже проверенное) задание вместо отправленного.
      setActiveId(submittedId);
      pushRewardToast({
        title: "Работа отправлена на проверку!",
        description: `«${activeItem.title}» уже ждёт преподавателя. Награду начислим после проверки.`,
        tone: "info",
      });
      setShowDraftHint(false);
    } catch (error) {
      pushRewardToast({
        title: "Не удалось отправить работу",
        description: error instanceof Error ? error.message : "Неизвестная ошибка",
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAttachmentChange = async (file: File | undefined) => {
    if (!file) return;
    setAttachmentError("");
    if (file.size > MAX_HOMEWORK_ATTACHMENT_BYTES) {
      setAttachmentError("Файл должен быть не больше 5 МБ.");
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setAttachment({
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        dataUrl,
      });
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : "Не удалось прикрепить файл.");
    }
  };

  if (!profile) {
    return (
      <div className="homework-page">
        <div className="game-loader">Готовим учебные квесты…</div>
      </div>
    );
  }

  return (
    <div className="homework-page">
      <div className="homework-page__castle" aria-hidden="true" />
      <header className="homework-head">
        <div className="homework-head__title">
          <img src="/game/homework-page-scroll.png" alt="" aria-hidden="true" />
          <div>
            <h1>Домашние задания</h1>
            <p>Твои учебные квесты. Выполняй, отправляй на проверку и получай награды!</p>
          </div>
        </div>
        <div className="homework-head__wallet">
          <span className="wallet-pill"><img src="/game/coins-sm.png" alt="" /> <b>{formatNumber(profile.coinsBalance)}</b> монет <button type="button" aria-label="Открыть магазин" onClick={() => navigate("/student/achievements")}><GameIcon name="plus" size={17} /></button></span>
          <span className="wallet-pill wallet-pill--xp"><b className="xp-gem">XP</b> <b>{formatNumber(profile.xp)}</b> XP</span>
        </div>
      </header>

      <div className="homework-layout">
        <section className="hw-quest glass">
          {activeItem ? (
            <>
              <div className="hw-quest__top">
                <div className="hw-quest__intro">
                  <div className="hw-quest__art">
                    <img src="/game/homework-laptop.png" alt="Ноутбук с кодом" />
                  </div>
                  <div className="hw-quest__naming">
                    <span className={`quest-status-pill quest-status-pill--${activeItem.status}`}>
                      <GameIcon name={activeItem.status === "reviewed" ? "check" : "bolt"} size={15} stroke={2.4} />
                      {STATUS_LABEL[activeItem.status]}
                    </span>
                    <h2>{activeItem.title}</h2>
                    <p>{activeItem.description || "Выполни задание, добавь описание решения и приложи файл или ссылку на результат."}</p>
                  </div>
                </div>
                <div className="hw-scroll">
                  <div className="hw-scroll__due">
                    <GameIcon name="calendar" size={21} />
                    <div>
                      <strong>Сдать до {weekday === "четверг" ? "четверга" : weekday === "пятница" ? "пятницы" : weekday === "среда" ? "среды" : dueLabel ? "срока" : "срока"}</strong>
                      <span>до 23:59, {dueLabel}</span>
                    </div>
                  </div>
                  <div className="hw-scroll__reward">
                    <span><img src="/game/coins-sm.png" alt="" /> +{formatNumber(config?.homework.standard ?? 25)} <small>монет</small></span>
                    <i />
                    <span><b className="xp-gem">XP</b> +{formatNumber(config?.xp.homework.standard ?? 250)} <small>XP</small></span>
                  </div>
                </div>
              </div>

              <ol className="quest-steps">
                {STEPS.map((step, index) => {
                  const stepNumber = index + 1;
                  const done = stepNumber < stepsDone || activeItem.status === "reviewed";
                  const current = stepNumber === stepsDone && activeItem.status !== "reviewed";
                  return (
                    <li key={step} className={`${done ? "done " : ""}${current ? "current" : ""}`}>
                      <span className="quest-steps__dot">{done ? <GameIcon name="check" size={18} stroke={3} /> : stepNumber}</span>
                      <strong>{step}</strong>
                    </li>
                  );
                })}
              </ol>

              {activeItem.status === "returned" && (
                <div className="hw-teacher-note hw-teacher-note--returned">
                  <GameIcon name="info" size={20} />
                  <div><strong>Комментарий преподавателя</strong><p>{activeItem.teacherComment || "Нужно немного доработать решение и отправить его снова."}</p></div>
                </div>
              )}
              {activeItem.status === "reviewed" && (
                <div className="hw-teacher-note hw-teacher-note--done">
                  <GameIcon name="check" size={20} />
                  <div><strong>Работа проверена — отличный результат!</strong><p>{activeItem.teacherComment || "Задание зачтено, награда уже зачислена на твой счёт."} Начислено: {formatNumber(activeItem.coinsAwarded)} монет и {formatNumber(activeItem.xpAwarded)} XP.</p></div>
                </div>
              )}
              {activeItem.status === "submitted" && (
                <div className="hw-teacher-note hw-teacher-note--check">
                  <GameIcon name="clock" size={20} />
                  <div><strong>Работа на проверке</strong><p>Ты отправил(а) решение. Как только преподаватель его проверит, здесь появится награда.</p></div>
                </div>
              )}

              <div className="hw-editor">
                <div className="hw-editor__head">
                  <h3>Твоё решение</h3>
                  <p>Расскажи, что ты сделал(а), приложи файлы или ссылку на проект.</p>
                </div>
                <div className="hw-editor__toolbar" aria-label="Панель форматирования решения">
                  <span className="toolbar-select" role="presentation">Обычный текст <GameIcon name="chevronDown" size={15} /></span>
                  <span className="toolbar-sep" />
                  <button type="button" aria-label="Жирный" title="Жирный (выделенный текст)" onClick={() => wrapSelection("**", "**", "важный текст")}><b>B</b></button>
                  <button type="button" aria-label="Курсив" title="Курсив (выделенный текст)" onClick={() => wrapSelection("_", "_", "текст курсивом")}><i>I</i></button>
                  <button type="button" aria-label="Подчёркнутый" title="Подчёркнутый (выделенный текст)" onClick={() => wrapSelection("<u>", "</u>", "подчёркнутый текст")}><u>U</u></button>
                  <span className="toolbar-sep" />
                  <button type="button" aria-label="Блок кода" title="Блок кода" onClick={() => wrapSelection("```\n", "\n```", "код")}><GameIcon name="code" size={19} /></button>
                  <button type="button" aria-label="Маркированный список" title="Маркированный список" onClick={() => prefixLines("• ", "пункт")}><GameIcon name="list" size={20} /></button>
                  <button type="button" aria-label="Нумерованный список" title="Нумерованный список" onClick={() => prefixLines("1. ", "пункт")}><GameIcon name="listOrdered" size={19} /></button>
                  <button type="button" aria-label="Вставить ссылку" title="Вставить Markdown-ссылку" onClick={() => wrapSelection("[", "](https://)", "текст ссылки")}><GameIcon name="link" size={19} /></button>
                  <button type="button" aria-label="Вставить изображение" title="Вставить Markdown-изображение" onClick={() => wrapSelection("![", "](https://)", "описание изображения")}><GameIcon name="image" size={19} /></button>
                </div>
                <div className="hw-editor__area">
                  <textarea
                    ref={textareaRef}
                    value={text}
                    onChange={(event) => { setText(event.target.value); setShowDraftHint(event.target.value.length > 0); }}
                    placeholder="Опиши свой мини-проект: что он делает, какие технологии ты использовал(а), с какими сложностями столкнулся(ась) и как их решил(а)..."
                    maxLength={4000}
                    spellCheck={false}
                    aria-label="Текст решения"
                  />
                  {linkOpen && (
                    <div className="hw-editor__link">
                      <GameIcon name="link" size={17} />
                      <input
                        type="url"
                        value={link}
                        onChange={(event) => setLink(event.target.value)}
                        placeholder="https://github.com/… или ссылка на проект"
                        aria-label="Ссылка на работу"
                      />
                      <button type="button" onClick={() => setLinkOpen(false)} aria-label="Скрыть поле ссылки"><GameIcon name="close" size={15} /></button>
                    </div>
                  )}
                </div>
                <div className="hw-editor__attachments">
                  <input
                    ref={fileInputRef}
                    type="file"
                    hidden
                    aria-label="Прикрепить файл"
                    disabled={locked}
                    accept=".zip,.pdf,.png,.jpg,.jpeg"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      void handleAttachmentChange(file);
                      event.target.value = "";
                    }}
                  />
                  <button type="button" className="attach-btn" disabled={locked} onClick={() => fileInputRef.current?.click()}>
                    <GameIcon name="paperclip" size={19} /> {attachment ? attachment.name : "Прикрепить файл"}
                  </button>
                  <button type="button" className="attach-btn" disabled={locked} onClick={() => setLinkOpen(true)}>
                    <GameIcon name="link" size={19} /> Добавить ссылку
                  </button>
                  {attachment && (
                    <span className="hw-attachment-chip">
                      <GameIcon name="paperclip" size={13} />
                      <a href={attachment.dataUrl} download={attachment.name} aria-label={`Скачать файл ${attachment.name}`}>
                        {attachment.name}
                      </a>
                      {!locked ? (
                        <button type="button" aria-label={`Убрать файл ${attachment.name}`} onClick={() => setAttachment(null)}>
                          <GameIcon name="close" size={11} stroke={2.6} />
                        </button>
                      ) : null}
                    </span>
                  )}
                  {attachmentError ? <p className="hw-editor__error" role="alert">{attachmentError}</p> : null}
                  <p>Поддерживаются: .zip, .pdf, .png, .jpg, а также ссылка на GitHub, Replit и др.</p>
                </div>
                <div className="hw-editor__footer">
                  <button type="button" className="hw-submit" onClick={handleSubmit} disabled={!canSubmit || busy}>
                    <GameIcon name="send" size={23} />
                    <span>{busy ? "Отправляем…" : activeItem.status === "submitted" ? "Отправлено на проверку" : activeItem.status === "reviewed" ? "Работа проверена" : activeItem.status === "returned" ? "Отправить на проверку" : "Отправить на проверку"}</span>
                  </button>
                  {showDraftHint && !locked && (
                    <span className="hw-draft-note"><GameIcon name="check" size={14} /> Черновик в поле · {text.length} / 4000</span>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="hw-empty-quest">
              <GameIcon name="clipboard" size={44} />
              <h2>Домашних заданий пока нет</h2>
              <p>Когда преподаватель назначит задание, оно появится здесь как новый квест.</p>
            </div>
          )}
        </section>

        <aside className="hw-side">
          <section className="hw-list glass">
            <div className="hw-list__head">
              <h2>Мои задания</h2>
              <span>{items.length} квеста</span>
            </div>
            <div className="hw-list__groups">
              {groups.map((group) => {
                const groupItems = items.filter((item) => item.status === group.status);
                if (groupItems.length === 0) return null;
                return (
                  <div className={`hw-group hw-group--${group.status}`} key={group.status}>
                    <div className="hw-group__title">
                      <span><GameIcon name={group.icon} size={17} stroke={2.2} /></span>
                      <strong>{group.title} · {groupItems.length}</strong>
                    </div>
                    {groupItems.map((item) => {
                      const active = activeItem?.id === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`hw-list-item${active ? " active" : ""}`}
                          onClick={() => setActiveId(item.id)}
                        >
                          <span className={`hw-list-item__icon hw-list-item__icon--${item.status}`}>
                            <GameIcon name={item.status === "reviewed" ? "book" : item.status === "returned" ? "chart" : item.status === "submitted" ? "code" : "edit"} size={22} />
                          </span>
                          <span className="hw-list-item__main">
                            <strong>{item.title}</strong>
                            <small>{STATUS_LABEL[item.status]}{item.dueAt && (item.status === "assigned" || item.status === "returned") ? ` · до ${formatDueShort(item.dueAt)}` : ""}</small>
                          </span>
                          <span className="hw-list-item__rewards">
                            <span><img src="/game/coins-sm.png" alt="" /> +{formatNumber(item.status === "reviewed" ? item.coinsAwarded || config?.homework.standard || 25 : config?.homework.standard ?? 25)}</span>
                            <span><b className="xp-gem">XP</b> +{formatNumber(item.status === "reviewed" ? item.xpAwarded || config?.xp.homework.standard || 250 : config?.xp.homework.standard ?? 250)}</span>
                          </span>
                          <GameIcon name="chevronRight" size={18} />
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </section>

          <div className="hw-companion">
            <div className="hw-companion__bubble glass-strong">
              <h3><GameIcon name="info" size={22} /> Подсказка от напарника</h3>
              <p>Отлично продвигаешься!<br />Не забудь добавить краткое описание проекта и приложить файлы или ссылку.<br />Ты справишься! 💪</p>
            </div>
            <img src="/game/homework-cat.png" alt="Котёнок-напарник в очках-гогглах" />
          </div>
        </aside>
      </div>
    </div>
  );
}
