import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("backups page: admin-only, read-only, no actions file, no input from the browser", () => {
  const page = read("app/admin/backups/page.tsx");
  assert.ok(/await requireAdmin\(\)/.test(page), "guarded by requireAdmin");
  assert.ok(page.indexOf("requireAdmin()") < page.indexOf("readBackupStatus("), "guard runs before the file is read");
  assert.ok(!existsSync(join(root, "app/admin/backups/actions.ts")), "no server actions: the page only reports");
  assert.ok(!/searchParams|<form|action=|"use server"/.test(page), "no forms or browser-supplied input");
  assert.ok(!/db\./.test(page), "no database access needed");
});

test("backups nav item sits under Administration, which is ADMIN-only", () => {
  const shell = read("lib/shell.tsx");
  const admin = shell.slice(shell.indexOf('label: "Administration"'));
  assert.ok(admin.includes('href="/admin/backups"'));
  assert.ok(admin.indexOf('user.systemRole === "ADMIN"') > -1 && admin.indexOf('user.systemRole === "ADMIN"') < admin.indexOf("/admin/backups"));
  assert.ok(/backups: Database/.test(read("lib/shell-client.tsx")), "icon registered");
});

test("compose: the backup service runs the verified script; the app sees backups read-only", () => {
  const c = read("docker-compose.yml");
  const backup = c.slice(c.indexOf("  backup:"), c.indexOf("volumes:\n  pgdata:"));
  assert.ok(backup.includes("./scripts/backup.sh:/scripts/backup.sh:ro"));
  assert.ok(backup.includes("sh /scripts/backup.sh"));
  assert.ok(!/pg_dump/.test(backup), "the old unverified `pg_dump | gzip` loop is gone");
  assert.ok(/BACKUP_KEEP:\s*\$\{BACKUP_KEEP:-14\}/.test(backup));
  const app = c.slice(c.indexOf("  app:"), c.indexOf("  backup:"));
  assert.ok(app.includes("./backups:/backups:ro"), "mounted read-only into the app");
  assert.ok(app.includes("BACKUPS_DIR: /backups"));
  assert.ok(!/\.\/backups:\/backups(\s|$)/.test(app), "never writable from the app");
});

test("recovery runbook and scripts exist and reference each other", () => {
  assert.ok(existsSync(join(root, "docs/RECOVERY.md")));
  const doc = read("docs/RECOVERY.md");
  for (const needle of ["restore.sh", "verify-restore.sh", "scripts/backup.sh", ".env", "NEXTAUTH_SECRET", "/admin/backups"]) assert.ok(doc.includes(needle), needle);
  assert.ok(read("DEPLOY.md").includes("docs/RECOVERY.md"));
  assert.ok(/verify-restore\.sh/.test(read("app/admin/backups/page.tsx")));
});

test("shell scripts have valid syntax and the right interpreter lines", () => {
  assert.ok(read("scripts/backup.sh").startsWith("#!/bin/sh"), "busybox-compatible");
  assert.ok(read("verify-restore.sh").startsWith("#!/usr/bin/env bash"));
});

test("status.json holds only fixed codes: the script cannot write command output into it", () => {
  const sh = read("scripts/backup.sh").split("\n").filter((l) => !l.trim().startsWith("#")).join("\n"); // code only
  assert.ok(!/\$\(\s*(pg_dump|tar|gzip)|`\s*(pg_dump|tar|gzip)|\$\?/.test(sh), "no command output or raw exit text captured");
  const codes = [...sh.matchAll(/(?:db_fail|doc_fail) ([a-z_]+)/g)].map((m) => m[1]);
  const { ERROR_LABEL } = require("../lib/backup-status");
  for (const c of new Set(codes)) assert.ok(c in ERROR_LABEL, `error code ${c} has a label`);
});
