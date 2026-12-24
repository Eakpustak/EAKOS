import { Bell, KeyRound, Link2, LogOut, Unplug, UserRound } from "lucide-react";
import { loadSignInClient } from "@/lib/google-signin";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { Alert, DepartmentTags, Field, PageHeader } from "@/lib/ui";
import { loadSmtpConfig } from "@/lib/mail";
import { Flash } from "@/lib/task-ui";
import { MAX_NAME, MAX_PASSWORD_BYTES, MIN_PASSWORD } from "@/lib/account";
import { changePassword, setDiscordMessages, setEmailNotifications, signOutEverywhere, unlinkDiscord, unlinkGoogle, updateProfile } from "./actions";
import { SubmitButton } from "@/lib/submit-button";
import { db } from "@/lib/db";
import { loadDiscordConfig } from "@/lib/discord-api";
import { discordJobOn } from "@/lib/discord-worker";
import { mustSetUpTwoStep } from "@/lib/two-step";
import { TwoStepCard } from "@/lib/two-step-ui";
import { ConfirmSubmit } from "@/lib/confirm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Account settings" };

type Params = { error?: string; ok?: string; required?: string };

export default async function AccountSettings(props: { searchParams: Promise<Params> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser({ allowPasswordChange: true });
  const mustChange = user.mustChangePassword;
  const emailAvailable = loadSmtpConfig() !== null;
  const googleAvailable = loadSignInClient() !== null;
  const discordAvailable = loadDiscordConfig() !== null;
  const discordLink = await db.discordUserLink.findUnique({ where: { userId: user.id }, select: { discordName: true, dmEnabled: true } });

  return (
    <Shell allowPasswordChange>
      <PageHeader title="Account settings" description="Your name and your password. Your email and departments are managed by an administrator." />
      {mustChange && (
        <div className="mb-4">
          <Alert kind="info">You are using a temporary password. Choose your own below to continue; nothing else in the workspace opens until you do.</Alert>
        </div>
      )}
      {!mustChange && mustSetUpTwoStep(user) && (
        <div className="mb-4">
          <Alert kind="info">Your role requires two-step sign-in. <a href="#two-step">Set it up below</a> to continue: you need an authenticator app on your phone. Nothing else in the workspace opens until you do.</Alert>
        </div>
      )}
      <Flash error={searchParams.error} ok={searchParams.ok} />

      <section className="card form-narrow mb-6" aria-labelledby="profile-h">
        <div className="card-head"><h2 id="profile-h"><UserRound className="ic" aria-hidden="true" /> Profile</h2></div>
        <div className="card-body">
          <dl className="props mb-5">
            <div><dt>Email</dt><dd>{user.email}</dd></div>
            <div><dt>Departments</dt><dd><DepartmentTags memberships={user.memberships} /></dd></div>
          </dl>
          <form action={updateProfile}>
            <Field id="displayName" label="Full name" required>
              <input id="displayName" name="displayName" defaultValue={user.displayName} maxLength={MAX_NAME} required autoComplete="name" />
            </Field>
            <div className="btn-row"><SubmitButton >Save name</SubmitButton></div>
          </form>
        </div>
      </section>

      <section className="card form-narrow mb-6" aria-labelledby="notify-h">
        <div className="card-head"><h2 id="notify-h"><Bell className="ic" aria-hidden="true" /> Email notifications</h2></div>
        <div className="card-body">
          {emailAvailable ? (
            <form action={setEmailNotifications}>
              <label className="check switch-row">
                <input type="checkbox" name="emailNotifications" defaultChecked={user.emailNotifications} />
                <span>Email me when something is sent to me<span className="hint">Sent to {user.email}. Notifications always appear in the workspace too. An email is not an acknowledgement: open the item to respond.</span></span>
              </label>
              <div className="btn-row"><SubmitButton >Save preference</SubmitButton></div>
            </form>
          ) : (
            <p className="hint m-0">Email is not set up for this workspace yet, so notifications appear in the workspace only. An administrator can turn email on.</p>
          )}
        </div>
      </section>

      {!mustChange && (discordAvailable || discordLink) && (
        <section className="card form-narrow mb-6" aria-labelledby="discord-h">
          <div className="card-head"><h2 id="discord-h"><Link2 className="ic" aria-hidden="true" /> Discord</h2></div>
          <div className="card-body">
            {discordLink ? (
              <>
                <p className="hint">Linked to <strong>{discordLink.discordName}</strong>. EAK OS knows only your Discord name and ID; it cannot read your messages or servers.</p>
                {discordJobOn() && (
                  <form action={setDiscordMessages} className="mb-4">
                    <label className="check switch-row">
                      <input type="checkbox" name="discordMessages" defaultChecked={discordLink.dmEnabled} />
                      <span>Send me my notifications on Discord<span className="hint">Private messages from the EAK OS bot. Leave, pay, HR and money updates only say that something is waiting. Notifications always stay in EAK OS too.</span></span>
                    </label>
                    <div className="btn-row"><SubmitButton>Save preference</SubmitButton></div>
                  </form>
                )}
                <form action={unlinkDiscord}><div className="btn-row"><SubmitButton className="btn ghost"><Unplug className="ic" aria-hidden="true" />Unlink Discord</SubmitButton></div></form>
              </>
            ) : (
              <>
                <p className="hint">Optional. Link your Discord account to get your notifications there as private messages. You can switch them off at any time. You must already be in the company server. EAK OS sees only your Discord name and ID, never your messages.</p>
                <div className="btn-row"><a className="btn" href="/api/discord/link/start"><Link2 className="ic" aria-hidden="true" />Link Discord account</a></div>
              </>
            )}
          </div>
        </section>
      )}

      {(googleAvailable || user.googleSubject) && (
        <section className="card form-narrow mb-6" aria-labelledby="google-h">
          <div className="card-head"><h2 id="google-h"><Link2 className="ic" aria-hidden="true" /> Sign in with Google</h2></div>
          <div className="card-body">
            {user.googleSubject ? (
              <>
                <p className="hint">Linked to <strong>{user.googleEmail}</strong>. You can use <em>Continue with Google</em> on the sign-in page. This only signs you in; it gives EAK OS no access to your calendar or mail.</p>
                <form action={unlinkGoogle}><div className="btn-row"><SubmitButton className="btn ghost"><Unplug className="ic" aria-hidden="true" />Unlink Google</SubmitButton></div></form>
              </>
            ) : (
              <>
                <p className="hint">Link your Google account to sign in without typing your password. It only signs you in; EAK OS gets no access to your calendar or mail. Meetings stay on the company calendar either way.</p>
                <div className="btn-row"><a className="btn" href="/api/google/signin?mode=link"><Link2 className="ic" aria-hidden="true" />Link Google account</a></div>
              </>
            )}
          </div>
        </section>
      )}

      <TwoStepCard user={user} />

      <section className="card form-narrow" aria-labelledby="password-h">
        <div className="card-head"><h2 id="password-h"><KeyRound className="ic" aria-hidden="true" /> Change password</h2></div>
        <div className="card-body">
          <p className="hint mb-4">
            Changing your password signs you out everywhere, including this browser. You will sign in again with the new one.
          </p>
          <form action={changePassword}>
            <div className="form-grid">
              <div className="full">
                <Field id="currentPassword" label="Current password" required>
                  <input id="currentPassword" name="currentPassword" type="password" required autoComplete="current-password" />
                </Field>
              </div>
              <Field id="newPassword" label="New password" required hint={`At least ${MIN_PASSWORD} characters, up to ${MAX_PASSWORD_BYTES} bytes. A few unrelated words works well.`}>
                <input id="newPassword" name="newPassword" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" />
              </Field>
              <Field id="confirmPassword" label="Confirm new password" required>
                <input id="confirmPassword" name="confirmPassword" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" />
              </Field>
            </div>
            <div className="btn-row"><SubmitButton >Change password</SubmitButton></div>
          </form>
        </div>
      </section>

      <section className="card form-narrow mt-6" aria-labelledby="signout-h">
        <div className="card-head"><h2 id="signout-h"><LogOut className="ic" aria-hidden="true" /> Sign out everywhere</h2></div>
        <div className="card-body">
          <p className="hint mb-4">Lost a phone, or used a shared computer? This signs you out on every device, including this one. If someone may know your password, change it instead: that signs you out everywhere too.</p>
          <form action={signOutEverywhere}>
            <ConfirmSubmit danger buttonClass="quiet danger-text" label="Sign out everywhere" title="Sign out on every device?" message="You will need to sign in again here too. Anything typed but not saved is lost." confirmLabel="Sign out everywhere" />
          </form>
        </div>
      </section>
    </Shell>
  );
}
