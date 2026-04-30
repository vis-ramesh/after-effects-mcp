#!/usr/bin/env node
// Tiny stdio MCP client for ad-hoc testing.
// Usage:
//   node scripts/test-client.mjs <tool> '<json-args>'
// Example:
//   node scripts/test-client.mjs ae_get_project_info '{}'
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverPath = join(__dirname, "..", "dist", "index.js");

const [, , toolName, argsJson = "{}"] = process.argv;
if (!toolName) {
  console.error("Usage: test-client.mjs <tool> '<json-args>'");
  process.exit(2);
}

const child = spawn("node", [serverPath], { stdio: ["pipe", "pipe", "inherit"] });

let buf = "";
const pending = new Map();
let nextId = 1;

function send(method, params) {
  const id = nextId++;
  const msg = { jsonrpc: "2.0", id, method, params };
  child.stdin.write(JSON.stringify(msg) + "\n");
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
  });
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
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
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
    clientInfo: { name: "ae-mcp-test", version: "0" },
  });
  notify("notifications/initialized");
  const result = await send("tools/call", {
    name: toolName,
    arguments: JSON.parse(argsJson),
  });
  console.log(JSON.stringify(result, null, 2));
  child.kill();
  process.exit(0);
} catch (err) {
  console.error("Tool call failed:", err);
  child.kill();
  process.exit(1);
}
