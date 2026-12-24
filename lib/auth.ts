import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { isSessionStale } from "./account";
import { recordLogin } from "./presence-server";
import { hashTicket } from "./google-signin";
import { requestCache } from "./request-cache";
import { LOGIN_ERROR, clientIp } from "./login-guard";
import { loginRefusal, recordAttempt } from "./login-guard-server";
import { open as openSealed, secretKey } from "./secret-box";
import { redeemRecoveryCode, verifyTotp } from "./totp";
import { mustSetUpTwoStep } from "./two-step";

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt", maxAge: 60 * 60 * 12 },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      name: "Email and password",
      credentials: { email: {}, password: {}, code: {} },
      async authorize(creds, req) {
        const email = String(creds?.email ?? "").trim().toLowerCase();
        const password = String(creds?.password ?? "");
        if (!email || !password) return null;
        // Login security: a locked account or network address is refused before the password is even checked, and the refusal
        // is not recorded as another failure (so nobody can keep someone else locked out forever by guessing).
        const ip = clientIp(req?.headers as Record<string, string | string[] | undefined> | undefined);
        const refused = await loginRefusal(email, ip);
        if (refused) {
          await db.auditEvent.create({ data: { action: "auth.login", resourceType: "user", outcome: "denied", metadata: { email, reason: "locked" } } });
          throw new Error(`${LOGIN_ERROR.LOCKED}:${refused}`);
        }
        const user = await db.user.findUnique({ where: { email } });
        const ok = user?.passwordHash
          ? await bcrypt.compare(password, user.passwordHash)
          : false;
        if (!user || !ok || user.status !== "ACTIVE") {
          await recordAttempt("login", email, ip, false);
          await db.auditEvent.create({
            data: { action: "auth.login", resourceType: "user", outcome: "denied", metadata: { email } },
          });
          return null;
        }
        // Two-step sign-in (optional per person): the password was right, now the authenticator code or a recovery code.
        if (user.totpSecretEnc && user.totpEnabledAt) {
          const code = String(creds?.code ?? "").trim();
          if (!code) throw new Error(LOGIN_ERROR.CODE_REQUIRED);
          let passed = false;
          const secret = (() => { try { return openSealed(user.totpSecretEnc!, secretKey()); } catch { return null; } })();
          const step = secret ? verifyTotp(secret, code, Date.now(), user.totpLastStep) : null;
          if (step !== null) {
            // Guarded write: if two sign-ins race with the same code, only one moves the step forward.
            const moved = await db.user.updateMany({ where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } });
            passed = moved.count === 1;
          } else {
            const left = redeemRecoveryCode(user.totpRecoveryHashes, code);
            if (left) {
              const moved = await db.user.updateMany({ where: { id: user.id, totpRecoveryHashes: { equals: user.totpRecoveryHashes } }, data: { totpRecoveryHashes: left } });
              passed = moved.count === 1;
              if (passed) await db.auditEvent.create({ data: { actorUserId: user.id, action: "auth.recovery_code", resourceType: "user", resourceId: user.id, outcome: "success", metadata: { left: left.length } } });
            }
          }
          if (!passed) {
            await recordAttempt("login", email, ip, false);
            await db.auditEvent.create({ data: { actorUserId: user.id, action: "auth.login", resourceType: "user", resourceId: user.id, outcome: "denied", metadata: { reason: "code" } } });
            throw new Error(LOGIN_ERROR.CODE_WRONG);
          }
        }
        await recordAttempt("login", email, ip, true);
        await db.auditEvent.create({
          data: { actorUserId: user.id, action: "auth.login", resourceType: "user", resourceId: user.id, outcome: "success" },
        });
        // Last sign-in time for the activity page. A failure here must never stop someone signing in.
        try { await recordLogin(user.id); } catch (e) { console.error("presence login record failed", e); }
        return { id: user.id, email: user.email, name: user.displayName };
      },
    }),
    // Sign in with Google: the callback route verified the Google identity and issued a single-use 60-second ticket. Redeemed here, exactly once.
    CredentialsProvider({
      id: "google-ticket",
      name: "Google",
      credentials: { ticket: {} },
      async authorize(creds) {
        const ticket = String(creds?.ticket ?? "");
        if (ticket.length < 20 || ticket.length > 200) return null;
        const hash = hashTicket(ticket);
        const claimed = await db.googleLoginTicket.updateMany({ where: { ticketHash: hash, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
        if (claimed.count !== 1) return null;
        const row = await db.googleLoginTicket.findUnique({ where: { ticketHash: hash }, select: { userId: true } });
        const user = row ? await db.user.findUnique({ where: { id: row.userId } }) : null;
        if (!user || user.status !== "ACTIVE" || !user.googleSubject) {
          await db.auditEvent.create({ data: { action: "auth.google", resourceType: "user", outcome: "denied", metadata: { reason: "ticket" } } });
          return null;
        }
        await db.auditEvent.create({ data: { actorUserId: user.id, action: "auth.google", resourceType: "user", resourceId: user.id, outcome: "success" } });
        try { await recordLogin(user.id); } catch (e) { console.error("presence login record failed", e); }
        return { id: user.id, email: user.email, name: user.displayName };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.uid = user.id;
        // When this sign-in began; compared with User.passwordChangedAt and User.sessionsRevokedAt in activeSessionUser.
        token.authAt = Math.floor(Date.now() / 1000);
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) (session.user as { id?: string }).id = token.uid as string;
      (session as unknown as { authAt?: number }).authAt = typeof token.authAt === "number" ? token.authAt : undefined;
      return session;
    },
  },
};

/**
 * Session + user row, memoised for ONE request (React `cache()`, see lib/request-cache.ts). A page and the Shell around it both call
 * requireUser; this makes that one session decode and one DB read instead of two. Every new request still re-reads
 * the user, so deactivation keeps taking effect immediately.
 */
const loadSessionUser = requestCache(async () => {
  const session = await getServerSession(authOptions);
  const id = (session?.user as { id?: string } | undefined)?.id;
  if (!id) return null;
  const authAt = (session as unknown as { authAt?: number } | null)?.authAt;
  const user = await db.user.findUnique({
    where: { id },
    include: { memberships: { include: { department: true } } },
  });
  return user ? { user, authAt } : null;
});

/**
 * The signed-in person, or null. The one place that decides whether a session still counts: the account is active and the
 * sign-in began after the last password change and the last "sign out everywhere". Route handlers use this; never getServerSession alone.
 */
export async function activeSessionUser() {
  const found = await loadSessionUser();
  if (!found) return null;
  const { user, authAt } = found;
  if (user.status !== "ACTIVE") return null;
  return isSessionStale(authAt, user.passwordChangedAt, user.sessionsRevokedAt) ? null : user;
}

/**
 * Always re-reads the user from the DB so deactivation takes effect immediately.
 * Also refuses a sign-in that was ended (activeSessionUser), and sends someone who is still
 * on a temporary password to /settings. Only the settings page and its actions pass
 * `allowPasswordChange`, so a temporary password cannot be used for anything else. Someone who has to use two-step sign-in and has
 * not set it up is sent there too; the setup actions pass `allowTwoStepSetup`.
 */
export async function requireUser(opts: { allowPasswordChange?: boolean; allowTwoStepSetup?: boolean } = {}) {
  const user = await activeSessionUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !opts.allowPasswordChange) redirect("/settings?required=1");
  if (!opts.allowPasswordChange && !opts.allowTwoStepSetup && mustSetUpTwoStep(user)) redirect("/settings?twostep=1#two-step");
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (user.systemRole !== "ADMIN") redirect("/");
  return user;
}
