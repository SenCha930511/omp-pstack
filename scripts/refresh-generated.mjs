import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

for (const script of ["scripts/docs-index.mjs", "scripts/proof-install.mjs"]) {
  execFileSync(process.execPath, [script], { cwd: root, stdio: "inherit" });
}
