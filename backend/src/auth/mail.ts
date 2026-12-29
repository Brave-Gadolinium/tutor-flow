import { mkdir, writeFile, rename } from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";

export type AccountMailKind = "invitation" | "password_reset" | "email_confirmation";

export interface AccountMail {
  kind: AccountMailKind;
  to: string;
  subject: string;
  text: string;
}

/**
 * Локальный файловый почтовый ящик для стенда и тестов. Это НЕ внешняя почтовая
 * доставка: письма не покидают машину, каталог должен быть приватным. Сырые ссылки
 * с токенами пишутся только в файл с правами 0600 и никогда не логируются.
 */
export function mailOutboxDir(): string {
  return resolve(process.env.MAIL_OUTBOX_DIR?.trim() || resolve(process.cwd(), "backend/data/mail-outbox"));
}

export function publicAppUrl(): string {
  return (process.env.PUBLIC_APP_URL?.trim() || "http://127.0.0.1:5173").replace(/\/+$/, "");
}

export async function deliverAccountMail(mail: AccountMail): Promise<{ id: string; createdAt: string }> {
  const dir = mailOutboxDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const target = join(dir, `${createdAt.replace(/[:.]/g, "-")}-${id}.json`);
  const temp = `${target}.tmp`;
  await writeFile(temp, JSON.stringify({ id, createdAt, ...mail }), { encoding: "utf8", mode: 0o600, flag: "wx" });
  await rename(temp, target);
  return { id, createdAt };
}

export async function deliverInvitation(to: string, token: string, expiresAt: string): Promise<void> {
  await deliverAccountMail({
    kind: "invitation",
    to,
    subject: "Tutor Flow: приглашение ученика",
    text: `Преподаватель приглашает вас в Tutor Flow. Создайте пароль по одноразовой ссылке: ${publicAppUrl()}/join?token=${token}\nСсылка действует до ${expiresAt}. Никому не передавайте её.`,
  });
}

export async function deliverPasswordReset(to: string, token: string): Promise<void> {
  await deliverAccountMail({
    kind: "password_reset",
    to,
    subject: "Tutor Flow: восстановление доступа",
    text: `Запрошен сброс пароля. Одноразовая ссылка действует 1 час: ${publicAppUrl()}/reset-password?token=${token}\nЕсли это были не вы, ничего не делайте.`,
  });
}

export async function deliverEmailConfirmation(to: string, token: string): Promise<void> {
  await deliverAccountMail({
    kind: "email_confirmation",
    to,
    subject: "Tutor Flow: подтверждение почты",
    text: `Подтвердите почту по одноразовой ссылке (действует 24 часа): ${publicAppUrl()}/confirm-email?token=${token}`,
  });
}
