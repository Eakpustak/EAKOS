import { Bell, KeyRound, UserRound } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { Alert, DepartmentTags, Field, PageHeader } from "@/lib/ui";
import { loadSmtpConfig } from "@/lib/mail";
import { Flash } from "@/lib/task-ui";
import { MAX_NAME, MAX_PASSWORD_BYTES, MIN_PASSWORD } from "@/lib/account";
import { changePassword, setEmailNotifications, updateProfile } from "./actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

type Params = { error?: string; ok?: string; required?: string };

export default async function AccountSettings({ searchParams }: { searchParams: Params }) {
  const user = await requireUser({ allowPasswordChange: true });
  const mustChange = user.mustChangePassword;
  const emailAvailable = loadSmtpConfig() !== null;

  return (
    <Shell allowPasswordChange>
      <PageHeader title="Account settings" description="Your name and your password. Your email and departments are managed by an administrator." />
      {mustChange && (
        <div style={{ marginBottom: "1rem" }}>
          <Alert kind="info">You are using a temporary password. Choose your own below to continue; nothing else in the workspace opens until you do.</Alert>
        </div>
      )}
      <Flash error={searchParams.error} ok={searchParams.ok} />

      <section className="card form-narrow" aria-labelledby="profile-h" style={{ marginBottom: "1.5rem" }}>
        <div className="card-head"><h2 id="profile-h"><UserRound className="ic" aria-hidden="true" /> Profile</h2></div>
        <div className="card-body">
          <dl className="props" style={{ marginBottom: "1.25rem" }}>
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

      <section className="card form-narrow" aria-labelledby="notify-h" style={{ marginBottom: "1.5rem" }}>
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
            <p className="hint" style={{ margin: 0 }}>Email is not set up for this workspace yet, so notifications appear in the workspace only. An administrator can turn email on.</p>
          )}
        </div>
      </section>

      <section className="card form-narrow" aria-labelledby="password-h">
        <div className="card-head"><h2 id="password-h"><KeyRound className="ic" aria-hidden="true" /> Change password</h2></div>
        <div className="card-body">
          <p className="hint" style={{ marginBottom: "1rem" }}>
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
    </Shell>
  );
}
