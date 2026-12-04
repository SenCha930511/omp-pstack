import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { checkUpstream } from "./check-upstream.mjs";
import { ackUpstream } from "./sync-ack.mjs";
import { syncUpstream } from "./sync-upstream.mjs";
import { gitBlobSha } from "./upstream-manifest.mjs";

const TEMP_DIRS = [];

after(() => {
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTemp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function writeTree(dir, files) {
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(dir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    if (relative.endsWith(".sh")) fs.chmodSync(target, 0o755);
  }
}

function commitAll(dir, message) {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", message]);
  return {
    sha: git(dir, ["rev-parse", "HEAD"]),
    tree: git(dir, ["rev-parse", "HEAD:pstack/skills"]),
  };
}

function makeUpstream(files) {
  const dir = makeTemp("omp-pstack-sync-upstream-");
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  writeTree(dir, files);
  const head = commitAll(dir, "upstream base");
  return { dir, ...head };
}

function advance(upstream, { write = {}, remove = [], chmod = {} } = {}) {
  writeTree(upstream.dir, write);
  for (const relative of remove) fs.rmSync(path.join(upstream.dir, relative), { force: true });
  for (const [relative, mode] of Object.entries(chmod)) {
    fs.chmodSync(path.join(upstream.dir, relative), mode);
  }
  return commitAll(upstream.dir, "upstream head");
}

function readTree(upstream, sha) {
  const output = git(upstream.dir, ["ls-tree", "-r", sha, "--", "pstack/skills"]);
  const entries = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^(\d{6}) blob ([0-9a-f]{40})\t(.+)$/.exec(line);
    if (match) entries.push({ mode: match[1], blob: match[2], source: match[3] });
  }
  return entries;
}

function createRoot({
  upstream,
  baseSha = upstream.sha,
  baseTree = upstream.tree,
  localFiles = {},
  adaptedSkills = [],
  excludedSkills,
  configPin = baseSha,
}) {
  const root = makeTemp("omp-pstack-sync-root-");
  fs.mkdirSync(path.join(root, ".github"), { recursive: true });
  fs.mkdirSync(path.join(root, "tests"), { recursive: true });
  fs.writeFileSync(path.join(root, "tests", "skills.test.mjs"), "// fixture\n");
  fs.writeFileSync(
    path.join(root, "package.json"),
    `${JSON.stringify({ scripts: { check: "node --test tests/skills.test.mjs" } }, null, 2)}\n`,
  );
  const entries = [];
  const baseSources = new Set();
  for (const upstreamEntry of readTree(upstream, baseSha)) {
    baseSources.add(upstreamEntry.source);
    const target = upstreamEntry.source.replace(/^pstack\/skills\//, "skills/");
    const local = localFiles[target];
    if (local === undefined) {
      entries.push({
        source: upstreamEntry.source,
        target,
        blob: upstreamEntry.blob,
        mode: upstreamEntry.mode,
        rule: "excluded",
        reason: "Not ported in this fixture.",
      });
    } else if (gitBlobSha(Buffer.from(local)) === upstreamEntry.blob) {
      entries.push({
        source: upstreamEntry.source,
        target,
        blob: upstreamEntry.blob,
        mode: upstreamEntry.mode,
        rule: "verbatim",
      });
    } else {
      entries.push({
        source: upstreamEntry.source,
        target,
        blob: upstreamEntry.blob,
        mode: upstreamEntry.mode,
        rule: "local",
        reason: "Fixture adaptation.",
        tests: ["tests/skills.test.mjs"],
      });
    }
  }

  const manifestExcludedSkills = [
    ...new Set(
      entries
        .filter((entry) => entry.rule === "excluded")
        .map((entry) => entry.source.replace(/^pstack\/skills\//, "").split("/")[0]),
    ),
  ];
  fs.writeFileSync(
    path.join(root, ".github", "upstream-sync.json"),
    `${JSON.stringify(
      {
        cursor: {
          repo: "cursor/plugins",
          branch: "main",
          path: "pstack",
          lastSyncedSha: configPin,
          excludedSkills: excludedSkills ?? manifestExcludedSkills,
          adaptedSkills,
        },
      },
      null,
      2,
    )}\n`,
  );

  writeTree(root, localFiles);
  const localOnly = Object.keys(localFiles)
    .filter((target) => !baseSources.has(target.replace(/^skills\//, "pstack/skills/")))
    .map((target) => ({ target, reason: "Local-only fixture file." }));

  const manifest = {
    schema: "omp-pstack.upstream/1",
    source: {
      repository: "https://github.com/cursor/plugins",
      path: "pstack/skills",
      commit: baseSha,
      tree: baseTree,
    },
    entries,
  };
  if (localOnly.length > 0) manifest.localOnly = localOnly;
  fs.writeFileSync(path.join(root, "upstream.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return root;
}

function writeChanged(root, upstream, baseSha, headSha) {
  const changed = git(upstream.dir, ["diff", "--name-status", baseSha, headSha, "--", "pstack"]);
  const file = path.join(root, "changed.txt");
  fs.writeFileSync(file, `${changed}\n`);
  return file;
}

function readConfig(root) {
  return JSON.parse(fs.readFileSync(path.join(root, ".github", "upstream-sync.json"), "utf8"));
}

function readManifest(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "upstream.json"), "utf8"));
}

function entryBySource(manifest, source) {
  return manifest.entries.find((entry) => entry.source === source);
}

test("clean sync advances the config and manifest pins in one PR", () => {
  const upstream = makeUpstream({ "pstack/skills/tdd/SKILL.md": "old tdd\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/tdd/SKILL.md": "old tdd\n" },
  });
  const head = advance(upstream, {
    write: {
      "pstack/skills/tdd/SKILL.md": "new tdd\n",
      "pstack/skills/reframe/SKILL.md": "reframe\n",
      "pstack/skills/reframe/references/notes.md": "nested\n",
    },
  });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.equal(summary.pending, false);
  assert.deepEqual(summary.addedSkills, ["reframe"]);
  assert.deepEqual(summary.updatedSkills, ["tdd"]);
  assert.equal(readConfig(root).cursor.lastSyncedSha, head.sha);
  const manifest = readManifest(root);
  assert.equal(manifest.source.commit, head.sha);
  assert.equal(manifest.source.tree, head.tree);
  assert.equal(entryBySource(manifest, "pstack/skills/reframe/references/notes.md").rule, "verbatim");
  assert.equal(fs.readFileSync(path.join(root, "skills/reframe/references/notes.md"), "utf8"), "nested\n");
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("clean sync drops manifest entries for files deleted upstream and locally", () => {
  const upstream = makeUpstream({
    "pstack/skills/old/SKILL.md": "old\n",
    "pstack/skills/keep/SKILL.md": "keep old\n",
  });
  const root = createRoot({
    upstream,
    localFiles: { "skills/old/SKILL.md": "old\n", "skills/keep/SKILL.md": "keep old\n" },
  });
  const head = advance(upstream, {
    write: { "pstack/skills/keep/SKILL.md": "keep new\n" },
    remove: ["pstack/skills/old/SKILL.md"],
  });
  fs.rmSync(path.join(root, "skills/old"), { recursive: true, force: true });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.equal(summary.pending, false);
  assert.equal(entryBySource(readManifest(root), "pstack/skills/old/SKILL.md"), undefined);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("adapted-only updates hold the baseline until ack", () => {
  const upstream = makeUpstream({ "pstack/skills/how/SKILL.md": "upstream how\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/how/SKILL.md": "adapted how\n" },
    adaptedSkills: ["how"],
  });
  const head = advance(upstream, { write: { "pstack/skills/how/SKILL.md": "upstream how v2\n" } });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "issue");
  assert.equal(summary.pending, false);
  assert.deepEqual(summary.manualAdaptedSkills, [
    { name: "how", files: ["pstack/skills/how/SKILL.md"] },
  ]);
  assert.equal(readConfig(root).cursor.lastSyncedSha, upstream.sha);

  ackUpstream({ root, cursorDir: upstream.dir, cursor: head.sha, adapt: ["how"], reason: "Ported for omp." });
  assert.equal(readConfig(root).cursor.lastSyncedSha, head.sha);
  const manifest = readManifest(root);
  assert.equal(manifest.source.commit, head.sha);
  const entry = entryBySource(manifest, "pstack/skills/how/SKILL.md");
  assert.equal(entry.rule, "local");
  assert.equal(entry.reason, "Ported for omp.");
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("mixed sync stages pending copies and ack resolves them", () => {
  const upstream = makeUpstream({
    "pstack/skills/tdd/SKILL.md": "old tdd\n",
    "pstack/skills/how/SKILL.md": "upstream how\n",
  });
  const root = createRoot({
    upstream,
    localFiles: {
      "skills/tdd/SKILL.md": "old tdd\n",
      "skills/how/SKILL.md": "adapted how\n",
    },
    adaptedSkills: ["how"],
  });
  const manifestPath = path.join(root, "upstream.json");
  const manifestBefore = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifestBefore.localOnly = [{ target: "skills/tdd/SKILL.md", reason: "Stale overlap." }];
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifestBefore, null, 2)}\n`);
  const head = advance(upstream, {
    write: {
      "pstack/skills/tdd/SKILL.md": "new tdd\n",
      "pstack/skills/how/SKILL.md": "upstream how v2\n",
      "pstack/skills/reframe/SKILL.md": "reframe\n",
    },
  });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.equal(summary.pending, true);
  assert.equal(readConfig(root).cursor.lastSyncedSha, upstream.sha);
  const pendingManifest = readManifest(root);
  assert.equal(pendingManifest.pending.commit, head.sha);
  assert.equal(pendingManifest.localOnly, undefined);
  assert.equal(pendingManifest.pending.copiedVerbatim.length, 2);
  assert.deepEqual(pendingManifest.pending.unresolved, [
    { kind: "adapted", skill: "how", files: ["pstack/skills/how/SKILL.md"] },
  ]);
  const pendingCheck = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(pendingCheck.ok, true, pendingCheck.errors.join("\n"));

  assert.throws(
    () => ackUpstream({ root, cursorDir: upstream.dir, adapt: ["how"], adaptOnly: true }),
    /--adapt-only cannot run while upstream.json has pending copies/,
  );

  ackUpstream({ root, cursorDir: upstream.dir, cursor: head.sha, adapt: ["how"], reason: "Ported for omp." });
  const manifest = readManifest(root);
  assert.equal(manifest.pending, undefined);
  assert.equal(manifest.source.commit, head.sha);
  assert.equal(readConfig(root).cursor.lastSyncedSha, head.sha);
  assert.equal(entryBySource(manifest, "pstack/skills/tdd/SKILL.md").rule, "verbatim");
  assert.equal(entryBySource(manifest, "pstack/skills/reframe/SKILL.md").rule, "verbatim");
  assert.equal(entryBySource(manifest, "pstack/skills/how/SKILL.md").rule, "local");
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("blocked new skills cannot be acked without an explicit port", () => {
  const upstream = makeUpstream({ "pstack/skills/tdd/SKILL.md": "tdd\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/tdd/SKILL.md": "tdd\n" },
  });
  const head = advance(upstream, {
    write: { "pstack/skills/blocked/SKILL.md": "Use subagent_type: generalPurpose\n" },
  });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "issue");
  assert.equal(summary.blockedCursorSkills.length, 1);
  assert.equal(fs.existsSync(path.join(root, "skills/blocked/SKILL.md")), false);

  assert.throws(
    () => ackUpstream({ root, cursorDir: upstream.dir, cursor: head.sha, reason: "reviewed" }),
    /ack would leave an invalid manifest/,
  );
  assert.equal(readConfig(root).cursor.lastSyncedSha, upstream.sha);

  writeTree(root, { "skills/blocked/SKILL.md": "Ported for omp.\n" });
  ackUpstream({
    root,
    cursorDir: upstream.dir,
    cursor: head.sha,
    adapt: ["blocked"],
    reason: "Ported the blocked skill for omp.",
  });
  const manifest = readManifest(root);
  assert.equal(entryBySource(manifest, "pstack/skills/blocked/SKILL.md").rule, "local");
  assert.ok(readConfig(root).cursor.adaptedSkills.includes("blocked"));
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("removed upstream skills are kept as localOnly on ack", () => {
  const upstream = makeUpstream({
    "pstack/skills/old/SKILL.md": "old\n",
    "pstack/skills/keep/SKILL.md": "keep\n",
  });
  const root = createRoot({
    upstream,
    localFiles: { "skills/old/SKILL.md": "old\n", "skills/keep/SKILL.md": "keep\n" },
  });
  const head = advance(upstream, { remove: ["pstack/skills/old/SKILL.md"] });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });
  assert.equal(summary.mode, "issue");
  assert.deepEqual(summary.removedUpstreamSkills, ["old"]);

  ackUpstream({
    root,
    cursorDir: upstream.dir,
    cursor: head.sha,
    reason: "Keep the local skill after upstream removal.",
  });
  const manifest = readManifest(root);
  assert.equal(manifest.entries.length, 1);
  assert.equal(entryBySource(manifest, "pstack/skills/keep/SKILL.md").rule, "verbatim");
  assert.deepEqual(manifest.localOnly, [
    { target: "skills/old/SKILL.md", reason: "Keep the local skill after upstream removal." },
  ]);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("dry-run reports copied files without touching the worktree", () => {
  const upstream = makeUpstream({ "pstack/skills/tdd/SKILL.md": "tdd\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/tdd/SKILL.md": "tdd\n" },
  });
  const head = advance(upstream, { write: { "pstack/skills/reframe/SKILL.md": "reframe\n" } });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const before = fs.readFileSync(path.join(root, "upstream.json"), "utf8");
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
    dryRun: true,
  });

  assert.equal(summary.mode, "pr");
  assert.equal(summary.copiedFiles.length, 1);
  assert.equal(fs.existsSync(path.join(root, "skills/reframe/SKILL.md")), false);
  assert.equal(fs.readFileSync(path.join(root, "upstream.json"), "utf8"), before);
});

test("executable bits survive a verbatim copy", { skip: process.platform === "win32" }, () => {
  const upstream = makeUpstream({ "pstack/skills/tdd/SKILL.md": "tdd\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/tdd/SKILL.md": "tdd\n" },
  });
  const head = advance(upstream, {
    write: { "pstack/skills/tool/scripts/run.sh": "#!/bin/sh\necho ok\n" },
  });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  syncUpstream({ root, cursorDir: upstream.dir, cursorSha: head.sha, cursorChangedFile: changed });
  const copied = path.join(root, "skills/tool/scripts/run.sh");
  assert.notEqual(fs.statSync(copied).mode & 0o111, 0);
  assert.equal(entryBySource(readManifest(root), "pstack/skills/tool/scripts/run.sh").mode, "100755");
});

test("local content that matches upstream reanchors to verbatim", () => {
  const upstream = makeUpstream({ "pstack/skills/how/SKILL.md": "upstream v1\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/how/SKILL.md": "upstream v2\n" },
  });
  const head = advance(upstream, { write: { "pstack/skills/how/SKILL.md": "upstream v2\n" } });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.deepEqual(summary.copiedFiles, []);
  assert.deepEqual(summary.reconciledFiles, ["skills/how/SKILL.md"]);
  const manifest = readManifest(root);
  assert.equal(entryBySource(manifest, "pstack/skills/how/SKILL.md").rule, "verbatim");
  assert.equal(readConfig(root).cursor.lastSyncedSha, head.sha);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("adapted content that matches upstream reanchors to verbatim", () => {
  const upstream = makeUpstream({ "pstack/skills/how/SKILL.md": "upstream v1\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/how/SKILL.md": "upstream v2\n" },
    adaptedSkills: ["how"],
  });
  const head = advance(upstream, { write: { "pstack/skills/how/SKILL.md": "upstream v2\n" } });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.deepEqual(summary.reconciledFiles, ["skills/how/SKILL.md"]);
  assert.deepEqual(summary.prunedAdaptedSkills, ["how"]);
  assert.equal(entryBySource(readManifest(root), "pstack/skills/how/SKILL.md").rule, "verbatim");
  assert.deepEqual(readConfig(root).cursor.adaptedSkills, []);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));

  const head2 = advance(upstream, { write: { "pstack/skills/how/SKILL.md": "upstream v3\n" } });
  const changed2 = writeChanged(root, upstream, head.sha, head2.sha);
  const next = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head2.sha,
    cursorChangedFile: changed2,
  });
  assert.equal(next.summary.mode, "pr");
  assert.deepEqual(next.summary.manualAdaptedSkills, []);
  assert.deepEqual(next.summary.copiedFiles, ["skills/how/SKILL.md"]);
  assert.equal(fs.readFileSync(path.join(root, "skills/how/SKILL.md"), "utf8"), "upstream v3\n");
  const check2 = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check2.ok, true, check2.errors.join("\n"));
});

test("issue and pending pr runs do not report prunedAdaptedSkills before config is written", () => {
  const upstream = makeUpstream({
    "pstack/skills/tdd/SKILL.md": "tdd v1\n",
    "pstack/skills/how/SKILL.md": "how v1\n",
    "pstack/skills/stale/SKILL.md": "stale v1\n",
  });
  const root = createRoot({
    upstream,
    localFiles: {
      "skills/tdd/SKILL.md": "tdd v1\n",
      "skills/how/SKILL.md": "adapted how\n",
      "skills/stale/SKILL.md": "stale v1\n",
    },
    adaptedSkills: ["how", "stale"],
  });

  const issueHead = advance(upstream, {
    write: { "pstack/skills/how/SKILL.md": "how v2\n" },
  });
  const issueChanged = writeChanged(root, upstream, upstream.sha, issueHead.sha);
  const issueResult = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: issueHead.sha,
    cursorChangedFile: issueChanged,
  });
  assert.equal(issueResult.summary.mode, "issue");
  assert.deepEqual(issueResult.summary.prunedAdaptedSkills, []);
  assert.doesNotMatch(issueResult.report, /### Auto-synced Changes/);
  assert.doesNotMatch(issueResult.report, /Adapted skills returned to auto-sync/);
  assert.deepEqual(readConfig(root).cursor.adaptedSkills, ["how", "stale"]);

  const pendingHead = advance(upstream, {
    write: {
      "pstack/skills/tdd/SKILL.md": "tdd v2\n",
      "pstack/skills/how/SKILL.md": "how v3\n",
    },
  });
  const pendingChanged = writeChanged(root, upstream, upstream.sha, pendingHead.sha);
  const pendingResult = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: pendingHead.sha,
    cursorChangedFile: pendingChanged,
  });
  assert.equal(pendingResult.summary.mode, "pr");
  assert.equal(pendingResult.summary.pending, true);
  assert.deepEqual(pendingResult.summary.prunedAdaptedSkills, []);
  assert.doesNotMatch(pendingResult.report, /Adapted skills returned to auto-sync/);
  assert.deepEqual(readConfig(root).cursor.adaptedSkills, ["how", "stale"]);
});

test("verbatim files inside an adapted skill auto-sync without manual intervention", () => {
  const upstream = makeUpstream({
    "pstack/skills/poteto-mode/SKILL.md": "upstream skill\n",
    "pstack/skills/poteto-mode/playbooks/babysit.md": "babysit v1\n",
  });
  const root = createRoot({
    upstream,
    localFiles: {
      "skills/poteto-mode/SKILL.md": "omp skill\n",
      "skills/poteto-mode/playbooks/babysit.md": "babysit v1\n",
    },
    adaptedSkills: ["poteto-mode"],
  });
  const head = advance(upstream, {
    write: { "pstack/skills/poteto-mode/playbooks/babysit.md": "babysit v2\n" },
  });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.equal(summary.pending, false);
  assert.deepEqual(summary.manualAdaptedSkills, []);
  assert.deepEqual(summary.copiedFiles, ["skills/poteto-mode/playbooks/babysit.md"]);
  assert.deepEqual(readConfig(root).cursor.adaptedSkills, ["poteto-mode"]);
  assert.equal(
    fs.readFileSync(path.join(root, "skills/poteto-mode/playbooks/babysit.md"), "utf8"),
    "babysit v2\n",
  );
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("a mode-only upstream change updates the local mode and manifest", { skip: process.platform === "win32" }, () => {
  const upstream = makeUpstream({ "pstack/skills/tool/run.sh": "#!/bin/sh\necho ok\n" });
  fs.chmodSync(path.join(upstream.dir, "pstack/skills/tool/run.sh"), 0o644);
  const base = commitAll(upstream.dir, "make run non-executable");
  const baseUpstream = { ...upstream, ...base };
  const root = createRoot({
    upstream: baseUpstream,
    baseSha: base.sha,
    baseTree: base.tree,
    localFiles: { "skills/tool/run.sh": "#!/bin/sh\necho ok\n" },
  });
  fs.chmodSync(path.join(root, "skills/tool/run.sh"), 0o644);
  const head = advance(baseUpstream, { chmod: { "pstack/skills/tool/run.sh": 0o755 } });
  const changed = writeChanged(root, baseUpstream, base.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: baseUpstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.deepEqual(summary.reconciledFiles, ["skills/tool/run.sh"]);
  assert.notEqual(fs.statSync(path.join(root, "skills/tool/run.sh")).mode & 0o111, 0);
  assert.equal(entryBySource(readManifest(root), "pstack/skills/tool/run.sh").mode, "100755");
  const check = checkUpstream({ root, cursorDir: baseUpstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("file-level upstream deletion keeps the local file as localOnly", () => {
  const upstream = makeUpstream({
    "pstack/skills/keep/SKILL.md": "keep\n",
    "pstack/skills/keep/references/old.md": "old\n",
  });
  const root = createRoot({
    upstream,
    localFiles: {
      "skills/keep/SKILL.md": "keep\n",
      "skills/keep/references/old.md": "old\n",
    },
  });
  const head = advance(upstream, { remove: ["pstack/skills/keep/references/old.md"] });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.deepEqual(summary.removedFiles, ["pstack/skills/keep/references/old.md"]);
  const manifest = readManifest(root);
  assert.equal(entryBySource(manifest, "pstack/skills/keep/references/old.md"), undefined);
  assert.deepEqual(manifest.localOnly, [
    {
      target: "skills/keep/references/old.md",
      reason: "Kept locally after upstream removed pstack/skills/keep/references/old.md.",
    },
  ]);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("sync removes localOnly when a local file becomes a manifest entry", () => {
  const upstream = makeUpstream({ "pstack/skills/a/SKILL.md": "a\n" });
  const root = createRoot({
    upstream,
    localFiles: {
      "skills/a/SKILL.md": "a\n",
      "skills/local-only/SKILL.md": "local\n",
    },
  });
  const manifestPath = path.join(root, "upstream.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.localOnly = [
    { target: "skills/a/SKILL.md", reason: "Stale overlap." },
    { target: "skills/local-only/SKILL.md", reason: "Local-only fixture file." },
  ];
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  const head = advance(upstream, { write: { "pstack/skills/b/SKILL.md": "b\n" } });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.deepEqual(readManifest(root).localOnly, [
    { target: "skills/local-only/SKILL.md", reason: "Local-only fixture file." },
  ]);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("sync respects manifest excluded entries even when config is stale", () => {
  const upstream = makeUpstream({
    "pstack/skills/excluded/SKILL.md": "excluded\n",
    "pstack/skills/keep/SKILL.md": "keep\n",
  });
  const root = createRoot({
    upstream,
    localFiles: { "skills/keep/SKILL.md": "keep\n" },
    excludedSkills: [],
  });
  const head = advance(upstream, { write: { "pstack/skills/keep/SKILL.md": "keep v2\n" } });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(fs.existsSync(path.join(root, "skills/excluded/SKILL.md")), false);
  assert.deepEqual(summary.copiedFiles, ["skills/keep/SKILL.md"]);
  assert.deepEqual(readConfig(root).cursor.excludedSkills, ["excluded"]);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("sync repairs an excluded list replacement with the same length", () => {
  const upstream = makeUpstream({
    "pstack/skills/excluded/SKILL.md": "excluded\n",
    "pstack/skills/keep/SKILL.md": "keep\n",
  });
  const root = createRoot({
    upstream,
    localFiles: { "skills/keep/SKILL.md": "keep\n" },
    excludedSkills: ["stale"],
  });
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: upstream.sha,
  });

  assert.equal(summary.mode, "pr");
  assert.deepEqual(readConfig(root).cursor.excludedSkills, ["excluded"]);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("no upstream change is a no-op", () => {
  const upstream = makeUpstream({ "pstack/skills/tdd/SKILL.md": "tdd\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/tdd/SKILL.md": "tdd\n" },
  });
  const before = fs.readFileSync(path.join(root, "upstream.json"), "utf8");
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: upstream.sha,
  });
  assert.equal(summary.mode, "none");
  assert.equal(fs.readFileSync(path.join(root, "upstream.json"), "utf8"), before);
});

test("localized files survive a sync with unrelated upstream changes", () => {
  const upstream = makeUpstream({ "pstack/skills/figure-it-out/SKILL.md": "**prove-it-works** principle skill\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/figure-it-out/SKILL.md": "**principle-prove-it-works** skill\n" },
  });
  const head = advance(upstream, { write: { "pstack/skills/reframe/SKILL.md": "reframe\n" } });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "pr");
  assert.deepEqual(summary.copiedFiles, ["skills/reframe/SKILL.md"]);
  assert.deepEqual(summary.manualLocalizedFiles, []);
  assert.equal(
    fs.readFileSync(path.join(root, "skills/figure-it-out/SKILL.md"), "utf8"),
    "**principle-prove-it-works** skill\n",
  );
  const manifest = readManifest(root);
  assert.equal(entryBySource(manifest, "pstack/skills/figure-it-out/SKILL.md").rule, "local");
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("localized file changes wait for a port and ack re-pins them", () => {
  const upstream = makeUpstream({ "pstack/skills/figure-it-out/SKILL.md": "upstream v1\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/figure-it-out/SKILL.md": "omp v1\n" },
  });
  const head = advance(upstream, { write: { "pstack/skills/figure-it-out/SKILL.md": "upstream v2\n" } });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "issue");
  assert.deepEqual(summary.manualLocalizedFiles, [
    {
      skill: "figure-it-out",
      source: "pstack/skills/figure-it-out/SKILL.md",
      target: "skills/figure-it-out/SKILL.md",
    },
  ]);
  assert.equal(readConfig(root).cursor.lastSyncedSha, upstream.sha);
  assert.equal(fs.readFileSync(path.join(root, "skills/figure-it-out/SKILL.md"), "utf8"), "omp v1\n");

  writeTree(root, { "skills/figure-it-out/SKILL.md": "omp v2\n" });
  ackUpstream({ root, cursorDir: upstream.dir, cursor: head.sha });
  const manifest = readManifest(root);
  const entry = entryBySource(manifest, "pstack/skills/figure-it-out/SKILL.md");
  assert.equal(entry.rule, "local");
  assert.equal(entry.blob, git(upstream.dir, ["rev-parse", `${head.sha}:pstack/skills/figure-it-out/SKILL.md`]));
  assert.equal(readConfig(root).cursor.lastSyncedSha, head.sha);
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("rejects a baseline mismatch and a cursor HEAD mismatch", () => {
  const upstream = makeUpstream({ "pstack/skills/tdd/SKILL.md": "tdd\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/tdd/SKILL.md": "tdd\n" },
    configPin: "1".repeat(40),
  });
  assert.throws(
    () => syncUpstream({ root, cursorDir: upstream.dir, cursorSha: upstream.sha }),
    /baseline mismatch/,
  );

  const goodRoot = createRoot({
    upstream,
    localFiles: { "skills/tdd/SKILL.md": "tdd\n" },
  });
  assert.throws(
    () =>
      syncUpstream({
        root: goodRoot,
        cursorDir: upstream.dir,
        cursorSha: "f".repeat(40),
      }),
    /does not match --cursor-sha/,
  );
});

test("a tampered pending copy rolls ack back", () => {
  const upstream = makeUpstream({
    "pstack/skills/tdd/SKILL.md": "old tdd\n",
    "pstack/skills/how/SKILL.md": "upstream how\n",
  });
  const root = createRoot({
    upstream,
    localFiles: {
      "skills/tdd/SKILL.md": "old tdd\n",
      "skills/how/SKILL.md": "adapted how\n",
    },
    adaptedSkills: ["how"],
  });
  const head = advance(upstream, {
    write: {
      "pstack/skills/tdd/SKILL.md": "new tdd\n",
      "pstack/skills/how/SKILL.md": "upstream how v2\n",
    },
  });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  syncUpstream({ root, cursorDir: upstream.dir, cursorSha: head.sha, cursorChangedFile: changed });
  const manifestBefore = fs.readFileSync(path.join(root, "upstream.json"), "utf8");
  const configBefore = fs.readFileSync(path.join(root, ".github", "upstream-sync.json"), "utf8");

  fs.writeFileSync(path.join(root, "skills/tdd/SKILL.md"), "tampered\n");
  assert.throws(
    () =>
      ackUpstream({
        root,
        cursorDir: upstream.dir,
        cursor: head.sha,
        adapt: ["how"],
        reason: "Ported for omp.",
      }),
    /pending copied file/,
  );
  assert.equal(fs.readFileSync(path.join(root, "upstream.json"), "utf8"), manifestBefore);
  assert.equal(fs.readFileSync(path.join(root, ".github", "upstream-sync.json"), "utf8"), configBefore);
});

test("adapt-only records the skill without advancing the baseline", () => {
  const upstream = makeUpstream({ "pstack/skills/blocked/SKILL.md": "upstream\n" });
  const root = createRoot({
    upstream,
    localFiles: { "skills/blocked/SKILL.md": "ported for omp\n" },
  });
  const head = advance(upstream, { write: { "pstack/skills/blocked/SKILL.md": "upstream v2\n" } });
  const manifestBefore = fs.readFileSync(path.join(root, "upstream.json"), "utf8");

  ackUpstream({ root, cursorDir: upstream.dir, adapt: ["blocked"], adaptOnly: true });
  assert.equal(readConfig(root).cursor.lastSyncedSha, upstream.sha);
  assert.equal(fs.readFileSync(path.join(root, "upstream.json"), "utf8"), manifestBefore);
  assert.ok(readConfig(root).cursor.adaptedSkills.includes("blocked"));
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});

test("excluded skill changes wait for an explicit ack", () => {
  const upstream = makeUpstream({
    "pstack/skills/make-bot-ui/SKILL.md": "bot ui\n",
    "pstack/skills/keep/SKILL.md": "keep\n",
  });
  const root = createRoot({
    upstream,
    localFiles: { "skills/keep/SKILL.md": "keep\n" },
    excludedSkills: ["make-bot-ui"],
  });
  const head = advance(upstream, {
    write: { "pstack/skills/make-bot-ui/notes.md": "new\n" },
  });
  const changed = writeChanged(root, upstream, upstream.sha, head.sha);
  const { summary } = syncUpstream({
    root,
    cursorDir: upstream.dir,
    cursorSha: head.sha,
    cursorChangedFile: changed,
  });

  assert.equal(summary.mode, "issue");
  assert.equal(summary.excludedChanges.length, 1);
  assert.equal(readConfig(root).cursor.lastSyncedSha, upstream.sha);

  ackUpstream({
    root,
    cursorDir: upstream.dir,
    cursor: head.sha,
    exclude: ["make-bot-ui"],
    reason: "Keep the bot UI workflow out of this fork.",
  });
  const manifest = readManifest(root);
  assert.equal(entryBySource(manifest, "pstack/skills/make-bot-ui/notes.md").rule, "excluded");
  assert.ok(readConfig(root).cursor.excludedSkills.includes("make-bot-ui"));
  const check = checkUpstream({ root, cursorDir: upstream.dir });
  assert.equal(check.ok, true, check.errors.join("\n"));
});
