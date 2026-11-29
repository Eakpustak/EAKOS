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

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt", maxAge: 60 * 60 * 12 },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      name: "Email and password",
      credentials: { email: {}, password: {} },
      async authorize(creds) {
        const email = String(creds?.email ?? "").trim().toLowerCase();
        const password = String(creds?.password ?? "");
        if (!email || !password) return null;
        const user = await db.user.findUnique({ where: { email } });
        const ok = user?.passwordHash
          ? await bcrypt.compare(password, user.passwordHash)
          : false;
        if (!user || !ok || user.status !== "ACTIVE") {
          await db.auditEvent.create({
            data: { action: "auth.login", resourceType: "user", outcome: "denied", metadata: { email } },
          });
          return null;
        }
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
        // When this sign-in began; compared with User.passwordChangedAt in requireUser.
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
 * Always re-reads the user from the DB so deactivation takes effect immediately.
 * Also refuses a sign-in that began before the last password change, and sends someone who is still
 * on a temporary password to /settings. Only the settings page and its actions pass
 * `allowPasswordChange`, so a temporary password cannot be used for anything else.
 */
export async function requireUser(opts: { allowPasswordChange?: boolean } = {}) {
  const found = await loadSessionUser();
  if (!found) redirect("/login");
  const { user, authAt } = found;
  if (user.status !== "ACTIVE") redirect("/login");
  if (isSessionStale(authAt, user.passwordChangedAt)) redirect("/login");
  if (user.mustChangePassword && !opts.allowPasswordChange) redirect("/settings?required=1");
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (user.systemRole !== "ADMIN") redirect("/");
  return user;
}
