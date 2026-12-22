import { api } from "@/lib/api/http";
import { authorizeCron } from "@/lib/security/cron";
import { runBillingJob } from "@/modules/billing/sumit";
import { processOutbox } from "@/modules/notifications/service";
import { runPaymentsJob } from "@/modules/payments/system";
import { systemDb } from "@/platform/system-db";

// Every 5 minutes: payments whose notice never arrived, holds whose deposit was not paid (PAY-06), the automatic request after a visit, and the monthly renewals of our own subscriptions (BIL-13). Safe to repeat.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handler = api(async (req) => {
  authorizeCron(req);
  const key = `m:${new Date().toISOString().slice(0, 16)}`;
  await systemDb().rpc("job_begin", { p_job: "payments", p_key: key });
  try {
    const result = await runPaymentsJob();
    const billing = await runBillingJob();
    const sent = await processOutbox();
    await systemDb().rpc("job_finish", { p_job: "payments", p_key: key, p_error: null });
    return { ...result, billing, outbox: sent };
  } catch (e) {
    await systemDb().rpc("job_finish", { p_job: "payments", p_key: key, p_error: e instanceof Error ? e.message : "failed" });
    throw e;
  }
}, { lab: false });

export const GET = handler;
export const POST = handler;
