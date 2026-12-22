# Account e-mails (sign-up, reset)

| E-mail | Who sends it | Where text and sender are set |
|---|---|---|
| Verification, at sign-up | Firebase / Identity Platform, from the browser (`components/auth/sign-up-form.tsx`) | the Identity Platform tenant (below) |
| Verification, "send again" | the app, through Resend (`modules/notifications/auth-mail.ts`) | `modules/notifications/templates.ts` |
| Password reset | Firebase / Identity Platform (`components/auth/forgot-password-form.tsx`) | the Identity Platform tenant |

Bookings, reminders and waitlist mail are sent by the app through Resend.

## Settings to check in Google Cloud (project `d2r-management`, tenant `tori-a8dfz`)
1. Identity Platform → Settings → Security → authorised domains: `turim.d2ryf.com` and the Cloud Run address. Without this the links in the mail are refused.
2. Templates: language Hebrew, sender name `תורים`, sender domain `mail.d2ryf.com`.
3. Sign up with a fresh address on the live site: the mail arrives in Hebrew, the button works, and an expired link offers a new one.

**NOT TESTED** from the repository: these settings and the mails Firebase itself sends.
