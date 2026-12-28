import type { Result } from "../../../shared/kernel/result";

/**
 * Временный шов до T07: карточка T05 не считает и не переписывает деньги.
 * Единственное действие «Закрыть долг» вызывает прежний проверенный
 * closeStudentDebt; T07 заменит реализацию этого порта новой.
 */
export interface StudentBillingGateway {
  closeDebt(studentId: string): Promise<Result<null>>;
}
