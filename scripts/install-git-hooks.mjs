import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

if (process.env.CI) {
  process.exit(0);
}

try {
  execFileSync("git", ["-C", projectRoot, "rev-parse", "--show-toplevel"], {
    stdio: "ignore",
  });
  execFileSync(
    "git",
    ["-C", projectRoot, "config", "--local", "core.hooksPath", path.join(projectRoot, ".githooks")],
    { stdio: "inherit" },
  );
  console.log("Git hooks configured from .githooks.");
} catch {
  // Dependency installs may also run from source archives without a .git directory.
}
