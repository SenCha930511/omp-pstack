---
name: setup-pstack
description: Configure which models pstack uses per agent on omp and offer to generate a project verification skill. Detects your available models and writes omp's task model routing. Use for /skill:setup-pstack, "configure pstack models", "pstack budget", or first-run pstack setup.
---

# Setup pstack

Configure omp's per-agent task routing, then offer the verification skills.

## Steps

In this skill, `<agent dir>` is `~/.omp/agent` by default, or `~/.omp/profiles/<name>/agent` when `OMP_PROFILE` or `PI_PROFILE` names a profile.

### 1. Detect available models

Enumerate the models omp exposes this session (`/models`, or the model registry's available models). If you cannot detect any, ask the user which models they have. Never write a model you have not confirmed is available.

### 2. Load current state

Read `task.agentModelOverrides` from `<agent dir>/config.yml` (and the project `.omp/config.yml` if present). If `pi-model-sync` is installed, also read `<agent dir>/pi-model-sync.json`. Unconfigured agents inherit the parent model.

### 3. Budget, map, and confirm

Ask for a budget: `large` (`:xhigh`, or the highest reasoning level the model supports), `medium` (`:high`, one step lower), `small` (`:medium`, two steps lower). Split the pstack agents into two groups:

- Fixed-role agents (safe to pin in `task.agentModelOverrides` or `pi-model-sync`):
  - `poteto-agent` (implementation delegate; may spawn nested helpers when `task.maxRecursionDepth` is `2` or higher)
  - `comment-sicko` (comment deletion and workaround reviewer)
  - `reviewer` (diff-review specialist)
- Panel agents (used by `arena`, `swarm`, and `interrogate` — omit from `task.agentModelOverrides` when per-call models are enabled, because `omp` rejects a per-call `model` when the agent already has an override):
  - `task` (generic worker; `interrogate` adversary)
  - `scout` (read-only investigator; `arena` cross-judge)

To inherit the parent model, leave the agent out of the mapping; `omp` has no special inherit value. For panel skills (`arena`, `swarm`, `interrogate`), ask whether to enable per-call model selection: `task.perCallModel: "on"` plus the chosen panel models in `task.perCallModelAllow`. Without it, every seat uses the agent's configured model. Also check:
- `task.maxRecursionDepth`: `omp` 19.4+ defaults to `1`, which blocks nested spawns inside `poteto-agent`. Recommend setting `task.maxRecursionDepth: 2` when nested subagents are wanted.
- `task.isolation.enabled` and `task.isolation.apply`: setting `enabled: true` allows `isolated: true` copy-on-write worktrees, while `apply` defaults to `true` (auto-applying worktree changes back to the parent checkout). Warn that `arena` and `interrogate` expect separate directories or `task.isolation.apply: false` when using `isolated: true` so candidate or repro edits do not overwrite the parent tree.

### 4. Validate

Every model written must be in the detected set, including every model listed in `task.perCallModelAllow`. Those models must also be granted through a configured chat role (`modelRoles`) or an agent frontmatter `model`, and confirmed available with `/models`. If a chosen model is not available, stop and ask again.

### 5. Write the routing

Write the agreed fixed-role mapping (`poteto-agent`, `comment-sicko`, `reviewer`) with `task.agentModelOverrides` in `<agent dir>/config.yml`, appending `:xhigh`/`:high`/`:medium` according to the chosen budget. If `pi-model-sync` is installed and the user wants routing that follows the main model, write the same mapping into `<agent dir>/pi-model-sync.json` instead. Do not set both for the same agent: `pi-model-sync` treats an override as an explicit override and skips it. Keep `task` and `scout` out of `task.agentModelOverrides` whenever per-call panel models are enabled.

When enabling per-call model selection for panels, write `task.perCallModel: "on"` and `task.perCallModelAllow` in `<agent dir>/config.yml`, and grant any chosen model not already covered by a role or agent frontmatter under `modelRoles`:

```yaml
modelRoles:
  slow: anthropic/claude-opus-5.5
  smol: openai/gpt-5.4-mini
task:
  maxRecursionDepth: 2
  perCallModel: "on"
  perCallModelAllow:
    - anthropic/claude-opus-5.5
    - openai/gpt-5.4-mini
  isolation:
    enabled: true # when subagent isolation was approved
    apply: false
```

### 6. Confirm

Tell the user the routing applies to new subagent spawns and that re-running this skill updates it in place.

### 7. Hide this skill after setup

Add `setup-pstack` to `skills.manualSkills` in `<agent dir>/config.yml`. Read the current array first and keep every entry already there; skip the write if `setup-pstack` is already listed. This removes the skill from the model catalog only, so `/skill:setup-pstack` and `skill://setup-pstack` keep working. Tell the user it takes effect in the next session. If the write is denied or fails, report it and finish the setup.

### 8. Offer a verification skill (optional)

Check whether the project has a way to drive the real app for proof (a `verify-*` skill, or an existing harness). If not, offer once: "want a project-local verification skill, so agents can drive the app the way a user does and prove changes work? I can generate one with `/skill:create-verification-skill`." On yes, run `/skill:create-verification-skill` (or read `skill://create-verification-skill`). On no, move on without pushing.

### 9. Offer a formal verification skill (optional)

Check whether the project already has a formal verification skill (a project skill that runs a model checker, a proof, or another verifier against the code). If not, offer once: "want a formal verification skill, so agents can prove a key property of your code holds in every case in scope, not only the cases tests reach? I can generate one with `/skill:create-formal-verification-skill`." On yes, run `/skill:create-formal-verification-skill` (or read `skill://create-formal-verification-skill`). On no, move on without pushing.

When developing or testing pstack itself, do not rewrite the user's `<agent dir>/config.yml`.
