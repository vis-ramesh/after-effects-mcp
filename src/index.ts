#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { z } from "zod";
import { runJsx, jsLiteral, type BridgeResult } from "./bridge.js";

const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
const { version } = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };

const server = new McpServer({
  name: "after-effects",
  version,
});

// ---------- helpers ----------

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};

function present(result: BridgeResult, summary?: string): ToolResult {
  if (!result.ok) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `After Effects error: ${result.error}${
            "line" in result && result.line ? ` (line ${result.line})` : ""
          }`,
        },
      ],
    };
  }
  const body = JSON.stringify(result.data, null, 2);
  const text = summary ? `${summary}\n\n${body}` : body;
  const out: ToolResult = { content: [{ type: "text", text }] };
  if (result.data && typeof result.data === "object" && !Array.isArray(result.data)) {
    out.structuredContent = result.data as Record<string, unknown>;
  }
  return out;
}

const CompRef = z
  .union([z.string(), z.number().int().positive()])
  .describe("Composition name (string) or 1-based project index (number).");

const LayerRef = z
  .union([z.string(), z.number().int().positive()])
  .describe("Layer name (string) or 1-based layer index (number).");

// ---------- tools ----------

server.registerTool(
  "ae_get_project_info",
  {
    title: "Get project info",
    description:
      "Return the current After Effects project's file path, name, and item counts. Useful as a 'ping' to confirm AE is reachable.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  async () => {
    const result = await runJsx(`
      var p = app.project;
      var compCount = 0, footageCount = 0, folderCount = 0;
      for (var i = 1; i <= p.numItems; i++) {
        var it = p.item(i);
        if (it instanceof CompItem) compCount++;
        else if (it instanceof FootageItem) footageCount++;
        else if (it instanceof FolderItem) folderCount++;
      }
      return {
        appVersion: app.version,
        projectFile: p.file ? p.file.fsName : null,
        projectName: p.file ? p.file.name : "(unsaved)",
        numItems: p.numItems,
        comps: compCount,
        footage: footageCount,
        folders: folderCount,
        bitsPerChannel: p.bitsPerChannel,
        frameRate: p.framesPerSecond
      };
    `);
    return present(result);
  },
);

server.registerTool(
  "ae_list_comps",
  {
    title: "List compositions",
    description:
      "List every CompItem in the project with index, id, name, size, frame rate, and duration. No layer detail — use ae_get_comp for that.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  async () => {
    const result = await runJsx(`
      var p = app.project;
      var out = [];
      for (var i = 1; i <= p.numItems; i++) {
        var it = p.item(i);
        if (!(it instanceof CompItem)) continue;
        out.push({
          index: i,
          id: it.id,
          name: it.name,
          width: it.width,
          height: it.height,
          frameRate: it.frameRate,
          duration: it.duration,
          numLayers: it.numLayers
        });
      }
      return out;
    `);
    return present(result, result.ok ? `Found ${(result.data as unknown[]).length} composition(s).` : undefined);
  },
);

server.registerTool(
  "ae_get_comp",
  {
    title: "Get composition detail",
    description:
      "Return full info for one composition, including every layer's name, type, in/out points, and a transform snapshot.",
    inputSchema: {
      comp: CompRef,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  async ({ comp }) => {
    const result = await runJsx(`
      var c = findComp(${jsLiteral(comp)});
      return serializeComp(c, { layers: true });
    `);
    return present(result);
  },
);

server.registerTool(
  "ae_create_comp",
  {
    title: "Create composition",
    description:
      "Create a new composition at the project root and return its serialized info. Defaults to 1920x1080 @ 30fps for 10s.",
    inputSchema: {
      name: z.string().min(1).describe("Composition name."),
      width: z.number().int().positive().default(1920),
      height: z.number().int().positive().default(1080),
      frameRate: z.number().positive().default(30),
      duration: z.number().positive().default(10).describe("Duration in seconds."),
      pixelAspect: z.number().positive().default(1),
      bgColor: z
        .tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])
        .optional()
        .describe("Background color as [r,g,b] in 0..1."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  async (args) => {
    const result = await runJsx(`
      var name = ${jsLiteral(args.name)};
      var w = ${jsLiteral(args.width)};
      var h = ${jsLiteral(args.height)};
      var fr = ${jsLiteral(args.frameRate)};
      var dur = ${jsLiteral(args.duration)};
      var pa = ${jsLiteral(args.pixelAspect)};
      var bg = ${jsLiteral(args.bgColor ?? null)};
      app.beginUndoGroup("MCP: create comp");
      try {
        var c = app.project.items.addComp(name, w, h, pa, dur, fr);
        if (bg) c.bgColor = bg;
        return serializeComp(c);
      } finally {
        app.endUndoGroup();
      }
    `);
    return present(result, result.ok ? `Created composition '${args.name}'.` : undefined);
  },
);

server.registerTool(
  "ae_add_solid",
  {
    title: "Add solid layer",
    description:
      "Add a solid-color layer to a composition. Returns the new layer's serialized info.",
    inputSchema: {
      comp: CompRef,
      name: z.string().min(1).default("Solid"),
      color: z
        .tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])
        .default([1, 1, 1])
        .describe("RGB in 0..1."),
      width: z.number().int().positive().optional().describe("Defaults to comp width."),
      height: z.number().int().positive().optional().describe("Defaults to comp height."),
      duration: z.number().positive().optional().describe("Defaults to comp duration."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  async (args) => {
    const result = await runJsx(`
      var c = findComp(${jsLiteral(args.comp)});
      var w = ${jsLiteral(args.width ?? null)}; if (w === null) w = c.width;
      var h = ${jsLiteral(args.height ?? null)}; if (h === null) h = c.height;
      var d = ${jsLiteral(args.duration ?? null)}; if (d === null) d = c.duration;
      app.beginUndoGroup("MCP: add solid");
      try {
        var lyr = c.layers.addSolid(${jsLiteral(args.color)}, ${jsLiteral(args.name)}, w, h, c.pixelAspect, d);
        return serializeLayer(lyr);
      } finally { app.endUndoGroup(); }
    `);
    return present(result);
  },
);

server.registerTool(
  "ae_add_text_layer",
  {
    title: "Add text layer",
    description:
      "Add a TextLayer to a composition. Optionally set font, font size, fill color, and position.",
    inputSchema: {
      comp: CompRef,
      text: z.string(),
      name: z.string().optional().describe("Layer name. Defaults to the text content."),
      font: z.string().optional().describe("PostScript font name, e.g. 'HelveticaNeue-Bold'."),
      fontSize: z.number().positive().optional(),
      fillColor: z
        .tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])
        .optional(),
      position: z
        .tuple([z.number(), z.number()])
        .optional()
        .describe("[x, y] in comp pixels. Defaults to comp center."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  async (args) => {
    const result = await runJsx(`
      var c = findComp(${jsLiteral(args.comp)});
      var content = ${jsLiteral(args.text)};
      app.beginUndoGroup("MCP: add text");
      try {
        var lyr = c.layers.addText(content);
        if (${jsLiteral(args.name ?? null)} !== null) lyr.name = ${jsLiteral(args.name ?? "")};

        var srcProp = lyr.property("ADBE Text Properties").property("ADBE Text Document");
        var doc = srcProp.value;
        doc.text = content;
        if (${jsLiteral(args.font ?? null)} !== null) doc.font = ${jsLiteral(args.font ?? "")};
        if (${jsLiteral(args.fontSize ?? null)} !== null) doc.fontSize = ${jsLiteral(args.fontSize ?? 0)};
        var fc = ${jsLiteral(args.fillColor ?? null)};
        if (fc !== null) { doc.applyFill = true; doc.fillColor = fc; }
        srcProp.setValue(doc);

        var pos = ${jsLiteral(args.position ?? null)};
        if (pos === null) pos = [c.width / 2, c.height / 2];
        lyr.property("ADBE Transform Group").property("ADBE Position").setValue(pos);

        return serializeLayer(lyr);
      } finally { app.endUndoGroup(); }
    `);
    return present(result);
  },
);

server.registerTool(
  "ae_set_layer_property",
  {
    title: "Set layer property",
    description:
      "Set a property value on a layer. The path is dot-separated and accepts friendly names ('Transform.Position') or match-names ('ADBE Transform Group.ADBE Position'). Value type must match the property (number, [x,y], [x,y,z], [r,g,b], etc.).",
    inputSchema: {
      comp: CompRef,
      layer: LayerRef,
      property: z
        .string()
        .min(1)
        .describe(
          "Dot path. Examples: 'Transform.Position', 'Transform.Opacity', 'Transform.Scale', 'Transform.Rotation'.",
        ),
      value: z
        .union([z.number(), z.array(z.number()), z.string(), z.boolean()])
        .describe("New value. Use array form for spatial/scale/color properties."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  async (args) => {
    const result = await runJsx(`
      var c = findComp(${jsLiteral(args.comp)});
      var lyr = findLayer(c, ${jsLiteral(args.layer)});
      var prop = __aemcp_resolveProperty(lyr, ${jsLiteral(args.property)});
      app.beginUndoGroup("MCP: set property");
      try {
        prop.setValue(${jsLiteral(args.value)});
        return { layer: serializeLayer(lyr), set: ${jsLiteral(args.property)}, value: prop.value };
      } finally { app.endUndoGroup(); }
    `);
    return present(result);
  },
);

server.registerTool(
  "ae_run_extendscript",
  {
    title: "Run raw ExtendScript (escape hatch)",
    description:
      "Run an arbitrary ExtendScript snippet in After Effects. The snippet is executed inside an IIFE; whatever it returns becomes the tool result. Use this when no specialised tool fits. Helpers available: findComp, findLayer, serializeComp, serializeLayer.",
    inputSchema: {
      script: z.string().min(1).describe("ExtendScript source. Must `return` a JSON-serializable value."),
      timeoutMs: z
        .number()
        .int()
        .positive()
        .max(10 * 60_000)
        .optional()
        .describe("Override the default 60s timeout (max 10 minutes)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  async ({ script, timeoutMs }) => {
    const result = await runJsx(script, { timeoutMs });
    return present(result);
  },
);

server.registerTool(
  "ae_add_to_render_queue",
  {
    title: "Add comp to render queue",
    description:
      "Add a composition to the render queue. Optionally set the output file path. Does NOT start rendering — call ae_render_now after.",
    inputSchema: {
      comp: CompRef,
      outputPath: z
        .string()
        .optional()
        .describe("Absolute output path (e.g. /Users/me/out.mov). If omitted, AE picks a default."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  async (args) => {
    const result = await runJsx(`
      var c = findComp(${jsLiteral(args.comp)});
      app.beginUndoGroup("MCP: queue render");
      try {
        var rqi = app.project.renderQueue.items.add(c);
        var out = ${jsLiteral(args.outputPath ?? null)};
        if (out !== null) {
          var om = rqi.outputModule(1);
          om.file = new File(out);
        }
        return {
          rqIndex: rqi.index,
          comp: serializeComp(c),
          outputPath: rqi.outputModule(1).file ? rqi.outputModule(1).file.fsName : null,
          status: String(rqi.status)
        };
      } finally { app.endUndoGroup(); }
    `);
    return present(result);
  },
);

server.registerTool(
  "ae_render_now",
  {
    title: "Start render queue",
    description:
      "Block-render every queued, render-ready item. This holds AE's UI thread until done; pass a generous timeoutMs.",
    inputSchema: {
      timeoutMs: z
        .number()
        .int()
        .positive()
        .max(60 * 60_000)
        .default(30 * 60_000)
        .describe("Max wait in ms (default 30 minutes, max 60)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  async ({ timeoutMs }) => {
    const result = await runJsx(
      `
      var rq = app.project.renderQueue;
      if (rq.numItems === 0) throw new Error("Render queue is empty");
      var queued = 0;
      for (var i = 1; i <= rq.numItems; i++) {
        if (rq.item(i).status === RQItemStatus.QUEUED) queued++;
      }
      if (queued === 0) throw new Error("No items in QUEUED state. Mark items render-ready first.");
      rq.render();
      var summary = [];
      for (var j = 1; j <= rq.numItems; j++) {
        var it = rq.item(j);
        summary.push({ index: j, comp: it.comp.name, status: String(it.status) });
      }
      return { rendered: queued, items: summary };
    `,
      { timeoutMs },
    );
    return present(result);
  },
);

// ---------- start ----------

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Stay alive on stdio; the SDK handles lifecycle.
}

main().catch((err) => {
  // stderr only — stdout is reserved for MCP framing
  console.error("after-effects-mcp failed to start:", err);
  process.exit(1);
});
