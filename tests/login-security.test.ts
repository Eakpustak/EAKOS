import { test } from "node:test";
import assert from "node:assert/strict";
import {
  base32Decode, base32Encode, groupSecret, hotp, newRecoveryCodes, newTotpSecret, otpauthUri, stepAt, totpAt, redeemRecoveryCode, verifyTotp,
  looksLikeRecoveryCode,
} from "../lib/totp";
import {
  ACCOUNT_FAIL_LIMIT, FAIL_WINDOW_MS, LOCK_MS, LOGIN_ERROR, clientIp, guardHash, ipBlocked, lockMessage, lockedUntil, loginErrorMessage,
} from "../lib/login-guard";

test("RFC 4226 / 6238 test vectors", () => {
  const key = Buffer.from("12345678901234567890");
  assert.deepEqual([0, 1, 2, 3, 9].map((c) => hotp(key, c)), ["755224", "287082", "359152", "969429", "520489"]);
  // RFC 6238 SHA-1 at T=59s is 94287082 (8 digits); the 6-digit code is its last six.
  const secret = base32Encode(key);
  assert.equal(totpAt(secret, 59_000), "287082");
  assert.equal(totpAt(secret, 1_111_111_109_000), "081804");
});

test("base32 round trip and grouping", () => {
  const b = Buffer.from([0, 1, 2, 250, 255, 128, 64]);
  assert.deepEqual(base32Decode(base32Encode(b)), b);
  assert.equal(base32Decode("not base32!"), null);
  const s = newTotpSecret();
  assert.equal(s.length, 32);
  assert.match(groupSecret(s), /^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/);
});

test("verify: current and adjacent steps pass, others fail, no replay", () => {
  const s = newTotpSecret();
  const now = 1_800_000_000_000;
  const code = totpAt(s, now);
  const step = verifyTotp(s, code, now, null);
  assert.equal(step, stepAt(now));
  assert.equal(verifyTotp(s, code, now, step), null, "same code twice is refused");
  assert.notEqual(verifyTotp(s, totpAt(s, now - 30_000), now, null), null, "previous step allowed (clock drift)");
  assert.notEqual(verifyTotp(s, totpAt(s, now + 30_000), now, null), null, "next step allowed");
  assert.equal(verifyTotp(s, totpAt(s, now - 90_000), now, null), null, "three steps old is refused");
  assert.equal(verifyTotp(s, "12345", now, null), null);
  assert.equal(verifyTotp(s, "abcdef", now, null), null);
  assert.notEqual(verifyTotp(s, `${code.slice(0, 3)} ${code.slice(3)}`, now, null), null, "a space inside is fine");
});

test("otpauth link names the issuer and the account", () => {
  const u = new URL(otpauthUri("JBSWY3DPEHPK3PXP", "me@co.com"));
  assert.equal(u.protocol, "otpauth:");
  assert.equal(u.searchParams.get("secret"), "JBSWY3DPEHPK3PXP");
  assert.equal(u.searchParams.get("issuer"), "EAK PUSTAK Workspace");
  assert.match(decodeURIComponent(u.pathname), /EAK PUSTAK Workspace:me@co\.com/);
});

test("recovery codes: ten, unique, hashed, each works once, typed loosely", () => {
  const { codes, hashes } = newRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  assert.ok(codes.every((c) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(c)));
  assert.ok(hashes.every((h) => /^[0-9a-f]{64}$/.test(h) && !codes.includes(h)));
  const left = redeemRecoveryCode(hashes, codes[3].toUpperCase().replace("-", " "));
  assert.equal(left?.length, 9);
  assert.equal(redeemRecoveryCode(left!, codes[3]), null, "used once only");
  assert.equal(redeemRecoveryCode(hashes, "zzzzz-zzzzz"), null);
  assert.equal(looksLikeRecoveryCode(codes[0]), true);
  assert.equal(looksLikeRecoveryCode("123456"), false);
});

const at = (ms: number) => ({ at: new Date(ms) });
test("lockout: five failures within 15 minutes lock for 15 minutes after the last", () => {
  const t0 = 1_800_000_000_000;
  const four = [0, 1, 2, 3].map((i) => at(t0 + i * 60_000));
  assert.equal(lockedUntil(four, t0 + 4 * 60_000), null, "four is fine");
  const five = [...four, at(t0 + 4 * 60_000)];
  assert.equal(lockedUntil(five, t0 + 5 * 60_000), t0 + 4 * 60_000 + LOCK_MS);
  assert.equal(lockedUntil(five, t0 + 4 * 60_000 + LOCK_MS + 1), null, "lock ends");
  const spread = [0, 4, 8, 12, 16].map((m) => at(t0 + m * 60_000)); // 16 minutes apart first to last
  assert.equal(lockedUntil(spread, t0 + 17 * 60_000), null, "spread over more than the window");
  assert.equal(ACCOUNT_FAIL_LIMIT, 5); assert.equal(FAIL_WINDOW_MS, 15 * 60_000);
  assert.match(lockMessage(t0 + 10 * 60_000 + 1, t0), /11 minutes/);
  assert.match(lockMessage(t0 + 1, t0), /1 minute,/);
});

test("ip throttle, hashing and client address", () => {
  assert.equal(ipBlocked(29), false);
  assert.equal(ipBlocked(30), true);
  assert.equal(guardHash("email", " Me@Co.com ", "s"), guardHash("email", "me@co.com", "s"));
  assert.notEqual(guardHash("email", "me@co.com", "s"), guardHash("email", "me@co.com", "t"), "salted");
  assert.notEqual(guardHash("email", "x", "s"), guardHash("ip", "x", "s"));
  assert.equal(clientIp({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }), "1.2.3.4");
  assert.equal(clientIp({ "x-real-ip": "5.6.7.8" }), "5.6.7.8");
  assert.equal(clientIp(undefined), "unknown");
});

test("login error messages never say whether the email exists", () => {
  assert.equal(loginErrorMessage(null), loginErrorMessage("CredentialsSignin"));
  assert.match(loginErrorMessage(`${LOGIN_ERROR.LOCKED}:Too many failed sign-ins. Try again in 3 minutes.`), /^Too many/);
  assert.match(loginErrorMessage(LOGIN_ERROR.CODE_REQUIRED), /6-digit code/);
  assert.match(loginErrorMessage(LOGIN_ERROR.CODE_WRONG), /not right/);
});

import { hashResetToken, isResetTokenShape, newResetToken, resetTokenUsable, RESET_TTL_MS } from "../lib/login-guard";
test("reset links: random, stored only as a hash, used once, expire after 30 minutes, need an active account", () => {
  const a = newResetToken(), b = newResetToken();
  assert.notEqual(a.token, b.token);
  assert.equal(isResetTokenShape(a.token), true);
  assert.equal(a.hash, hashResetToken(a.token));
  assert.notEqual(a.hash, a.token);
  assert.equal(isResetTokenShape("short"), false);
  assert.equal(isResetTokenShape(`${a.token}/../x`), false);
  const now = 1_800_000_000_000;
  const row = { expiresAt: new Date(now + RESET_TTL_MS), usedAt: null, userActive: true };
  assert.equal(resetTokenUsable(row, now), true);
  assert.equal(resetTokenUsable({ ...row, usedAt: new Date(now) }, now), false, "used");
  assert.equal(resetTokenUsable(row, now + RESET_TTL_MS), false, "expired");
  assert.equal(resetTokenUsable({ ...row, userActive: false }, now), false, "deactivated");
  assert.equal(resetTokenUsable(null, now), false);
});

import { readFileSync } from "node:fs";
import { parsePending } from "../lib/two-step";
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("pending setup data: only a valid secret or a list of codes is accepted", () => {
  assert.deepEqual(parsePending(JSON.stringify({ secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP" })), { secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", codes: undefined });
  assert.deepEqual(parsePending(JSON.stringify({ codes: ["a", "b"] })), { secret: undefined, codes: ["a", "b"] });
  assert.equal(parsePending(JSON.stringify({ secret: "bad secret" })), null);
  assert.equal(parsePending("not json"), null);
  assert.equal(parsePending(null), null);
});

test("sign-in wiring: lock checked before the password, failures recorded, code checked after it with replay guards", () => {
  const a = read("lib/auth.ts");
  const lock = a.indexOf("await loginRefusal(email, ip)"), pw = a.indexOf("bcrypt.compare(password");
  assert.ok(lock > 0 && pw > lock, "lockout before the password check");
  assert.ok(a.indexOf("recordAttempt(\"login\", email, ip, false)") > pw, "a wrong password is recorded");
  assert.match(a, /throw new Error\(LOGIN_ERROR\.CODE_REQUIRED\)/);
  assert.match(a, /totpLastStep: \{ lt: step \}/, "a code moves the step forward only once");
  assert.match(a, /totpRecoveryHashes: \{ equals: user\.totpRecoveryHashes \}/, "a recovery code is spent only once");
  assert.doesNotMatch(read("app/login/page.tsx"), /from "@\/lib\/login-guard"/, "the client page must not import node:crypto code");
});

test("forgot password: public, same reply for every address, token claimed once, nothing typed in an address", () => {
  const m = /matcher: \["([^"]+)"\]/.exec(read("middleware.ts"));
  const re = new RegExp(`^${m![1]}$`);
  assert.equal(re.test("/password-reset"), false);
  assert.equal(re.test("/password-reset/abc"), false);
  assert.equal(re.test("/settings"), true);
  const act = read("app/password-reset/actions.ts");
  assert.doesNotMatch(act, /requireUser|getServerSession|authOptions/);
  // Every redirect target is a fixed string or the path with a fixed key: never the email or a message built from input.
  for (const r of act.matchAll(/redirect\(([^)]*)\)/g)) assert.match(r[1], /^("\/[a-z/?=1-]+"|`\$\{path\}\?e=(match|weak)`)$/, r[1]);
  assert.match(act, /usedAt: null, expiresAt: \{ gt: new Date\(\) \} \}, data: \{ usedAt: new Date\(\) \}/, "the token is claimed in the same transaction");
  assert.match(act, /passwordChangedAt: new Date\(\)/, "every existing sign-in ends");
  assert.match(act, /redirect\("\/password-reset\?sent=1"\);\n\}/, "the request always ends on the same reply");
  for (const p of ["app/password-reset/page.tsx", "app/password-reset/[token]/page.tsx"]) assert.match(read(p), /hasOwnProperty\.call\(ERRORS/, `${p}: only fixed messages`);
});

test("two-step settings and admin reset: audited, the person is told, admin never resets their own", () => {
  const s = read("app/settings/two-step-actions.ts");
  for (const a of ["account.two_step.enable", "account.two_step.disable", "account.two_step.recovery_codes"]) assert.match(s, new RegExp(a.replace(/\./g, "\\.")));
  assert.match(s, /bcrypt\.compare\(String\(formData\.get\("password"\)/, "turning off needs the password");
  const admin = read("app/admin/users/actions.ts");
  assert.match(admin, /if \(id === admin\.id\) backToPerson\(id, "error", "Turn your own two-step/);
  assert.match(admin, /user\.two_step_reset/);
});
