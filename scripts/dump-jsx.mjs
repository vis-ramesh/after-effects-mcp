#!/usr/bin/env node
import { JSX_HELPERS } from "../dist/jsx-helpers.js";
import { writeFile } from "node:fs/promises";
const out = `var __AEMCP_RESULT_PATH = "/tmp/aemcp_test.json";\n${JSX_HELPERS}\ntry {\n  var __aemcp_value = (function(){\nreturn { ok: true, hello: app.version };\n})();\n  __aemcp_writeResult({ ok: true, data: __aemcp_value });\n} catch (__aemcp_e) {\n  __aemcp_writeResult({ ok: false, error: __aemcp_e.toString(), line: __aemcp_e.line });\n}\n`;
await writeFile("/tmp/aemcp_dump.jsx", out, "utf8");
console.log("/tmp/aemcp_dump.jsx written");
