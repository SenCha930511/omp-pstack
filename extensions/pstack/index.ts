import type { BuiltSkillPromptMessage, ExtensionAPI, ExtensionContext, InputEvent, Skill } from "@oh-my-pi/pi-coding-agent";
import { preferredAskTool } from "./interaction.js";

const MODE_ENTRY = "pstack-mode";
const SKILL_NAME = "poteto-mode";
const FLAG_NAME = "poteto-mode";
const SKILL_PROMPT_TYPE = "skill-prompt";
const PACKAGE_NAME = "omp-pstack";
const MODE_MARKER = "[PSTACK POTETO MODE]";
const STATUS_TEXT = "pstack: poteto mode";

const USAGE = [
  "/poteto-mode <task>              one-shot",
  "/poteto-mode sticky|on [task]    keep Poteto Mode on across turns (and optionally run a task)",
  "/poteto-mode off|disable|stop    stop sticky mode",
  "/poteto-mode status              show sticky state",
].join("\n");

type AttachedImages = NonNullable<InputEvent["images"]>;

type ParsedCommand =
  | { kind: "usage" }
  | { kind: "status" }
  | { kind: "off" }
  | { kind: "sticky"; task?: string }
  | { kind: "one-shot"; task: string };

function isPotetoModeEnabled(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    !Array.isArray(data) &&
    (data as { enabled?: unknown }).enabled === true
  );
}

function isSubagent(ctx: ExtensionContext): boolean {
  return ctx.agent?.kind === "sub";
}

function parsePotetoCommand(rawArgs: string): ParsedCommand {
  const trimmed = rawArgs.trim();
  if (trimmed === "") return { kind: "usage" };
  if (trimmed === "status") return { kind: "status" };
  if (trimmed === "off" || trimmed === "disable" || trimmed === "stop") return { kind: "off" };
  const stickyMatch = /^(?:sticky|on)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (stickyMatch) {
    const task = stickyMatch[1]?.trim();
    return task ? { kind: "sticky", task } : { kind: "sticky" };
  }
  return { kind: "one-shot", task: trimmed };
}

function rawSkillName(name: string): string {
  const base = name.slice(name.lastIndexOf("/") + 1);
  return base.replace(/~\d+$/, "");
}

function isPotetoSkill(skill: Skill, skillName: string): boolean {
  if (rawSkillName(skill.name) !== skillName) return false;
  const pluginName = skill._source?.pluginName;
  return (
    pluginName === PACKAGE_NAME ||
    skill.name.startsWith(`${PACKAGE_NAME}/`) ||
    pluginName === undefined
  );
}

function findPotetoSkill(pi: ExtensionAPI): Skill | undefined {
  const candidates = pi.pi.getActiveSkills().filter((skill) => isPotetoSkill(skill, SKILL_NAME));
  return (
    candidates.find(
      (skill) => skill._source?.pluginName === PACKAGE_NAME && skill.name === `${PACKAGE_NAME}/${SKILL_NAME}`,
    ) ??
    candidates.find(
      (skill) =>
        skill._source?.pluginName === PACKAGE_NAME && skill.name.startsWith(`${PACKAGE_NAME}/${SKILL_NAME}~`),
    ) ??
    candidates.find((skill) => skill._source?.pluginName === PACKAGE_NAME) ??
    candidates.find((skill) => skill.name === `${PACKAGE_NAME}/${SKILL_NAME}`) ??
    candidates.find((skill) => skill.name.startsWith(`${PACKAGE_NAME}/${SKILL_NAME}~`)) ??
    candidates.find((skill) => skill._source?.pluginName === undefined) ??
    candidates[0]
  );
}

function skillUrl(skill: Skill): string {
  return `skill://${skill.name}`;
}

function skillUrlRule(): string {
  return `A pstack skill's URL is skill://${PACKAGE_NAME}/<name> when OMP's skill list names ${PACKAGE_NAME}/<name>, and skill://<name> otherwise. A file inside it is that URL followed by /<path>.`;
}

function scriptRule(skill: Skill): string {
  return `To run a bundled script, use realpath ${skillUrl(skill)} from the repository working directory; do not cd into the skill directory.`;
}

function buildStickyPrompt(pi: ExtensionAPI, skill: Skill): string {
  const lines = [
    MODE_MARKER,
    `Poteto Mode is active for this session. Before your next action, read ${skillUrl(skill)} in full and follow it. Do not re-read it on later turns unless it changes, the conversation was compacted, or the skill body is no longer in context.`,
    `Use the skill URL, not the plugin install path. ${scriptRule(skill)}`,
    skillUrlRule(),
  ];
  const ask = preferredAskTool(pi);
  if (ask) lines.push(`When you need user input, use the ${ask} tool.`);
  return lines.join("\n");
}

export default function (pi: ExtensionAPI) {
  let potetoMode = false;
  let pendingOneShotImages: { task: string; images: AttachedImages } | undefined;

  function notify(ctx: ExtensionContext, message: string, type?: "info" | "warning" | "error"): void {
    if (ctx.hasUI) {
      ctx.ui.notify(message, type);
      return;
    }
    const isError = type === "warning" || type === "error";
    const stream = isError || ctx.mode !== "print" ? process.stderr : process.stdout;
    stream.write(`${message}\n`);
  }

  function applyMode(ctx: ExtensionContext, enabled: boolean): void {
    potetoMode = enabled;
    if (ctx.hasUI) ctx.ui.setStatus(MODE_ENTRY, enabled ? STATUS_TEXT : undefined);
  }

  function restorePotetoMode(ctx: ExtensionContext, applyStartupFlag = false): void {
    pendingOneShotImages = undefined;
    if (isSubagent(ctx)) {
      potetoMode = false;
      return;
    }
    let enabled = false;
    let hasExplicitState = false;
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type === "reset_boundary") {
        enabled = false;
        hasExplicitState = true;
        continue;
      }
      if (entry.type === "custom" && entry.customType === MODE_ENTRY) {
        enabled = isPotetoModeEnabled(entry.data);
        hasExplicitState = true;
      }
    }
    if (
      applyStartupFlag &&
      !hasExplicitState &&
      typeof pi.getFlag === "function" &&
      pi.getFlag(FLAG_NAME) === true
    ) {
      if (!findPotetoSkill(pi)) {
        notify(
          ctx,
          "pstack skill is not loaded. Check skills.includeSkills, skills.ignoredSkills, or disabledExtensions.",
          "error",
        );
        applyMode(ctx, false);
        return;
      }
      applyMode(ctx, true);
      pi.appendEntry(MODE_ENTRY, { enabled: true });
      return;
    }
    applyMode(ctx, enabled);
  }

  function enableMode(ctx: ExtensionContext): boolean {
    if (!findPotetoSkill(pi)) {
      notify(
        ctx,
        "pstack skill is not loaded. Check skills.includeSkills, skills.ignoredSkills, or disabledExtensions.",
        "error",
      );
      return false;
    }
    if (potetoMode) {
      notify(ctx, "Poteto Mode sticky is already enabled.");
      return true;
    }
    applyMode(ctx, true);
    pi.appendEntry(MODE_ENTRY, { enabled: true });
    notify(ctx, "Poteto Mode sticky enabled for this session.");
    return true;
  }

  function disableMode(ctx: ExtensionContext): void {
    if (!potetoMode) {
      notify(ctx, "Poteto Mode sticky is already disabled.");
      return;
    }
    applyMode(ctx, false);
    pi.appendEntry(MODE_ENTRY, { enabled: false });
    notify(ctx, "Poteto Mode sticky disabled for this session.");
  }

  function findSkillCommandName(skill: Skill): string | undefined {
    if (typeof pi.getCommands !== "function") return undefined;
    const name = pi.pi.getSkillSlashCommandName(skill);
    return pi.getCommands().some((cmd) => cmd.source === "skill" && cmd.name === name) ? name : undefined;
  }

  async function sendPlainTask(ctx: ExtensionContext, task: string, images?: AttachedImages): Promise<void> {
    const content = images && images.length > 0 ? [{ type: "text" as const, text: task }, ...images] : task;
    try {
      await pi.sendUserMessage(content);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      notify(ctx, `Task was not sent: ${message}`, "error");
    }
  }

  async function sendOneShotSkill(ctx: ExtensionContext, task: string, images?: AttachedImages): Promise<void> {
    const skill = findPotetoSkill(pi);
    if (!skill) {
      notify(
        ctx,
        "pstack skill is not loaded. Check skills.includeSkills, skills.ignoredSkills, or disabledExtensions.",
        "error",
      );
      return;
    }
    let built: BuiltSkillPromptMessage;
    try {
      built = await pi.pi.buildSkillPromptMessage(skill, { args: task.trim() }, "user");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      notify(ctx, `Task was not sent: ${message}`, "error");
      return;
    }
    const content =
      images && images.length > 0 ? [{ type: "text" as const, text: built.message }, ...images] : built.message;
    // RPC and ACP use the tracked user-message path; only the interactive TUI
    // can fire a custom message without awaiting it.
    const useSkillPromptMessage = typeof pi.sendMessage === "function" && ctx.mode === "tui";
    if (useSkillPromptMessage) {
      try {
        pi.sendMessage(
          {
            customType: SKILL_PROMPT_TYPE,
            content,
            display: true,
            attribution: "user",
            details: built.details,
          },
          { triggerTurn: true },
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        notify(ctx, `Task was not sent: ${message}`, "error");
      }
      return;
    }
    try {
      await pi.sendUserMessage(content);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      notify(ctx, `Task was not sent: ${message}`, "error");
    }
  }

  if (typeof pi.registerFlag === "function") {
    pi.registerFlag(FLAG_NAME, {
      description: "Enable Poteto Mode sticky for the session on startup.",
      type: "boolean",
      default: false,
    });
  }

  pi.on("session_start", (_event, ctx) => restorePotetoMode(ctx, true));
  pi.on("session_switch", (_event, ctx) => restorePotetoMode(ctx));
  pi.on("session_branch", (_event, ctx) => restorePotetoMode(ctx));
  pi.on("session_tree", (_event, ctx) => restorePotetoMode(ctx));
  pi.on("session_clear", (_event, ctx) => restorePotetoMode(ctx));

  pi.registerCommand("poteto-mode", {
    description: "Run Poteto Mode for one task, or manage sticky mode.",
    getArgumentCompletions: (prefix) =>
      ["sticky", "on", "off", "disable", "stop", "status"]
        .filter((value) => value.startsWith(prefix))
        .map((value) => ({ value, label: value })),
    handler: async (args, ctx) => {
      if (isSubagent(ctx)) return;
      const parsed = parsePotetoCommand(args);
      const images =
        parsed.kind === "one-shot" && pendingOneShotImages?.task === parsed.task
          ? pendingOneShotImages.images
          : undefined;
      pendingOneShotImages = undefined;
      if (parsed.kind === "sticky") {
        if (!enableMode(ctx)) return;
        if (parsed.task) await sendPlainTask(ctx, parsed.task);
        return;
      }
      if (parsed.kind === "off") {
        disableMode(ctx);
        return;
      }
      if (parsed.kind === "status") {
        notify(ctx, potetoMode ? "Poteto Mode sticky is enabled." : "Poteto Mode sticky is disabled.");
        return;
      }
      if (parsed.kind === "usage") {
        const state = potetoMode ? "Poteto Mode sticky is enabled." : "Poteto Mode sticky is disabled.";
        notify(ctx, `${state}\n${USAGE}`);
        return;
      }
      if (potetoMode) {
        await sendPlainTask(ctx, parsed.task, images);
        return;
      }
      await sendOneShotSkill(ctx, parsed.task, images);
    },
  });

  pi.on("input", (event, ctx) => {
    if (isSubagent(ctx)) return;
    pendingOneShotImages = undefined;
    const match = /^\s*\/poteto-mode(?:\s+([\s\S]*))?$/.exec(event.text);
    if (!match) return;
    const parsed = parsePotetoCommand(match[1] ?? "");
    if (parsed.kind === "usage" || parsed.kind === "status" || parsed.kind === "off") {
      return event.text !== event.text.trimStart() ? { text: event.text.trim() } : undefined;
    }
    if (parsed.kind === "sticky") {
      if (!parsed.task) {
        return event.text !== event.text.trimStart() ? { text: event.text.trim() } : undefined;
      }
      if (!enableMode(ctx)) return { handled: true };
      void sendPlainTask(ctx, parsed.task, event.images);
      return { handled: true };
    }
    if (potetoMode) {
      void sendPlainTask(ctx, parsed.task, event.images);
      return { handled: true };
    }
    const skill = findPotetoSkill(pi);
    const skillCommand = skill ? findSkillCommandName(skill) : undefined;
    if (skillCommand) {
      return { text: `/${skillCommand} ${parsed.task}` };
    }
    if (event.images && event.images.length > 0) {
      pendingOneShotImages = { task: parsed.task, images: [...event.images] };
    }
    return event.text !== event.text.trimStart() ? { text: event.text.trim() } : undefined;
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (isSubagent(ctx) || !potetoMode || event.reason === "revive") return;
    if (event.systemPrompt.some((section) => section.includes(MODE_MARKER))) return;
    const skill = findPotetoSkill(pi);
    if (!skill) return;
    return { systemPrompt: [...event.systemPrompt, buildStickyPrompt(pi, skill)] };
  });
}
