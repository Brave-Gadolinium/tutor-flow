/** Совпадает со структурой записи legacy-таблицы `students`. */
export interface Student {
  id: string;
  name: string;
  contacts: string;
  notes: string;
  defaultHourlyRate: number;
  isActive: boolean;
  createdAt: string;
}

export interface SaveStudentInput {
  id?: string;
  name: string;
  contacts: string;
  notes: string;
  defaultHourlyRate: number;
  isActive: boolean;
}
