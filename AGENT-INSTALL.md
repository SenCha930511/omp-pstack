# Agent install guide

Instructions for an AI agent helping a human install omp-pstack. Read this file
in full before running commands.

## Contract

- Ask before editing `<agent dir>/config.yml`. It is global and persistent.
- Never restart or kill the user's session. Tell them to start a new one.
- Run one command at a time and report its output.
- If a step fails, stop and report the failing command and its output. Do not
  guess a workaround.

In this guide, `<agent dir>` is `~/.omp/agent` by default, or
`~/.omp/profiles/<name>/agent` when `OMP_PROFILE` or `PI_PROFILE` names a
profile.

## 1. Check the host

```sh
omp --version
```

omp 19.2 or newer. Node 22 or newer for npm installs.

## 2. Install

This repo's marketplace:

```sh
omp plugin marketplace add SenCha930511/omp-pstack
omp plugin install omp-pstack@omp-pstack
```

External marketplace or npm:

```sh
omp plugin marketplace add SenCha930511/omp-marketplace
omp plugin install omp-pstack@sencha930511
omp plugin install npm:omp-pstack
```

Local checkout:

```sh
omp plugin link /path/to/omp-pstack
```

Verify:

```sh
omp plugin list
```

`omp-pstack` must be listed at 0.3.12 or newer.

Only one runtime package named `omp-pstack` can exist in one OMP install scope.
If another source is already installed, OMP reports a runtime package name
conflict. Uninstall the current entry before installing from another source.
Restart OMP after the switch.

## 3. Upgrade an existing install

The marketplace caches the catalog tree at fetch time. Update the catalog
before upgrading:

```sh
omp plugin marketplace update omp-pstack
omp plugin upgrade omp-pstack@omp-pstack
```

OMP compares version numbers. When the catalog head has new commits but the
version did not change, `upgrade` reports it current. Reinstall the same
version explicitly for an unreleased head:

```sh
omp plugin install omp-pstack@omp-pstack --force
```

The older `sencha930511` entry uses the same commands with that marketplace
name. npm:

```sh
omp plugin install npm:omp-pstack --force
```

The marketplace install copies the whole catalog tree into the plugin cache,
including tests, scripts, docs, and guide images. npm's `files` whitelist does
not apply there.

A 0.2.0 entry is the old file-path build. Installing an already-installed
plugin without force fails, so use the upgrade path above.

## 4. Check the skill configuration

Read the user's config:

```sh
rg -n -A40 '^(skills|disabledExtensions):' <agent dir>/config.yml
```

Four keys can keep a skill out of the session. Check all of them:

| Key | Effect | Fix |
|---|---|---|
| `includeSkills` | non-empty allowlist; everything not listed is removed | clear it, or add the pstack names |
| `ignoredSkills` | removes matching names | delete the pstack patterns |
| `disabledExtensions: ["skill:<name>"]` | disables one skill | remove the pstack entry |
| `manualSkills` | hides matching skills from the model catalog only; `/skill:` and `skill://` still work | no action needed |

If `includeSkills` is non-empty, ask the user which they want:

- Clear the allowlist: delete the `includeSkills` block, or set it to `[]`.
- Keep it and add all 59 pstack names. Not recommended: every upstream skill
  addition needs another edit.

Explain the cost before editing. Clearing the allowlist also admits the user's
other installed skills. By default `setup-pstack` is the only pstack skill in the
model catalog; the other 58 stay hidden, so the prompt does not grow by 58
entries. After it writes the routing, `setup-pstack` adds itself to
`skills.manualSkills`, so the catalog drops it from the next session while
`/skill:setup-pstack` keeps working.

Do not edit the file without explicit approval. Back it up first:

```sh
cp <agent dir>/config.yml <agent dir>/config.yml.bak
```

## 5. Verify hide mode

Start a new session first. Skill discovery runs at session start.

```sh
omp skill list --json | jq -r '.skills[] | select(.name == "architect") | "\(.name) hide=\(.hide)"'
```

Expected: `architect hide=true`.

In the new session, read a skill directly:

```text
read skill://architect
```

Expected: the SKILL.md body. `Unknown skill: architect` means the skill is not
loaded; check the four keys in step 4.

`/skill:architect` must appear in the slash menu. If it does not, check that
`skills.enableSkillCommands` is `true`.

## 6. First run

```text
/poteto-mode <task>
```

One-shot. `/poteto-mode sticky` (or starting `omp --poteto-mode`) keeps it on
across turns, and `/poteto-mode on` is its alias. `/poteto-mode off` stops it,
with `/poteto-mode disable` and `/poteto-mode stop` as aliases.
`/poteto-mode status` shows the current state. The `--poteto-mode` startup flag
is available since 0.3.12.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Unknown skill: architect` | `includeSkills`, `ignoredSkills`, or `disabledExtensions` | check all four keys in step 4 |
| `/skill:architect` missing | skill not loaded, or commands disabled | check step 4 and `enableSkillCommands` |
| `omp plugin list` shows 0.2.0 | stale install | use step 3 |
| A resumed session's reply mentions `SKILL-INDEX.md` | sticky payload stored by an older build | start a new session; the current build adds a system-prompt pointer instead of replacing old journal entries |
| `architect` appears in the model's skill catalog | missing `disable-model-invocation` | report a bug; do not edit the skill |

## Rollback

```sh
omp plugin install npm:omp-pstack@0.2.0 --force
```

Restore the config backup if you changed it.
