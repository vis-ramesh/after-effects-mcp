#!/usr/bin/env node
// Build a self-contained `.mcpb` (MCP Bundle, a.k.a. Desktop Extension) for
// Claude Desktop. Drag-drop installs the server with no terminal required.
//
// The bundle is a zip containing:
//   manifest.json              — extension metadata
//   dist/                       — compiled JS
//   node_modules/               — production deps (so users don't need npm)
//   package.json                — needed by Node to resolve "type":"module"
//   README.md, LICENSE          — niceties
//
// Output: <repo>/build/<name>-<version>.mcpb
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rm, readFile, writeFile, cp } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import archiver from "archiver";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const buildDir = join(root, "build");
const stageDir = join(buildDir, "stage");

async function exec(cmd, args, cwd) {
  await new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
    child.on("error", reject);
  });
}

async function main() {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const outFile = join(buildDir, `${pkg.name}-${pkg.version}.mcpb`);

  console.log(`Building ${pkg.name}@${pkg.version}.mcpb`);

  // Clean stage area
  await rm(buildDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });

  // 1. Compile TypeScript
  console.log("• Compiling TypeScript");
  await exec("npm", ["run", "build"], root);

  // 2. Copy distributable files into stage
  console.log("• Staging files");
  for (const item of ["dist", "manifest.json", "package.json", "README.md", "LICENSE"]) {
    await cp(join(root, item), join(stageDir, item), { recursive: true });
  }

  // Sync manifest.json version with package.json so the three sources of
  // truth (package.json, src/index.ts via runtime read, manifest.json)
  // never drift inside a published bundle.
  const manifestPath = join(stageDir, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (manifest.version !== pkg.version) {
    console.log(`  ↳ Bumping manifest version ${manifest.version} → ${pkg.version}`);
    manifest.version = pkg.version;
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  }

  // 3. Install production deps inside the stage so the bundle is self-contained
  console.log("• Installing production dependencies into bundle");
  await exec("npm", ["install", "--omit=dev", "--no-package-lock", "--ignore-scripts"], stageDir);

  // 4. Zip up the staged folder as a .mcpb
  console.log("• Zipping bundle");
  await new Promise((resolve, reject) => {
    const out = createWriteStream(outFile);
    const archive = archiver("zip", { zlib: { level: 9 } });
    out.on("close", resolve);
    archive.on("error", reject);
    archive.pipe(out);
    archive.directory(stageDir, false);
    archive.finalize();
  });

  // 5. Cleanup stage (keep the .mcpb)
  await rm(stageDir, { recursive: true, force: true });

  const sizeMb = (await readFile(outFile)).byteLength / 1024 / 1024;
  console.log(`\n✓ ${outFile}\n  ${sizeMb.toFixed(2)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
