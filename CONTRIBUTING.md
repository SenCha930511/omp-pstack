# Contributing

omp-pstack is an omp-only fork of Cursor's pstack. It ships the pstack skills, the Poteto Mode extension, and the bundled agents. This guide covers local setup, the change standards, the upstream sync, and the release runbook. Read [`README.md`](README.md) for install and usage.

## Before you start

- For a small fix, open a pull request.
- For a larger change, open an issue first. Describe the problem, the smallest change that fixes it, and how you will verify it.
- For a security issue, do not open a public issue. Report it privately to the maintainer.

## Local setup

Install these tools:

- Git. The repo does not pin a version.
- Node.js 22.19.0 from `.node-version`.
- npm 11.21.2 from `.github/actions/setup-npm/action.yml`.
- Bun 1.4.4 from `.bun-version`.
- OMP 19.2.1 from `package-lock.json`, available as `omp` on `PATH`.
- TypeScript 7.0.2 from `package-lock.json`.

The CI setup action verifies Node.js, npm, Bun, OMP, and TypeScript. Install the exact dependencies and run the full check:

```sh
npm ci
npm run check
```

`npm run check` runs the same suite in the Ubuntu `verify` job and the macOS and Windows `portability` jobs. It covers typechecking, package and lockfile versions, the upstream manifest, the generated docs index, skill and agent frontmatter, local Markdown links, forbidden Cursor and pi-herdr references, the extension load graph, release and sync script tests, the install proof, the packed tarball, and the marketplace flow. It does not run live TLA+ or Lean checks. The `statechart` skill needs TLC or Lean for those. See [`skills/statechart/SKILL.md`](skills/statechart/SKILL.md).

Use `npm test` for the fast skill and extension suite, `npm run typecheck` for TypeScript only, and `npm run pack:check` to inspect the package contents.

## Repository map

| Path | Contents |
| --- | --- |
| `skills/` | Bundled pstack skills. Most are synced from `cursor/plugins/pstack`. |
| `agents/` | `poteto-agent` and `comment-sicko`. |
| `extensions/pstack/` | The Poteto Mode extension. |
| `scripts/` | Sync, proof, docs, and release helpers. |
| `docs/` | The omp guide and the generated skill index. |
| `proofs/install.json` | The install proof for the packed package. |
| `upstream.json` | Per-file classification of every upstream skill file. |
| `.github/upstream-sync.json` | The upstream baseline and the adapted skill list. |

`docs/skills.md` and `proofs/install.json` are generated. Run `npm run refresh:generated` after a change that adds, removes, or rewrites a packaged file. The command runs `scripts/docs-index.mjs` and `scripts/proof-install.mjs`.

## Change standards

This repo follows pstack's change standards.

- Fix the root cause. Do not add a retry, a guard, or a second code path that hides the fault.
- Keep the smallest diff that solves the problem. Delete dead code and obsolete callers in the same change.
- Verify the real artifact. Run `npm run check`, inspect the packed tarball, and drive the omp CLI when the change affects a skill, an agent, or the extension.
- Test behavior, not implementation. Add a test when it catches a plausible regression. Do not test wiring, source text, or an incidental default.
- Write plain language. Use the `technical-writing` and `unslop` skills for docs, pull request descriptions, and commit messages.
- Never commit `node_modules`, session logs, personal configs, downloaded runtimes, or credentials.

## Skills and upstream sync

`upstream.json` classifies every upstream file as `verbatim`, `local`, or `excluded`, and `localOnly` records local files with no upstream counterpart. `npm run check:upstream` fails when a local skill file has no entry.

- `verbatim` files are copied from `cursor/plugins/pstack`. Do not edit them by hand. The next sync overwrites them.
- `local` files are adapted from upstream. They need a `reason` and at least one `tests` path that `npm run check` runs.
- `excluded` files are not copied. They need a reason.
- `localOnly` files have no upstream source. They need a reason.

The `upstream-sync` workflow runs daily. It opens or updates a `chore/upstream-sync` pull request when it can copy files automatically. When only manual porting remains, it opens or updates an `[upstream-sync]` tracking issue. When upstream is current, it closes the issue.

### Pull request path

The pending copies live in the sync branch, and the ack expects to find them locally. Check out the branch before you port.

1. Check out the sync branch.

   ```sh
   git fetch origin chore/upstream-sync
   git switch -c chore/upstream-sync origin/chore/upstream-sync
   ```

   If the branch already exists locally, run `git switch chore/upstream-sync` and `git pull --ff-only`.

2. Port the adapted skills. Follow the report in the pull request body.

3. Run the ack against the upstream clone.

   ```sh
   npm run sync:ack -- --cursor-dir <resolved-clone> [--cursor <sha>] [--adapt <skill> ...] [--reason <text>] [--tests <path> ...]
   ```

   - `--cursor` is optional. The ack checks the clone `HEAD` when you omit it.
   - `--adapt` is required for a blocked skill and for a newly localized skill.
   - `--reason` is required for a newly localized file. Reuse the reason for a skill's files or pass one per ack run.
   - `--tests` is optional. The ack reuses the skill's recorded tests or defaults to `tests/skills.test.mjs`.

4. Run `npm run check`.

5. Commit the result.

6. Push it to the same branch.

7. Wait for the required checks.

8. Merge the pull request with rebase.

Do not merge a pending sync pull request. The ack must clear `pending` first.

### Issue path

When the workflow opens an issue instead, do the same work on a branch from `main`.

1. Create a branch from `main`.
2. Port the changes.
3. Run the same ack command.
4. Run `npm run check`.
5. Commit the result.
6. Push the branch.
7. Open a pull request.
8. Wait for the required checks.
9. Merge the pull request with rebase.
10. Close the issue.

If the workflow used the default `GITHUB_TOKEN`, GitHub does not run pull request CI automatically. Close and reopen the pull request, or push an amendment commit, to trigger the required checks. Set the `UPSTREAM_SYNC_TOKEN` secret to let the workflow trigger CI automatically.

## Pull requests

Use a conventional title: `<type>(scope): summary`, with a lowercase prefix and no trailing period. The `pr-title` workflow enforces it. Use the same pattern for commits. The allowed types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, and `revert`.

Fill in [`.github/pull_request_template.md`](.github/pull_request_template.md). Keep one logical change per pull request. Rebase on `main` before merging. Use the rebase merge method. The ruleset does not allow squash merges.

The `Protect main` ruleset requires these checks and a strict up-to-date branch:

- `workflow-lint`
- `verify`
- `portability (macos-15)`
- `portability (windows-2025)`
- `pr-title`

Pull request CI has read-only repository access and no secrets. Do not add live model calls, credentialed sessions, or generated caches to the PR suite.

## Release runbook

Pull request validation and releases are separate. Never create a tag or publish a package to test CI.

1. Choose the next stable version. Run `npm run release:bump X.Y.Z`. The helper updates the three version declarations in `package.json` and `package-lock.json` and refuses an inconsistent tree.
2. Add a `## X.Y.Z - YYYY-MM-DD` section at the top of `CHANGELOG.md`. The first visible version heading must match the version and a real date.
3. Run `npm run proof:install` and then `npm run check`. Confirm the package contents.
4. Run `node scripts/check-release-versions.mjs --release --tag vX.Y.Z --notes-output <file>`. The release mode checks the tag, the changelog section, and the release notes.
5. Open and merge the release pull request through the protected flow. Use rebase.
6. Update your local `main` to the merge commit, confirm the commit, and tag it:

```sh
git switch main
git pull --ff-only origin main
git log -1 --oneline
git tag vX.Y.Z
git push origin vX.Y.Z
```

The tag must be reachable from `origin/main`. The `Release` workflow verifies the tag and metadata, runs `npm run check`, packs and verifies the exact tarball, publishes to npm with OIDC and provenance under the `npm-publish` environment, checks the registry integrity, and creates the GitHub release. `Release dry run` verifies an existing tag without publishing.

Never reuse, move, or retarget a tag. Publish one tag at a time. If the version is older than the npm `latest` tag, the workflow publishes under `backfill` and keeps the GitHub release out of Latest. Do not add a long-lived `NPM_TOKEN`. The workflow uses npm trusted publishing.

## Security and licensing

Do not commit credentials, tokens, session logs, or personal configuration. Report a vulnerability privately to the maintainer, not in a public issue.

omp-pstack is MIT licensed. By contributing, you agree that your contribution is licensed under the MIT License. Upstream-derived skills keep their MIT attribution in [`NOTICE.md`](NOTICE.md).
