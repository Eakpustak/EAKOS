import { LogoPlate } from "@/lib/brand";
import Link from "next/link";
import { CheckCircle2, AlertCircle } from "lucide-react";
import { RESET_SENT_MESSAGE } from "@/lib/login-guard";
import { requestPasswordReset } from "./actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset password" };

/** Only these fixed messages are ever shown: nothing from the address bar is printed as-is. */
const ERRORS: Record<string, string> = {
  email: "Enter the email address of your account.",
  nomail: "Email is not set up on this server, so a reset link can't be sent. Ask an administrator to give you a temporary password.",
  link: "That link has expired or was already used. Ask for a new one below.",
};

export default async function PasswordReset(props: { searchParams: Promise<{ sent?: string; e?: string }> }) {
  const searchParams = await props.searchParams;
  const error = searchParams.e && Object.prototype.hasOwnProperty.call(ERRORS, searchParams.e) ? ERRORS[searchParams.e] : null;
  return (
    <div className="auth">
      <main className="auth-main" id="main">
        <div className="auth-card">
          <LogoPlate />
          <h1>Forgot password</h1>
          <p className="sub">We&apos;ll email you a link to choose a new password.</p>
          {searchParams.sent === "1" ? (
            <div className="alert ok" role="status"><CheckCircle2 className="ic" aria-hidden="true" /><span>{RESET_SENT_MESSAGE}</span></div>
          ) : (
            <form action={requestPasswordReset}>
              {error && <div className="alert err" role="alert"><AlertCircle className="ic" aria-hidden="true" /><span>{error}</span></div>}
              <div className="field">
                <label htmlFor="email">Email</label>
                <input id="email" name="email" type="email" autoComplete="username" required autoFocus placeholder="you@company.com" />
              </div>
              <SubmitButton pendingLabel="Sending…">Send reset link</SubmitButton>
            </form>
          )}
          <p className="sub mt-4"><Link href="/login">Back to sign in</Link></p>
        </div>
      </main>
    </div>
  );
}
