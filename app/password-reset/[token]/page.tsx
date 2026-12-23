import { LogoPlate } from "@/lib/brand";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { db } from "@/lib/db";
import { MAX_PASSWORD_BYTES, MIN_PASSWORD } from "@/lib/account";
import { hashResetToken, isResetTokenShape, resetTokenUsable } from "@/lib/login-guard";
import { completePasswordReset } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
// The token is in the address: never send it on to another site.
export const metadata = { title: "Choose a new password", referrer: "no-referrer" as const };

const ERRORS: Record<string, string> = {
  match: "The two passwords do not match.",
  weak: `Choose a stronger password: at least ${MIN_PASSWORD} characters, not a common one, and not containing your email name.`,
};

export default async function ChooseNewPassword(
  props: { params: Promise<{ token: string }>; searchParams: Promise<{ e?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const shapeOk = isResetTokenShape(params.token);
  const row = shapeOk ? await db.passwordResetToken.findUnique({ where: { tokenHash: hashResetToken(params.token) }, select: { expiresAt: true, usedAt: true, user: { select: { status: true } } } }) : null;
  const usable = !!row && resetTokenUsable({ expiresAt: row.expiresAt, usedAt: row.usedAt, userActive: row.user.status === "ACTIVE" }, Date.now());
  const error = searchParams.e && Object.prototype.hasOwnProperty.call(ERRORS, searchParams.e) ? ERRORS[searchParams.e] : null;
  return (
    <div className="auth">
      <main className="auth-main" id="main">
        <div className="auth-card">
          <LogoPlate />
          <h1>Choose a new password</h1>
          {!usable ? (
            <>
              <div className="alert err" role="alert"><AlertCircle className="ic" aria-hidden="true" /><span>This link has expired or was already used.</span></div>
              <p className="sub"><Link href="/password-reset">Ask for a new link</Link></p>
            </>
          ) : (
            <form action={completePasswordReset}>
              {error && <div className="alert err" role="alert"><AlertCircle className="ic" aria-hidden="true" /><span>{error}</span></div>}
              <input type="hidden" name="token" value={params.token} />
              <div className="field">
                <label htmlFor="newPassword">New password</label>
                <input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} maxLength={MAX_PASSWORD_BYTES} />
              </div>
              <div className="field">
                <label htmlFor="confirmPassword">New password again</label>
                <input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} maxLength={MAX_PASSWORD_BYTES} />
              </div>
              <p className="hint">Every device signed in to your account is signed out.</p>
              <SubmitButton pendingLabel="Saving…">Save new password</SubmitButton>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
