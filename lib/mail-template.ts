/**
 * Notification email content. Pure (no DB, no SMTP).
 *
 * Privacy (docs/RULES 3): notifications carry generic text and a link, never the title or body of
 * the item. Email travels outside the workspace, so the same rule applies here.
 */
export type EmailItem = { title: string; kindLabel: string; url: string | null };

export type RenderedEmail = { subject: string; text: string; html: string };

const BRAND = "EAK PUSTAK";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Absolute URL for an in-app path, or null if the base URL is unknown (then the email carries no link). */
export function absoluteUrl(baseUrl: string, path: string | null): string | null {
  if (!path || !baseUrl || !/^https?:\/\//i.test(baseUrl)) return null;
  return `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] || "there";
}

export function renderNotificationEmail(opts: {
  name: string;
  items: EmailItem[];
  /** Link to the notifications list, shown for digests and as the fallback. */
  inboxUrl: string | null;
  settingsUrl: string | null;
}): RenderedEmail {
  const { items } = opts;
  const many = items.length > 1;
  const subject = many ? `[${BRAND}] ${items.length} new notifications` : `[${BRAND}] ${items[0]?.title ?? "New notification"}`;
  const hello = `Hi ${firstName(opts.name)},`;
  const reminder = "Open the item in the workspace to respond. Receiving this email does not count as acknowledging it.";

  const textLines = [hello, "", many ? `You have ${items.length} new notifications:` : "You have a new notification:", ""];
  for (const it of items) {
    textLines.push(`- ${it.kindLabel}: ${it.title}`);
    if (it.url) textLines.push(`  ${it.url}`);
  }
  textLines.push("", reminder);
  if (many && opts.inboxUrl) textLines.push("", `All notifications: ${opts.inboxUrl}`);
  textLines.push("", "—", `${BRAND} Workspace`);
  if (opts.settingsUrl) textLines.push(`Stop these emails: ${opts.settingsUrl}`);

  const rows = items.map((it) => {
    const title = escapeHtml(it.title);
    const btn = it.url
      ? `<a href="${escapeHtml(it.url)}" style="display:inline-block;margin-top:10px;padding:8px 14px;border-radius:8px;background:#2563eb;color:#ffffff;font-weight:600;font-size:13px;text-decoration:none">Open in workspace</a>`
      : "";
    return `<tr><td style="padding:14px 16px;border-top:1px solid #e5e7eb">
<div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#64748b">${escapeHtml(it.kindLabel)}</div>
<div style="margin-top:4px;font-size:15px;font-weight:600;color:#172033">${title}</div>${btn}</td></tr>`;
  }).join("");

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f8fafc">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<tr><td style="padding:18px 16px;background:#111827;color:#ffffff;font-size:15px;font-weight:700;letter-spacing:.01em">${BRAND} Workspace</td></tr>
<tr><td style="padding:20px 16px 14px;font-size:15px;color:#172033">${escapeHtml(hello)}<br><span style="color:#475569">${many ? `You have ${items.length} new notifications.` : "You have a new notification."}</span></td></tr>
${rows}
<tr><td style="padding:14px 16px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.5;color:#64748b">${escapeHtml(reminder)}${many && opts.inboxUrl ? ` <a href="${escapeHtml(opts.inboxUrl)}" style="color:#2563eb">See all notifications</a>.` : ""}${opts.settingsUrl ? `<br><a href="${escapeHtml(opts.settingsUrl)}" style="color:#64748b">Stop these emails</a> in Account settings.` : ""}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text: textLines.join("\n"), html };
}

export function renderTestEmail(opts: { name: string; settingsUrl: string | null }): RenderedEmail {
  const body = renderNotificationEmail({
    name: opts.name,
    items: [{ kindLabel: "Test", title: "SMTP is working. This is a test message from the workspace.", url: null }],
    inboxUrl: null,
    settingsUrl: opts.settingsUrl,
  });
  return { ...body, subject: `[${BRAND}] Test email` };
}

/** "Forgot password" email: the link and how long it lasts, nothing else. The link is the only secret, so it is never logged. */
export function renderPasswordResetEmail(opts: { name: string; url: string; minutes: number }): RenderedEmail {
  const subject = `[${BRAND}] Choose a new password`;
  const text = [
    `Hello ${opts.name},`,
    "",
    "Someone (hopefully you) asked to reset the password of your workspace account. To choose a new password, open this link:",
    "",
    opts.url,
    "",
    `It works once, for ${opts.minutes} minutes. If you did not ask for this, ignore this email: your password stays as it is.`,
  ].join("\n");
  const html = `<p>Hello ${escapeHtml(opts.name)},</p>
<p>Someone (hopefully you) asked to reset the password of your workspace account.</p>
<p><a href="${escapeHtml(opts.url)}" style="display:inline-block;padding:10px 16px;background:#2563eb;color:#fff;border-radius:6px;text-decoration:none">Choose a new password</a></p>
<p>It works once, for ${opts.minutes} minutes. If you did not ask for this, ignore this email: your password stays as it is.</p>`;
  return { subject, text, html };
}
