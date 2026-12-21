import { describe, expect, spyOn, test } from "bun:test";
import * as path from "node:path";
import {
  renderSkillPromptMessage,
  SKILL_PROMPT_MESSAGE_TYPE,
  type ExtensionAPI,
  type Skill,
  type SkillPromptDetails,
} from "@oh-my-pi/pi-coding-agent";
import pstackExtension from "../extensions/pstack/index.ts";

type EventHandler = (event: unknown, ctx: unknown) => unknown;
type Entry = {
  type: string;
  id?: string;
  customType?: string;
  data?: unknown;
  content?: unknown;
  display?: boolean;
};
type Command = {
  description?: string;
  getArgumentCompletions?: (prefix: string) => Array<{ value: string; label: string }> | null;
  handler: (args: string, ctx: unknown) => Promise<void> | void;
};
type ImageAttachment = {
  type: "image";
  data: string;
  mimeType: string;
};
type SlashCommand = {
  name: string;
  source: string;
  path?: string;
};

const SKILL_FILE = path.resolve("skills/poteto-mode/SKILL.md");
const SKILL_DIR = path.dirname(SKILL_FILE);
const SKILL_BODY = "# Poteto mode\n\nBODY\n";
const MODE_MARKER = "[PSTACK POTETO MODE]";

function makeSkill(overrides: Partial<Skill> = {}): Skill {
  return {
    name: "poteto-mode",
    description: "test skill",
    filePath: SKILL_FILE,
    baseDir: SKILL_DIR,
    source: "test",
    _source: {
      provider: "claude-plugins",
      providerName: "Claude Code Marketplace",
      path: SKILL_FILE,
      level: "user",
      pluginName: "omp-pstack",
    },
    ...overrides,
  };
}

const DEFAULT_SKILL_COMMANDS: SlashCommand[] = [
  { name: "skill:poteto-mode", source: "skill", path: SKILL_FILE },
];

function createMockHost(
  activeTools: string[] = [],
  options: {
    omitSendMessage?: boolean;
    omitGetCommands?: boolean;
    commands?: SlashCommand[];
    flags?: Record<string, boolean | string>;
    buildSkillPromptMessage?: ExtensionAPI["pi"]["buildSkillPromptMessage"];
    skills?: Skill[];
    body?: string;
  } = {},
) {
  const handlers = new Map<string, EventHandler[]>();
  const appended: Array<{ customType: string; data: unknown }> = [];
  const statusCalls: Array<{ key: string; value: string | undefined }> = [];
  const notifications: Array<{ message: string; type?: string }> = [];
  const commands = new Map<string, Command>();
  const registeredFlags = new Map<string, { description?: string; type: "boolean" | "string"; default?: boolean | string }>();
  const flagValues = { ...options.flags };
  const sent: Array<{ content: string | unknown[]; options?: unknown }> = [];
  const sentCustom: Array<{ message: Record<string, unknown>; options?: unknown }> = [];
  const rendered: Array<{ skill: Pick<Skill, "name" | "filePath" | "baseDir">; args: string }> = [];
  const skills = options.skills ?? [makeSkill()];
  const body = options.body ?? SKILL_BODY;
  let sendError: Error | undefined;
  const nativeRenderer: ExtensionAPI["pi"]["buildSkillPromptMessage"] = async (skill, input) => {
    rendered.push({ skill, args: input.args });
    return renderSkillPromptMessage(skill, input, body.trim(), "user");
  };

  const api: Record<string, unknown> = {
    on(event: string, handler: EventHandler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    appendEntry(customType: string, data: unknown) {
      appended.push({ customType, data });
    },
    getActiveTools() {
      return activeTools;
    },
    registerCommand(name: string, commandOptions: Command) {
      commands.set(name, commandOptions);
    },
    registerFlag(name: string, flagOptions: { description?: string; type: "boolean" | "string"; default?: boolean | string }) {
      registeredFlags.set(name, flagOptions);
      if (!(name in flagValues) && flagOptions.default !== undefined) {
        flagValues[name] = flagOptions.default;
      }
    },
    getFlag(name: string) {
      return flagValues[name];
    },
    async sendUserMessage(content: string | unknown[], sendOptions?: unknown) {
      if (sendError) throw sendError;
      sent.push({ content, options: sendOptions });
    },
    pi: {
      getActiveSkills: () => skills,
      getSkillSlashCommandName: (skill: Pick<Skill, "name">) => `skill:${skill.name}`,
      buildSkillPromptMessage: options.buildSkillPromptMessage ?? nativeRenderer,
    } satisfies Partial<ExtensionAPI["pi"]>,
  };

  if (!options.omitGetCommands) {
    api.getCommands = () => options.commands ?? DEFAULT_SKILL_COMMANDS;
  }

  if (!options.omitSendMessage) {
    api.sendMessage = (message: Record<string, unknown>, sendOptions?: unknown) => {
      if (sendError) throw sendError;
      sentCustom.push({ message, options: sendOptions });
    };
  }

  function makeCtx(
    ctxOptions: {
      hasUI?: boolean;
      mode?: "tui" | "rpc" | "print" | "json";
      entries?: Entry[];
      agent?: { kind: "main" | "sub"; id: string; name: string; depth: number };
      cwd?: string;
      skills?: Skill[];
    } = {},
  ) {
    return {
      hasUI: ctxOptions.hasUI ?? false,
      cwd: ctxOptions.cwd ?? process.cwd(),
      mode: ctxOptions.mode ?? "tui",
      agent: ctxOptions.agent ?? { kind: "main" as const, id: "main", name: "main", depth: 0 },
      skills: ctxOptions.skills,
      sessionManager: {
        getBranch() {
          return ctxOptions.entries ?? [];
        },
      },
      ui: {
        setStatus(key: string, value: string | undefined) {
          statusCalls.push({ key, value });
        },
        notify(message: string, type?: string) {
          notifications.push({ message, type });
        },
      },
    };
  }

  return {
    api: api as unknown as ExtensionAPI,
    handlers,
    appended,
    statusCalls,
    notifications,
    commands,
    registeredFlags,
    sent,
    sentCustom,
    rendered,
    makeCtx,
    failSends(error: Error) {
      sendError = error;
    },
    async emit(eventName: string, event: unknown, ctx: unknown) {
      const list = handlers.get(eventName) ?? [];
      let last: unknown;
      for (const handler of list) last = await handler(event, ctx);
      return last;
    },
    async runCommand(name: string, args: string, ctx: unknown) {
      const command = commands.get(name);
      if (!command) throw new Error(`missing command ${name}`);
      return command.handler(args, ctx);
    },
  };
}

function modeEntry(enabled: boolean): Entry {
  return { type: "custom", customType: "pstack-mode", data: { enabled } };
}

const RESET: Entry = { type: "reset_boundary" };
const ENABLED: Entry[] = [modeEntry(true)];
const DISABLED: Entry[] = [modeEntry(false)];

function systemPromptOf(result: unknown): string[] | undefined {
  return (result as { systemPrompt?: string[] } | undefined)?.systemPrompt;
}

async function dispatchLikeHost(
  host: ReturnType<typeof createMockHost>,
  text: string,
  ctx: unknown,
  images?: ImageAttachment[],
): Promise<{ kind: "command" | "skill" | "bash" | "python" | "handled" | "prompt"; text: string }> {
  const input = await host.emit("input", { text, ...(images ? { images } : {}), source: "interactive" }, ctx);
  if (input && typeof input === "object" && "handled" in input && (input as { handled?: boolean }).handled) {
    return { kind: "handled", text };
  }
  const routed = input && typeof input === "object" && "text" in input ? (input as { text: string }).text : text;
  if (routed.startsWith("/skill:")) return { kind: "skill", text: routed };
  const commandName = routed.startsWith("/") ? routed.slice(1).split(/\s+/, 1)[0] : undefined;
  if (commandName && host.commands.has(commandName)) {
    await host.runCommand(commandName, routed.slice(commandName.length + 1).trim(), ctx);
    return { kind: "command", text: routed };
  }
  if (routed.startsWith("!")) return { kind: "bash", text: routed };
  if (/^\$(?:\s|$)/.test(routed)) return { kind: "python", text: routed };
  return { kind: "prompt", text: routed };
}

describe("pstackExtension", () => {
  test("sticky command enables the mode without sending a message", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "sticky", ctx);

    expect(host.appended).toEqual([{ customType: "pstack-mode", data: { enabled: true } }]);
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: "pstack: poteto mode" });
    expect(host.sent).toEqual([]);
    expect(host.sentCustom).toEqual([]);
    expect(host.notifications.at(-1)?.message).toBe("Poteto Mode sticky enabled for this session.");
  });

  test("repeated sticky does not append twice", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "sticky", ctx);
    await host.runCommand("poteto-mode", "sticky", ctx);

    expect(host.appended).toHaveLength(1);
    expect(host.notifications.at(-1)?.message).toBe("Poteto Mode sticky is already enabled.");
  });

  test("off disables the mode and stops the system prompt pointer", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true, entries: ENABLED });
    await host.emit("session_start", {}, ctx);
    expect(systemPromptOf(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, ctx))).toBeDefined();

    await host.runCommand("poteto-mode", "off", ctx);

    expect(host.appended.at(-1)).toEqual({ customType: "pstack-mode", data: { enabled: false } });
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });
    expect(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, ctx)).toBeUndefined();
  });

  test("status reports on and off", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const onCtx = host.makeCtx({ hasUI: true, entries: ENABLED });
    await host.emit("session_start", {}, onCtx);
    await host.runCommand("poteto-mode", "status", onCtx);
    expect(host.notifications.at(-1)?.message).toBe("Poteto Mode sticky is enabled.");

    const offCtx = host.makeCtx({ hasUI: true, entries: [] });
    await host.emit("session_start", {}, offCtx);
    await host.runCommand("poteto-mode", "status", offCtx);
    expect(host.notifications.at(-1)?.message).toBe("Poteto Mode sticky is disabled.");
  });

  test("print mode notifications write to stderr and leave stdout empty", async () => {
    const host = createMockHost([], { skills: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: false, mode: "print" });
    let stdout = "";
    let stderr = "";
    const stdoutSpy = spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      stdout += String(chunk);
      return true;
    });
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      stderr += String(chunk);
      return true;
    });

    try {
      await host.runCommand("poteto-mode", "status", ctx);
      await host.runCommand("poteto-mode", "", ctx);
      await host.runCommand("poteto-mode", "sticky", ctx);
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }

    expect(stdout).toBe("");
    expect(stderr).toContain("Poteto Mode sticky is disabled.");
    expect(stderr).toContain("/poteto-mode sticky [task]");
    expect(stderr).toContain("pstack skill is not loaded");
  });

  test("rpc and json notifications stay off stdout", async () => {
    for (const mode of ["rpc", "json"] as const) {
      const host = createMockHost([], { skills: [] });
      pstackExtension(host.api);
      const ctx = host.makeCtx({ hasUI: false, mode });
      let stdout = "";
      let stderr = "";
      const stdoutSpy = spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
        stdout += String(chunk);
        return true;
      });
      const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
        stderr += String(chunk);
        return true;
      });

      try {
        await host.runCommand("poteto-mode", "status", ctx);
        await host.runCommand("poteto-mode", "sticky", ctx);
      } finally {
        stdoutSpy.mockRestore();
        stderrSpy.mockRestore();
      }

      expect(stdout).toBe("");
      expect(stderr).toContain("Poteto Mode sticky is disabled.");
      expect(stderr).toContain("pstack skill is not loaded");
    }
  });

  test("empty arguments show usage without enabling", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "", ctx);

    expect(host.appended).toEqual([]);
    expect(host.notifications.at(-1)?.message).toContain("Poteto Mode sticky is disabled.");
    expect(host.notifications.at(-1)?.message).toContain("/poteto-mode sticky");
  });

  test("input rewrites a one-shot task to the native skill command and leaves control words alone", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await host.emit("input", { text: "/poteto-mode fix the bug" }, ctx)).toEqual({
      text: "/skill:poteto-mode fix the bug",
    });
    expect(await host.emit("input", { text: "/poteto-mode" }, ctx)).toBeUndefined();
    expect(await host.emit("input", { text: "/poteto-mode sticky" }, ctx)).toBeUndefined();
    expect(await host.emit("input", { text: "/poteto-mode off" }, ctx)).toBeUndefined();
    expect(await host.emit("input", { text: "/poteto-mode status" }, ctx)).toBeUndefined();
    expect(await host.emit("input", { text: "/poteto-mode-other" }, ctx)).toBeUndefined();
    expect(await host.emit("input", { text: "/skill:poteto-mode fix the bug" }, ctx)).toBeUndefined();
    expect(host.appended).toEqual([]);
    expect(host.statusCalls).toEqual([]);
  });

  test("one-shot input reaches the native skill path when registered", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    const oneShot = await dispatchLikeHost(host, "/poteto-mode fix the bug", ctx);
    expect(oneShot).toEqual({ kind: "skill", text: "/skill:poteto-mode fix the bug" });
    expect(host.sent).toEqual([]);
    expect(host.sentCustom).toEqual([]);
    expect(host.appended).toEqual([]);
    expect(host.rendered).toEqual([]);
  });

  test("before_agent_start returns a system prompt pointer", async () => {
    const host = createMockHost(["read", "ask"]);
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true, entries: ENABLED });
    await host.emit("session_start", {}, ctx);

    const result = await host.emit("before_agent_start", { prompt: "x", systemPrompt: ["BASE"], reason: "prompt" }, ctx);
    const prompt = systemPromptOf(result);

    expect(prompt).toHaveLength(2);
    expect(prompt?.[0]).toBe("BASE");
    expect(prompt?.[1]).toContain(MODE_MARKER);
    expect(prompt?.[1]).toContain("skill://poteto-mode");
    expect(prompt?.[1]).toContain("the conversation was compacted");
    expect(prompt?.[1]).toContain("Use the skill URL, not the plugin install path.");
    expect(prompt?.[1]).not.toContain("When you need user input");
    expect(prompt?.[1]).not.toContain(SKILL_FILE);
    expect((result as { message?: unknown }).message).toBeUndefined();
    expect(host.rendered).toEqual([]);
  });

  test("before_agent_start skips a prompt that already carries the marker", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true, entries: ENABLED });
    await host.emit("session_start", {}, ctx);

    expect(await host.emit("before_agent_start", { systemPrompt: ["BASE", MODE_MARKER] }, ctx)).toBeUndefined();
  });

  test("restores state across session switches, branches, and trees", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const enabledCtx = host.makeCtx({ hasUI: true, entries: ENABLED });
    const emptyCtx = host.makeCtx({ hasUI: true, entries: [] });
    const disabledCtx = host.makeCtx({ hasUI: true, entries: DISABLED });

    await host.emit("session_start", {}, enabledCtx);
    expect(systemPromptOf(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, enabledCtx))).toBeDefined();

    await host.emit("session_switch", { reason: "resume" }, emptyCtx);
    expect(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, emptyCtx)).toBeUndefined();
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });

    await host.emit("session_branch", { reason: "branch" }, disabledCtx);
    expect(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, disabledCtx)).toBeUndefined();

    await host.emit("session_tree", { newLeafId: "x", oldLeafId: "y" }, enabledCtx);
    expect(systemPromptOf(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, enabledCtx))).toBeDefined();
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: "pstack: poteto mode" });
  });

  test("does not revive Poteto Mode across a reset boundary", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const clearedCtx = host.makeCtx({ hasUI: true, entries: [...ENABLED, RESET] });

    await host.emit("session_clear", {}, clearedCtx);
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });
    expect(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, clearedCtx)).toBeUndefined();

    const reenabledCtx = host.makeCtx({ hasUI: true, entries: [...ENABLED, RESET, ...ENABLED] });
    await host.emit("session_start", {}, reenabledCtx);
    expect(systemPromptOf(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, reenabledCtx))).toBeDefined();
  });

  test("ignores malformed mode entry data", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const invalid = [undefined, null, "true", 123, [], { enabled: "true" }];

    for (const data of invalid) {
      const ctx = host.makeCtx({
        hasUI: true,
        entries: [{ type: "custom", customType: "pstack-mode", data }],
      });
      await host.emit("session_start", {}, ctx);
      expect(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, ctx)).toBeUndefined();
      expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });
    }
  });

  test("missing skill leaves sticky off and one-shot notifies without sending", async () => {
    const host = createMockHost([], { skills: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "sticky", ctx);

    expect(host.appended).toEqual([]);
    expect(host.statusCalls).toEqual([]);
    expect(host.notifications.at(-1)?.message).toContain("pstack skill is not loaded");
    expect(await host.emit("before_agent_start", { systemPrompt: ["BASE"] }, ctx)).toBeUndefined();

    await host.runCommand("poteto-mode", "fix the bug", ctx);
    expect(host.sent).toEqual([]);
    expect(host.sentCustom).toEqual([]);
    expect(host.notifications.at(-1)?.message).toContain("pstack skill is not loaded");
  });

  test("one-shot uses the native skill prompt with the absolute skill directory", async () => {
    const host = createMockHost([], { commands: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "fix the bug", ctx);

    expect(host.rendered).toHaveLength(1);
    expect(host.rendered[0]?.skill.name).toBe("poteto-mode");
    expect(host.sent).toEqual([]);
    expect(host.sentCustom).toHaveLength(1);
    const record = host.sentCustom[0];
    expect(record?.options).toEqual({ triggerTurn: true });
    expect(record?.message.customType).toBe(SKILL_PROMPT_MESSAGE_TYPE);
    expect(record?.message.attribution).toBe("user");
    expect(record?.message.display).toBe(true);
    expect(typeof record?.message.content).toBe("string");
    const content = record?.message.content as string;
    expect(content).toContain('[IMPORTANT: User invoked the "poteto-mode" skill');
    expect(content).toContain(SKILL_BODY.trim());
    expect(content).toContain(`[Skill directory: ${SKILL_DIR}]`);
    expect(content).toContain("Resolve relative paths in this skill");
    expect(content).toContain("User: fix the bug");
    expect(content).not.toContain("[Skill URL:");
    expect(content).not.toContain("realpath skill://");
    expect(record?.message.details).toMatchObject({
      name: "poteto-mode",
      path: SKILL_FILE,
      args: "fix the bug",
      lineCount: SKILL_BODY.trim().split("\n").length,
    });
  });

  test("one-shot forwards attached images from input when falling back to the command", async () => {
    const host = createMockHost([], { commands: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });
    const image: ImageAttachment = { type: "image", data: "abc", mimeType: "image/png" };

    const dispatched = await dispatchLikeHost(host, "  /poteto-mode fix this screenshot  ", ctx, [image]);
    expect(dispatched).toEqual({ kind: "command", text: "/poteto-mode fix this screenshot" });
    expect(host.sentCustom).toHaveLength(1);
    const parts = host.sentCustom[0]?.message.content as Array<{ type: string; text?: string }>;
    expect(parts).toHaveLength(2);
    expect(parts[0]?.type).toBe("text");
    expect(parts[0]?.text).toContain(`[Skill directory: ${SKILL_DIR}]`);
    expect(parts[1]).toEqual(image);

    await host.runCommand("poteto-mode", "fix this screenshot", ctx);
    expect(host.sentCustom).toHaveLength(2);
    expect(typeof host.sentCustom[1]?.message.content).toBe("string");
  });

  test("rpc, print, and json modes or missing sendMessage fall back to awaiting sendUserMessage", async () => {
    for (const mode of ["rpc", "print", "json"] as const) {
      const host = createMockHost([], { commands: [] });
      pstackExtension(host.api);
      const ctx = host.makeCtx({ hasUI: false, mode });

      await host.runCommand("poteto-mode", "fix the bug", ctx);
      expect(host.sentCustom).toEqual([]);
      expect(host.sent).toHaveLength(1);
      expect(typeof host.sent[0]?.content).toBe("string");
      expect(host.sent[0]?.content as string).toContain(`[Skill directory: ${SKILL_DIR}]`);
      expect(host.sent[0]?.options).toBeUndefined();
    }

    const legacyHost = createMockHost([], { omitSendMessage: true, commands: [] });
    pstackExtension(legacyHost.api);
    const tuiCtx = legacyHost.makeCtx({ hasUI: true, mode: "tui" });
    const image: ImageAttachment = { type: "image", data: "xyz", mimeType: "image/png" };
    await dispatchLikeHost(legacyHost, "/poteto-mode fix the bug", tuiCtx, [image]);
    expect(legacyHost.sent).toHaveLength(1);
    const parts = legacyHost.sent[0]?.content as Array<{ type: string; text?: string }>;
    expect(parts).toHaveLength(2);
    expect(parts[0]?.text).toContain(`[Skill directory: ${SKILL_DIR}]`);
    expect(parts[1]).toEqual(image);
  });

  test("rpc one-shot forwards attached images through the tracked send path", async () => {
    const host = createMockHost([], { commands: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: false, mode: "rpc" });
    const image: ImageAttachment = { type: "image", data: "rpc-image", mimeType: "image/png" };

    const dispatched = await dispatchLikeHost(host, "/poteto-mode fix this screenshot", ctx, [image]);

    expect(dispatched.kind).toBe("command");
    expect(host.sentCustom).toEqual([]);
    expect(host.sent).toHaveLength(1);
    const parts = host.sent[0]?.content as Array<{ type: string; text?: string }>;
    expect(parts).toHaveLength(2);
    expect(parts[0]?.text).toContain(`[Skill directory: ${SKILL_DIR}]`);
    expect(parts[1]).toEqual(image);
  });

  test("command completions list the control words", () => {
    const host = createMockHost();
    pstackExtension(host.api);

    const command = host.commands.get("poteto-mode");
    expect(command?.getArgumentCompletions?.("s")?.map((item) => item.value)).toEqual(["sticky", "status"]);
  });

  test("sticky <task> enables sticky mode and sends the plain task through the command handler", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await dispatchLikeHost(host, "/poteto-mode sticky fix the bug", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode sticky fix the bug",
    });
    expect(host.appended).toEqual([{ customType: "pstack-mode", data: { enabled: true } }]);
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: "pstack: poteto mode" });
    expect(host.notifications.at(-1)?.message).toBe("Poteto Mode sticky enabled for this session.");
    expect(host.sent).toEqual([{ content: "fix the bug", options: undefined }]);
  });

  test("prompts starting with on, disable, or stop run as one-shot without toggling sticky mode", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await dispatchLikeHost(host, "/poteto-mode on main, fix the flaky test", ctx)).toEqual({
      kind: "skill",
      text: "/skill:poteto-mode on main, fix the flaky test",
    });
    expect(await dispatchLikeHost(host, "/poteto-mode on the login page", ctx)).toEqual({
      kind: "skill",
      text: "/skill:poteto-mode on the login page",
    });
    expect(await dispatchLikeHost(host, "/poteto-mode on", ctx)).toEqual({
      kind: "skill",
      text: "/skill:poteto-mode on",
    });
    expect(await dispatchLikeHost(host, "/poteto-mode disable", ctx)).toEqual({
      kind: "skill",
      text: "/skill:poteto-mode disable",
    });
    expect(await dispatchLikeHost(host, "/poteto-mode stop", ctx)).toEqual({
      kind: "skill",
      text: "/skill:poteto-mode stop",
    });
    expect(host.appended).toEqual([]);
    expect(host.statusCalls).toEqual([]);
  });

  test("sticky input preserves attached images and keeps skill, bash, python, and command prefixes literal", async () => {
    const host = createMockHost([], {
      skills: [makeSkill(), makeSkill({ name: "arena" })],
      commands: [...DEFAULT_SKILL_COMMANDS, { name: "skill:arena", source: "skill" }],
    });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });
    const image: ImageAttachment = { type: "image", data: "sticky", mimeType: "image/png" };

    expect(
      await dispatchLikeHost(host, "/poteto-mode sticky /skill:arena keep this literal", ctx, [image]),
    ).toEqual({
      kind: "command",
      text: "/poteto-mode sticky /skill:arena keep this literal",
    });
    expect(host.sent.at(-1)).toEqual({
      content: [{ type: "text", text: "/skill:arena keep this literal" }, image],
      options: undefined,
    });

    expect(await dispatchLikeHost(host, "/poteto-mode sticky !ls", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode sticky !ls",
    });
    expect(host.sent.at(-1)).toEqual({ content: "!ls", options: undefined });

    expect(await dispatchLikeHost(host, "/poteto-mode sticky $ print(1)", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode sticky $ print(1)",
    });
    expect(host.sent.at(-1)).toEqual({ content: "$ print(1)", options: undefined });

    expect(await dispatchLikeHost(host, "/poteto-mode sticky /poteto-mode off", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode sticky /poteto-mode off",
    });
    expect(host.sent.at(-1)).toEqual({ content: "/poteto-mode off", options: undefined });
    expect(
      systemPromptOf(await host.emit("before_agent_start", { reason: "prompt", systemPrompt: ["BASE"] }, ctx)),
    ).toBeDefined();
  });

  test("sticky <task> with a missing skill stops without enabling sticky mode or sending", async () => {
    const host = createMockHost([], { skills: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await dispatchLikeHost(host, "/poteto-mode sticky fix the bug", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode sticky fix the bug",
    });
    expect(host.appended).toEqual([]);
    expect(host.sent).toEqual([]);
    expect(host.notifications.at(-1)?.message).toContain("pstack skill is not loaded");
  });

  test("direct sticky <task> command enables sticky mode and sends the plain task", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "sticky fix the bug", ctx);

    expect(host.appended).toEqual([{ customType: "pstack-mode", data: { enabled: true } }]);
    expect(host.sent).toEqual([{ content: "fix the bug", options: undefined }]);
  });

  test("leading whitespace in input is trimmed cleanly", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await host.emit("input", { text: "  /poteto-mode fix the bug" }, ctx)).toEqual({
      text: "/skill:poteto-mode fix the bug",
    });
    expect(await host.emit("input", { text: "  /poteto-mode sticky" }, ctx)).toEqual({
      text: "/poteto-mode sticky",
    });
    await host.runCommand("poteto-mode", "sticky", ctx);
    expect(host.appended).toEqual([{ customType: "pstack-mode", data: { enabled: true } }]);
  });

  test("falls back to the skill-prompt command handler when /skill:poteto-mode is not registered", async () => {
    const host = createMockHost([], { commands: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await host.emit("input", { text: "/poteto-mode fix the bug" }, ctx)).toBeUndefined();
    const dispatched = await dispatchLikeHost(host, "/poteto-mode fix the bug", ctx);
    expect(dispatched.kind).toBe("command");
    expect(host.sentCustom).toHaveLength(1);
    expect(host.sentCustom[0]?.message.customType).toBe(SKILL_PROMPT_MESSAGE_TYPE);
  });

  test("falls back to the skill-prompt command handler when getCommands is unavailable", async () => {
    const host = createMockHost([], { omitGetCommands: true });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await host.emit("input", { text: "/poteto-mode fix the bug" }, ctx)).toBeUndefined();
    const dispatched = await dispatchLikeHost(host, "/poteto-mode fix the bug", ctx);
    expect(dispatched.kind).toBe("command");
    expect(host.sentCustom).toHaveLength(1);
    expect(host.sentCustom[0]?.message.customType).toBe(SKILL_PROMPT_MESSAGE_TYPE);
  });

  test("routes to the collision-namespaced skill command", async () => {
    const host = createMockHost([], {
      skills: [makeSkill({ name: "omp-pstack/poteto-mode" })],
      commands: [{ name: "skill:omp-pstack/poteto-mode", source: "skill" }],
    });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await host.emit("input", { text: "/poteto-mode fix the bug" }, ctx)).toEqual({
      text: "/skill:omp-pstack/poteto-mode fix the bug",
    });
  });

  test("one-shot uses the namespaced skill identity when the registry reports a collision", async () => {
    const host = createMockHost([], {
      skills: [makeSkill({ name: "omp-pstack/poteto-mode" })],
      commands: [],
    });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "fix the bug", ctx);

    const content = host.sentCustom[0]?.message.content as string;
    expect(content).toContain(`[Skill directory: ${SKILL_DIR}]`);
    expect((host.sentCustom[0]?.message.details as SkillPromptDetails).name).toBe("omp-pstack/poteto-mode");
  });

  test("uses a numeric collision alias for the plugin copy", async () => {
    const host = createMockHost([], {
      skills: [makeSkill({ name: "omp-pstack/poteto-mode~2" })],
      commands: [{ name: "skill:omp-pstack/poteto-mode~2", source: "skill" }],
    });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await host.emit("input", { text: "/poteto-mode fix the bug" }, ctx)).toEqual({
      text: "/skill:omp-pstack/poteto-mode~2 fix the bug",
    });
    await host.runCommand("poteto-mode", "fix the bug", ctx);
    expect((host.sentCustom[0]?.message.details as SkillPromptDetails).name).toBe("omp-pstack/poteto-mode~2");
  });

  test("finds the plugin skill through a different namespace and collision suffix", async () => {
    const host = createMockHost([], {
      skills: [
        makeSkill({
          name: "marketplace/omp-pstack/poteto-mode~3",
          _source: {
            provider: "claude-plugins",
            providerName: "Claude Code Marketplace",
            path: SKILL_FILE,
            level: "user",
            pluginName: "omp-pstack",
          },
        }),
      ],
      commands: [],
    });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "fix the bug", ctx);

    expect((host.sentCustom[0]?.message.details as SkillPromptDetails).name).toBe(
      "marketplace/omp-pstack/poteto-mode~3",
    );
  });

  test("does not load another plugin's poteto-mode", async () => {
    const foreign = makeSkill({
      name: "other-plugin/poteto-mode",
      _source: {
        provider: "claude-plugins",
        providerName: "Claude Code Marketplace",
        path: "/tmp/other-plugin/poteto-mode/SKILL.md",
        level: "user",
        pluginName: "other-plugin",
      },
    });
    const host = createMockHost([], {
      skills: [foreign],
      commands: [{ name: "skill:other-plugin/poteto-mode", source: "skill" }],
    });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await host.emit("input", { text: "/poteto-mode fix the bug" }, ctx)).toBeUndefined();
    await host.runCommand("poteto-mode", "fix the bug", ctx);
    expect(host.sentCustom).toEqual([]);
    expect(host.notifications.at(-1)?.message).toContain("pstack skill is not loaded");
  });

  test("loads a bare user copy when the plugin skill is absent", async () => {
    const userCopy = makeSkill({
      name: "poteto-mode",
      _source: {
        provider: "builtin",
        providerName: "OMP",
        path: path.resolve(".omp/skills/poteto-mode/SKILL.md"),
        level: "project",
      },
    });
    const host = createMockHost([], { skills: [userCopy], commands: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "fix the bug", ctx);

    expect(host.sentCustom).toHaveLength(1);
    expect((host.sentCustom[0]?.message.details as SkillPromptDetails).name).toBe("poteto-mode");
  });

  test("prefers a bare user override over the displaced plugin copy", async () => {
    const userCopy = makeSkill({
      name: "poteto-mode",
      _source: {
        provider: "builtin",
        providerName: "OMP",
        path: path.resolve(".omp/skills/poteto-mode/SKILL.md"),
        level: "project",
      },
    });
    const pluginCopy = makeSkill({
      name: "omp-pstack/poteto-mode",
      _source: {
        provider: "claude-plugins",
        providerName: "Claude Code Marketplace",
        path: SKILL_FILE,
        level: "user",
        pluginName: "omp-pstack",
      },
    });
    const host = createMockHost([], { skills: [userCopy, pluginCopy], commands: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "fix the bug", ctx);

    expect(host.rendered[0]?.skill.name).toBe("poteto-mode");
    expect((host.sentCustom[0]?.message.details as SkillPromptDetails).name).toBe("poteto-mode");
  });

  test("does not double-expand poteto-mode when sticky is already active", async () => {
    const host = createMockHost([], {
      skills: [makeSkill(), makeSkill({ name: "arena" })],
      commands: [...DEFAULT_SKILL_COMMANDS, { name: "skill:arena", source: "skill" }],
    });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true, entries: ENABLED });
    await host.emit("session_start", {}, ctx);
    const image: ImageAttachment = { type: "image", data: "already-sticky", mimeType: "image/png" };

    expect(await dispatchLikeHost(host, "/poteto-mode fix the bug", ctx, [image])).toEqual({
      kind: "command",
      text: "/poteto-mode fix the bug",
    });
    expect(host.sentCustom).toEqual([]);
    expect(host.sent.at(-1)).toEqual({
      content: [{ type: "text", text: "fix the bug" }, image],
      options: undefined,
    });

    expect(await dispatchLikeHost(host, "/poteto-mode /skill:arena keep this literal", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode /skill:arena keep this literal",
    });
    expect(host.sent.at(-1)).toEqual({ content: "/skill:arena keep this literal", options: undefined });

    expect(await dispatchLikeHost(host, "/poteto-mode !ls", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode !ls",
    });
    expect(host.sent.at(-1)).toEqual({ content: "!ls", options: undefined });

    expect(await dispatchLikeHost(host, "/poteto-mode $ print(1)", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode $ print(1)",
    });
    expect(host.sent.at(-1)).toEqual({ content: "$ print(1)", options: undefined });

    expect(await dispatchLikeHost(host, "/poteto-mode /poteto-mode off", ctx)).toEqual({
      kind: "command",
      text: "/poteto-mode /poteto-mode off",
    });
    expect(host.sent.at(-1)).toEqual({ content: "/poteto-mode off", options: undefined });
    expect(
      systemPromptOf(await host.emit("before_agent_start", { reason: "prompt", systemPrompt: ["BASE"] }, ctx)),
    ).toBeDefined();

    await host.runCommand("poteto-mode", "follow up", ctx);
    expect(host.sentCustom).toEqual([]);
    expect(host.sent.at(-1)).toEqual({ content: "follow up", options: undefined });
  });

  test("subagents and revive turns do not inject or handle poteto-mode hooks", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const subCtx = host.makeCtx({
      hasUI: false,
      entries: ENABLED,
      agent: { kind: "sub", id: "0-poteto-agent", name: "poteto-agent", depth: 1 },
    });

    const image: ImageAttachment = { type: "image", data: "abc", mimeType: "image/png" };
    await host.emit("session_start", {}, subCtx);
    expect(host.statusCalls).toEqual([]);
    expect(await host.emit("input", { text: "/poteto-mode fix the bug", images: [image] }, subCtx)).toBeUndefined();
    expect(await host.emit("before_agent_start", { reason: "prompt", systemPrompt: ["BASE"] }, subCtx)).toBeUndefined();
    await host.runCommand("poteto-mode", "sticky", subCtx);
    expect(host.appended).toEqual([]);

    const mainCtx = host.makeCtx({ hasUI: true, entries: ENABLED });
    await host.emit("session_start", {}, mainCtx);
    expect(await host.emit("before_agent_start", { reason: "revive", systemPrompt: ["BASE"] }, mainCtx)).toBeUndefined();
  });

  test("a failed one-shot send reports the error without enabling sticky", async () => {
    const host = createMockHost();
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });
    host.failSends(new Error("aborted"));

    await host.runCommand("poteto-mode", "fix the bug", ctx);

    expect(host.appended).toEqual([]);
    expect(host.notifications.at(-1)?.message).toBe("Task was not sent: aborted");
  });

  test("--poteto-mode flag enables sticky mode on fresh session_start without overriding explicit history", async () => {
    const host = createMockHost([], { flags: { "poteto-mode": true } });
    pstackExtension(host.api);
    expect(host.registeredFlags.get("poteto-mode")).toEqual({
      description: "Enable Poteto Mode sticky for the session on startup.",
      type: "boolean",
      default: false,
    });

    const freshCtx = host.makeCtx({ hasUI: true });
    await host.emit("session_start", {}, freshCtx);
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: "pstack: poteto mode" });
    expect(host.appended).toEqual([{ customType: "pstack-mode", data: { enabled: true } }]);

    await host.emit("session_start", {}, host.makeCtx({ hasUI: true, entries: ENABLED }));
    expect(host.appended).toHaveLength(1);

    const disabledCtx = host.makeCtx({ hasUI: true, entries: DISABLED });
    await host.emit("session_start", {}, disabledCtx);
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });

    await host.emit("session_start", {}, host.makeCtx({ hasUI: true, entries: [RESET] }));
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });

    const subHost = createMockHost([], { flags: { "poteto-mode": true } });
    pstackExtension(subHost.api);
    await subHost.emit(
      "session_start",
      {},
      subHost.makeCtx({ hasUI: false, agent: { kind: "sub", id: "0-task", name: "task", depth: 1 } }),
    );
    expect(subHost.appended).toEqual([]);

    const missingHost = createMockHost([], { flags: { "poteto-mode": true }, skills: [] });
    pstackExtension(missingHost.api);
    await missingHost.emit("session_start", {}, missingHost.makeCtx({ hasUI: true }));
    expect(missingHost.notifications.at(-1)?.message).toContain("pstack skill is not loaded");
    expect(missingHost.notifications.at(-1)?.type).toBe("error");
    expect(missingHost.appended).toEqual([]);
    expect(missingHost.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });

    await host.emit("session_clear", {}, host.makeCtx({ hasUI: true }));
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });
    await host.emit("session_switch", {}, host.makeCtx({ hasUI: true }));
    expect(host.statusCalls.at(-1)).toEqual({ key: "pstack-mode", value: undefined });
  });

  test("one-shot delegates skill prompt rendering to pi.buildSkillPromptMessage", async () => {
    const calls: Array<{ skill: Pick<Skill, "name" | "filePath" | "baseDir">; args: string }> = [];
    const customRenderer: ExtensionAPI["pi"]["buildSkillPromptMessage"] = async (skill, input) => {
      calls.push({ skill, args: input.args });
      return {
        message: `[SDK RENDERED:${skill.name}] ${input.args}`,
        details: {
          name: skill.name,
          path: skill.filePath,
          args: input.args,
          lineCount: 42,
        },
      };
    };
    const host = createMockHost([], { commands: [], buildSkillPromptMessage: customRenderer });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    await host.runCommand("poteto-mode", "ship it", ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toBe("ship it");
    expect(calls[0]?.skill).toMatchObject({ name: "poteto-mode", filePath: SKILL_FILE, baseDir: SKILL_DIR });
    expect(host.rendered).toEqual([]);
    expect(host.sentCustom).toHaveLength(1);
    expect(host.sentCustom[0]?.message).toMatchObject({
      customType: SKILL_PROMPT_MESSAGE_TYPE,
      content: "[SDK RENDERED:poteto-mode] ship it",
      details: { name: "poteto-mode", path: SKILL_FILE, args: "ship it", lineCount: 42 },
    });

    const failingRenderer: ExtensionAPI["pi"]["buildSkillPromptMessage"] = async () => {
      throw new Error("boom");
    };
    const failingHost = createMockHost([], { commands: [], buildSkillPromptMessage: failingRenderer });
    pstackExtension(failingHost.api);
    const failCtx = failingHost.makeCtx({ hasUI: true });
    await failingHost.runCommand("poteto-mode", "ship it", failCtx);
    expect(failingHost.sentCustom).toEqual([]);
    expect(failingHost.sent).toEqual([]);
    expect(failingHost.notifications.at(-1)).toEqual({
      message: "Task was not sent: boom",
      type: "error",
    });
  });

  test("session skills take priority and an empty session skill list does not fall back to the global registry", async () => {
    const globalSkill = makeSkill({ name: "omp-pstack/poteto-mode" });
    const sessionSkill = makeSkill({ name: "poteto-mode" });
    const host = createMockHost([], { skills: [globalSkill], commands: [] });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true, skills: [sessionSkill] });

    await host.runCommand("poteto-mode", "fix the bug", ctx);
    expect((host.sentCustom[0]?.message.details as SkillPromptDetails).name).toBe("poteto-mode");

    const emptyHost = createMockHost([], { skills: [makeSkill()], commands: [] });
    pstackExtension(emptyHost.api);
    const emptyCtx = emptyHost.makeCtx({ hasUI: true, skills: [] });
    await emptyHost.runCommand("poteto-mode", "fix the bug", emptyCtx);
    expect(emptyHost.sentCustom).toEqual([]);
    expect(emptyHost.notifications.at(-1)?.message).toContain("pstack skill is not loaded");
  });

  test("TUI skill prompt details include image slots for attached images", async () => {
    const image1: ImageAttachment = { type: "image", data: "one", mimeType: "image/png" };
    const image2: ImageAttachment = { type: "image", data: "two", mimeType: "image/png" };
    const renderer: ExtensionAPI["pi"]["buildSkillPromptMessage"] = async (skill, input) => ({
      message: `[SDK RENDERED:${skill.name}] ${input.args}`,
      details: {
        name: skill.name,
        path: skill.filePath,
        args: input.args,
        lineCount: 1,
        richText: [`/skill:${skill.name} ${input.args}`, { type: "image", n: 1 }],
      },
    });
    const host = createMockHost([], { commands: [], buildSkillPromptMessage: renderer });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    const dispatched = await dispatchLikeHost(host, "/poteto-mode fix the bug", ctx, [image1, image2]);
    expect(dispatched).toEqual({ kind: "command", text: "/poteto-mode fix the bug" });
    const details = host.sentCustom[0]?.message.details as SkillPromptDetails;
    expect(details.richText).toEqual([
      "/skill:poteto-mode fix the bug",
      { type: "image", n: 1 },
      " ",
      { type: "image", n: 2 },
    ]);
    const content = host.sentCustom[0]?.message.content as Array<{ type: string; text?: string }>;
    expect(content).toHaveLength(3);
    expect(content[0]?.type).toBe("text");
    expect(content[1]).toEqual(image1);
    expect(content[2]).toEqual(image2);
  });

  test("normalizes newline and tab separators after /poteto-mode", async () => {
    for (const separator of ["\n", "\t"]) {
      const host = createMockHost([], { commands: [] });
      pstackExtension(host.api);
      const ctx = host.makeCtx({ hasUI: true });
      const image: ImageAttachment = { type: "image", data: "ws", mimeType: "image/png" };

      const dispatched = await dispatchLikeHost(host, `/poteto-mode${separator}fix this screenshot`, ctx, [image]);
      expect(dispatched).toEqual({ kind: "command", text: "/poteto-mode fix this screenshot" });
      expect(host.sentCustom).toHaveLength(1);
      const parts = host.sentCustom[0]?.message.content as Array<{ type: string; text?: string }>;
      expect(parts).toHaveLength(2);
      expect(parts[0]?.text).toContain(`[Skill directory: ${SKILL_DIR}]`);
      expect(parts[1]).toEqual(image);
    }
  });

  test("leaves bare workflow commands as plain prompts", async () => {
    const host = createMockHost([], {
      skills: [makeSkill(), makeSkill({ name: "arena" }), makeSkill({ name: "omp-pstack/how" })],
      commands: [
        ...DEFAULT_SKILL_COMMANDS,
        { name: "skill:arena", source: "skill" },
        { name: "skill:omp-pstack/how", source: "skill" },
      ],
    });
    pstackExtension(host.api);
    const ctx = host.makeCtx({ hasUI: true });

    expect(await dispatchLikeHost(host, "/arena compare approaches", ctx)).toEqual({
      kind: "prompt",
      text: "/arena compare approaches",
    });
    expect(await dispatchLikeHost(host, "/how does auth work", ctx)).toEqual({
      kind: "prompt",
      text: "/how does auth work",
    });
  });
});
