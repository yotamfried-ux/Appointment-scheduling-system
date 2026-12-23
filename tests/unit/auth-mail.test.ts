import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const auth = vi.hoisted(() => ({ getUserByEmail: vi.fn(), generateEmailVerificationLink: vi.fn(async () => "https://auth.example/verify?oobCode=abc&x=1") }));
const send = vi.hoisted(() => vi.fn<(m: { to: string; subject: string; html: string; text: string }) => Promise<{ id: string }>>(async () => ({ id: "1" })));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/firebase/admin", () => ({ getTenantAuth: () => auth, getToriTenantId: () => "t" }));
vi.mock("@/modules/booking/public/rate-limit", () => ({ enforce: async () => undefined }));
vi.mock("@/modules/notifications/config", () => ({ emailProvider: () => ({ name: "fake", send }) }));

import { resendConfirmationAction } from "@/app/auth/actions";

describe("asking for the verification mail again (ACC-01)", () => {
  beforeEach(() => vi.clearAllMocks());
  it("really sends the link to an address that is not verified yet", async () => {
    auth.getUserByEmail.mockResolvedValue({ emailVerified: false });
    expect(await resendConfirmationAction({ email: " dana@example.com " })).toEqual({ ok: true });
    expect(send).toHaveBeenCalledOnce();
    const m = send.mock.calls[0][0];
    expect(m.to).toBe("dana@example.com");
    expect(m.text).toContain("https://auth.example/verify?oobCode=abc&x=1");
    expect(m.html).toContain('href="https://auth.example/verify?oobCode=abc&amp;x=1"');
  });
  it("gives the same answer, and sends nothing, for a verified or an unknown address", async () => {
    auth.getUserByEmail.mockResolvedValueOnce({ emailVerified: true });
    expect(await resendConfirmationAction({ email: "dana@example.com" })).toEqual({ ok: true });
    auth.getUserByEmail.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "auth/user-not-found" }));
    expect(await resendConfirmationAction({ email: "nobody@example.com" })).toEqual({ ok: true });
    expect(send).not.toHaveBeenCalled();
  });
  it("a failure to send is logged without the address", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    auth.getUserByEmail.mockResolvedValue({ emailVerified: false });
    send.mockRejectedValueOnce(new Error("provider said dana@example.com is bad"));
    expect(await resendConfirmationAction({ email: "dana@example.com" })).toEqual({ ok: true });
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0][0])).not.toContain("dana@");
    log.mockRestore();
  });
});
