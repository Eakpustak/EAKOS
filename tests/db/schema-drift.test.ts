import "./setup";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

// The database that the migrations build and prisma/schema.prisma must describe the same tables, columns, keys and indexes.
// CHECK constraints and partial indexes exist only in the migrations; Prisma does not compare those.
test("the migrations and the schema agree", async () => {
  const { stdout } = await promisify(execFile)("node_modules/.bin/prisma", ["migrate", "diff", "--from-url", process.env.DATABASE_URL!, "--to-schema-datamodel", "prisma/schema.prisma", "--script"], { timeout: 60_000 });
  assert.equal(stdout.trim(), "-- This is an empty migration.");
});
