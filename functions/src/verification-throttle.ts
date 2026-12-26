// Google allows roughly one verification link per account per minute. The Admin
// SDK reports the refusal as auth/internal-error with the reason in the message.
export function isVerificationThrottled(err: unknown): boolean {
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  return code === "auth/too-many-requests" || String(message ?? "").includes("TOO_MANY_ATTEMPTS_TRY_LATER");
}
