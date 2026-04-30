app.beginUndoGroup("MCP: animate text");
try {
  var c = findComp("MCP Test Comp");
  var lyr = findLayer(c, "Hello from MCP");
  var textProp = lyr.property("ADBE Text Properties");
  var animators = textProp.property("ADBE Text Animators");

  // Idempotent — remove any prior MCP-added animator (slide-up, pop-in, etc.)
  var mcpNames = { "MCP Slide Up": 1, "MCP Pop In": 1 };
  for (var i = animators.numProperties; i >= 1; i--) {
    var existing = animators.property(i);
    if (mcpNames[existing.name]) existing.remove();
  }

  var animator = animators.addProperty("ADBE Text Animator");
  animator.name = "MCP Pop In";

  function addOrGet(group, matchName) {
    try { return group.addProperty(matchName); }
    catch (e) { return group.property(matchName); }
  }

  var animProps = animator.property("ADBE Text Animator Properties");
  // Pop-in: each character scales from 0 → 100%
  addOrGet(animProps, "ADBE Text Scale 3D").setValue([0, 0, 100]);
  // Stay invisible until the scale starts to come up — masks the 0% scale frame
  addOrGet(animProps, "ADBE Text Opacity").setValue(0);

  var selectors = animator.property("ADBE Text Selectors");
  var selector = selectors.addProperty("ADBE Text Selector");

  // Offset sweep — find Offset (match name varies between AE versions)
  var offsetProp = null;
  var candidates = ["ADBE Text Percent Offset", "ADBE Text Range Offset"];
  for (var k = 0; k < candidates.length; k++) {
    try { offsetProp = selector.property(candidates[k]); if (offsetProp) break; }
    catch (e) {}
  }
  if (!offsetProp) throw new Error("Could not find Range Selector Offset property");

  offsetProp.setValueAtTime(0, -100);
  offsetProp.setValueAtTime(1.6, 100);

  // Ease so the pop has snap on the way in and a softer landing
  var easeIn  = new KeyframeEase(0, 20);
  var easeOut = new KeyframeEase(0, 80);
  offsetProp.setTemporalEaseAtKey(1, [easeIn], [easeIn]);
  offsetProp.setTemporalEaseAtKey(2, [easeOut], [easeOut]);

  // Park playhead mid-animation
  c.time = 0.7;

  return {
    layer: serializeLayer(lyr),
    animator: animator.name,
    offsetMatchName: offsetProp.matchName,
    duration: 1.6
  };
} finally {
  app.endUndoGroup();
}
