import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../../../app/stores/uiStore";
import { fail, ok, type AppError, type Result } from "../../../shared/kernel/result";
import type { StudentUseCases } from "../application/studentsUseCases";
import type { SaveStudentInput, Student } from "../domain/student";
import { StudentFormDialog } from "./StudentFormDialog";

const STORED_AT = "2026-12-28T10:00:00.000Z";

function student(overrides: Partial<Student> = {}): Student {
  return {
    id: "student_seed",
    name: "Мария Синтетическая",
    contacts: "synthetic@example.test",
    notes: "Подготовка к контрольной",
    defaultHourlyRate: 2000,
    isActive: true,
    createdAt: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

function makeUseCases(
  overrides: Partial<StudentUseCases> = {},
): StudentUseCases {
  return {
    listStudents: async () => ok([]),
    getStudent: async () => ok(null),
    saveStudent: async (input: SaveStudentInput): Promise<Result<Student>> => {
      const saved: Student = {
        id: input.id ?? "student_created",
        name: input.name.trim(),
        contacts: input.contacts.trim(),
        notes: input.notes.trim(),
        defaultHourlyRate: input.defaultHourlyRate,
        isActive: input.isActive,
        createdAt: STORED_AT,
      };
      return ok(saved);
    },
    ...overrides,
  };
}

function resetUiStore() {
  act(() => {
    useUiStore.setState({ studentModal: { isOpen: false } });
  });
}

beforeEach(resetUiStore);

afterEach(() => {
  cleanup();
  resetUiStore();
});

describe("F01/T03: диалог ученика в направлении «Тёплая бумага»", () => {
  it("создаёт ученика: фокус в имени, ставка передаётся числом, после успеха диалог закрывается", async () => {
    const user = userEvent.setup();
    const base = makeUseCases();
    const saveStudent = vi.fn(base.saveStudent);
    render(<StudentFormDialog useCases={{ ...base, saveStudent }} />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => useUiStore.getState().openStudentModal());

    expect(
      await screen.findByRole("dialog", { name: "Новый ученик" }),
    ).toBeInTheDocument();
    const name = screen.getByRole("textbox", { name: "Имя" });
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toBeRequired();
    expect(screen.getByRole("spinbutton", { name: "Ставка за час, ₽" })).toBeRequired();

    await user.type(name, "  Анна Павлова  ");
    await user.clear(screen.getByRole("spinbutton", { name: "Ставка за час, ₽" }));
    await user.type(screen.getByRole("spinbutton", { name: "Ставка за час, ₽" }), "2300");
    await user.type(
      screen.getByRole("textbox", { name: "Контакты" }),
      "synthetic@example.test",
    );
    await user.type(screen.getByRole("textbox", { name: "Заметки" }), "ОГЭ, раз в неделю");
    const active = screen.getByRole("checkbox", { name: /Ученик активен/ });
    expect(active).toBeChecked();
    await user.click(active);
    expect(active).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: "Добавить ученика" }));

    await waitFor(() => expect(saveStudent).toHaveBeenCalledTimes(1));
    expect(saveStudent).toHaveBeenCalledWith({
      id: undefined,
      name: "  Анна Павлова  ",
      contacts: "synthetic@example.test",
      notes: "ОГЭ, раз в неделю",
      defaultHourlyRate: 2300,
      isActive: false,
    });
    await waitFor(() =>
      expect(useUiStore.getState().studentModal.isOpen).toBe(false),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("показывает ошибки полей от application-правил и снимает ошибку поля при редактировании", async () => {
    const user = userEvent.setup();
    const validationError: AppError = {
      code: "validation",
      messageKey: "students.validation",
      fieldErrors: {
        name: "Введите имя ученика",
        defaultHourlyRate: "Ставка не может быть отрицательной",
      },
      retryable: false,
    };
    const base = makeUseCases({
      saveStudent: async () => fail(validationError),
    });
    const saveStudent = vi.fn(base.saveStudent);
    render(<StudentFormDialog useCases={{ ...base, saveStudent }} />);
    act(() => useUiStore.getState().openStudentModal());
    await screen.findByRole("dialog", { name: "Новый ученик" });

    await user.click(screen.getByRole("button", { name: "Добавить ученика" }));

    expect(await screen.findByText("Введите имя ученика")).toBeVisible();
    expect(screen.getByText("Ставка не может быть отрицательной")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Имя" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("textbox", { name: "Имя" })).toHaveAccessibleDescription(
      "Введите имя ученика",
    );
    expect(screen.getByRole("spinbutton", { name: "Ставка за час, ₽" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(useUiStore.getState().studentModal.isOpen).toBe(true);

    await user.type(screen.getByRole("textbox", { name: "Имя" }), "Анна");

    expect(screen.queryByText("Введите имя ученика")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Имя" })).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByText("Ставка не может быть отрицательной")).toBeVisible();
    expect(saveStudent).toHaveBeenCalledTimes(1);
  });

  it("редактирует существующего ученика: показывает загрузку, заполняет поля и передаёт id", async () => {
    const user = userEvent.setup();
    const stored = student();
    let resolveLoad!: (result: Result<Student | null>) => void;
    const getStudent = vi.fn(
      () =>
        new Promise<Result<Student | null>>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const base = makeUseCases({ getStudent });
    const saveStudent = vi.fn(base.saveStudent);
    render(<StudentFormDialog useCases={{ ...base, saveStudent }} />);

    act(() => useUiStore.getState().openStudentModal(stored.id));

    expect(
      await screen.findByRole("dialog", { name: "Редактировать ученика" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Загружаем карточку ученика",
    );
    expect(screen.queryByRole("textbox", { name: "Имя" })).not.toBeInTheDocument();
    expect(getStudent).toHaveBeenCalledWith("student_seed");
    await act(async () => {
      resolveLoad(ok<Student | null>(stored));
    });
    const name = await screen.findByDisplayValue("Мария Синтетическая");
    expect(screen.getByRole("spinbutton", { name: "Ставка за час, ₽" })).toHaveValue(2000);
    expect(screen.getByRole("textbox", { name: "Контакты" })).toHaveValue(
      "synthetic@example.test",
    );
    expect(screen.getByRole("textbox", { name: "Заметки" })).toHaveValue(
      "Подготовка к контрольной",
    );
    expect(screen.getByRole("checkbox", { name: /Ученик активен/ })).toBeChecked();
    expect(getStudent).toHaveBeenCalledWith("student_seed");

    await user.clear(name);
    await user.type(name, "Мария Новая");
    await user.click(
      screen.getByRole("button", { name: "Сохранить изменения" }),
    );

    await waitFor(() => expect(saveStudent).toHaveBeenCalledTimes(1));
    expect(saveStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "student_seed",
        name: "Мария Новая",
        defaultHourlyRate: 2000,
        isActive: true,
      }),
    );
    await waitFor(() =>
      expect(useUiStore.getState().studentModal.isOpen).toBe(false),
    );
  });

  it("показывает ошибку загрузки и восстанавливается кнопкой «Повторить»", async () => {
    const user = userEvent.setup();
    const stored = student();
    let calls = 0;
    const getStudent = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return fail<Student | null>({
          code: "storage_unavailable",
          messageKey: "students.storage_unavailable",
          retryable: true,
        });
      }
      return ok<Student | null>(stored);
    });
    const base = makeUseCases({ getStudent });
    render(<StudentFormDialog useCases={base} />);
    act(() => useUiStore.getState().openStudentModal(stored.id));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось открыть карточку",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Проверьте свободное место и попробуйте ещё раз.",
    );
    expect(screen.queryByRole("textbox", { name: "Имя" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(await screen.findByDisplayValue("Мария Синтетическая")).toBeVisible();
    expect(getStudent).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("при сбое сохранения оставляет введённые данные в форме, показывает alert и разрешает повтор", async () => {
    const user = userEvent.setup();
    const storageError: AppError = {
      code: "storage_unavailable",
      messageKey: "students.storage_unavailable",
      retryable: true,
    };
    const base = makeUseCases({
      saveStudent: async () => fail(storageError),
    });
    const saveStudent = vi.fn(base.saveStudent);
    render(<StudentFormDialog useCases={{ ...base, saveStudent }} />);
    act(() => useUiStore.getState().openStudentModal());
    await screen.findByRole("dialog", { name: "Новый ученик" });
    await user.type(screen.getByRole("textbox", { name: "Имя" }), "Сбойный Синтетический");
    await user.type(screen.getByRole("textbox", { name: "Контакты" }), "synthetic@example.test");

    await user.click(screen.getByRole("button", { name: "Добавить ученика" }));

    expect(await screen.findByText("Сохранение не завершено")).toBeVisible();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(useUiStore.getState().studentModal.isOpen).toBe(true);
    expect(screen.getByRole("textbox", { name: "Имя" })).toHaveValue("Сбойный Синтетический");
    expect(screen.getByRole("textbox", { name: "Контакты" })).toHaveValue(
      "synthetic@example.test",
    );
    const submit = screen.getByRole("button", { name: "Добавить ученика" });
    expect(submit).toBeEnabled();

    await user.click(submit);
    await waitFor(() => expect(saveStudent).toHaveBeenCalledTimes(2));
  });

  it("повторная отправка во время сохранения не создаёт дубль, а закрытие заблокировано до ответа", async () => {
    const user = userEvent.setup();
    let resolveSave!: (result: Result<Student>) => void;
    const saveStudent = vi.fn(
      () =>
        new Promise<Result<Student>>((resolve) => {
          resolveSave = resolve;
        }),
    );
    render(<StudentFormDialog useCases={makeUseCases({ saveStudent })} />);
    act(() => useUiStore.getState().openStudentModal());
    await screen.findByRole("dialog", { name: "Новый ученик" });
    await user.type(screen.getByRole("textbox", { name: "Имя" }), "Однократный Синтетический");

    const form = screen.getByRole("dialog").querySelector("form");
    expect(form).not.toBeNull();
    fireEvent.submit(form!);
    fireEvent.submit(form!);
    fireEvent.submit(form!);
    expect(saveStudent).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("textbox", { name: "Имя" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Сохраняем…" })).toBeDisabled();

    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(useUiStore.getState().studentModal.isOpen).toBe(true);

    await act(async () => {
      resolveSave(
        ok({
          id: "student_once",
          name: "Однократный Синтетический",
          contacts: "",
          notes: "",
          defaultHourlyRate: 1500,
          isActive: true,
          createdAt: STORED_AT,
        }),
      );
    });
    await waitFor(() =>
      expect(useUiStore.getState().studentModal.isOpen).toBe(false),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(saveStudent).toHaveBeenCalledTimes(1);
  });

  it("удерживает фокус внутри диалога и возвращает его на кнопку-открыватель по Escape", async () => {
    const user = userEvent.setup();
    const opener = document.createElement("button");
    opener.type = "button";
    opener.textContent = "Новый ученик";
    document.body.append(opener);
    opener.focus();

    try {
      render(<StudentFormDialog useCases={makeUseCases()} />);
      act(() => useUiStore.getState().openStudentModal());
      const name = await screen.findByRole("textbox", { name: "Имя" });
      await waitFor(() => expect(name).toHaveFocus());

      const closeButton = screen.getByRole("button", {
        name: "Закрыть окно ученика",
      });
      const submit = screen.getByRole("button", { name: "Добавить ученика" });
      submit.focus();
      await user.tab();
      expect(closeButton).toHaveFocus();
      await user.tab({ shift: true });
      expect(submit).toHaveFocus();

      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(useUiStore.getState().studentModal.isOpen).toBe(false),
      );
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(opener).toHaveFocus();
    } finally {
      opener.remove();
    }
  });
});
