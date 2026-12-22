import "server-only";
import { randomUUID } from "node:crypto";
import { emailProvider } from "@/modules/notifications/config";
import type { EmailPort } from "@/modules/notifications/ports";
import { renderVerification } from "@/modules/notifications/templates";

/** firebase-admin only PRODUCES a verification link; sending it is ours to do (the browser SDK, used at sign-up, sends its own). */
export async function sendVerificationMail(to: string, link: string, port: EmailPort = emailProvider()): Promise<void> {
  await port.send({ to, ...renderVerification(link), idempotencyKey: `verify-${randomUUID()}`, attempt: 1 });
}
