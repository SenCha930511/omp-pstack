# Changelog

## 0.4.3 - 2026-12-21

### Poteto Mode

- Aligned `poteto-agent` spawn guidance and README with `spawns: "*"` and `task.maxRecursionDepth`.
- Corrected `swarm` model fallback order and `poteto-mode` override recovery guidance.
- Added `/poteto-mode sticky` and paced `/loop` conditions to `autopilot-full`.
- Updated worker kickoff guidance to use the resolved skill URL when names collide.

### Docs and tests

- Clarified `scout` and `reviewer` model inheritance in the recipes guide.
- Made the bootstrap test resolve `commander` through `NODE_PATH` and added a `LOCALAPPDATA` cache fallback on Windows.

## 0.4.2 - 2026-12-21

### Poteto Mode

- Hardened `/poteto-mode` skill lookup, sticky prompt normalization, and image forwarding.
- Restored `spawns: "*"` on `poteto-agent` and documented nested spawn depth for multi-phase runs.
- Routed `how`, `arena`, `maintain-verification-skill`, and `show-me-your-work` through the default `task` worker with read-only briefs.
- Added model fallback handling and trimmed the task schema to the documented dynamic fields.

### Skills

- Restored five upstream verbatim files and removed redundant local principle rewrites.
- Aligned skill URL references, `/loop` semantics, and Cursor-only terminology.
- `worktree-audit.sh` now supports node or bun, and `watch-pr` caches dependencies in a writable location.

### Packaging

- Raised the omp requirement to 19.4 and refreshed the install proof and docs.

## 0.4.1 - 2026-12-08

### Poteto Mode

- Removed the undocumented `/poteto-mode on`, `disable`, and `stop` aliases so those words route as one-shot tasks.

### Skills

- Worktree audit now scans every OMP session bucket, so a chat started in a worktree subdirectory still marks that worktree.

## 0.4.0 - 2026-12-04

### Poteto Mode

- Routed sticky tasks through the `/poteto-mode` command handler and `sendUserMessage`, keeping `/skill:`, `!`, `$`, and `/poteto-mode` prefixes literal while preserving image attachments and RPC tracking.
- Added `/poteto-mode on`, `disable`, and `stop` aliases, `/poteto-mode status`, and user-override precedence for `poteto-mode`.
- Removed `spawns: "*"` from `poteto-agent` so the parent chat owns every `task` spawn, matching Cursor `pstack`.

### Skills

- Synced upstream `aa9d1df`: added `/no-prose`, updated the Eval playbook controls, and added `/reframe` and `/no-prose` recipes in `poteto-help`.
- Made multi-model `arena` and `swarm` panels conditional on `task.perCallModel` and `task.perCallModelAllow`, and removed extra non-Cursor prompt guards across skills and docs.

### Packaging and sync

- Excluded test helper and compile files from the npm package and expanded install proof checks.
- Auto-syncs verbatim files inside adapted skills and prunes `adaptedSkills` when no localized files remain.

## 0.3.12 - 2026-12-04

### Poteto Mode

- Added `--poteto-mode` startup enablement and native skill-prompt rendering.
- Updated omp archive history and reviewer routing guidance.

### Packaging

- Excluded dependency directories from bundled skills and upstream file checks.

### Skills

- Setup guidance now documents only omp's built-in per-agent model routing.

## 0.3.11 - 2026-12-03

### Poteto Mode

- `/poteto-mode` finds the loaded skill through omp's skill registry and reads its body with `loadSkillPromptBody`, so the extension no longer resolves plugin cache paths or falls back to project and user links.
- Sticky mode adds a system-prompt pointer to the skill URL instead of storing a hidden `custom_message`, so compaction cannot drop it and the context handler is gone.
- One-shot prompts use the skill URL and `realpath` guidance instead of an absolute skill directory, so restricted folders do not block reads or scripts.

### Skills

- `automate-me` writes mode skills directly under the OMP skills root and uses the active profile's agent directory.
- `setup-pstack`, `reflect`, and `automate-me` resolve `OMP_PROFILE`/`PI_PROFILE` agent directories.
- `create-formal-verification-skill` and `maintain-formal-verification-skill` use `.omp/skills`.
- `poteto-mode` names the TypeScript skill and the `realpath skill://` script rule.
- `typescript-best-practices` drops the OMP-inert `paths` frontmatter.
- `statechart` resolves its script through `realpath skill://statechart`.

## 0.3.10 - 2026-12-02

### Upstream sync

- Synced `statechart` to upstream pstack `43fc4fd`: tighter TLA+ and Lean 4 guidance, an explicit group-color list, `Open goal` proof outcomes, and the SVG `<style>` block placed first for valid XML.

## 0.3.9 - 2026-11-30

### Poteto Mode

- `arena` and `swarm` no longer send a per-call model to an agent configured in `task.agentModelOverrides`, so multi-model runs do not fail preflight.
- Sticky mode now includes the `ask` hint whenever the tool is available, including RPC sessions.

### Install

- User-scope skill fallback now finds custom `PI_CONFIG_DIR` roots and XDG named-profile plugin roots.
- npm install and upgrade instructions use the latest package, and the verification version is current.

## 0.3.8 - 2026-11-30

### Skills

- Principle references now use the registered `principle-*` skill names, so `skill://principle-...` resolves instead of returning an unknown skill.
- Playbook cross-references name their target file, and `benchmark-checklist` points at the Perf issue and Hillclimb playbooks with full `skill://` URIs.
- CI guards reject bare principle names, coordinated plural clauses, unregistered `principle-*` names, pathless playbook references, and non-`skill://` benchmark paths.

### Upstream sync

- The nine edited upstream files are now `local` entries in `upstream.json`, with reasons and test artifacts, so the next sync does not overwrite them.

## 0.3.7 - 2026-11-29

### Poteto Mode

- Independent review now routes to `reviewer`; code-writing stays on `poteto-agent`, and live verification stays on `poteto-agent` or `task`.
- `show-me-your-work` names `reviewer` for the cross-model trail review.

## 0.3.6 - 2026-11-29

### Poteto Mode

- A subagent named by the user now wins over the default `poteto-agent`.

## 0.3.5 - 2026-11-29

### Upstream sync

- Synced `cursor/plugins/pstack` to `4d5593e`. `/statechart` now compiles Lean 4 proofs into lemma dependency charts, proof trees, and audit reports, and flags `sorry`, failing steps, native code, and custom axioms.
- Added 21 Lean analysis files under `skills/statechart/scripts/lean/`, 7 Lean test files, and 10 corpus fixtures under `skills/statechart/scripts/test/lean-corpus/`.
- Updated `statechart/SKILL.md` and `references/render.md` for the TLA+ and Lean workflows. `docs/skills.md` and `proofs/install.json` now match the synced tree.

### Sync workflow

- The upstream sync workflow refreshes `docs/skills.md` and `proofs/install.json` before `npm run check`, and `sync:ack` does the same after it advances the pin.
- Fixed `sync:ack --tests` so a newly localized file can record its test artifact. The parser now initializes the test list.

### Docs

- Added `CONTRIBUTING.md` with local setup, skill and upstream sync rules, and the pull request checks.

## 0.3.4 - 2026-11-28

### Install

- Added `.omp-plugin/marketplace.json` so the repo installs as its own OMP marketplace: `omp plugin marketplace add SenCha930511/omp-pstack` then `omp plugin install omp-pstack@omp-pstack`.
- Added `scripts/verify-install.mjs`, a shared discovery validator used by the packed-tarball and marketplace tests. It runs in an isolated home with host XDG, profile, and config overrides removed.
- Added `scripts/test-marketplace.mjs`, which covers local add, install, list, update, force reinstall, the same-name runtime conflict, and the uninstall-then-install migration offline.
- Documented the marketplace tree-cache copy, version-only upgrade comparison, and the one-runtime-package-per-scope rule in `README.md`, `AGENT-INSTALL.md`, and `poteto-help`.
- Child processes now use verbatim Windows arguments only for `.cmd` wrappers, so paths with spaces and multiline `bun -e` scripts stay intact.

### Upstream sync

- Added `upstream.json`, a per-file manifest with `verbatim`, `local`, and `excluded` rules plus a git blob and mode for every upstream `pstack/skills` file.
- Added `scripts/check-upstream.mjs` and `check:upstream` for offline verification; `--cursor-dir` additionally checks the real upstream commit, tree, blob, and mode.
- Rewrote `sync-upstream.mjs` and `sync-ack.mjs` around the manifest. Clean syncs advance the manifest pin and `cursor.lastSyncedSha` together; syncs with manual work stage copied files under `pending` and hold the baseline until ack.
- Removed pi-mimir tracking from the sync config, workflow, scripts, README, and tests while keeping its MIT attribution in `NOTICE.md`.
- Added `.gitattributes` with `* text=auto eol=lf` so byte-level blob checks agree across Windows and POSIX checkouts.
- Excluded-skill changes require an explicit `sync:ack --exclude`, and the sync workflow runs the live commit/tree/blob inventory check.
- Clean syncs drop manifest entries for files deleted upstream and keep a `localOnly` record when the local file remains.

### Poteto Mode paths

- Added `extensions/pstack/install.ts` to resolve the skill file from the loaded package, then a project-scoped plugin link, then the user-scoped link. A fallback must realpath into the same marketplace's cache entry and carry the expected package and skill names.
- Sticky and one-shot reads re-resolve the anchor on every read, so an upgrade in the middle of a session is picked up on the next turn. The skill cache now keys on file, mtime, and size.
- Native command discovery ignores a stale command path and falls back to the local skill prompt.
- Added resolver tests for project-over-user precedence, marketplace mismatch, wrong package or skill names, escaping links, legacy `PI_CONFIG_DIR`, and missing `cwd`.
- Project `.omp` discovery continues above the nearest git root, so an ancestor project install wins over the user link.

### Guides

- Added `docs/guide/` with eleven chapters covering setup, Poteto Mode, understanding, design, build and cleanup, verification, overnight runs, principles, customization, and recipes. The six images keep the upstream MIT attribution.
- Added `docs/skills.md`, generated by `scripts/docs-index.mjs` from skill frontmatter, with computed workflow, principle, and playbook counts.
- Added `docs:check` and `test:docs`; the link checker now covers every Markdown file under `docs/`.
- Updated `NOTICE.md` with the guide and image provenance and corrected the autonomy and `comment-sicko` tool descriptions.

### Install proof

- Added `proofs/install.json`, a bounded install proof with SHA-256 for every packed file plus the generator, verifier, shared validator, and extension load graph.
- Added `proof:install` to regenerate it and `test:proof` to validate the schema, canonical `package.json` hash, inputs, and live discovery without writing.
- `npm run check` now runs the read-only proof check, and release verification checks the proof package version against the tarball.
- Added proof unit tests for changed bytes, missing files, version drift, unknown schema, forged counts, and the `gitHead`/`devDependencies` canonicalization rule.
- The proof inputs include the command-resolution helpers used by the generator and verifier.

## 0.3.3 - 2026-11-27

### Poteto Mode

- One-shot `/poteto-mode <task>` uses the native `/skill:poteto-mode` path when available and falls back to the local skill prompt when it is not.
- `/poteto-mode sticky <task>` enables sticky mode and runs the task immediately.
- Foreign `skill:poteto-mode` commands with a different path no longer capture the local skill.
- Sticky state remains scoped to the session and subagents; one-shot and sticky task paths preserve attached images.

### Upstream sync

- Added `sync:ack --adapt-only` to record a partial port without advancing `lastSyncedSha`.
- The sync report omits unsafe upstream skill names from CLI suggestions, and `sync:ack` rejects names outside `[A-Za-z0-9._-]+`.
- pi-mimir range failures are reported without advancing `lastCheckedSha`; ack guidance waits for manual verification.
- The workflow runs sync scripts from the main checkout, installs the PR branch toolchain after checkout, and handles missing jq or node.
- The sync scans all non-binary text files, skips binary assets, and preserves executable bits.

### Worktree audit

- Session headers are read from title-first and legacy transcripts, with jq, Node, and awk fallbacks.
- Worktree matching is strict per repo and accepts `additionalDirectories` when a session starts outside the worktree.
- PR state is normalized without jq, so open-PR worktrees remain `hold-open-pr` when jq is unavailable.

### Tests and docs

- Added regression coverage for native skill routing, foreign skill paths, sticky tasks, image forwarding, sync ack safety, pi-mimir errors, title-first sessions, and jq-free PR state.
- Updated install and upgrade instructions for 0.3.3.

## 0.3.2 - 2026-11-27

### Setup

- `setup-pstack` now adds itself to `skills.manualSkills` after it writes the routing. The model catalog drops it from the next session, while `/skill:setup-pstack` and `skill://setup-pstack` keep working.
- The install and upgrade commands in `README.md` and `AGENT-INSTALL.md` point at 0.3.2.

### Upstream sync

- The sync computes the `pstack` range from `lastSyncedSha` with `git log <base>..<head> -- pstack` and `git diff --name-status`, instead of walking a path-filtered GitHub API list until it finds the base. A base that never touched `pstack/` no longer reports the full history.
- The upstream clone keeps full history on one branch (`--single-branch`, blobless, sparse), so any recorded base is reachable.
- The sync no longer makes one GitHub API call per commit. It runs one range script and one diff.
- `lastSyncedSha` resets to `9e278fe`, the last upstream commit under `pstack/`.
- A missing or non-ancestor base now fails the workflow with an error that names `lastSyncedSha`, instead of silently reporting the full history.
- When the range is empty, the sync closes an open `[upstream-sync]` issue with the synced SHA.

### Manual porting

- Added `npm run sync:ack -- --cursor <sha> [--pi-mimir <sha>]`. It validates the SHA, updates `lastSyncedSha` and optionally `piMimir.lastCheckedSha`, and preserves the rest of the config.
- Issue-mode reports end with `### After porting` and the exact ack command, including `--pi-mimir` when a pi-mimir commit is present.

### Docs and skills

- The README model routing examples use Claude Opus 5.5, GPT-5.4, and Claude Sonnet 5.5 instead of provider-specific model IDs.
- The `arena` skill judges model families generically and no longer names a provider.
- Added regression tests for the range script, the ack command, and the issue report instruction.

## 0.3.1 - 2026-11-26

- Switched bundled skills to hide mode: every skill is registered, all but `setup-pstack` are hidden from the model catalog, and `/skill:<name>` and `skill://<name>` both resolve them.
- Removed `SKILL-INDEX.md` and the read-as-file requirement; `poteto-mode` and `poteto-help` point at skill names again.
- The sticky payload names `/skill:<name>` and `skill://<name>` instead of package file paths.
- Rebuilds the sticky payload when its content changes, so a resumed session drops old `SKILL-INDEX` paths.
- A non-empty `skills.includeSkills` allowlist filters pstack skills out of the session; clear it or add the names.

## 0.3.0 - 2026-11-26

- Added `/poteto-mode` command: one-shot `<task>`, `sticky`, `off`, `status`.
- Sticky mode injects the full Poteto Mode skill as a hidden `custom_message`; off filters it.
- `/skill:poteto-mode` remains a native one-shot and no longer enables sticky.
- Autonomy aligned with Cursor: PR creation/updates, CI triggers, and merges no longer require prompt-level confirmation.
- `how` and `arena` use `scout`; `interrogate` uses `task`.
- `comment-sicko` remains read-only with explicit read-only tools.
- `worktree-cleanup` uses session pins and `archive.grep`; `autopilot-full` uses parent-session language and a decision log.
- `poteto-help` includes `reframe`.
- Relative skill paths and `SKILL-INDEX.md` are unchanged.

## 0.2.0 - 2026-11-26

- Ported the upstream `reframe` skill and the PR #2 sync changes.
- Replaced skill URI syntax with relative file paths across bundled docs and added local-link and URI checks.
- Aligned agent frontmatter with omp: `poteto-agent` can spawn subagents, and `comment-sicko` uses `glob` and cannot spawn.
- Moved session history lookups to the eval `archive` prelude and `history://`.
- Added fallbacks for ketchup, ketchup-video, and teach when image or visualization tools are unavailable.
- Synced Poteto Mode across session switch, branch, tree, and clear, validated entry data, and preserved systemPrompt segments.
- Added strict test typechecking plus full tarball and real omp discovery verification.

## 0.1.1 - 2026-11-26

- Fixed review findings: registered-command guidance, sticky-mode help,
  `interrogate` per-call model fallback, confirmation-guard wording, stale
  `/poteto-mode` references, and cloud-execution advice.
- Expanded skill tests to scan every markdown file under `skills/`.

## 0.1.0 - 2026-11-26

- Initial omp-only fork of `@casualjim/pi-pstack` 0.1.32.
- Skills use omp's `task` tool, `todo`, `task.agentModelOverrides`, and per-call
  `model` for panels.
- Added `skills/poteto-mode/SKILL-INDEX.md` with relative paths for every
  bundled skill.
- Removed the pi-herdr-agents role pack and the broken `/poteto-mode` extension
  command. Use `/skill:poteto-mode`.
- Reduced the extension to omp-only code paths.
- Added a GitHub Actions release workflow for npm publishing.
