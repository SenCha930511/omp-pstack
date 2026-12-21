import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const scriptsDirectory = import.meta.dir;
const packageJsonPath = join(scriptsDirectory, "package.json");
const bunLockPath = join(scriptsDirectory, "bun.lock");

function cacheRoot(): string {
  const base =
    process.env.XDG_CACHE_HOME ||
    (process.platform === "win32" ? process.env.LOCALAPPDATA : undefined) ||
    join(homedir(), ".cache");
  return join(base, "omp-pstack", "poteto-mode-tools");
}

function currentInstallKey(): string {
  return createHash("sha256")
    .update(readFileSync(packageJsonPath))
    .update("\0")
    .update(readFileSync(bunLockPath))
    .digest("hex");
}

function ensureNodePath(nodeModulesDirectory: string): void {
  const existing = (process.env.NODE_PATH ?? "").split(delimiter).filter(Boolean);
  if (existing.includes(nodeModulesDirectory)) return;
  const restarted = Bun.spawnSync([process.execPath, ...process.argv.slice(1)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_PATH: [nodeModulesDirectory, ...existing].join(delimiter),
    },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exit(restarted.exitCode ?? 1);
}

export function ensureDependenciesInstalled(): void {
  const installKey = currentInstallKey();
  const cacheDirectory = join(cacheRoot(), installKey);
  const nodeModulesDirectory = join(cacheDirectory, "node_modules");
  const commanderPackagePath = join(nodeModulesDirectory, "commander", "package.json");
  const installKeyPath = join(cacheDirectory, ".poteto-mode-tools-install-key");

  if (
    existsSync(commanderPackagePath) &&
    existsSync(installKeyPath) &&
    readFileSync(installKeyPath, "utf8").trim() === installKey
  ) {
    ensureNodePath(nodeModulesDirectory);
    return;
  }

  mkdirSync(cacheDirectory, { recursive: true });
  copyFileSync(packageJsonPath, join(cacheDirectory, "package.json"));
  copyFileSync(bunLockPath, join(cacheDirectory, "bun.lock"));

  const result = Bun.spawnSync(
    [process.execPath, "install", "--production", "--frozen-lockfile"],
    { cwd: cacheDirectory }
  );
  if (result.exitCode !== 0) {
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    throw new Error(
      `bun install --production --frozen-lockfile exited with status ${result.exitCode}`
    );
  }
  if (!existsSync(commanderPackagePath)) {
    throw new Error(
      "bun install --production --frozen-lockfile completed without installing commander"
    );
  }

  writeFileSync(installKeyPath, `${installKey}\n`);
  ensureNodePath(nodeModulesDirectory);
}
