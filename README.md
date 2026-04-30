# after-effects-mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets Claude (or any MCP client) drive **Adobe After Effects** on **macOS** or **Windows**.

It runs ExtendScript inside AE through whichever automation surface the OS provides:

- **macOS** — AppleScript (`osascript` → `tell application id "com.adobe.AfterEffects.application" to DoScript ...`)
- **Windows** — COM automation (`cscript` → `CreateObject("AfterFX.Application").DoScript(...)`)

Either way, results come back through a temp JSON file written by the script — robust for large outputs and odd characters.

## Requirements

- **macOS** (CC 2018+) **or Windows 10/11** (CC 2018+)
- Adobe After Effects, installed and **launched at least once** (so the COM ProgID is registered on Windows / Automation permission is granted on macOS)
- [Node.js 18+](https://nodejs.org)
- In AE: **Edit → Preferences → Scripting & Expressions → Allow Scripts to Write Files and Access Network** must be ON. The bridge round-trips through a small JSON result file. (On AE 2026 this appears to be on by default; older versions may need a manual toggle.)
- **macOS only:** the first run triggers a one-time Automation permission prompt — approve it.

## Install

### Option A — via npx (recommended for end users)

**Install straight from GitHub** (works today, no npm account needed):

```bash
# Claude Code
claude mcp add after-effects -- npx -y github:vis-ramesh/after-effects-mcp
```

```json
{
  "mcpServers": {
    "after-effects": {
      "command": "npx",
      "args": ["-y", "github:vis-ramesh/after-effects-mcp"]
    }
  }
}
```

**Or, once published to npm** (faster cold start):

```bash
claude mcp add after-effects -- npx -y after-effects-mcp
```

```json
{
  "mcpServers": {
    "after-effects": {
      "command": "npx",
      "args": ["-y", "after-effects-mcp"]
    }
  }
}
```

Claude Desktop config lives at `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, `%APPDATA%\Claude\claude_desktop_config.json` on Windows.

### Option B — global install

```bash
npm install -g after-effects-mcp
# then point your MCP client at the installed binary:
claude mcp add after-effects -- after-effects-mcp
```

### Option C — `.mcpb` bundle (Claude Desktop one-click)

Drag-drop a self-contained `.mcpb` file into Claude Desktop and the extension installs with no terminal required. The bundle ships from each GitHub Release.

```bash
npm run build:mcpb     # produces build/after-effects-mcp-<version>.mcpb
```

Then in Claude Desktop: **Settings → Extensions → Install from file**, pick the `.mcpb`. The install dialog also exposes the optional env-var overrides (AE app name, bundle id, Windows ProgID) as form fields.

### Option D — from source

```bash
git clone https://github.com/vis-ramesh/after-effects-mcp.git
cd after-effects-mcp
npm install   # also runs `npm run build` via the prepare hook
```

Then:

```bash
# macOS / Linux
claude mcp add after-effects -- node /absolute/path/to/after-effects-mcp/dist/index.js

# Windows (PowerShell)
claude mcp add after-effects -- node C:\path\to\after-effects-mcp\dist\index.js
```

## Tools

| Tool | Purpose |
| --- | --- |
| `ae_get_project_info` | Confirm AE is reachable; returns version, project path, item counts. |
| `ae_list_comps` | Index/id/name/size/duration for every CompItem. |
| `ae_get_comp` | One comp with full layer detail and transform snapshot. |
| `ae_create_comp` | Create a new comp (defaults: 1920×1080 @ 30fps for 10s). |
| `ae_add_solid` | Add a solid layer. |
| `ae_add_text_layer` | Add a TextLayer with optional font, size, color, position. |
| `ae_set_layer_property` | Set any property by dotted path (`Transform.Position`, etc.). |
| `ae_run_extendscript` | Escape hatch — run arbitrary JSX. Helpers (`findComp`, `findLayer`, `serializeComp`, `serializeLayer`) are pre-loaded. |
| `ae_add_to_render_queue` | Queue a comp for rendering, optionally setting output path. |
| `ae_render_now` | Block until the queue finishes (default timeout 30 min). |

Comp/layer references accept either a name (`"Main Comp"`) or a 1-based index (`1`).

## Targeting a specific AE version

The defaults work for most installs, but you can override:

| Variable | Platform | Default | Example |
| --- | --- | --- | --- |
| `AE_BUNDLE_ID` | macOS | `com.adobe.AfterEffects.application` | `com.adobe.AfterEffectsBeta` |
| `AE_APP_NAME` | macOS | (uses bundle id) | `Adobe After Effects 2025` |
| `AE_WIN_PROGID` | Windows | `AfterFX.Application` | `AfterFX.Application.25` |

Set these in your MCP client config:

```bash
claude mcp add after-effects \
  --env AE_APP_NAME="Adobe After Effects 2025" \
  -- npx -y after-effects-mcp
```

## Inspect locally

```bash
npm run inspect
```

Opens the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) against the built server — handy for sanity-checking tool schemas.

## Publishing

### One-time setup

1. Push the project to GitHub (replace `vis-ramesh` in `package.json` and `manifest.json` first).
2. Create an [npm access token](https://docs.npmjs.com/creating-and-viewing-access-tokens) and add it as a GitHub repository secret named **`NPM_TOKEN`**.

### Cutting a release

```bash
npm version patch          # bumps package.json + creates a v<x.y.z> commit and tag
git push && git push --tags
```

The tag push triggers `.github/workflows/release.yml`, which:

1. Verifies `package.json` version matches the tag.
2. Builds and **publishes to npm**.
3. Builds the `.mcpb` bundle.
4. Creates a **GitHub Release** with auto-generated notes and the `.mcpb` attached.

### Manual (no CI)

```bash
npm login
npm version patch
npm publish --access public
npm run build:mcpb
# upload build/*.mcpb to a GitHub Release manually if you want
```

The `prepublishOnly` script rebuilds before publishing. The MCPB build syncs `manifest.json` from `package.json` automatically, and the server reads its version from `package.json` at runtime — `npm version` is the single source of truth.

## Troubleshooting

- **macOS — `Can't get application id ...` (-1728)** — AE's bundle id varies. Set `AE_BUNDLE_ID` or `AE_APP_NAME="Adobe After Effects 2025"`.
- **macOS — `Attempt to read past EOF` dialog inside AE** — leftover modal from a previous error. Click OK and retry; subsequent calls work.
- **macOS — `osascript` hangs** — AE is showing a modal dialog (e.g. "Save changes?"). Click through it.
- **Windows — `Could not connect via COM`** — AE has not been launched at least once on this machine, so its ProgID isn't registered. Open AE manually once, then retry. If that doesn't fix it, set `AE_WIN_PROGID="AfterFX.Application.<version>"`.
- **Windows — `cscript` not found** — should never happen on a real Windows machine; cscript ships in `C:\Windows\System32`. If you're in a stripped-down container, install Windows Script Host.
- **No result file** — JSX crashed before the helpers loaded, or "Allow Scripts to Write Files and Access Network" is off in AE preferences.

## Layout

```
src/
  index.ts         # MCP server + tool registrations
  bridge.ts        # platform dispatch (osascript on Mac, cscript on Windows)
  jsx-helpers.ts   # JSX library injected before each script
```

Mutating tools wrap their work in `app.beginUndoGroup` / `endUndoGroup`, so changes are reversible from AE's Edit menu.

## License

MIT
