import { test } from "node:test";
import assert from "node:assert/strict";
import { canAskToConfirm, hasRead, mustConfirm } from "../lib/content-ack";
import { classifyNotification } from "../lib/delivery-policy";

const item = { status: "PUBLISHED", authorId: "a", audienceScope: "DEPARTMENTS", audienceDepartmentIds: ["d"], version: 3, ackFromVersion: 2 as number | null };
const p = (type: string, departmentId = "d", systemRole = "MEMBER") => ({ id: "p", systemRole, memberships: [{ departmentId, type }] });

test("a small correction does not ask again; asking again does", () => {
  assert.equal(hasRead(item, 2), true, "read version 2, now version 3");
  assert.equal(hasRead({ ackFromVersion: 3 }, 2), false);
  assert.equal(hasRead({ ackFromVersion: null }, 3), false);
  assert.equal(hasRead(item, null), false);
});

test("only the audience of a published item is asked, and only its publishers may ask", () => {
  assert.equal(mustConfirm(p("MEMBER"), item, null), true);
  assert.equal(mustConfirm(p("MEMBER"), item, 3), false);
  assert.equal(mustConfirm(p("MEMBER", "other"), item, null), false);
  assert.equal(mustConfirm(p("MEMBER"), { ...item, status: "DRAFT" }, null), false);
  assert.equal(mustConfirm(p("MEMBER"), { ...item, ackFromVersion: null }, null), false);
  assert.deepEqual([p("HEAD"), p("MEMBER"), p("HEAD", "other"), p("MEMBER", "x", "ADMIN")].map((u) => canAskToConfirm(u, item)), [true, false, false, false]);
  assert.equal(canAskToConfirm(p("HEAD"), { ...item, status: "ARCHIVED" }), false);
  assert.equal(classifyNotification("content.confirm"), "PUBLIC");
});
