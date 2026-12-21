import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FORBIDDEN_PATTERNS } from "../scripts/upstream-patterns.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const skillsDir = join(root, "skills");
const skillNames = readdirSync(skillsDir).filter((name) => statSync(join(skillsDir, name)).isDirectory());

function walkMarkdown(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkMarkdown(full));
    else if (entry.name.endsWith(".md")) files.push(full);
  }
  return files;
}

const skillMarkdown = walkMarkdown(skillsDir);
const agentsDir = join(root, "agents");
const agentFiles = readdirSync(agentsDir).filter((name) => name.endsWith(".md"));
const docFiles = [
  join(root, "README.md"),
  join(root, "CONTRIBUTING.md"),
  ...skillMarkdown,
  ...agentFiles.map((name) => join(agentsDir, name)),
  ...walkMarkdown(join(root, "docs")),
];

test("local Markdown links resolve to real files", () => {
  const linkPattern = /\[[^\]]*\]\(([^)]+)\)/g;
  for (const file of docFiles) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(linkPattern)) {
      const raw = match[1].trim();
      if (raw === "" || /^(https?:|mailto:|#)/.test(raw)) continue;
      const target = raw.replace(/[?#].*$/, "");
      if (target === "") continue;
      assert.ok(existsSync(join(dirname(file), target)), `${file}: broken local link ${raw}`);
    }
  }
});

test("every skill has name and description frontmatter", () => {
  for (const name of skillNames) {
    const text = readFileSync(join(skillsDir, name, "SKILL.md"), "utf8");
    assert.match(text, /^---\r?\n/, `${name}: missing frontmatter`);
    assert.match(text, new RegExp(`\\r?\\nname:\\s*${name}\\r?\\n`), `${name}: wrong frontmatter name`);
    assert.match(text, /\r?\ndescription:\s*\S/, `${name}: missing description`);
  }
});

function frontmatterOf(text) {
  return text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
}

test("bundled skills are hidden from the model catalog", () => {
  for (const name of skillNames) {
    const text = readFileSync(join(skillsDir, name, "SKILL.md"), "utf8");
    const hidden = /^disable-model-invocation:\s*true$/m.test(frontmatterOf(text));
    if (name === "setup-pstack") {
      assert.equal(hidden, false, "setup-pstack must stay visible");
    } else {
      assert.equal(hidden, true, `${name}: missing disable-model-invocation`);
    }
  }
});

test("skills do not reference Cursor-specific tooling", () => {
  for (const file of skillMarkdown) {
    const text = readFileSync(file, "utf8");
    for (const { regex } of FORBIDDEN_PATTERNS) {
      assert.doesNotMatch(text, regex, `${file}: Cursor-specific reference ${regex}`);
    }
  }
});

test("poteto-mode autonomy matches Cursor", () => {
  const text = readFileSync(join(skillsDir, "poteto-mode", "SKILL.md"), "utf8");
  const autonomy = text.match(/## Autonomy\r?\n([\s\S]*?)\r?\n## /)?.[1] ?? "";
  assert.match(autonomy, /Reversible work and external actions/);
  assert.match(autonomy, /Always pause\*\* for irreversible writes/);
  assert.doesNotMatch(autonomy, /PR creation or updates/);
  assert.doesNotMatch(autonomy, /CI triggers/);
  assert.doesNotMatch(autonomy, /\bmerges\b/);
});

test("poteto-help documents the sticky commands, recipes, install, and reframe", () => {
  const text = readFileSync(join(skillsDir, "poteto-help", "SKILL.md"), "utf8");
  assert.match(text, /\[`reframe`\]\(\.\.\/reframe\/SKILL\.md\)/);
  assert.match(text, /Lean 4/);
  assert.match(text, /--poteto-mode/);
  assert.match(text, /\/poteto-mode sticky \[task\]/);
  assert.match(text, /\/poteto-mode off/);
  assert.match(text, /\/poteto-mode status/);
  assert.doesNotMatch(text, /\/poteto-mode on\b/);
  assert.doesNotMatch(text, /\/poteto-mode disable\b/);
  assert.doesNotMatch(text, /\/poteto-mode stop\b/);
  assert.match(text, /\[`no-prose`\]\(\.\.\/no-prose\/SKILL\.md\)/);
  assert.match(text, /omp plugin install omp-pstack@omp-pstack/);
  assert.match(text, /omp plugin install omp-pstack@sencha930511/);

  const recipes = readFileSync(join(skillsDir, "poteto-help", "references", "recipes.md"), "utf8");
  assert.doesNotMatch(recipes, /\/skill:poteto-mode/);
  assert.match(recipes, /\/poteto-mode sticky <task>/);
  assert.match(recipes, /\/skill:reframe/);
  assert.match(recipes, /\/skill:no-prose/);

  const reflect = readFileSync(join(skillsDir, "reflect", "SKILL.md"), "utf8");
  assert.match(reflect, /\.omp\/skills\/<skill>\//);
  assert.match(reflect, /~\/\.omp\/agent\/skills\/<skill>\//);
  assert.match(reflect, /~\/\.omp\/profiles\/<name>\/agent\/skills\/<skill>\//);

  const setup = readFileSync(join(skillsDir, "setup-pstack", "SKILL.md"), "utf8");
  assert.match(setup, /slow:\s*anthropic\/claude-opus-5\.5/);
  assert.match(setup, /smol:\s*openai\/gpt-5\.4-mini/);

  const recall = readFileSync(join(skillsDir, "recall", "SKILL.md"), "utf8");
  assert.doesNotMatch(recall, /\bls -t\b/);
  assert.match(recall, /archive\.sessions/);
});

test("setup writes reasoning levels and autonomous run uses sticky plus /loop", () => {
  const setup = readFileSync(join(skillsDir, "setup-pstack", "SKILL.md"), "utf8");
  assert.match(setup, /model:level/);
  assert.match(setup, /xhigh/);
  assert.match(setup, /When it is on, remove `task` from `task\.agentModelOverrides`/);
  assert.match(setup, /`scout` and `reviewer` are built-in agents that use the `smol` and `slow` roles/);
  assert.match(
    setup,
    /perCallModelAllow:\n\s+- anthropic\/claude-opus-5\.5\n\s+- openai\/gpt-5\.4-mini/,
  );

  const autonomous = readFileSync(join(skillsDir, "poteto-mode", "playbooks", "autonomous-run.md"), "utf8");
  assert.doesNotMatch(autonomous, /\/goal\b/);
  assert.doesNotMatch(autonomous, /context compaction/);
  assert.match(autonomous, /\/poteto-mode sticky/);
  assert.match(autonomous, /\/loop \[count\|duration\] --until/);
  assert.match(autonomous, /total limit, not the interval/);

  const overnight = readFileSync(join(root, "docs", "guide", "07-overnight.md"), "utf8");
  assert.doesNotMatch(overnight, /\/goal\b/);
  assert.doesNotMatch(overnight, /context compaction/);
  assert.match(overnight, /\/poteto-mode sticky/);
  assert.match(overnight, /TUI-only/);
  assert.match(overnight, /total limit, not the interval/);
  assert.doesNotMatch(setup, /Re-read/);

  const potetoMode = readFileSync(join(skillsDir, "poteto-mode", "SKILL.md"), "utf8");
  assert.doesNotMatch(potetoMode, /only when the job is urgent/);

  const swarm = readFileSync(join(skillsDir, "swarm", "SKILL.md"), "utf8");
  assert.doesNotMatch(swarm, /serialize the writers/);
});

test("reflect edits a copied skill and no-comments keeps comment-sicko", () => {
  const reflect = readFileSync(join(skillsDir, "reflect", "SKILL.md"), "utf8");
  assert.match(reflect, /Never edit a skill inside omp's plugin install directory/);
  assert.match(reflect, /Before approval, show its destination/);
  assert.match(reflect, /After approval, copy the skill folder there and edit the copy/);

  const noComments = readFileSync(join(skillsDir, "no-comments", "SKILL.md"), "utf8");
  assert.match(noComments, /agent: "comment-sicko"/);
  assert.match(noComments, /reasoning level/);
  assert.match(noComments, /poteto-mode/);
  assert.doesNotMatch(noComments, /Do not pick a different agent or model/);
});

test("formal verification skills keep upstream trigger phrases and explicit /skill: body links", () => {
  for (const name of [
    "create-formal-verification-skill",
    "maintain-formal-verification-skill",
    "statechart",
  ]) {
    const text = readFileSync(join(skillsDir, name, "SKILL.md"), "utf8");
    assert.match(frontmatterOf(text), new RegExp(`/${name}\\b`));
    assert.doesNotMatch(frontmatterOf(text), new RegExp(`/skill:${name}\\b`));
  }
  const createFv = readFileSync(join(skillsDir, "create-formal-verification-skill", "SKILL.md"), "utf8");
  assert.match(createFv, /\/skill:statechart\b/);
  assert.match(createFv, /\/skill:maintain-formal-verification-skill\b/);
  const maintainFv = readFileSync(join(skillsDir, "maintain-formal-verification-skill", "SKILL.md"), "utf8");
  assert.match(maintainFv, /\/skill:create-formal-verification-skill\b/);
});

test("how, arena, maintain-verification-skill, and show-me use the default task worker", () => {
  const how = readFileSync(join(skillsDir, "how", "SKILL.md"), "utf8");
  assert.match(how, /Spawn one default `task` worker \(omit `agent`\)/);
  assert.match(how, /not to edit files/);
  assert.doesNotMatch(how, /\bscout\b/);

  const arena = readFileSync(join(skillsDir, "arena", "SKILL.md"), "utf8");
  const phaseC = arena.match(/## Phase C: Cross-judge\r?\n([\s\S]*?)\r?\n## /)?.[1] ?? "";
  assert.match(phaseC, /default `task` worker judge/);
  assert.doesNotMatch(phaseC, /\bscout\b/);

  const maintain = readFileSync(join(skillsDir, "maintain-verification-skill", "SKILL.md"), "utf8");
  assert.match(maintain, /One default `task` worker per feature file/);
  assert.doesNotMatch(maintain, /\bscout\b/);

  const showMe = readFileSync(join(skillsDir, "show-me-your-work", "SKILL.md"), "utf8");
  assert.match(showMe, /spawn a default `task` worker \(omit `agent`\)/);
  assert.match(showMe, /task\.perCallModel: "on"/);
  assert.match(showMe, /record the model actually used/);
  assert.doesNotMatch(showMe, /\bscout\b/);

  const interrogate = readFileSync(join(skillsDir, "interrogate", "SKILL.md"), "utf8");
  const fanOut = interrogate.match(/## Fan out\r?\n([\s\S]*?)\r?\n## /)?.[1] ?? "";
  assert.doesNotMatch(fanOut, /agent:\s*"task"/);
  assert.doesNotMatch(fanOut, /poteto-agent/);
  assert.match(fanOut, /Omit `agent`/);
});

test("arena and swarm pass per-call models when enabled", () => {
  const arena = readFileSync(join(skillsDir, "arena", "SKILL.md"), "utf8");
  const arenaPhaseA = arena.match(/## Phase A: Frame\r?\n([\s\S]*?)\r?\n## /)?.[1] ?? "";
  const arenaPhaseC = arena.match(/## Phase C: Cross-judge\r?\n([\s\S]*?)\r?\n## /)?.[1] ?? "";
  assert.doesNotMatch(arenaPhaseA, /task\.agentModelOverrides/);
  assert.match(arenaPhaseA, /task\.perCallModel/);
  assert.match(arenaPhaseA, /narrowed by `task\.perCallModelAllow` if set/);
  assert.doesNotMatch(arenaPhaseC, /task\.agentModelOverrides/);
  assert.match(arenaPhaseC, /task\.perCallModel/);
  assert.match(arenaPhaseC, /rubric/);
  assert.match(arenaPhaseC, /candidate/i);
  assert.match(arenaPhaseC, /score/i);

  const swarm = readFileSync(join(skillsDir, "swarm", "SKILL.md"), "utf8");
  const swarmPhaseA = swarm.match(/## Phase A: Frame\r?\n([\s\S]*?)\r?\n## /)?.[1] ?? "";
  const swarmPhaseB = swarm.match(/## Phase B: Fan out\r?\n([\s\S]*?)\r?\n## /)?.[1] ?? "";
  assert.doesNotMatch(swarmPhaseA, /task\.agentModelOverrides/);
  assert.match(swarmPhaseA, /task\.perCallModel/);
  assert.match(swarmPhaseA, /narrowed by `task\.perCallModelAllow` if set/);
  assert.match(swarmPhaseB, /task\.isolation\.apply/);
});

test("worktree-cleanup and autopilot-full use omp session state", () => {
  const worktree = readFileSync(join(skillsDir, "poteto-mode", "playbooks", "worktree-cleanup.md"), "utf8");
  assert.doesNotMatch(worktree, /sidebar/);
  assert.match(worktree, /session-pins\.json/);
  assert.match(worktree, /archive\.grep/);

  const autopilot = readFileSync(join(skillsDir, "poteto-mode", "playbooks", "autopilot-full.md"), "utf8");
  assert.doesNotMatch(autopilot, /VM dies/);
  assert.doesNotMatch(autopilot, /root agent's store/);
  assert.match(autopilot, /decision log/);
});

test("poteto-mode carries the omp header and hide-mode rule", () => {
  const text = readFileSync(join(skillsDir, "poteto-mode", "SKILL.md"), "utf8");
  assert.match(text, /Poteto Mode is active for this session/);
  assert.match(text, /\/skill:<name>/);
  assert.match(text, /skill:\/\/<name>/);
  assert.doesNotMatch(text, /SKILL-INDEX/);
});

test("every bundled agent has matching name and description frontmatter", () => {
  assert.ok(agentFiles.includes("poteto-agent.md"), "missing poteto-agent.md");
  assert.ok(agentFiles.includes("comment-sicko.md"), "missing comment-sicko.md");
  for (const file of agentFiles) {
    const name = file.slice(0, -3);
    const text = readFileSync(join(agentsDir, file), "utf8");
    assert.match(text, /^---\r?\n/, `${file}: missing frontmatter`);
    assert.match(text, new RegExp(`\\r?\\nname:\\s*${name}\\r?\\n`), `${file}: wrong frontmatter name`);
    assert.match(text, /\r?\ndescription:\s*\S/, `${file}: missing description`);
  }
});

test("package.json omp manifest declares the extension entry", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.ok(Array.isArray(pkg.omp?.extensions) && pkg.omp.extensions.length > 0, "missing omp.extensions");
  for (const rel of pkg.omp.extensions) {
    const target = join(root, rel);
    assert.ok(existsSync(target), `missing omp manifest target: ${rel}`);
  }
});

test("agents use only supported omp frontmatter fields", () => {
  for (const file of agentFiles) {
    const text = readFileSync(join(agentsDir, file), "utf8");
    for (const field of ["system-prompt:", "spawning:", "auto-exit:"]) {
      assert.doesNotMatch(text, new RegExp(`\\r?\\n${field}`), `${file}: unsupported frontmatter field ${field}`);
    }
  }

  const poteto = readFileSync(join(agentsDir, "poteto-agent.md"), "utf8");
  assert.match(frontmatterOf(poteto), /\r?\nspawns:\s*"\*"\s*(\r?\n|$)/);
  assert.match(frontmatterOf(poteto), /\r?\nautoloadSkills:\s*\r?\n\s*-\s*poteto-mode\b/);
  assert.match(poteto, /skill:\/\/omp-pstack\/poteto-mode~2/);

  const sicko = readFileSync(join(agentsDir, "comment-sicko.md"), "utf8");
  assert.doesNotMatch(sicko, /\r?\nspawns:/);
  assert.doesNotMatch(sicko, /\r?\ntools:/);
  assert.match(frontmatterOf(sicko), /\r?\nreadSummarize:\s*false\s*(\r?\n|$)/);

  const showMe = readFileSync(join(skillsDir, "show-me-your-work", "SKILL.md"), "utf8");
  assert.match(showMe, /task\.perCallModel: "on"/);
  assert.match(showMe, /record the model actually used/);
});

test("skills do not keep stale porting paths", () => {
  const stale = [
    "agent-transcripts/",
    "packages/pi-pstack",
    "inherit-parent",
    "explore (read-only",
    ".pi/skills",
    "~/.pi/agent/skills",
    "pi-goal-x",
    "a user question tool",
    "only if it is registered",
    "when registered; otherwise read this SKILL.md by path",
  ];
  for (const file of skillMarkdown) {
    const text = readFileSync(file, "utf8");
    for (const marker of stale) {
      assert.ok(!text.includes(marker), `${file}: stale porting text ${marker}`);
    }
    assert.doesNotMatch(text, /\bin pi\b/, `${file}: stale pi-specific phrasing`);
  }
});

test("bundled runtime scripts keep executable bits on POSIX", { skip: process.platform === "win32" }, () => {
  for (const rel of [
    "skills/statechart/scripts/statechart",
    "skills/poteto-mode/scripts/worktree-audit.sh",
    "skills/poteto-mode/scripts/watch-pr/watch-pr",
    "skills/show-me-your-work/scripts/log.sh",
  ]) {
    assert.notEqual(statSync(join(root, rel)).mode & 0o111, 0, `${rel}: missing executable bit`);
  }
});

test("worktree-audit.sh handles title-first headers, shared session dir, additionalDirectories, missing rg/jq, and bun without node", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "omp-pstack-wt-audit-"));
  const cleanBins = [];
  try {
    const repo = join(dir, "repo");
    const wt = join(dir, "wt-feature");
    const wtOpenPr = join(dir, "wt-open-pr");
    const sessionsDir = join(dir, "sessions");
    mkdirSync(repo, { recursive: true });
    mkdirSync(sessionsDir, { recursive: true });

    const git = (args, cwd = repo) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    git(["init", "-b", "main"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.com"]);
    writeFileSync(join(repo, "README.md"), "init\n");
    git(["add", "README.md"]);
    git(["commit", "-m", "init"]);
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    git(["worktree", "add", "-b", "feat/x", wt]);
    git(["worktree", "add", "-b", "feat/open-pr", wtOpenPr]);

    const realDir = dirname(git(["rev-parse", "--show-toplevel"], repo));
    const realRepo = git(["rev-parse", "--show-toplevel"], repo);
    const realWt = git(["rev-parse", "--show-toplevel"], wt);
    const realWtOpenPr = git(["rev-parse", "--show-toplevel"], wtOpenPr);
    const titleSlot = (title, pad = "   ") =>
      `${JSON.stringify({
        type: "title",
        v: 1,
        title,
        updatedAt: "2026-11-27T00:00:00.000Z",
        pad,
      })}\n`;

    const activeSession = join(sessionsDir, "active.jsonl");
    const foreignSession = join(sessionsDir, "foreign.jsonl");
    const siblingSession = join(sessionsDir, "sibling.jsonl");
    const ancestorSession = join(sessionsDir, "ancestor.jsonl");
    const legacySession = join(sessionsDir, "legacy.jsonl");

    writeFileSync(
      activeSession,
      `${titleSlot("active")}${JSON.stringify({ type: "session", version: 3, id: "active", cwd: realRepo })}\n`,
    );
    writeFileSync(
      foreignSession,
      `${titleSlot("foreign")}${JSON.stringify({ type: "session", version: 3, id: "foreign", cwd: "/tmp/unrelated-project" })}\n{"cwd":"${realWt}/src"}\n`,
    );

    const stubBin = join(dir, "stub-bin");
    mkdirSync(stubBin, { recursive: true });
    const fakeGh = join(stubBin, "gh");
    writeFileSync(fakeGh, '#!/bin/sh\necho \'[{"number":42,"state":"OPEN","headRefName":"feat/open-pr"}]\'\n');
    chmodSync(fakeGh, 0o755);

    const buildFilteredPath = (excludedCommands) => {
      const pathParts = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
      const filteredParts = [stubBin];
      for (const part of pathParts) {
        if (!existsSync(part)) continue;
        if (excludedCommands.some((cmd) => existsSync(join(part, cmd)))) {
          const cleanDir = mkdtempSync(join(dir, "clean-bin-"));
          cleanBins.push(cleanDir);
          for (const entry of readdirSync(part)) {
            if (excludedCommands.includes(entry)) continue;
            symlinkSync(join(part, entry), join(cleanDir, entry));
          }
          filteredParts.push(cleanDir);
        } else {
          filteredParts.push(part);
        }
      }
      return filteredParts.join(delimiter);
    };

    const noRgPath = buildFilteredPath(["rg"]);
    const noRgJqPath = buildFilteredPath(["rg", "jq"]);
    const withRgPath = buildFilteredPath(["gh"]);
    const script = join(root, "skills", "poteto-mode", "scripts", "worktree-audit.sh");
    const runAudit = (envPath) =>
      execFileSync("bash", [script, "-b", "origin/main", repo], {
        env: {
          ...process.env,
          PATH: envPath,
          PI_SESSION_FILE: activeSession,
        },
        encoding: "utf8",
      });

    const isolatedOutput = runAudit(noRgPath);
    const isolatedRow = isolatedOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.ok(isolatedRow, `expected row for ${realWt} in:\n${isolatedOutput}`);
    const isolatedCols = isolatedRow.split("\t");
    assert.equal(isolatedCols[6], "-", `foreign session must not leak LAST_CHAT: ${isolatedRow}`);
    assert.equal(isolatedCols[7], "safe", `foreign session must not hold worktree: ${isolatedRow}`);

    const noNodePath = buildFilteredPath(["node"]);
    const noNodeOutput = runAudit(noNodePath);
    const noNodeRow = noNodeOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.ok(noNodeRow, `expected row with bun but no node in:\n${noNodeOutput}`);
    assert.equal(noNodeRow.split("\t")[7], "safe", `bun-only audit row must classify worktree: ${noNodeRow}`);

    const noJsPath = buildFilteredPath(["node", "bun"]);
    let noJsError;
    try {
      runAudit(noJsPath);
    } catch (error) {
      noJsError = error;
    }
    assert.ok(noJsError, "expected worktree-audit.sh to fail without node or bun");
    assert.match(String(noJsError.stderr), /node or bun is required/);

    const openPrRow = isolatedOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWtOpenPr}`));
    assert.ok(openPrRow, `expected open PR row for ${realWtOpenPr} in:\n${isolatedOutput}`);
    assert.equal(openPrRow.split("\t")[5], "#42/open");
    assert.equal(openPrRow.split("\t")[7], "hold-open-pr");

    const openPrNoRgJq = runAudit(noRgJqPath).split(/\r?\n/).find((line) => line.endsWith(`\t${realWtOpenPr}`));
    assert.ok(openPrNoRgJq, `expected open PR row without rg/jq`);
    assert.equal(openPrNoRgJq.split("\t")[5], "#42/open");
    assert.equal(openPrNoRgJq.split("\t")[7], "hold-open-pr");

    writeFileSync(
      siblingSession,
      `${titleSlot("sibling")}${JSON.stringify({ type: "session", version: 3, id: "sibling", cwd: realWt })}\n{"tool":"bash","cwd":"${realWt}/src"}\n`,
    );
    const sameRepoOutput = runAudit(noRgPath);
    const row = sameRepoOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.ok(row, `expected row for ${realWt} in:\n${sameRepoOutput}`);
    const cols = row.split("\t");
    assert.match(cols[6] ?? "", /^\d{4}-\d{2}-\d{2}$/, `expected LAST_CHAT date in row: ${row}`);
    assert.equal(cols[7], "verify-recent-chat", `expected verify-recent-chat bucket in row: ${row}`);

    const noRgJqOutput = runAudit(noRgJqPath);
    const noRgJqRow = noRgJqOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.ok(noRgJqRow, `expected row without rg/jq in:\n${noRgJqOutput}`);
    assert.equal(noRgJqRow.split("\t")[7], "verify-recent-chat");

    rmSync(siblingSession);
    writeFileSync(
      ancestorSession,
      `${titleSlot("workspace")}${JSON.stringify({ type: "session", version: 3, id: "ancestor", cwd: realDir })}\n{"tool":"bash","cwd":"${realWt}/src"}\n`,
    );
    const bareAncestorRow = runAudit(noRgPath).split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(bareAncestorRow?.split("\t")[6], "-", `broad parent cwd session must stay excluded: ${bareAncestorRow}`);
    assert.equal(bareAncestorRow?.split("\t")[7], "safe", `broad parent cwd session must stay excluded: ${bareAncestorRow}`);
    const bareAncestorNoRgJq = runAudit(noRgJqPath).split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(bareAncestorNoRgJq?.split("\t")[7], "safe");

    writeFileSync(
      ancestorSession,
      `${titleSlot("workspace-added")}${JSON.stringify({
        type: "session",
        version: 3,
        id: "ancestor",
        cwd: realDir,
        additionalDirectories: [realRepo],
      })}\n{"tool":"bash","cwd":"${realWt}/src"}\n`,
    );
    const addedDirRow = runAudit(noRgPath).split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(addedDirRow?.split("\t")[7], "verify-recent-chat", `additionalDirectories repo session must be scanned: ${addedDirRow}`);
    const addedDirNoRgJq = runAudit(noRgJqPath).split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(addedDirNoRgJq?.split("\t")[7], "verify-recent-chat");

    rmSync(ancestorSession);
    writeFileSync(
      legacySession,
      `${JSON.stringify({ type: "session", id: "legacy", cwd: realWt })}\n{"tool":"bash","cwd":"${realWt}/src"}\n`,
    );
    const legacyRow = runAudit(noRgJqPath).split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(legacyRow?.split("\t")[7], "verify-recent-chat", `legacy line-1 header must remain supported: ${legacyRow}`);

    const ompAgentDir = join(dir, "omp-agent");
    const encodeLegacy = (p) => `--${p.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
    const mainBucket = join(ompAgentDir, "sessions", encodeLegacy(realRepo));
    const wtBucket = join(ompAgentDir, "sessions", encodeLegacy(realWt));
    const foreignBucket = join(ompAgentDir, "sessions", encodeLegacy("/tmp/unrelated-project"));
    mkdirSync(mainBucket, { recursive: true });
    mkdirSync(wtBucket, { recursive: true });
    mkdirSync(foreignBucket, { recursive: true });
    const mainBucketSession = join(mainBucket, "main.jsonl");
    writeFileSync(
      mainBucketSession,
      `${titleSlot("main")}${JSON.stringify({ type: "session", version: 3, id: "main", cwd: realRepo })}\n`,
    );
    writeFileSync(
      join(wtBucket, "wt.jsonl"),
      `${titleSlot("wt")}${JSON.stringify({ type: "session", version: 3, id: "wt", cwd: realWt })}\n{"tool":"bash","cwd":"${realWt}/src"}\n`,
    );
    writeFileSync(
      join(foreignBucket, "foreign.jsonl"),
      `${titleSlot("foreign")}${JSON.stringify({ type: "session", version: 3, id: "foreign", cwd: "/tmp/unrelated-project" })}\n{"cwd":"${realWt}/src"}\n`,
    );

    const siblingBucketOutput = execFileSync("bash", [script, "-b", "origin/main", repo], {
      env: {
        ...process.env,
        PATH: noRgJqPath,
        PI_CODING_AGENT_DIR: ompAgentDir,
        PI_SESSION_FILE: mainBucketSession,
      },
      encoding: "utf8",
    });
    const siblingBucketRow = siblingBucketOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(
      siblingBucketRow?.split("\t")[7],
      "verify-recent-chat",
      `sibling worktree bucket under sessions/ must be scanned: ${siblingBucketRow}`,
    );

    rmSync(join(wtBucket, "wt.jsonl"));
    const nestedCwd = join(realWt, "sub");
    const tmpRelative = relative(realpathSync(tmpdir()), nestedCwd);
    const nestedBucket = join(ompAgentDir, "sessions", `-tmp${tmpRelative.replace(/[/\\:]/g, "-")}`);
    mkdirSync(nestedBucket, { recursive: true });
    writeFileSync(
      join(nestedBucket, "nested.jsonl"),
      `${titleSlot("nested", "x".repeat(16385))}${JSON.stringify({ type: "session", version: 3, id: "nested", cwd: join(realWt, "sub") })}\n{"tool":"bash","cwd":"${realWt}/sub/src"}\n`,
    );
    const nestedBucketOutput = execFileSync("bash", [script, "-b", "origin/main", repo], {
      env: {
        ...process.env,
        PATH: noRgJqPath,
        PI_CODING_AGENT_DIR: ompAgentDir,
        PI_SESSION_FILE: mainBucketSession,
      },
      encoding: "utf8",
    });
    const nestedBucketRow = nestedBucketOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(
      nestedBucketRow?.split("\t")[7],
      "verify-recent-chat",
      `subdirectory session in a nested bucket must be read past the 16 KiB header budget: ${nestedBucketRow}`,
    );

    const nestedRgOutput = execFileSync("bash", [script, "-b", "origin/main", repo], {
      env: {
        ...process.env,
        PATH: withRgPath,
        PI_CODING_AGENT_DIR: ompAgentDir,
        PI_SESSION_FILE: mainBucketSession,
      },
      encoding: "utf8",
    });
    const nestedRgRow = nestedRgOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(
      nestedRgRow?.split("\t")[7],
      "verify-recent-chat",
      `rg path must also find the nested bucket session: ${nestedRgRow}`,
    );

    const unsetEnv = { ...process.env, PATH: noRgJqPath, PI_CODING_AGENT_DIR: ompAgentDir };
    delete unsetEnv.PI_SESSION_FILE;
    const unsetSessionOutput = execFileSync("bash", [script, "-b", "origin/main", repo], {
      env: unsetEnv,
      encoding: "utf8",
    });
    const unsetSessionRow = unsetSessionOutput.split(/\r?\n/).find((line) => line.endsWith(`\t${realWt}`));
    assert.equal(
      unsetSessionRow?.split("\t")[7],
      "verify-recent-chat",
      `unset PI_SESSION_FILE should scan repo buckets under agentDir/sessions: ${unsetSessionRow}`,
    );
  } finally {
    for (const d of cleanBins) rmSync(d, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("watch-pr bootstrap uses a writable cache and re-execs with NODE_PATH", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "omp-pstack-bootstrap-"));
  try {
    const scripts = join(root, "skills", "poteto-mode", "scripts");
    const key = createHash("sha256")
      .update(readFileSync(join(scripts, "package.json")))
      .update("\0")
      .update(readFileSync(join(scripts, "bun.lock")))
      .digest("hex");
    const writeCache = (cacheRoot) => {
      const cacheDir = join(cacheRoot, "omp-pstack", "poteto-mode-tools", key);
      const commanderDir = join(cacheDir, "node_modules", "commander");
      mkdirSync(commanderDir, { recursive: true });
      writeFileSync(
        join(commanderDir, "package.json"),
        `${JSON.stringify({ name: "commander", version: "0.0.0", type: "module", main: "index.js", exports: "./index.js" })}\n`,
      );
      writeFileSync(join(commanderDir, "index.js"), "export const fakeCommander = true;\n");
      writeFileSync(join(cacheDir, ".poteto-mode-tools-install-key"), `${key}\n`);
      return cacheDir;
    };
    const probe = join(dir, "probe.ts");
    writeFileSync(
      probe,
      `import { ensureDependenciesInstalled } from ${JSON.stringify(join(scripts, "bootstrap.ts"))};\nif (process.env.FAKE_WIN32 === "1") Object.defineProperty(process, "platform", { value: "win32" });\nensureDependenciesInstalled();\nconst commander = await import("commander");\nconsole.log(JSON.stringify({ nodePath: process.env.NODE_PATH ?? "", fakeCommander: commander.fakeCommander ?? false }));\n`,
    );
    const bunOptions = [process.env.BUN_OPTIONS, "--no-install"].filter(Boolean).join(" ");
    const runProbe = (envOverrides, unset = []) => {
      const env = { ...process.env, NODE_PATH: "", BUN_OPTIONS: bunOptions, ...envOverrides };
      for (const name of unset) delete env[name];
      const output = execFileSync("bun", [probe], { env, encoding: "utf8" }).trim();
      return JSON.parse(output);
    };

    const cacheRoot = join(dir, "cache");
    const cacheDir = writeCache(cacheRoot);
    assert.deepEqual(runProbe({ XDG_CACHE_HOME: cacheRoot }, ["LOCALAPPDATA", "FAKE_WIN32"]), {
      nodePath: join(cacheDir, "node_modules"),
      fakeCommander: true,
    });

    const localAppData = join(dir, "local-app-data");
    const winCacheDir = writeCache(localAppData);
    assert.deepEqual(runProbe({ LOCALAPPDATA: localAppData, FAKE_WIN32: "1" }, ["XDG_CACHE_HOME"]), {
      nodePath: join(winCacheDir, "node_modules"),
      fakeCommander: true,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
