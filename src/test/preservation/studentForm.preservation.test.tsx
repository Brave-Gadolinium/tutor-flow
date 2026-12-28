import "fake-indexeddb/auto";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { StudentFormModal } from "../../features/students/StudentFormModal";
import { useUiStore } from "../../app/stores/uiStore";
import { db } from "../../shared/db/appDb";

/**
 * Характеризационные проверки старой формы F01 перед переносом.
 * Ожидания взяты из PARITY.md (F01) и TASKS.md T01/T02; они не импортируют
 * новую реализацию и работают только с синтетическими данными.
 */
describe("F01: старая форма ученика сохраняет согласованное поведение", () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    useUiStore.setState({
      studentModal: { isOpen: false },
      learningRole: "teacher",
      demoStudentId: "",
      reminderBanners: [],
      rewardToasts: [],
    });
  });

  afterEach(() => {
    cleanup();
  });

  afterAll(async () => {
    await db.delete();
  });

  function openNewStudentForm() {
    useUiStore.setState({ studentModal: { isOpen: true } });
    render(<StudentFormModal />);
  }

  it("отклоняет пустое имя и не сохраняет ученика", async () => {
    const user = userEvent.setup();
    openNewStudentForm();

    await user.type(screen.getByLabelText("Имя"), "   ");
    await user.click(screen.getByRole("button", { name: "Добавить ученика" }));

    expect(await screen.findByText("Введите имя ученика")).toBeInTheDocument();
    expect(await db.students.count()).toBe(0);
    expect(useUiStore.getState().studentModal.isOpen).toBe(true);
  });

  it("создаёт активного ученика: поля нормализуются, ставка сохраняется, профиль создаётся", async () => {
    const user = userEvent.setup();
    openNewStudentForm();

    await user.type(screen.getByLabelText("Имя"), "  Анна Павлова  ");
    const rateInput = screen.getByLabelText("Ставка за час, ₽");
    await user.clear(rateInput);
    await user.type(rateInput, "2300");
    await user.type(screen.getByLabelText("Контакты"), "  +7 900 000-00-01  ");
    await user.type(screen.getByLabelText("Заметки"), "  Подготовка к экзамену  ");
    await user.click(screen.getByRole("button", { name: "Добавить ученика" }));

    await waitFor(() => {
      expect(useUiStore.getState().studentModal.isOpen).toBe(false);
    });

    const students = await db.students.toArray();
    expect(students).toHaveLength(1);
    expect(students[0]).toMatchObject({
      name: "Анна Павлова",
      contacts: "+7 900 000-00-01",
      notes: "Подготовка к экзамену",
      defaultHourlyRate: 2300,
      isActive: true,
    });
    expect(students[0].createdAt).toEqual(expect.any(String));

    const profiles = await db.studentProfiles.where("studentId").equals(students[0].id).toArray();
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({
      studentId: students[0].id,
      displayName: "Анна Павлова",
      level: 1,
      xp: 0,
      coinsBalance: 0,
    });
  });

  it("создаёт неактивного ученика без учебного профиля", async () => {
    const user = userEvent.setup();
    openNewStudentForm();

    await user.type(screen.getByLabelText("Имя"), "Архивный ученик");
    await user.click(screen.getByLabelText("Ученик активен"));
    await user.click(screen.getByRole("button", { name: "Добавить ученика" }));

    await waitFor(() => {
      expect(useUiStore.getState().studentModal.isOpen).toBe(false);
    });

    const students = await db.students.toArray();
    expect(students).toHaveLength(1);
    expect(students[0]).toMatchObject({ name: "Архивный ученик", isActive: false });
    expect(await db.studentProfiles.where("studentId").equals(students[0].id).count()).toBe(0);
  });
});
