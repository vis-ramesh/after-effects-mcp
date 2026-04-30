#!/usr/bin/env node
// Reads a JSX file and runs it through the ae_run_extendscript tool.
// Usage: node scripts/run-jsx.mjs path/to/script.jsx [timeoutMs]
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverPath = join(__dirname, "..", "dist", "index.js");

const [, , scriptFile, timeoutArg] = process.argv;
if (!scriptFile) {
  console.error("Usage: run-jsx.mjs <jsx-file> [timeoutMs]");
  process.exit(2);
}

const script = await readFile(scriptFile, "utf8");
const args = { script };
if (timeoutArg) args.timeoutMs = Number(timeoutArg);

const child = spawn("node", [serverPath], { stdio: ["pipe", "pipe", "inherit"] });
let buf = "";
const pending = new Map();
let nextId = 1;

function send(method, params) {
  const id = nextId++;
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
function notify(method, params = {}) {
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}

child.stdout.on("data", (chunk) => {
  buf += chunk.toString();
  let idx;
  while ((idx = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(msg.error) : resolve(msg.result);
    }
  }
});

try {
  await send("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "ae-jsx-runner", version: "0" },
  });
  notify("notifications/initialized");
  const result = await send("tools/call", { name: "ae_run_extendscript", arguments: args });
  console.log(JSON.stringify(result, null, 2));
  child.kill();
  process.exit(0);
} catch (err) {
  console.error("Tool call failed:", err);
  child.kill();
  process.exit(1);
}
