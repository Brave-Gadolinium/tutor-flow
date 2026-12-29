import { closeStudentDebt } from "../../../shared/services/billingService";
import { fail, isAppError, ok } from "../../../shared/kernel/result";
import type { StudentBillingGateway } from "../application/studentBilling";

export function createLegacyStudentBillingGateway(): StudentBillingGateway {
  return {
    async closeDebt(studentId) {
      try {
        await closeStudentDebt(studentId);
        return ok(null);
      } catch (cause) {
        if (isAppError(cause)) return fail(cause);
        return fail({
          code: "storage_unavailable",
          messageKey: "students.billing_unavailable",
          retryable: true,
          cause,
        });
      }
    },
  };
}
