import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSchema, type Field } from "./helpers/schema";

/**
 * `prisma validate` is not part of `npm test`, and a relation whose back-relation sits on the wrong model (GithubRepo.project
 * pointing at Project while `githubRepos` was written on Department) only fails there. This reads schema.prisma and checks the
 * same pairing rules Prisma enforces, so such a slip fails here first. It does not replace `prisma validate`.
 */

const schema = parseSchema(readFileSync("prisma/schema.prisma", "utf8"));
const relations = schema.fields.filter((f) => schema.models.has(f.type));

test("schema parser sees the models this check depends on", () => {
  for (const name of ["User", "Department", "Project", "GithubRepo", "LauncherApp", "LauncherGrant", "LauncherEvent"]) assert.ok(schema.models.has(name), name);
  assert.ok(relations.length > 100, "relation fields were found");
});

test("every relation has exactly one matching field on the model it points to", () => {
  const problems: string[] = [];
  const groups = new Map<string, Field[]>();
  for (const f of relations) {
    const [a, b] = [f.model, f.type].sort();
    const key = `${f.relName ?? "#"}|${a}|${b}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(f);
  }
  for (const [key, fs] of groups) {
    if (fs.length !== 2) { problems.push(`${key}: ${fs.length} field(s) ${fs.map((f) => `${f.model}.${f.name}`).join(", ")}; expected exactly 2`); continue; }
    const [x, y] = fs;
    if (x.model === x.type) { // self relation: two fields on one model
      if (!x.relName) problems.push(`${x.model}: a self relation needs a name`);
      continue;
    }
    if (x.model === y.model) problems.push(`${key}: both fields are on ${x.model}`);
    if (x.type !== y.model || y.type !== x.model) problems.push(`${key}: ${x.model}.${x.name} and ${y.model}.${y.name} do not point at each other`);
    if (x.fields && y.fields) problems.push(`${key}: both sides define fields/references`);
    if (x.list && y.list && (x.fields || y.fields)) problems.push(`${key}: a list side cannot hold fields`);
  }
  assert.deepEqual(problems, []);
});

test("relation fields and references name columns that exist", () => {
  const cols = (model: string) => new Set(schema.fields.filter((f) => f.model === model).map((f) => f.name));
  const problems: string[] = [];
  for (const f of relations) {
    if (!f.fields) continue;
    for (const c of f.fields) if (!cols(f.model).has(c)) problems.push(`${f.model}.${f.name}: fields [${c}] is not a field of ${f.model}`);
    for (const c of f.references ?? []) if (!cols(f.type).has(c)) problems.push(`${f.model}.${f.name}: references [${c}] is not a field of ${f.type}`);
    if (f.list) problems.push(`${f.model}.${f.name}: a list cannot hold fields`);
  }
  assert.deepEqual(problems, []);
});

test("GithubRepo is linked to Project and Department has no GitHub field", () => {
  const onProject = schema.fields.find((f) => f.model === "Project" && f.type === "GithubRepo");
  assert.ok(onProject?.list, "Project.githubRepos exists and is a list");
  assert.equal(schema.fields.find((f) => f.model === "GithubRepo" && f.name === "project")?.type, "Project");
  assert.equal(schema.fields.find((f) => f.model === "Department" && f.type === "GithubRepo"), undefined);
});

test("every non-scalar field type is a model or an enum", () => {
  const scalars = new Set(["String", "Int", "Boolean", "DateTime", "Float", "Decimal", "Json", "BigInt", "Bytes"]);
  const unknown = schema.fields.filter((f) => !scalars.has(f.type) && !schema.models.has(f.type) && !schema.enums.has(f.type)).map((f) => `${f.model}.${f.name}: ${f.type}`);
  assert.deepEqual(unknown, []);
});
