import QRCode from "qrcode";
import { ShieldCheck } from "lucide-react";
import { Field } from "./ui";
import { SubmitButton } from "./submit-button";
import { open, secretKey } from "./secret-box";
import { groupSecret, otpauthUri } from "./totp";
import { parsePending, twoStepRequired } from "./two-step";
import {
  cancelTwoStepSetup, confirmTwoStep, disableTwoStep, dismissRecoveryCodes, regenerateRecoveryCodes, startTwoStep,
} from "@/app/settings/two-step-actions";

type U = { email: string; totpEnabledAt: Date | null; totpPendingEnc: string | null; totpRecoveryHashes: string[]; passwordHash: string | null; systemRole: string; memberships: { type: string }[] };

/** The "Two-step sign-in" card in Account settings. Server component: the secret and QR code are made here, never sent anywhere else. */
export async function TwoStepCard({ user }: { user: U }) {
  const required = twoStepRequired(user);
  let pending = null;
  try { pending = user.totpPendingEnc ? parsePending(open(user.totpPendingEnc, secretKey())) : null; } catch { pending = null; }
  const qr = pending?.secret ? await QRCode.toString(otpauthUri(pending.secret, user.email), { type: "svg", margin: 1, width: 180, errorCorrectionLevel: "M" }) : null;

  return (
    <section className="card form-narrow mb-6" aria-labelledby="two-step-h" id="two-step">
      <div className="card-head">
        <h2 id="two-step-h"><ShieldCheck className="ic" aria-hidden="true" /> Two-step sign-in</h2>
        {user.totpEnabledAt ? <span className="badge ok">On</span> : <span className="badge">Off</span>}
      </div>
      <div className="card-body">
        {pending?.codes ? (
          <>
            <p><b>Your recovery codes.</b> Each one signs you in once if you lose your phone. They are shown only now: print them or keep them in a password manager.</p>
            <ul className="recovery-codes" aria-label="Recovery codes">{pending.codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
            <form action={dismissRecoveryCodes}><div className="btn-row"><SubmitButton>I&apos;ve saved them</SubmitButton></div></form>
          </>
        ) : pending?.secret ? (
          <>
            <ol className="steps">
              <li>Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password, Authy…).</li>
              <li>Scan this code, or type the key by hand.
                {qr && <div className="qr" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: qr }} />}
                <p className="hint">Key: <code>{groupSecret(pending.secret)}</code> · <a href={otpauthUri(pending.secret, user.email)}>Open in an app on this device</a></p>
              </li>
              <li>Type the 6-digit code the app shows.</li>
            </ol>
            <form action={confirmTwoStep}>
              <Field id="ts-code" label="Code from the app" required>
                <input id="ts-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required />
              </Field>
              <div className="btn-row"><SubmitButton>Turn on</SubmitButton></div>
            </form>
            <form action={cancelTwoStepSetup}><SubmitButton className="btn ghost">Cancel setup</SubmitButton></form>
          </>
        ) : user.totpEnabledAt ? (
          <>
            <p className="hint">After your password, you are asked for a code from your authenticator app. {user.totpRecoveryHashes.length} unused recovery code{user.totpRecoveryHashes.length === 1 ? "" : "s"} left.</p>
            <form action={regenerateRecoveryCodes} className="action-block">
              <h3>New recovery codes</h3>
              <Field id="rc-code" label="Code from the app" required hint="The old recovery codes stop working.">
                <input id="rc-code" name="code" autoComplete="one-time-code" maxLength={14} required />
              </Field>
              <SubmitButton className="btn ghost">Make new recovery codes</SubmitButton>
            </form>
            {required ? <p className="hint">Your role requires two-step sign-in, so it cannot be turned off.</p> : user.passwordHash ? (
              <form action={disableTwoStep} className="action-block">
                <h3>Turn off</h3>
                <Field id="off-pw" label="Your password" required><input id="off-pw" name="password" type="password" autoComplete="current-password" required /></Field>
                <Field id="off-code" label="Code from the app, or a recovery code" required><input id="off-code" name="code" autoComplete="one-time-code" maxLength={14} required /></Field>
                <SubmitButton className="quiet danger-text">Turn off two-step sign-in</SubmitButton>
              </form>
            ) : <p className="hint">You have no password (you sign in with Google). Ask an administrator to turn two-step sign-in off.</p>}
          </>
        ) : (
          <>
            <p className="hint">Add a second step to signing in: a 6-digit code from an app on your phone. Someone who learns your password still can&apos;t sign in as you. {required ? "Your role requires it." : "Optional."}</p>
            <form action={startTwoStep}><div className="btn-row"><SubmitButton>Set up two-step sign-in</SubmitButton></div></form>
          </>
        )}
      </div>
    </section>
  );
}
