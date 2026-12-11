/** Codes thrown from the sign-in check (lib/auth.ts) and read by the sign-in page. No imports, so a client component can use it. */
export const LOGIN_ERROR = {
  LOCKED: "LOCKED",
  CODE_REQUIRED: "CODE_REQUIRED",
  CODE_WRONG: "CODE_WRONG",
} as const;

export function loginErrorMessage(code: string | null | undefined): string {
  if (!code) return "Email or password is incorrect, or the account is not active.";
  if (code.startsWith(`${LOGIN_ERROR.LOCKED}:`)) return code.slice(LOGIN_ERROR.LOCKED.length + 1);
  if (code === LOGIN_ERROR.CODE_REQUIRED) return "Enter the 6-digit code from your authenticator app, or one of your recovery codes.";
  if (code === LOGIN_ERROR.CODE_WRONG) return "That code is not right, or it was already used. Wait for the next code and try again.";
  return "Email or password is incorrect, or the account is not active.";
}

