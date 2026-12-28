import { useEffect, useRef, useState } from "react";
import { appStudentUseCases } from "../../../app/composition/studentUseCases";
import { useUiStore } from "../../../app/stores/uiStore";
import type { AppError } from "../../../shared/kernel/result";
import type { StudentUseCases } from "../application/studentsUseCases";
import type { SaveStudentInput, Student } from "../domain/student";

export type StudentFormMode = "create" | "edit";

export interface StudentFormValues {
  name: string;
  contacts: string;
  notes: string;
  /** Строка контролируемого поля; в контракт сохраняется число. */
  defaultHourlyRate: string;
  isActive: boolean;
}

const INITIAL_VALUES: StudentFormValues = {
  name: "",
  contacts: "",
  notes: "",
  defaultHourlyRate: "1500",
  isActive: true,
};

function valuesFrom(student: Student): StudentFormValues {
  return {
    name: student.name,
    contacts: student.contacts,
    notes: student.notes,
    defaultHourlyRate: String(student.defaultHourlyRate),
    isActive: student.isActive,
  };
}

/** Пустая или нечисловая ставка становится NaN и отклоняется application-правилом. */
function inputFrom(
  values: StudentFormValues,
  id: string | undefined,
): SaveStudentInput {
  const rawRate = values.defaultHourlyRate.trim();
  return {
    id,
    name: values.name,
    contacts: values.contacts,
    notes: values.notes,
    defaultHourlyRate:
      rawRate === "" ? Number.NaN : Number(rawRate.replace(",", ".")),
    isActive: values.isActive,
  };
}

export function studentFormErrorMessage(
  error: AppError,
  action: "load" | "save",
): string {
  const verb = action === "load" ? "загрузить данные" : "сохранить данные";
  switch (error.code) {
    case "not_found":
      return "Ученик не найден. Возможно, запись уже удалена.";
    case "storage_unavailable":
      return `Не удалось ${verb} в локальном хранилище. Проверьте свободное место и попробуйте ещё раз.`;
    default:
      return `Не удалось ${verb}. Попробуйте ещё раз.`;
  }
}

export function useStudentForm(useCases: StudentUseCases = appStudentUseCases) {
  const modal = useUiStore((state) => state.studentModal);
  const closeStudentModal = useUiStore((state) => state.closeStudentModal);
  const [mode, setMode] = useState<StudentFormMode>("create");
  const [values, setValues] = useState<StudentFormValues>(INITIAL_VALUES);
  const [loading, setLoading] = useState(false);
  const [loadedStudentId, setLoadedStudentId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const savingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setSubmitError(null);
    setFieldErrors({});

    if (!modal.isOpen) {
      setMode("create");
      setValues(INITIAL_VALUES);
      setLoadedStudentId(null);
      setLoading(false);
      setLoadError(null);
      return;
    }

    if (modal.studentId === undefined) {
      setMode("create");
      setValues(INITIAL_VALUES);
      setLoadedStudentId(null);
      setLoading(false);
      setLoadError(null);
      return;
    }

    const studentId = modal.studentId;
    setMode("edit");
    setValues(INITIAL_VALUES);
    setLoadedStudentId(null);
    setLoading(true);
    setLoadError(null);

    void useCases
      .getStudent(studentId)
      .then((result) => {
        if (cancelled) {
          return;
        }
        setLoading(false);
        if (!result.ok) {
          setLoadError(studentFormErrorMessage(result.error, "load"));
          return;
        }
        if (result.value === null) {
          setLoadError("Ученик не найден. Возможно, запись уже удалена.");
          return;
        }
        setValues(valuesFrom(result.value));
        setLoadedStudentId(studentId);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setLoading(false);
        setLoadError("Не удалось загрузить данные. Попробуйте ещё раз.");
      });

    return () => {
      cancelled = true;
    };
  }, [modal.isOpen, modal.studentId, reloadToken, useCases]);

  function setField<K extends keyof StudentFormValues>(
    field: K,
    value: StudentFormValues[K],
  ) {
    setValues((previous) => ({ ...previous, [field]: value }));
    setFieldErrors((previous) => {
      if (!(field in previous)) {
        return previous;
      }
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setSubmitError(null);
  }

  function reload() {
    setReloadToken((token) => token + 1);
  }

  async function submit() {
    if (savingRef.current || loading || loadError !== null) {
      return;
    }
    const id = mode === "edit" ? modal.studentId : undefined;
    if (mode === "edit" && id === undefined) {
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setSubmitError(null);
    try {
      const result = await useCases.saveStudent(inputFrom(values, id));
      if (!result.ok) {
        if (result.error.fieldErrors && Object.keys(result.error.fieldErrors).length > 0) {
          setFieldErrors({ ...result.error.fieldErrors });
          setSubmitError(null);
        } else {
          setFieldErrors({});
          setSubmitError(studentFormErrorMessage(result.error, "save"));
        }
        return;
      }
      closeStudentModal();
    } catch {
      setSubmitError("Не удалось сохранить данные. Попробуйте ещё раз.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return {
    modal,
    mode,
    values,
    loading,
    loadedStudentId,
    loadError,
    fieldErrors,
    submitError,
    saving,
    setField,
    reload,
    submit,
    close: closeStudentModal,
  };
}
