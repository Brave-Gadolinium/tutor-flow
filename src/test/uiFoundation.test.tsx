import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from "../shared/ui/foundation";

describe("UI foundation", () => {
  it("renders an accessible button with a stable size contract", () => {
    render(<Button size="large">Сохранить</Button>);

    expect(screen.getByRole("button", { name: "Сохранить" })).toHaveClass("ui-button", "ui-button--large");
  });

  it("exposes page, empty and error states with semantic roles", () => {
    render(
      <>
        <PageHeader title="Ученики" description="Список учеников" />
        <EmptyState title="Нет учеников" description="Добавьте первого ученика" />
        <ErrorState title="Ошибка" description="Повторите попытку" />
      </>,
    );

    expect(screen.getByRole("heading", { name: "Ученики" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Нет учеников");
    expect(screen.getByRole("alert")).toHaveTextContent("Ошибка");
  });

  it("reserves layout space for loading content", () => {
    render(<Skeleton width="12rem" height="2rem" />);

    expect(screen.getByRole("status", { name: "Загрузка" })).toHaveStyle({ width: "12rem", height: "2rem" });
  });
});
