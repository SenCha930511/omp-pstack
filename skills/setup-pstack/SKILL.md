---
name: setup-pstack
description: Configure which models pstack uses per agent on omp and offer to generate a project verification skill. Detects your available models and writes omp's task model routing. Use for /setup-pstack, "configure pstack models", "pstack budget", or first-run pstack setup.
---

# Setup pstack

Configure omp's per-agent task routing, then offer the verification skills.

## Steps

In this skill, `<agent dir>` is `~/.omp/agent` by default, or `~/.omp/profiles/<name>/agent` when `OMP_PROFILE` or `PI_PROFILE` names a profile.

### 1. Detect available models

Enumerate the models omp exposes this session (`/models`, or the model registry's available models). If you cannot detect any, ask the user which models they have. Never write a model you have not confirmed is available.

### 2. Load current state

Read `task.agentModelOverrides` from `<agent dir>/config.yml` (and the project `.omp/config.yml` if present). An agent runs on its `task.agentModelOverrides` entry, then its frontmatter `model` or role, then the parent model. Only an agent with no override and no frontmatter model inherits the parent model.

### 3. Budget, map, and confirm

Ask for a budget. Use this ladder, capped at `xhigh`: `large` = `xhigh`, `medium` = `high`, `small` = `medium`. If the user asks for `max`, treat it as `xhigh` for this mapping.

Show every pstack agent with its model and thinking level. Write the pair as `model:level` in `task.agentModelOverrides`, such as `anthropic/claude-opus-5.5:xhigh`:

- `poteto-agent` (implementation delegate)
- `comment-sicko` (comment deletion and workaround reviewer)
- `task` (generic worker)
- `scout` (read-only investigator)
- `reviewer` (review specialist)

To inherit the parent model, leave the agent out of the mapping; omp has no special inherit value. `scout` and `reviewer` are built-in agents that use the `smol` and `slow` roles unless you override them. For panel skills (`arena`, `swarm`, `interrogate`), ask whether to enable per-call model selection: `task.perCallModel: "on"`, and optionally `task.perCallModelAllow` to narrow the allowed list. When it is on, remove `task` from `task.agentModelOverrides`; a per-call model and an override on the same agent conflict. When it is off, you may map `task`. Also ask whether to enable `task.isolation.enabled: true` so parallel subagents can run in isolated copy-on-write worktrees (`isolated: true`).

### 4. Validate

Every model written must be in the detected set. `task.perCallModelAllow` is optional and takes bare `provider/model-id` values without `:level`; when set, those values must match the detected model IDs exactly. When `task.perCallModel` is on, grant each per-call model through a chat role configured outside project settings (`modelRoles`), the selected agent's frontmatter `model` when that agent is bundled or user-level, or the parent session's model. Confirm the model is available with `/models`. This grant is not required for `task.agentModelOverrides`. If a chosen model is not available, stop and ask again.

### 5. Write the routing

Write the agreed mapping with `task.agentModelOverrides` in `<agent dir>/config.yml`. The values may include a `:level` suffix. Do not edit plugin agent frontmatter for this.

When enabling per-call model selection for panels, write `task.perCallModel: "on"` (and `task.perCallModelAllow` if narrowing the list) in `<agent dir>/config.yml`, and grant any chosen per-call model not already covered by a role or agent frontmatter under `modelRoles`:

```yaml
modelRoles:
  slow: anthropic/claude-opus-5.5
  smol: openai/gpt-5.4-mini
task:
  agentModelOverrides:
    poteto-agent: anthropic/claude-opus-5.5:xhigh
    comment-sicko: openai/gpt-5.4-mini:medium
    reviewer: anthropic/claude-sonnet-5.5:high
  perCallModel: "on"
  perCallModelAllow:
    - anthropic/claude-opus-5.5
    - openai/gpt-5.4-mini
  isolation:
    enabled: true # when subagent isolation was approved
```

With per-call selection off, `task` may also appear in `agentModelOverrides`; omit `task` from that mapping when it is on. `scout` and `reviewer` may be mapped to override their built-in roles.

### 6. Confirm

Tell the user the routing applies to new subagent spawns and that re-running this skill updates it in place.

### 7. Hide this skill after setup

Add `setup-pstack` to `skills.manualSkills` in `<agent dir>/config.yml`. Read the current array first and keep every entry already there; skip the write if `setup-pstack` is already listed. This removes the skill from the model catalog only, so `/skill:setup-pstack` and `skill://setup-pstack` keep working. Tell the user it takes effect in the next session. If the write is denied or fails, report it and finish the setup.

### 8. Offer a verification skill (optional)

Check whether the project has a way to drive the real app for proof (a `verify-*` skill, or an existing harness). If not, offer once: "want a project-local verification skill, so agents can drive the app the way a user does and prove changes work? I can generate one with `/skill:create-verification-skill`." On yes, run `/skill:create-verification-skill` (or read `skill://create-verification-skill`). On no, move on without pushing.

### 9. Offer a formal verification skill (optional)

Check whether the project already has a formal verification skill (a project skill that runs a model checker, a proof, or another verifier against the code). If not, offer once: "want a formal verification skill, so agents can prove a key property of your code holds in every case in scope, not only the cases tests reach? I can generate one with `/skill:create-formal-verification-skill`." On yes, run `/skill:create-formal-verification-skill` (or read `skill://create-formal-verification-skill`). On no, move on without pushing.

When developing or testing pstack itself, do not rewrite the user's `<agent dir>/config.yml`.
