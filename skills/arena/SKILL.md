---
name: arena
description: "Spawn N parallel candidates at the same task, pick a base, graft the strongest parts of the losers into it. Use for /arena, 'arena this', 'throw it in the arena', or when one attempt at a non-trivial artifact would lock in the wrong shape."
disable-model-invocation: true
---

# Arena

Open a todo list with one entry per phase (Frame, Fan out, Cross-judge, Pick, Graft, Verify) before launching anything.

## Phase A: Frame

Every candidate gets the same prompt, so the prompt is the contract.

1. State the artifact each candidate is producing.
2. Derive the rubric, 3-6 concrete gradeable criteria for what success looks like on *this* task. It is the picker's tool in Phase D. Candidates only see the task.
3. Pick at least two runners from the configured panel models. When `task.perCallModel` is on, pick operator-approved models (narrowed by `task.perCallModelAllow` if set) and pass each seat's `model` (optionally with `:level`) as the per-call `model`; when it is off, omit `model`, so every seat uses its agent's configured model and the panel is not multi-model. With no pool configured, take the parent model for each seat. Pick the `thinking` level the work needs per the Subagents section of the **poteto-mode** skill. When per-call selection is on, prefer seats on different model families, judged by each model's own ID or family name rather than by its provider. Two models from the same provider can belong to different families, and two models from different providers can belong to the same family. If a seat's model cannot be resolved or is not authorized, switch to an approved model of the same family or drop the seat, keep at least two runners, and say which model ran. Spawn more when the arena covers multiple design directions. Same model N times when the work is generation-bound rather than judgment-sensitive.
4. Give each candidate its own output location (a git worktree where possible, otherwise a fresh directory under the OS temp dir, `$TMPDIR` or `/tmp` on POSIX and `%TEMP%` on Windows, like `arena-<slug>/candidate-<n>/`), per the **separate-before-serializing-shared-state** principle skill.

## Phase B: Fan out

Spawn all N subagents in one message, each with the task, the path to the shared grounding, its own output path, and instructions to produce the artifact and a short rationale naming the alternatives it considered and what it rejected.

If a candidate produces no output, proceed with N-1 and note the dropout.

## Phase C: Cross-judge

After all Phase B candidates complete, spawn one read-only default `task` worker judge (omit `agent`, tell it not to edit files, and check the worktree is unchanged). When `task.perCallModel` is on, pass an operator-approved judge model (narrowed by `task.perCallModelAllow` if set), preferring a family other than the parent's; otherwise omit `model` and use the worker's configured model. Give the judge the rubric, every candidate's output path, and instructions to score each candidate criterion by criterion and recommend a base with reasons. A seat left on the parent model never judges. If no judge from another family runs, skip the judge, pick the base alone in Phase D, and say so. If the judge's model is rejected, switch to an approved model of the same family or skip the judge, and say which model ran.

## Phase D: Pick a base

Read every candidate end to end before picking. Score each against the rubric criterion by criterion, not on holistic feel, and compare with the cross-judge when Phase C ran one. Agreement on the base confirms the pick. Disagreement means one of you is biased or the rubric was ambiguous. Read both rationales before deciding.

Pick the base a future maintainer can extend most easily without breaking invariants. When two feel tied, prefer the cleaner boundary or smaller API, per the Laziness Protocol.

## Phase E: Graft

Walk each losing candidate once more for what is worth porting into the base, usually one or two things per candidate, not most of it. Fold each graft in by hand, per the **redesign-from-first-principles** principle skill, so the result stays coherent under one mental model. Don't paste mechanically.

If the candidates converge on one shape, that is strong agreement. Note it and ship the consensus shape. No graft is needed. If they wildly diverge, Phase A was under-specified. Reframe and re-run rather than averaging the divergence.

## Phase F: Verify

Verify the synthesized artifact like any other output, per the **prove-it-works** principle skill. If verification finds a problem the arena missed, either Phase A was wrong (re-frame and re-run) or a candidate caught it and you missed the graft (go back to Phase E). Don't paper over it.

## Outputs

One synthesized artifact, with a short synthesis note alongside naming the base and why, the cross-judge's verdict or that Phase C skipped the judge, each graft with its source candidate, what was rejected and why, any convergence or dropouts, and the verification result.
