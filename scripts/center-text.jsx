app.beginUndoGroup("MCP: center text");
try {
  var c = findComp("MCP Test Comp");
  var lyr = findLayer(c, "Hello from MCP");

  // Sample the source rect at a time AFTER the pop-in animator finishes,
  // so we measure the text at its rest scale (1.6s is the animation end).
  var sampleTime = Math.min(2.0, c.duration - 0.01);
  var rect = lyr.sourceRectAtTime(sampleTime, false);

  var visualCenterX = rect.left + rect.width / 2;
  var visualCenterY = rect.top + rect.height / 2;

  var transform = lyr.property("ADBE Transform Group");
  var anchorProp = transform.property("ADBE Anchor Point");
  var positionProp = transform.property("ADBE Position");

  // Match the dimensionality of the existing values (2D layer = 2 values,
  // 3D layer = 3 values).
  var existingAnchor = anchorProp.value;
  var existingPos = positionProp.value;
  var newAnchor = (existingAnchor.length === 3)
    ? [visualCenterX, visualCenterY, 0]
    : [visualCenterX, visualCenterY];
  var newPos = (existingPos.length === 3)
    ? [c.width / 2, c.height / 2, 0]
    : [c.width / 2, c.height / 2];

  anchorProp.setValue(newAnchor);
  positionProp.setValue(newPos);

  return {
    layer: serializeLayer(lyr),
    sourceRect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
    newAnchor: newAnchor,
    newPosition: newPos,
    compSize: [c.width, c.height]
  };
} finally {
  app.endUndoGroup();
}
