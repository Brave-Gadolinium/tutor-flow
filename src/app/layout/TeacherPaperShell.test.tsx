import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { TeacherPaperShell } from "./TeacherPaperShell";

function renderShell(overrides?: Partial<React.ComponentProps<typeof TeacherPaperShell>>) {
  const props: React.ComponentProps<typeof TeacherPaperShell> = {
    meta: { title: "Ученики", subtitle: "Карточки, ставки и история оплат." },
    section: "Ученики",
    role: "teacher",
    onRoleChange: vi.fn(),
    studentCount: 12,
    onNewStudent: vi.fn(),
    onNewLesson: vi.fn(),
    banners: <div role="status">Тестовое уведомление</div>,
    children: <p>Содержимое экрана</p>,
    ...overrides,
  };
  return {
    ...render(
      <MemoryRouter initialEntries={["/students"]}>
        <TeacherPaperShell {...props} />
      </MemoryRouter>,
    ),
    props,
  };
}

describe("T04: оболочка преподавателя «Тёплая бумага»", () => {
  it("показывает шапку страницы, содержимое, баннеры и быстрые действия", async () => {
    const user = userEvent.setup();
    const { props } = renderShell();
    expect(screen.getByRole("heading", { level: 1, name: "Ученики" })).toBeVisible();
    expect(screen.getByText("Карточки, ставки и история оплат.")).toBeVisible();
    expect(screen.getByText("Содержимое экрана")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Тестовое уведомление");

    const current = screen.getAllByRole("link", { current: "page" });
    expect(current.some((link) => link.getAttribute("href") === "/students")).toBe(true);
    expect(screen.queryByRole("link", { current: "page", name: /Календарь|Расписание/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Новый ученик" }));
    expect(props.onNewStudent).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Новый урок" }));
    expect(props.onNewLesson).toHaveBeenCalledTimes(1);
  });

  it("в мобильном меню «Ещё» есть аналитика, настройки и демо-роль", async () => {
    const user = userEvent.setup();
    const { props } = renderShell();
    await user.click(screen.getByRole("button", { name: "Ещё" }));
    const dialog = screen.getByRole("dialog", { name: "Ещё" });
    expect(dialog).toBeVisible();
    expect(within(dialog).getByRole("link", { name: /Аналитика дохода/ })).toHaveAttribute(
      "href",
      "/analytics",
    );
    expect(within(dialog).getByRole("link", { name: /Настройки/ })).toHaveAttribute(
      "href",
      "/settings",
    );
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Демо-режим" }),
      "student",
    );
    expect(props.onRoleChange).toHaveBeenCalledWith("student");
    await user.click(within(dialog).getByRole("button", { name: "Закрыть меню" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("на карточке ученика скрывает глобальные действия, оставляя навигацию", () => {
    renderShell({ hidePageActions: true });
    expect(screen.getByRole("heading", { level: 1, name: "Ученики" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Новый ученик" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Новый урок" })).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Разделы" })).toBeVisible();
  });
});
