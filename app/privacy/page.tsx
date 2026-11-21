import type { Metadata } from "next";
import Link from "next/link";

// PUBLIC page (middleware.ts lets /privacy through). Google requires a public privacy policy for the OAuth consent screen.
export const metadata: Metadata = { title: "Privacy policy" };

const UPDATED = "21 November 2026";
const CONTACT = "eakpustakpvtltd@gmail.com";

export default function PrivacyPage() {
  return (
    <main className="legal" id="main">
      <header className="legal-head">
        <Link href="/login" className="legal-brand"><span className="brand-mark" aria-hidden="true">EP</span>EAK PUSTAK Workspace</Link>
        <h1>Privacy policy</h1>
        <p className="legal-meta">Last updated {UPDATED}</p>
      </header>

      <section>
        <h2>Who we are</h2>
        <p>EAK PUSTAK Workspace (&ldquo;Eakos&rdquo;) is the internal operations portal of EAK PUSTAK. It is used by our staff to coordinate tasks, projects, meetings, leave and company records. It is hosted on our own server at eakos.eakpustak.com. EAK PUSTAK is the data controller for the information described here.</p>
      </section>

      <section>
        <h2>What we collect</h2>
        <ul>
          <li><strong>Staff accounts:</strong> name, work email, role, department and a hashed password. Passwords are never stored in readable form.</li>
          <li><strong>Work records our staff create:</strong> tasks, projects, meetings, leave requests, expenses, documents, handovers and similar records, along with an audit log of who did what and when.</li>
          <li><strong>Enquiries:</strong> if you use our public enquiry form, the name, organisation, email, phone number and message you type in.</li>
          <li><strong>Sign-in data:</strong> a session cookie that keeps you signed in, and a browser setting that remembers your light or dark theme. We do not use advertising or analytics cookies.</li>
        </ul>
      </section>

      <section>
        <h2>How we use it</h2>
        <p>We use this information only to run the workspace: to sign people in, assign and track work, schedule meetings, send notification emails, reply to enquiries and keep a record of company activity. We do not sell personal information and we do not use it for advertising.</p>
      </section>

      <section>
        <h2>Google user data</h2>
        <p>Eakos can connect to one company Google account to create calendar events and Google Meet links for meetings scheduled in the portal, and staff may sign in with Google. We request these permissions:</p>
        <ul>
          <li><strong>Email address and basic profile (openid, email):</strong> to identify the account that signs in or is connected.</li>
          <li><strong>Google Calendar events (calendar.events):</strong> to create, update and cancel the calendar event and Meet link for a meeting scheduled in Eakos, and so Google can email the invitations to attendees.</li>
        </ul>
        <p>What we store: the connected account&rsquo;s email address and an encrypted refresh token on our own server. The token is never sent to a browser. We read and write only the calendar events that Eakos itself creates for its own meetings. We do not read the rest of the calendar, and we do not read email, contacts or files.</p>
        <p>Eakos&rsquo;s use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener noreferrer">Google API Services User Data Policy</a>, including its Limited Use requirements. Google user data is used only to provide the meeting features described above. It is not used for advertising, not sold, not shared with third parties, and not used to train AI or machine-learning models. No person reads Google user data except as needed to run, secure or troubleshoot the service, or where the law requires it.</p>
        <p>You can disconnect at any time from Admin &rarr; Google Calendar in the portal, which deletes the stored token. You can also remove access from your Google account at <a href="https://myaccount.google.com/permissions" rel="noopener noreferrer">myaccount.google.com/permissions</a>.</p>
      </section>

      <section>
        <h2>Who we share it with</h2>
        <p>Information stays inside the workspace and is visible only to staff whose role allows it. We use a few service providers to operate it: our hosting server, our email provider for notification emails, and Google for calendar events and Meet links when meetings are scheduled. We disclose information to others only if the law requires it.</p>
      </section>

      <section>
        <h2>How long we keep it</h2>
        <p>Work records are kept for as long as the company needs them for its operations and legal obligations. Enquiries are kept while we are dealing with them and for a reasonable period afterwards. Google calendar data is held by Google under your Google account; the only Google data Eakos stores is the connected email address and the encrypted token, which are deleted when the account is disconnected.</p>
      </section>

      <section>
        <h2>Security</h2>
        <p>The workspace is served over HTTPS, passwords are hashed, access is limited by role, and sensitive tokens are encrypted at rest. Regular backups are kept on our own infrastructure. No system is perfectly secure, but we take reasonable steps to protect the information we hold.</p>
      </section>

      <section>
        <h2>Your choices</h2>
        <p>You can ask us to access, correct or delete personal information we hold about you, or to stop using it, by writing to the address below. Staff can ask their administrator to update or deactivate an account. We will respond within a reasonable time and in line with applicable law.</p>
      </section>

      <section>
        <h2>Changes</h2>
        <p>We may update this policy as the workspace changes. The date at the top shows when it was last revised.</p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>Questions about this policy or your information: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.</p>
      </section>
    </main>
  );
}
