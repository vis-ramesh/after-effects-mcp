// JSX (ExtendScript) helper library injected before every user script.
// Exposes:
//   __aemcp_writeResult(obj)       — writes {ok,data,error} to result file as JSON
//   findComp(idOrName)             — CompItem by 1-based index or name
//   findLayer(comp, idOrName)      — Layer by 1-based index or name
//   serializeComp(comp, opts?)     — plain object describing a comp (+layers if opts.layers)
//   serializeLayer(layer)          — plain object describing a layer
//   JSON.stringify / JSON.parse    — polyfilled if missing (older ExtendScript)
//
// The host writes `var __AEMCP_RESULT_PATH = "..."` ahead of this block.
//
// Keep this string ASCII-safe — it ships through osascript.

export const JSX_HELPERS = String.raw`
// ---------- JSON polyfill (ExtendScript <= CC 2014 lacks JSON) ----------
if (typeof JSON === "undefined") {
  JSON = {};
}
if (typeof JSON.stringify !== "function") {
  JSON.stringify = (function () {
    function quote(s) {
      var r = '"';
      for (var i = 0; i < s.length; i++) {
        var c = s.charAt(i);
        var code = s.charCodeAt(i);
        if (c === '"' || c === "\\") r += "\\" + c;
        else if (c === "\b") r += "\\b";
        else if (c === "\f") r += "\\f";
        else if (c === "\n") r += "\\n";
        else if (c === "\r") r += "\\r";
        else if (c === "\t") r += "\\t";
        else if (code < 0x20) {
          var h = code.toString(16);
          while (h.length < 4) h = "0" + h;
          r += "\\u" + h;
        } else r += c;
      }
      return r + '"';
    }
    function str(v) {
      if (v === null) return "null";
      if (v === undefined) return "null";
      var t = typeof v;
      if (t === "number") return isFinite(v) ? String(v) : "null";
      if (t === "boolean") return v ? "true" : "false";
      if (t === "string") return quote(v);
      if (v instanceof Array) {
        var a = [];
        for (var i = 0; i < v.length; i++) a.push(str(v[i]));
        return "[" + a.join(",") + "]";
      }
      if (t === "object") {
        var p = [];
        for (var k in v) {
          if (v.hasOwnProperty(k)) {
            var sv = str(v[k]);
            if (sv !== undefined) p.push(quote(k) + ":" + sv);
          }
        }
        return "{" + p.join(",") + "}";
      }
      return "null";
    }
    return function (v) { return str(v); };
  })();
}

// ---------- Result writer ----------
function __aemcp_writeResult(obj) {
  var f = new File(__AEMCP_RESULT_PATH);
  f.encoding = "UTF-8";
  f.open("w");
  f.write(JSON.stringify(obj));
  f.close();
}

// ---------- Project helpers ----------
function __aemcp_requireProject() {
  if (!app.project) throw new Error("No active project");
  return app.project;
}

function findComp(idOrName) {
  var project = __aemcp_requireProject();
  if (typeof idOrName === "number") {
    var idx = idOrName | 0;
    if (idx < 1 || idx > project.numItems) throw new Error("Comp index out of range: " + idx);
    var it = project.item(idx);
    if (!(it instanceof CompItem)) throw new Error("Item at index " + idx + " is not a composition");
    return it;
  }
  for (var i = 1; i <= project.numItems; i++) {
    var item = project.item(i);
    if (item instanceof CompItem && item.name === idoString(idOrName)) return item;
  }
  throw new Error("Composition not found: " + idOrName);
}

function idoString(v) { return (v === null || v === undefined) ? "" : String(v); }

function findLayer(comp, idOrName) {
  if (!(comp instanceof CompItem)) throw new Error("findLayer: first arg must be a CompItem");
  if (typeof idOrName === "number") {
    var idx = idOrName | 0;
    if (idx < 1 || idx > comp.numLayers) throw new Error("Layer index out of range: " + idx);
    return comp.layer(idx);
  }
  for (var i = 1; i <= comp.numLayers; i++) {
    var lyr = comp.layer(i);
    if (lyr.name === idoString(idOrName)) return lyr;
  }
  throw new Error("Layer not found in comp '" + comp.name + "': " + idOrName);
}

// ---------- Serialization ----------
function serializeComp(comp, opts) {
  opts = opts || {};
  var out = {
    id: comp.id,
    name: comp.name,
    index: __aemcp_indexOfItem(comp),
    width: comp.width,
    height: comp.height,
    pixelAspect: comp.pixelAspect,
    frameRate: comp.frameRate,
    duration: comp.duration,
    workAreaStart: comp.workAreaStart,
    workAreaDuration: comp.workAreaDuration,
    bgColor: comp.bgColor,
    numLayers: comp.numLayers
  };
  if (opts.layers) {
    out.layers = [];
    for (var i = 1; i <= comp.numLayers; i++) {
      out.layers.push(serializeLayer(comp.layer(i)));
    }
  }
  return out;
}

function __aemcp_indexOfItem(item) {
  var p = app.project;
  for (var i = 1; i <= p.numItems; i++) if (p.item(i) === item) return i;
  return -1;
}

function serializeLayer(lyr) {
  var info = {
    index: lyr.index,
    name: lyr.name,
    enabled: lyr.enabled,
    locked: lyr.locked,
    inPoint: lyr.inPoint,
    outPoint: lyr.outPoint,
    startTime: lyr.startTime,
    type: __aemcp_layerType(lyr)
  };
  try { info.sourceName = lyr.source ? lyr.source.name : null; } catch (e) {}
  // Best-effort transform snapshot
  try {
    var t = lyr.property("ADBE Transform Group");
    if (t) {
      info.transform = {
        position: __aemcp_propValue(t.property("ADBE Position")),
        scale: __aemcp_propValue(t.property("ADBE Scale")),
        rotation: __aemcp_propValue(t.property("ADBE Rotate Z")),
        opacity: __aemcp_propValue(t.property("ADBE Opacity"))
      };
    }
  } catch (e) {}
  return info;
}

function __aemcp_layerType(lyr) {
  if (lyr instanceof TextLayer) return "text";
  if (lyr instanceof ShapeLayer) return "shape";
  if (lyr instanceof CameraLayer) return "camera";
  if (lyr instanceof LightLayer) return "light";
  if (lyr instanceof AVLayer) {
    if (lyr.nullLayer) return "null";
    if (lyr.source && lyr.source instanceof CompItem) return "precomp";
    if (lyr.source && lyr.source instanceof SolidSource) return "solid";
    return "av";
  }
  return "unknown";
}

function __aemcp_propValue(p) {
  if (!p) return null;
  try { return p.value; } catch (e) { return null; }
}

// ---------- Property setter (path-based) ----------
// Resolves a dotted path on a layer, e.g. "Transform.Position" or
// "ADBE Transform Group.ADBE Position". Falls back to friendly names.
function __aemcp_resolveProperty(lyr, path) {
  var parts = path.split(".");
  var node = lyr;
  for (var i = 0; i < parts.length; i++) {
    var key = parts[i];
    var next = null;
    try { next = node.property(key); } catch (e) { next = null; }
    if (!next) {
      // try friendly lookups for the most common transform props
      var friendly = __aemcp_friendlyMap[key.toLowerCase()];
      if (friendly && node.property) {
        try { next = node.property(friendly); } catch (e) { next = null; }
      }
    }
    if (!next) throw new Error("Property segment not found: '" + key + "' in path '" + path + "'");
    node = next;
  }
  return node;
}

var __aemcp_friendlyMap = {
  "transform": "ADBE Transform Group",
  "position": "ADBE Position",
  "scale": "ADBE Scale",
  "rotation": "ADBE Rotate Z",
  "opacity": "ADBE Opacity",
  "anchorpoint": "ADBE Anchor Point",
  "anchor point": "ADBE Anchor Point"
};
`;
