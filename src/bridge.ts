import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, readFile, unlink } from "node:fs/promises";
import { tmpdir, platform } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { JSX_HELPERS } from "./jsx-helpers.js";

const execFileAsync = promisify(execFile);

// macOS targeting: bundle id works across recent AE versions on Mac.
// Override with AE_APP_NAME (e.g. "Adobe After Effects 2025") if needed.
const AE_APP_NAME = process.env.AE_APP_NAME;
const AE_BUNDLE_ID = process.env.AE_BUNDLE_ID ?? "com.adobe.AfterEffects.application";

// Windows targeting: COM ProgID. Most installs register as "AfterFX.Application".
const AE_WIN_PROGID = process.env.AE_WIN_PROGID ?? "AfterFX.Application";

export interface BridgeOk<T = unknown> { ok: true; data: T }
export interface BridgeErr { ok: false; error: string; line?: number }
export type BridgeResult<T = unknown> = BridgeOk<T> | BridgeErr;

export interface RunOptions {
  /** Hard timeout for the whole DoScript call. Defaults to 60s. */
  timeoutMs?: number;
  /** If true, do not unlink temp files (useful when debugging). */
  keepTemp?: boolean;
}

/**
 * Execute an ExtendScript snippet inside After Effects.
 * The snippet runs as the body of an IIFE; whatever it `return`s becomes
 * the `data` field of the result. Throw to surface an error.
 *
 * Cross-platform: uses AppleScript on macOS, VBScript+COM on Windows.
 */
export async function runJsx<T = unknown>(
  userScript: string,
  options: RunOptions = {},
): Promise<BridgeResult<T>> {
  const { timeoutMs = 60_000, keepTemp = false } = options;
  const id = randomUUID();
  const scriptPath = join(tmpdir(), `aemcp_${id}.jsx`);
  const resultPath = join(tmpdir(), `aemcp_${id}.json`);

  // ExtendScript's File API accepts forward-slash paths on both platforms;
  // normalising avoids backslash-escape problems when we JSON-stringify it.
  const resultPathForJsx = resultPath.replace(/\\/g, "/");

  const fullScript =
    `var __AEMCP_RESULT_PATH = ${JSON.stringify(resultPathForJsx)};\n` +
    JSX_HELPERS +
    `\ntry {\n` +
    `  var __aemcp_value = (function(){\n${userScript}\n})();\n` +
    `  __aemcp_writeResult({ ok: true, data: (__aemcp_value === undefined ? null : __aemcp_value) });\n` +
    `} catch (__aemcp_e) {\n` +
    `  __aemcp_writeResult({ ok: false, error: (__aemcp_e && __aemcp_e.toString) ? __aemcp_e.toString() : String(__aemcp_e), line: __aemcp_e && __aemcp_e.line });\n` +
    `}\n`;

  await writeFile(scriptPath, fullScript, "utf8");

  try {
    if (platform() === "darwin") {
      await invokeMac(scriptPath, timeoutMs);
    } else if (platform() === "win32") {
      await invokeWindows(scriptPath, timeoutMs, keepTemp);
    } else {
      return {
        ok: false,
        error: `Unsupported platform: ${platform()}. After Effects only ships for macOS and Windows.`,
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg };
  }

  let raw: string;
  try {
    raw = await readFile(resultPath, "utf8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error:
        `After Effects ran the script but did not write a result file. ` +
        `This usually means the script crashed before the helpers loaded ` +
        `(check ExtendScript syntax) or AE's "Allow Scripts to Write Files" ` +
        `preference is disabled. Underlying error: ${msg}`,
    };
  } finally {
    if (!keepTemp) {
      void Promise.allSettled([unlink(scriptPath), unlink(resultPath)]);
    }
  }

  try {
    return JSON.parse(raw) as BridgeResult<T>;
  } catch {
    return { ok: false, error: `Result file was not valid JSON. Raw contents: ${raw.slice(0, 500)}` };
  }
}

async function invokeMac(scriptPath: string, timeoutMs: number) {
  const target = AE_APP_NAME
    ? `application "${AE_APP_NAME}"`
    : `application id "${AE_BUNDLE_ID}"`;

  // Read the JSX content into AppleScript text via `do shell script` and pass
  // the literal to DoScript. Avoids the "Attempt to read past EOF" parser bug
  // some AE versions hit when given a file alias.
  const appleScript =
    `set scriptText to do shell script "cat " & quoted form of ${JSON.stringify(scriptPath)}\n` +
    `tell ${target}\n` +
    `  activate\n` +
    `  DoScript scriptText\n` +
    `end tell`;

  try {
    await execFileAsync("osascript", ["-e", appleScript], {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to invoke After Effects via osascript. Is AE installed and licensed? ` +
        `Override the target with AE_APP_NAME (e.g. "Adobe After Effects 2025") or ` +
        `AE_BUNDLE_ID. Underlying error: ${msg}`,
    );
  }
}

async function invokeWindows(scriptPath: string, timeoutMs: number, keepTemp: boolean) {
  // Drive AE via COM automation. We write a tiny VBScript that:
  //   1. Reads the JSX file into a string
  //   2. CreateObject("AfterFX.Application")
  //   3. ae.DoScript content
  //
  // CreateObject either binds to a running AE instance or starts one. AE's
  // installer registers the COM ProgID; override with AE_WIN_PROGID if your
  // version uses something different.
  const vbsPath = scriptPath.replace(/\.jsx$/, ".vbs");
  const vbs =
    `Dim fso, ts, content, ae\r\n` +
    `Set fso = CreateObject("Scripting.FileSystemObject")\r\n` +
    `Set ts = fso.OpenTextFile(${vbsString(scriptPath)}, 1)\r\n` +
    `content = ts.ReadAll()\r\n` +
    `ts.Close\r\n` +
    `On Error Resume Next\r\n` +
    `Set ae = CreateObject(${vbsString(AE_WIN_PROGID)})\r\n` +
    `If Err.Number <> 0 Then\r\n` +
    `  WScript.StdErr.WriteLine "Could not connect to After Effects via COM (" & ${vbsString(AE_WIN_PROGID)} & "). Is AE installed and at least once launched? Err: " & Err.Description\r\n` +
    `  WScript.Quit 2\r\n` +
    `End If\r\n` +
    `On Error Goto 0\r\n` +
    `ae.DoScript content\r\n`;

  await writeFile(vbsPath, vbs, "utf8");

  try {
    await execFileAsync("cscript.exe", ["//Nologo", "//B", vbsPath], {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to invoke After Effects via cscript. Is AE installed and has it been launched at least once so its COM ProgID is registered? Override with AE_WIN_PROGID. Underlying error: ${msg}`,
    );
  } finally {
    if (!keepTemp) {
      void unlink(vbsPath).catch(() => {});
    }
  }
}

/** Escape a string for embedding inside a VBScript string literal. */
function vbsString(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

/** Stringify a JS value into an ExtendScript-safe literal. */
export function jsLiteral(value: unknown): string {
  return JSON.stringify(value);
}
