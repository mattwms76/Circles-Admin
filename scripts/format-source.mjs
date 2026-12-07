// Author: Grok
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

/** Select tracked and non-ignored new files, not generated output or external links. */
export function repositoryFiles(root = projectRoot) {
  const physicalRoot = realpathSync(root);
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }
  );
  return [...new Set(files.split("\0").filter(Boolean))]
    .filter(file => {
      const absolute = path.resolve(root, file);
      if (!absolute.startsWith(`${path.resolve(root)}${path.sep}`))
        return false;
      if (file.split(/[\\/]/).some(part => part.startsWith(".env")))
        return false;
      try {
        if (realpathSync(absolute) !== path.resolve(physicalRoot, file)) {
          return false;
        }
        return lstatSync(absolute).isFile();
      } catch {
        // Deleted tracked files are intentionally omitted until the next commit.
        return false;
      }
    })
    .sort();
}

export function formatterArguments(mode, files) {
  if (mode !== "--check" && mode !== "--write") {
    throw new Error("Usage: node scripts/format-source.mjs --check|--write");
  }
  return [mode, "--ignore-unknown", "--", ...files];
}

export function formatRepository(mode, root = projectRoot) {
  const files = repositoryFiles(root);
  const args = formatterArguments(mode, files);
  if (!files.length) return 0;
  const prettierPackage = require.resolve("prettier/package.json");
  const executable = path.join(
    path.dirname(prettierPackage),
    "bin",
    "prettier.cjs"
  );
  const result = spawnSync(process.execPath, [executable, ...args], {
    cwd: root,
    stdio: "inherit",
    shell: false,
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    process.exitCode = formatRepository(process.argv[2]);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Source formatting failed"
    );
    process.exitCode = 1;
  }
}
