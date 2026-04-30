var c = findComp("MCP Test Comp");
var lyr = findLayer(c, "Hello from MCP");
var textProp = lyr.property("ADBE Text Properties");
var animators = textProp.property("ADBE Text Animators");

// Clean up any prior probe animator
for (var i = animators.numProperties; i >= 1; i--) {
  if (animators.property(i).name === "Probe") animators.property(i).remove();
}

app.beginUndoGroup("MCP: probe animator");
var animator = animators.addProperty("ADBE Text Animator");
animator.name = "Probe";

function dump(prop, depth) {
  var pad = "";
  for (var k = 0; k < depth; k++) pad += "  ";
  var out = pad + prop.name + " [matchName=" + prop.matchName + "]";
  if (prop.numProperties === undefined) return [out];
  var lines = [out];
  for (var j = 1; j <= prop.numProperties; j++) {
    var child = prop.property(j);
    lines = lines.concat(dump(child, depth + 1));
  }
  return lines;
}

var tree = dump(animator, 0).join("\n");

app.endUndoGroup();
// Roll back the probe creation so we don't leave junk behind
app.executeCommand(app.findMenuCommandId("Undo MCP: probe animator"));

return tree;
