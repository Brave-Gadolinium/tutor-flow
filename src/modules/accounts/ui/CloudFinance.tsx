import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ReactNode } from "react";
import { Alert, Button, Card, Field, Spinner } from "../../../shared/design";
import {
  ApiError, cloudApi, type CloudChargeAdjustment, type CloudFinanceCharge, type CloudFinancePayment, type CloudFinanceSummary,
} from "../api/client";
import { ShowMoreButton, useVisibleItems } from "./ShowMore";
import "./cloudFinance.css";

type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";
function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) { return <span className={`tf-badge tf-badge--${tone}`}>{children}</span>; }
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `fin-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const money = (value: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const moment = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
const statusName = (status: string) => status === "completed" ? "Завершено" : status === "cancelled" ? "Отменено" : "Запланировано";
const keyed = (ref: React.MutableRefObject<{ signature: string; key: string } | null>, signature: string) => {
  if (!ref.current || ref.current.signature !== signature) ref.current = { signature, key: newKey() };
  return ref.current.key;
};
function reasonOf(cause: unknown, fallback: string) {
  return cause instanceof ApiError ? (cause.code === "NETWORK_ERROR" ? `${cause.message} Проверьте связь и повторите: тот же запрос не создаст дубль.` : cause.message) : fallback;
}

/** Серверная книга расчётов преподавателя с учеником. Никаких Dexie/игровых валют. */
export function CloudFinancePanel({ studentId, studentName, revisionToken }: { studentId: string; studentName: string; revisionToken?: string }) {
  const [finance, setFinance] = useState<CloudFinanceSummary | null>(null);
  const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null); const [stale, setStale] = useState(false); const [notice, setNotice] = useState<string | null>(null);
  const [paymentFor, setPaymentFor] = useState<string | null>(null); const [paymentAmount, setPaymentAmount] = useState(""); const [paymentNote, setPaymentNote] = useState("");
  const [adjustFor, setAdjustFor] = useState<string | null>(null); const [adjustAmount, setAdjustAmount] = useState(""); const [adjustReason, setAdjustReason] = useState("");
  const [correctFor, setCorrectFor] = useState<string | null>(null); const [correctAmount, setCorrectAmount] = useState(""); const [correctReason, setCorrectReason] = useState("");
  const [busy, setBusy] = useState(false); const [formError, setFormError] = useState<string | null>(null);
  const seq = useRef(0); const actionKey = useRef<{ signature: string; key: string } | null>(null);

  async function load(silent = false) {
    const current = ++seq.current; if (silent) setRefreshing(true); else { setLoading(true); setFinance(null); }
    try {
      const result = await cloudApi.getFinance(studentId); if (current !== seq.current) return;
      setFinance(result.finance); setError(null); setStale(false);
    } catch (cause) {
      if (current !== seq.current) return;
      setError(reasonOf(cause, "Не удалось загрузить расчёты.")); if (finance) setStale(true);
    } finally { if (current === seq.current) { setLoading(false); setRefreshing(false); } }
  }
  useEffect(() => { setNotice(null); setFormError(null); setPaymentFor(null); setAdjustFor(null); setCorrectFor(null); void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [studentId, revisionToken]);

  const chargePage = useVisibleItems(finance?.charges ?? [], 10);
  const paymentPage = useVisibleItems(finance?.payments ?? [], 10);

  function resetAction() { setFormError(null); actionKey.current = null; }
  function openPayment(charge: CloudFinanceCharge) { setPaymentFor(paymentFor === charge.id ? null : charge.id); setPaymentAmount(charge.remainingAmount.toFixed(2)); setPaymentNote(""); setAdjustFor(null); setCorrectFor(null); resetAction(); }
  function openAdjust(charge: CloudFinanceCharge) { setAdjustFor(adjustFor === charge.id ? null : charge.id); setAdjustAmount(charge.amount.toFixed(2)); setAdjustReason(""); setPaymentFor(null); setCorrectFor(null); resetAction(); }
  function openCorrect(payment: CloudFinancePayment) { setCorrectFor(correctFor === payment.id ? null : payment.id); const remaining = Math.max(0, payment.amount + payment.corrections.reduce((sum, c) => sum + c.amount, 0)); setCorrectAmount(remaining.toFixed(2)); setCorrectReason(""); setPaymentFor(null); setAdjustFor(null); resetAction(); }

  async function submitPayment(event: FormEvent, charge: CloudFinanceCharge) {
    event.preventDefault(); if (busy) return; const amount = Number(paymentAmount.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) { setFormError("Введите сумму больше нуля, не более двух знаков после запятой."); return; }
    const input = { occurrenceId: charge.occurrenceId, studentId, amount, note: paymentNote.trim() };
    const key = keyed(actionKey, JSON.stringify(["pay", input])); setBusy(true); setFormError(null);
    try { const result = await cloudApi.recordPayment(input, key); setFinance(result.summary); setNotice(`Оплата ${money(result.payment.amount)} учтена на сервере.`); setPaymentFor(null); actionKey.current = null; void load(true); }
    catch (cause) { setFormError(reasonOf(cause, "Оплата не проведена.")); if (cause instanceof ApiError && (cause.code === "VERSION_CONFLICT" || cause.code === "ALREADY_PAID" || cause.code === "PAYMENT_EXCEEDS_DEBT")) void load(true); }
    finally { setBusy(false); }
  }
  async function submitAdjustment(event: FormEvent, charge: CloudFinanceCharge) {
    event.preventDefault(); if (busy) return; const newAmount = Number(adjustAmount.replace(",", ".")); const reason = adjustReason.trim();
    if (!Number.isFinite(newAmount) || newAmount < 0) { setFormError("Новая сумма начисления должна быть неотрицательной."); return; }
    if (!reason) { setFormError("Опишите причину изменения начисления — она сохранится в истории."); return; }
    const input = { newAmount, expectedAmountKopecks: charge.amountKopecks, reason };
    const key = keyed(actionKey, JSON.stringify(["adjust", charge.id, input])); setBusy(true); setFormError(null);
    try { const result = await cloudApi.adjustCharge(charge.id, input, key); setFinance(result.summary); setNotice(`Начисление изменено на ${money(result.adjustment.newAmount)}. Причина и автор сохранены в истории.`); setAdjustFor(null); actionKey.current = null; void load(true); }
    catch (cause) { setFormError(reasonOf(cause, "Начисление не изменено.")); if (cause instanceof ApiError && cause.code === "VERSION_CONFLICT") void load(true); }
    finally { setBusy(false); }
  }
  async function submitCorrection(event: FormEvent, payment: CloudFinancePayment) {
    event.preventDefault(); if (busy) return; const amount = Number(correctAmount.replace(",", ".")); const reason = correctReason.trim();
    if (!Number.isFinite(amount) || amount <= 0) { setFormError("Сумма учётной корректировки должна быть больше нуля."); return; }
    if (!reason) { setFormError("Укажите причину ошибочного учёта — без неё корректировка не проводится."); return; }
    const input = { amount, reason, ...(payment.allocations.length === 1 ? { chargeId: payment.allocations[0].chargeId } : {}) };
    const key = keyed(actionKey, JSON.stringify(["correct", payment.id, input])); setBusy(true); setFormError(null);
    try { const result = await cloudApi.correctPayment(payment.id, input, key); setFinance(result.summary); setNotice("Корректирующая запись добавлена. Это исправление учёта, а не возврат денег; исходный платёж сохранён."); setCorrectFor(null); actionKey.current = null; void load(true); }
    catch (cause) { setFormError(reasonOf(cause, "Корректировка не добавлена.")); if (cause instanceof ApiError && (cause.code === "CORRECTION_EXCEEDS_PAYMENT" || cause.code === "PAYMENT_ALREADY_CORRECTED")) void load(true); }
    finally { setBusy(false); }
  }
  async function closeAllDebt() {
    if (busy) return; const input = { studentId, note: "Погашение всего остатка долга в серверном кабинете" };
    const key = keyed(actionKey, JSON.stringify(["close", input])); setBusy(true); setFormError(null);
    try { const result = await cloudApi.closeDebt(input, key); setFinance(result.summary); setNotice(result.payments.length ? `Остаток долга погашен: ${result.payments.length} платежей по начислениям.` : "Открытых начислений к оплате нет."); actionKey.current = null; }
    catch (cause) { setFormError(reasonOf(cause, "Не удалось погасить остаток.")); }
    finally { setBusy(false); }
  }

  if (loading && !finance) return <Card className="tf-finance-panel"><div className="tf-loading" role="status"><Spinner /><span>Загружаем расчёты с сервера…</span></div></Card>;
  if (!finance) return <Card className="tf-finance-panel"><Alert tone="danger" title="Расчёты не загружены">{error ?? "Сервер не вернул данные."}</Alert><Button variant="secondary" onClick={() => void load()}>Повторить</Button></Card>;

  const overpaid = finance.totals.outstandingKopecks > finance.totals.paidKopecks && finance.totals.paidKopecks === 0;
  return <Card className="tf-finance-panel">
    <div className="tf-section-head"><div><p className="tf-page-eyebrow">Серверные деньги · рубли</p><h2 className="tf-section-title">Расчёты с учеником</h2></div><Button variant="secondary" size="sm" loading={refreshing} onClick={() => void load(true)}>Обновить расчёты</Button></div>
    <p className="tf-cloud-muted">Книга для {studentName}: начисления по проведённым занятиям, платежи и история. Суммы хранятся в копейках на PostgreSQL; игровые монеты и опыт к этой книге не относятся.</p>
    {notice ? <Alert tone="success" title="Данные сохранены на сервере">{notice}</Alert> : null}
    {error && stale ? <Alert tone="warning" title="Расчёты могли устареть">{error} Показаны последние загруженные данные, а не подтверждённый успех.</Alert> : null}
    {formError ? <Alert tone="danger" title="Операция не выполнена">{formError}</Alert> : null}
    <div className="tf-finance-scope" role="note"><strong>Границы режима:</strong> авансы и переплаты не принимаются — оплата только в пределах текущего остатка. Корректировка оплаты и изменение начисления — учётные записи с причиной, автором и временем. Это <strong>не возврат денег</strong>: фактические возвраты и перенос платежа на другое занятие или участника пока не поддерживаются.</div>
    <div className="tf-finance-totals">
      <div><span>Начислено</span><strong>{money(finance.totals.charged)}</strong></div>
      <div><span>Учтено оплат</span><strong>{money(finance.totals.paid)}</strong></div>
      <div className={finance.totals.outstandingKopecks > 0 ? "is-due" : ""}><span>Остаток долга</span><strong>{money(finance.totals.outstanding)}</strong></div>
    </div>
    {finance.totals.outstandingKopecks > 0 ? <div className="tf-finance-toolbar"><Button variant="secondary" loading={busy} onClick={() => void closeAllDebt()}>Погасить весь остаток долга</Button><span className="tf-cloud-muted">Будет создан отдельный платёж на каждый остаток; повторы защищены ключом.</span></div> : null}

    <section className="tf-finance-section" aria-labelledby="finance-charges-title"><h3 id="finance-charges-title" className="tf-section-title">Начисления по занятиям</h3>
      {finance.charges.length === 0 ? <p className="tf-cloud-note">Начислений пока нет. Они возникают, когда занятие отмечают проведённым (статус «Завершено»).</p> : <><ul className="tf-finance-list">{chargePage.visibleItems.map((charge) => <li key={charge.id} className="tf-finance-charge">
        <div className="tf-finance-row"><div><strong>{charge.title}</strong><p className="tf-cloud-muted">{moment(charge.startsAt)} · {statusName(charge.status)}</p></div><div className="tf-finance-row__badges">{charge.status === "cancelled" ? <Badge tone="warning">Отменено · начисление сохранено</Badge> : null}{charge.paid ? <Badge tone="success">Оплачено</Badge> : charge.outstandingKopecks > 0 ? <Badge tone="danger">Есть долг</Badge> : <Badge tone="neutral">Нет долга</Badge>}</div></div>
        <div className="tf-finance-charge__figures"><div><span>Начисление</span><strong>{money(charge.amount)}</strong></div><div><span>Оплачено</span><strong>{money(charge.paidAmount)}</strong></div><div><span>Остаток</span><strong>{money(charge.outstandingAmount)}</strong></div>{charge.paid && charge.paidAt ? <div><span>Полностью оплачено</span><strong>{moment(charge.paidAt)}</strong></div> : null}</div>
        {charge.status === "cancelled" ? <p className="tf-finance-warning" role="note">Занятие отменено, но его финансовые записи не удалены и не пересчитаны. Отмена не отменяет начисление и не означает возврат денег{charge.outstandingAmount > 0 ? `: остаток ${money(charge.outstandingAmount)} остаётся к погашению либо к явному изменению начисления.` : "."}</p> : null}
        {charge.adjustments.length > 0 ? <div className="tf-finance-history"><p className="tf-page-eyebrow">История изменений начисления</p><ul>{charge.adjustments.map((item: CloudChargeAdjustment) => <li key={item.id}><strong>{item.deltaKopecks > 0 ? "+" : "−"}{money(Math.abs(item.deltaAmount))}</strong> · {money(item.previousAmount)} → {money(item.newAmount)}<br /><span>{item.reason} · {item.authorEmail} · {moment(item.createdAt)}</span></li>)}</ul></div> : null}
        <div className="tf-finance-actions">{charge.outstandingKopecks > 0 ? <Button variant="secondary" size="sm" onClick={() => openPayment(charge)}>{paymentFor === charge.id ? "Закрыть оплату" : charge.paidKopecks > 0 ? "Оплатить остаток" : "Принять оплату"}</Button> : null}<Button variant="ghost" size="sm" onClick={() => openAdjust(charge)}>{adjustFor === charge.id ? "Закрыть изменение" : "Изменить начисление"}</Button></div>
        {paymentFor === charge.id ? <form className="tf-finance-form" noValidate onSubmit={(event) => void submitPayment(event, charge)}><Field id={`pay-amount-${charge.id}`} label="Сумма оплаты, ₽" required hint={`Допустимо не больше текущего остатка: ${money(charge.outstandingAmount)}. Переплата и аванс будут отклонены сервером.`}>{({ id, describedBy }) => <input id={id} className="tf-input" inputMode="decimal" type="number" min="0.01" step="0.01" max={charge.outstandingAmount.toFixed(2)} value={paymentAmount} disabled={busy} onChange={(event) => { setPaymentAmount(event.target.value); resetAction(); }} aria-describedby={describedBy} />}</Field><Field id={`pay-note-${charge.id}`} label="Комментарий к оплате (необязательно)">{({ id }) => <input id={id} className="tf-input" value={paymentNote} maxLength={500} disabled={busy} onChange={(event) => { setPaymentNote(event.target.value); resetAction(); }} />}</Field><div className="tf-finance-form__actions"><Button type="submit" loading={busy}>Учесть оплату</Button><Button variant="secondary" type="button" disabled={busy} onClick={() => setPaymentFor(null)}>Отмена</Button></div></form> : null}
        {adjustFor === charge.id ? <form className="tf-finance-form" noValidate onSubmit={(event) => void submitAdjustment(event, charge)}><Field id={`adjust-amount-${charge.id}`} label="Новое начисление, ₽" required hint="Меньше уже учтённых оплат указывать нельзя: переплата, возврат или зачёт не поддерживаются.">{({ id, describedBy }) => <input id={id} className="tf-input" inputMode="decimal" type="number" min="0" step="0.01" value={adjustAmount} disabled={busy} onChange={(event) => { setAdjustAmount(event.target.value); resetAction(); }} aria-describedby={describedBy} />}</Field><Field id={`adjust-reason-${charge.id}`} label="Причина изменения начисления" required>{({ id }) => <input id={id} className="tf-input" value={adjustReason} maxLength={500} placeholder="Например, согласованная скидка или уточнение цены" disabled={busy} onChange={(event) => { setAdjustReason(event.target.value); resetAction(); }} />}</Field><div className="tf-finance-form__actions"><Button type="submit" loading={busy}>Сохранить изменение начисления</Button><Button variant="secondary" type="button" disabled={busy} onClick={() => setAdjustFor(null)}>Отмена</Button></div></form> : null}
      </li>)}</ul><ShowMoreButton remaining={chargePage.remaining} pageSize={10} onClick={chargePage.showMore}/></>}
    </section>

    <section className="tf-finance-section" aria-labelledby="finance-payments-title"><h3 id="finance-payments-title" className="tf-section-title">Платежи и исправления</h3>
      {finance.payments.length === 0 ? <p className="tf-cloud-note">Оплат пока нет. Частичная оплата уменьшит остаток долга; полная закроет его.</p> : <><ul className="tf-finance-list">{paymentPage.visibleItems.map((payment) => {
        const reversible = Math.max(0, payment.amountKopecks + payment.corrections.reduce((sum, c) => sum + c.amountKopecks, 0)) / 100;
        return <li key={payment.id} className="tf-finance-payment">
          <div className="tf-finance-row"><div><strong>Платёж {money(payment.amount)}</strong><p className="tf-cloud-muted">{moment(payment.paidAt)}{payment.note ? ` · ${payment.note}` : ""}</p></div><div className="tf-finance-row__badges"><Badge tone="success">Исходная сумма сохранена</Badge>{payment.netKopecks < payment.amountKopecks ? <Badge tone="warning">Учтено после исправлений: {money(payment.netAmount)}</Badge> : null}</div></div>
          <p className="tf-cloud-muted">Распределение: {payment.allocations.map((a) => `${a.title ?? "Занятие"} — ${money(a.amount)}`).join("; ")}</p>
          {payment.corrections.length > 0 ? <div className="tf-finance-history"><p className="tf-page-eyebrow">Корректировки ошибочно учтённых сумм</p><ul>{payment.corrections.map((c) => <li key={c.id}><strong>{money(c.amount)}</strong> · {c.reason}<br /><span>{c.authorEmail} · {moment(c.createdAt)} · учётная корректировка, не возврат денег</span></li>)}</ul></div> : null}
          {reversible > 0 ? <div className="tf-finance-actions"><Button variant="ghost" size="sm" onClick={() => openCorrect(payment)}>{correctFor === payment.id ? "Закрыть исправление" : "Исправить ошибочную оплату"}</Button></div> : <p className="tf-cloud-muted">Исходная сумма полностью скорректирована; запись и история сохранены.</p>}
          {correctFor === payment.id ? <form className="tf-finance-form" noValidate onSubmit={(event) => void submitCorrection(event, payment)}><Field id={`correct-amount-${payment.id}`} label="Сумма исправления, ₽" required hint={`Можно исправить не больше ${money(reversible)} — ещё не скорректированной части этого платежа. Исходный платёж не изменится.`}>{({ id, describedBy }) => <input id={id} className="tf-input" inputMode="decimal" type="number" min="0.01" max={reversible.toFixed(2)} step="0.01" value={correctAmount} disabled={busy} onChange={(event) => { setCorrectAmount(event.target.value); resetAction(); }} aria-describedby={describedBy} />}</Field><Field id={`correct-reason-${payment.id}`} label="Причина ошибочного учёта" required>{({ id }) => <input id={id} className="tf-input" value={correctReason} maxLength={500} placeholder="Например, платёж ошибочно зачтён этому ученику" disabled={busy} onChange={(event) => { setCorrectReason(event.target.value); resetAction(); }} />}</Field><div className="tf-finance-form__actions"><Button type="submit" loading={busy}>Записать исправление</Button><Button variant="secondary" type="button" disabled={busy} onClick={() => setCorrectFor(null)}>Отмена</Button></div><p className="tf-cloud-muted">Исправление уменьшит учтённую сумму и пересчитает остаток долга. Деньги при этом не возвращаются.</p></form> : null}
        </li>;
      })}</ul><ShowMoreButton remaining={paymentPage.remaining} pageSize={10} onClick={paymentPage.showMore}/></>}
    </section>
  </Card>;
}
