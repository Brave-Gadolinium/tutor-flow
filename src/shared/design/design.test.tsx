import { useRef, useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Alert, Button, Dialog, Field, Spinner } from "./index";

function DialogHarness({ dismissible = true }: { dismissible?: boolean }) {
  const [open, setOpen] = useState(false);
  const firstRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Открыть окно
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        labelledBy="design-dialog-title"
        dismissible={dismissible}
        initialFocusRef={firstRef}
        overlayTestId="design-dialog-overlay"
      >
        <h2 id="design-dialog-title">Проверка диалога</h2>
        <button ref={firstRef} type="button">
          Первая
        </button>
        <button type="button">Последняя</button>
      </Dialog>
    </>
  );
}

describe("T04: примитивы интерфейса", () => {
  it("Button передаёт вариант, размер и блокировку повторного действия", () => {
    render(
      <Button variant="secondary" size="lg" loading>
        Сохраняем…
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Сохраняем…" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveClass("tf-btn", "tf-btn--secondary", "tf-btn--lg");
  });

  it("Field связывает ошибку с полем, Alert объявляется как alert", () => {
    render(
      <>
        <Field id="design-name" label="Имя" required error="Введите имя">
          {({ id, invalid, describedBy }) => (
            <input
              id={id}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              defaultValue=""
            />
          )}
        </Field>
        <Alert tone="danger" title="Сохранение не завершено">
          Повторите попытку
        </Alert>
        <Spinner />
      </>,
    );
    const input = screen.getByRole("textbox", { name: "Имя" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Введите имя");
    const alert = screen.getByText("Сохранение не завершено").closest('[role="alert"]');
    expect(alert).toHaveTextContent("Повторите попытку");
  });

  it("Dialog запирает Tab, закрывается по Escape и возвращает фокус инициатору", async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    const opener = screen.getByRole("button", { name: "Открыть окно" });
    opener.focus();
    await user.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Проверка диалога" });
    expect(dialog).toBeVisible();
    expect(screen.getByRole("button", { name: "Первая" })).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    expect(opener.parentElement?.inert).toBe(true);

    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(screen.getByRole("button", { name: "Последняя" })).toHaveFocus();
    await user.keyboard("{Tab}");
    expect(screen.getByRole("button", { name: "Первая" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
    expect(opener.parentElement?.inert).toBe(false);
  });

  it("недисмиссибный Dialog не закрывается Escape и кликом по фону", async () => {
    const user = userEvent.setup();
    render(<DialogHarness dismissible={false} />);
    await user.click(screen.getByRole("button", { name: "Открыть окно" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeVisible();
    await user.click(screen.getByTestId("design-dialog-overlay"));
    expect(screen.getByRole("dialog")).toBeVisible();
  });
});
