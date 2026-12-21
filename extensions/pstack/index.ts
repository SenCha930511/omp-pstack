import type {
  BuiltSkillPromptMessage,
  ExtensionAPI,
  ExtensionContext,
  InputEvent,
  Skill,
  SkillPromptDetails,
} from "@oh-my-pi/pi-coding-agent";

const MODE_ENTRY = "pstack-mode";
const SKILL_NAME = "poteto-mode";
const FLAG_NAME = "poteto-mode";
const SKILL_PROMPT_TYPE = "skill-prompt";
const PACKAGE_NAME = "omp-pstack";
const MODE_MARKER = "[PSTACK POTETO MODE]";
const STATUS_TEXT = "pstack: poteto mode";

const USAGE = [
  "/poteto-mode <task>          one-shot",
  "/poteto-mode sticky [task]   keep Poteto Mode on across turns (and optionally run a task)",
  "/poteto-mode off             stop sticky mode",
  "/poteto-mode status          show sticky state",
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
  if (trimmed === "off") return { kind: "off" };
  const stickyMatch = /^sticky(?:\s+([\s\S]*))?$/.exec(trimmed);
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
    pluginName === undefined ||
    pluginName === PACKAGE_NAME ||
    skill.name.startsWith(`${PACKAGE_NAME}/`)
  );
}

function findPotetoSkill(pi: ExtensionAPI, ctx: ExtensionContext): Skill | undefined {
  const sessionSkills: readonly Skill[] | undefined = ctx.skills;
  const skills = sessionSkills === undefined ? (pi.pi?.getActiveSkills?.() ?? []) : sessionSkills;
  const candidates = skills.filter((skill) => isPotetoSkill(skill, SKILL_NAME));
  return (
    candidates.find((skill) => skill.name === SKILL_NAME) ??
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
    candidates[0]
  );
}

function skillUrl(skill: Skill): string {
  return `skill://${skill.name}`;
}

type RichTextParts = NonNullable<SkillPromptDetails["richText"]>;
type RichTextPart = RichTextParts[number];
type RichTextNodeLike = { readonly type?: unknown; readonly n?: unknown; readonly content?: unknown };

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isRichTextNodeLike(value: unknown): value is RichTextNodeLike {
  return typeof value === "object" && value !== null;
}

function collectImageSlots(value: unknown, slots: Set<number>): void {
  if (typeof value === "string") return;
  if (isUnknownArray(value)) {
    for (const part of value) collectImageSlots(part, slots);
    return;
  }
  if (!isRichTextNodeLike(value)) return;
  if ((value.type === "image" || value.type === "video") && typeof value.n === "number") {
    slots.add(value.n);
    return;
  }
  if (value.type === "paste") collectImageSlots(value.content, slots);
}

function withImageSlots(details: SkillPromptDetails, images?: AttachedImages): SkillPromptDetails {
  if (!images?.length || !details.richText) return details;
  const slots = new Set<number>();
  collectImageSlots(details.richText, slots);
  let richText: RichTextPart[] | undefined;
  for (let n = 1; n <= images.length; n++) {
    if (slots.has(n)) continue;
    richText ??= [...details.richText];
    if (richText.length) richText.push(" ");
    richText.push({ type: "image", n });
  }
  return richText ? { ...details, richText } : details;
}

function buildStickyPrompt(skill: Skill): string {
  return [
    MODE_MARKER,
    `Poteto Mode is active for this session. Before your next action, read ${skillUrl(skill)} in full and follow it. Do not re-read it on later turns unless it changes, the conversation was compacted, or the skill body is no longer in context.`,
    "Use the skill URL, not the plugin install path.",
  ].join("\n");
}

export default function (pi: ExtensionAPI) {
  let potetoMode = false;
  let pendingCommandImages: { kind: "sticky" | "one-shot"; task: string; images: AttachedImages } | undefined;

  function notify(ctx: ExtensionContext, message: string, type?: "info" | "warning" | "error"): void {
    if (ctx.hasUI) {
      ctx.ui.notify(message, type);
      return;
    }
    process.stderr.write(`${message}\n`);
  }

  function applyMode(ctx: ExtensionContext, enabled: boolean): void {
    potetoMode = enabled;
    if (ctx.hasUI) ctx.ui.setStatus(MODE_ENTRY, enabled ? STATUS_TEXT : undefined);
  }

  function restorePotetoMode(ctx: ExtensionContext, applyStartupFlag = false): void {
    pendingCommandImages = undefined;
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
      if (!findPotetoSkill(pi, ctx)) {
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
    if (!findPotetoSkill(pi, ctx)) {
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
    const skill = findPotetoSkill(pi, ctx);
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
    // RPC, print, and ACP use the tracked user-message path. The TUI's
    // sendMessage is fire-and-forget; asynchronous failures are reported by the host.
    const useSkillPromptMessage = typeof pi.sendMessage === "function" && ctx.mode === "tui";
    if (useSkillPromptMessage) {
      try {
        pi.sendMessage(
          {
            customType: SKILL_PROMPT_TYPE,
            content,
            display: true,
            attribution: "user",
            details: withImageSlots(built.details, images),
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
      ["sticky", "off", "status"]
        .filter((value) => value.startsWith(prefix))
        .map((value) => ({ value, label: value })),
    handler: async (args, ctx) => {
      if (isSubagent(ctx)) return;
      const parsed = parsePotetoCommand(args);
      const images =
        (parsed.kind === "sticky" || parsed.kind === "one-shot") &&
        pendingCommandImages?.kind === parsed.kind &&
        pendingCommandImages.task === parsed.task
          ? pendingCommandImages.images
          : undefined;
      pendingCommandImages = undefined;
      if (parsed.kind === "sticky") {
        if (!enableMode(ctx)) return;
        if (parsed.task) await sendPlainTask(ctx, parsed.task, images);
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
    pendingCommandImages = undefined;
    const leadingTrimmed = event.text.trimStart();
    const match = /^\/poteto-mode(?:\s+([\s\S]*))?$/.exec(leadingTrimmed);
    if (!match) return;
    const rawArgs = (match[1] ?? "").trim();
    const parsed = parsePotetoCommand(rawArgs);
    const canonical = rawArgs ? `/poteto-mode ${rawArgs}` : "/poteto-mode";
    const normalized = canonical !== event.text ? { text: canonical } : undefined;
    if (parsed.kind === "usage" || parsed.kind === "status" || parsed.kind === "off") {
      return normalized;
    }
    if (parsed.kind === "sticky") {
      if (parsed.task && event.images && event.images.length > 0) {
        pendingCommandImages = { kind: "sticky", task: parsed.task, images: [...event.images] };
      }
      return normalized;
    }
    if (potetoMode) {
      if (event.images && event.images.length > 0) {
        pendingCommandImages = { kind: "one-shot", task: parsed.task, images: [...event.images] };
      }
      return normalized;
    }
    const skill = findPotetoSkill(pi, ctx);
    const skillCommand = skill ? findSkillCommandName(skill) : undefined;
    if (skillCommand) {
      return { text: `/${skillCommand} ${parsed.task}` };
    }
    if (event.images && event.images.length > 0) {
      pendingCommandImages = { kind: "one-shot", task: parsed.task, images: [...event.images] };
    }
    return normalized;
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (isSubagent(ctx) || !potetoMode || event.reason === "revive") return;
    if (event.systemPrompt.some((section) => section.includes(MODE_MARKER))) return;
    const skill = findPotetoSkill(pi, ctx);
    if (!skill) return;
    return { systemPrompt: [...event.systemPrompt, buildStickyPrompt(skill)] };
  });
}
