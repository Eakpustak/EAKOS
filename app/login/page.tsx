"use client";
import { BrandMark, LogoPlate } from "@/lib/brand";
import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { googleLoginError, loginNotice } from "@/lib/account";
import { LOGIN_ERROR, loginErrorMessage } from "@/lib/login-error";
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";

export default function LoginPage() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [google, setGoogle] = useState(false);
  // Two-step sign-in: shown after the password was accepted for an account that has an authenticator app set up.
  const [needCode, setNeedCode] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setNotice(loginNotice(q.get("notice")));
    const ge = googleLoginError(q.get("gerror"));
    if (ge) setError(ge);
    // Back from Google: redeem the one-time ticket for a session, and take it out of the address bar first.
    const ticket = q.get("gticket");
    if (ticket) {
      window.history.replaceState(null, "", "/login");
      setBusy(true);
      signIn("google-ticket", { ticket, redirect: false }).then((res) => {
        if (res?.ok) window.location.href = "/";
        else { setBusy(false); setError(googleLoginError("expired") ?? "Google sign-in expired."); }
      });
    }
    fetch("/api/google/status", { cache: "no-store" }).then((r) => r.json()).then((j) => setGoogle(!!j.signIn)).catch(() => undefined);
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    const res = await signIn("credentials", {
      email: f.get("email"),
      password: f.get("password"),
      code: needCode ? f.get("code") : "",
      redirect: false,
    });
    setBusy(false);
    if (res?.ok) { window.location.href = "/"; return; }
    if (res?.error === LOGIN_ERROR.CODE_REQUIRED) { setNeedCode(true); setError(""); return; }
    if (res?.error === LOGIN_ERROR.CODE_WRONG) setNeedCode(true);
    setError(loginErrorMessage(res?.error));
  }

  return (
    <div className="auth">
      <aside className="auth-aside">
        <div className="brand">
          <BrandMark />
          <span className="brand-name">EAK PUSTAK<small>Workspace</small></span>
        </div>
        <div>
          <h2>One place for the work that moves the company.</h2>
          <ul>
            <li><CheckCircle2 className="ic" aria-hidden="true" />Every task has one accountable owner</li>
            <li><CheckCircle2 className="ic" aria-hidden="true" />A clear history of who did what, and when</li>
            <li><ShieldCheck className="ic" aria-hidden="true" />You only see the work you are involved in</li>
          </ul>
        </div>
        <small>© EAK PUSTAK<a className="legal-link" href="/privacy">Privacy policy</a></small>
      </aside>
      <main className="auth-main" id="main">
        <div className="auth-card">
          <LogoPlate />
          <h1>Sign in</h1>
          <p className="sub">Use the account your administrator created for you.</p>
          <form onSubmit={onSubmit} noValidate={false}>
            {notice && !error && (
              <div className="alert ok" role="status"><CheckCircle2 className="ic" aria-hidden="true" /><span>{notice}</span></div>
            )}
            {error && (
              <div className="alert err" role="alert"><AlertCircle className="ic" aria-hidden="true" /><span>{error}</span></div>
            )}
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" name="email" type="email" autoComplete="username" required autoFocus placeholder="you@company.com" />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <div className="pw">
                <input id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required />
                <button type="button" className="ghost" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow((v) => !v)}>
                  {show ? <EyeOff className="ic" aria-hidden="true" /> : <Eye className="ic" aria-hidden="true" />}
                </button>
              </div>
            </div>
            {needCode && (
              <div className="field">
                <label htmlFor="code">Authenticator code</label>
                <input id="code" name="code" inputMode="text" autoComplete="one-time-code" required autoFocus maxLength={14} aria-describedby="code-hint" />
                <p className="hint" id="code-hint">The 6-digit code from your authenticator app. Lost your phone? Type one of your recovery codes instead.</p>
              </div>
            )}
            <button type="submit" disabled={busy}>
              {busy ? <><Loader2 className="ic spin" aria-hidden="true" />Signing in…</> : "Sign in"}
            </button>
          </form>
          <p className="sub" style={{ marginTop: ".75rem" }}><a href="/password-reset">Forgot password?</a></p>
          {google && (
            <>
              <div className="or-rule" role="separator" aria-label="or" style={{ display: "flex", alignItems: "center", gap: ".75rem", margin: "1rem 0", color: "var(--muted, #6b7280)", fontSize: ".85rem" }}>
                <span style={{ flex: 1, height: 1, background: "currentColor", opacity: 0.25 }} />or<span style={{ flex: 1, height: 1, background: "currentColor", opacity: 0.25 }} />
              </div>
              <a className="btn ghost" href="/api/google/signin?mode=login" aria-disabled={busy} style={{ display: "flex", justifyContent: "center", gap: ".5rem", width: "100%" }}>
                <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>
                Continue with Google
              </a>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
