import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

// UI/UX audit Phase 8 (W5, W6): deploys pin the commit's image and roll back when it is unhealthy; the runtime image
// carries only what production runs.

const read = (p: string) => readFileSync(p, "utf8");
const deploy = read(".github/workflows/deploy.yml");
const remote = deploy.slice(deploy.indexOf("remote=$(cat <<'REMOTE'"), deploy.indexOf("          REMOTE\n          )"));

test("W5: the deploy runs this commit's image, never whatever :latest points to in the registry", () => {
  assert.match(deploy, /IMAGE_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(deploy, /IMAGE_SHA=\$\(printf '%q' "\$IMAGE_SHA"\)/, "passed to the server shell-quoted");
  assert.match(remote, /sudo docker pull "\$image:\$IMAGE_SHA"/);
  assert.match(remote, /sudo docker tag "\$image:\$IMAGE_SHA" "\$image:latest"/);
  assert.doesNotMatch(remote, /docker compose pull/, "no registry :latest pull");
  assert.match(deploy, /ghcr\.io\/eakpustak\/eakos:\$\{\{ github\.sha \}\}/, "every build is published under its SHA");
});

test("W5: the running image is remembered first, and an unhealthy deploy puts it back", () => {
  const prev = remote.indexOf('prev=$(sudo docker image inspect --format "{{.Id}}" "$image:latest"');
  assert.ok(prev > 0 && prev < remote.indexOf('sudo docker pull "$image:$IMAGE_SHA"'), "previous image recorded before the pull");
  assert.match(remote, /if wait_healthy; then echo "Deployed \$IMAGE_SHA"; exit 0; fi/);
  assert.match(remote, /sudo docker tag "\$prev" "\$image:latest"\n\s+sudo docker compose up -d --no-build app/);
  // A rollback still fails the job, so a broken commit never looks deployed.
  assert.match(remote, /Rollback did not become healthy either\."; fi\n\s+exit 1/);
  assert.match(remote, /if \[ -z "\$prev" \]; then echo "No previous image to roll back to\."; exit 1; fi/);
});

test("W5: the remote deploy script is valid shell, and the build reuses its cache", () => {
  const script = remote.split("\n").slice(1).map((l) => l.replace(/^ {10}/, "")).join("\n");
  const r = spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(deploy, /cache-from: type=gha\n\s+cache-to: type=gha,mode=max/);
});

test("W6: the runtime stage copies only what production runs, owned by node at copy time", () => {
  const df = read("Dockerfile");
  const run = df.slice(df.indexOf("FROM base AS run"));
  assert.doesNotMatch(run, /COPY --from=build \/app \/app/, "not the whole build directory");
  assert.doesNotMatch(run, /chown -R/, "no recursive chown layer");
  for (const p of ["node_modules", ".next", "prisma", "scripts", "assets", "deploy"]) {
    assert.match(run, new RegExp(`COPY --from=build --chown=node:node (--chmod=755 )?/app/${p.replace(".", "\\.")} `), `copies ${p}`);
  }
  assert.match(run, /COPY --from=build --chown=node:node \/app\/package\.json \/app\/next\.config\.mjs \.\//);
  for (const p of ["lib", "tests", "docs", "app "]) assert.ok(!run.includes(`/app/${p}`), `does not copy ${p.trim()}`);
  // Dev dependencies are dropped after the build; the Prisma client is generated again so the entrypoint's migrate works.
  assert.match(df, /npm run build \\\n\s+&& npm prune --omit=dev \\\n\s+&& npx prisma generate/);
  assert.match(read("deploy/entrypoint.sh"), /npx prisma migrate deploy/);
  const pkg = JSON.parse(read("package.json"));
  assert.ok(pkg.dependencies.prisma && pkg.dependencies["@prisma/client"] && pkg.dependencies.bcryptjs, "what the entrypoint and bootstrap need stays after the prune");
  // Every folder the runtime reads from disk is copied: PDF fonts.
  assert.match(read("lib/pdf-document.ts"), /path\.join\(process\.cwd\(\), "assets", "fonts"\)/);
  assert.ok(!existsSync("public") || run.includes("/app/public"), "a public/ folder, if one is added, must be copied too");
});

test("production deploys only when a person starts it, and only from main", () => {
  const on = deploy.slice(deploy.indexOf("\non:"), deploy.indexOf("\npermissions:"));
  assert.match(on, /^\non:\n  workflow_dispatch:\n$/, "no other trigger");
  assert.match(deploy, /verify:\n(\s+#[^\n]*\n)*\s+if: github\.ref == 'refs\/heads\/main'/);
  assert.match(deploy, /deploy:\n\s+needs: verify/, "skipped when verify is skipped, stopped when it fails");
  assert.match(read(".github/workflows/test.yml"), /push:\n\s+branches:\n\s+- main/, "main is still tested after a merge");
});
