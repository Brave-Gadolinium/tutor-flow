import { ensureAppSettings } from "./appDb";
import { ensurePaymentsBackfilled } from "../services/billingService";
import { ensureSelfEmploymentBackfilled } from "../services/selfEmploymentService";

export async function ensureAppData() {
  await ensureAppSettings();
  await ensureSelfEmploymentBackfilled();
  await ensurePaymentsBackfilled();
}
