#!/usr/bin/env node
// Smoke test — verifies the built server can speak MCP and registers every
// expected tool. Does NOT call any AE tool, so it runs without AE installed
// and is safe to gate publishes on in CI.
//
// Exit code 0 on success, 1 on any failure.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverPath = join(__dirname, "..", "dist", "index.js");
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));

const EXPECTED_TOOLS = [
  "ae_get_project_info",
  "ae_list_comps",
  "ae_get_comp",
  "ae_create_comp",
  "ae_add_solid",
  "ae_add_text_layer",
  "ae_set_layer_property",
  "ae_run_extendscript",
  "ae_add_to_render_queue",
  "ae_render_now",
];

const TIMEOUT_MS = 15_000;

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

if (!existsSync(serverPath)) {
  fail(`Built server not found at ${serverPath}. Run \`npm run build\` first.`);
}

const child = spawn("node", [serverPath], { stdio: ["pipe", "pipe", "pipe"] });

let stderr = "";
child.stderr.on("data", (b) => (stderr += b.toString()));

const watchdog = setTimeout(() => {
  child.kill("SIGKILL");
  fail(`Smoke test timed out after ${TIMEOUT_MS}ms. stderr: ${stderr || "(empty)"}`);
}, TIMEOUT_MS);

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

child.on("exit", (code, signal) => {
  if (code !== 0 && code !== null) {
    clearTimeout(watchdog);
    fail(`Server exited unexpectedly (code=${code}, signal=${signal}). stderr: ${stderr || "(empty)"}`);
  }
});

try {
  // 1. Handshake
  const init = await send("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "0" },
  });
  if (!init?.serverInfo?.name) fail("initialize did not return serverInfo.name");
  if (init.serverInfo.name !== "after-effects") {
    fail(`Unexpected server name: ${init.serverInfo.name}`);
  }
  if (init.serverInfo.version !== pkg.version) {
    fail(`Server version ${init.serverInfo.version} does not match package.json ${pkg.version}`);
  }
  console.log(`✓ Handshake — ${init.serverInfo.name}@${init.serverInfo.version}`);

  notify("notifications/initialized");

  // 2. tools/list
  const list = await send("tools/list");
  const names = (list?.tools ?? []).map((t) => t.name);
  const missing = EXPECTED_TOOLS.filter((t) => !names.includes(t));
  if (missing.length) {
    fail(`Missing tools: ${missing.join(", ")}\nGot: ${names.join(", ")}`);
  }
  if (names.length !== EXPECTED_TOOLS.length) {
    fail(`Unexpected extra tools. Expected ${EXPECTED_TOOLS.length}, got ${names.length}: ${names.join(", ")}`);
  }
  console.log(`✓ Tools registered — ${names.length}/${EXPECTED_TOOLS.length}`);

  // 3. Each tool has a non-empty description and inputSchema
  for (const tool of list.tools) {
    if (!tool.description || !tool.description.length) {
      fail(`Tool ${tool.name} has no description`);
    }
    if (!tool.inputSchema || tool.inputSchema.type !== "object") {
      fail(`Tool ${tool.name} has invalid inputSchema`);
    }
  }
  console.log(`✓ All tools have description + inputSchema`);

  clearTimeout(watchdog);
  child.kill();
  console.log(`\nAll checks passed.`);
  process.exit(0);
} catch (err) {
  clearTimeout(watchdog);
  child.kill();
  fail(`Unexpected error: ${err?.message ?? JSON.stringify(err)}`);
}
