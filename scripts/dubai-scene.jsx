app.beginUndoGroup("MCP: Dubai Police scene");
try {
  var W = 1920, H = 1080, FR = 30, DUR = 5;
  var project = app.project;

  function dropExisting(name, ctor) {
    for (var i = project.numItems; i >= 1; i--) {
      var it = project.item(i);
      if (it instanceof ctor && it.name === name) it.remove();
    }
  }

  // -------- 1) Import horseman.png --------
  var imagePath = "/Users/ramesh/Documents/Sandbox/aftereffectMCP/Assets/horseman.png";
  dropExisting("horseman.png", FootageItem);
  var imageFile = new File(imagePath);
  if (!imageFile.exists) throw new Error("Image not found: " + imagePath);
  var importOpts = new ImportOptions(imageFile);
  importOpts.importAs = ImportAsType.FOOTAGE;
  var imageItem = project.importFile(importOpts);

  // -------- 2) Image precomp (native image size, black bg) --------
  dropExisting("Image Precomp", CompItem);
  var imageComp = project.items.addComp(
    "Image Precomp", imageItem.width, imageItem.height, 1, DUR, FR
  );
  imageComp.bgColor = [0, 0, 0];
  imageComp.layers.add(imageItem);

  // -------- 3) Text precomp (orange "Welcome to Dubai Police") --------
  dropExisting("Text Precomp", CompItem);
  var textComp = project.items.addComp("Text Precomp", W, 240, 1, DUR, FR);
  textComp.bgColor = [0, 0, 0];

  var titleLayer = textComp.layers.addText("Welcome to Dubai Police");
  var titleDocProp = titleLayer.property("ADBE Text Properties").property("ADBE Text Document");
  var titleDoc = titleDocProp.value;
  titleDoc.text = "Welcome to Dubai Police";
  titleDoc.fontSize = 110;
  titleDoc.font = "HelveticaNeue-Bold";
  titleDoc.applyFill = true;
  titleDoc.fillColor = [1.0, 0.42, 0.10];   // warm orange — pulls from the copper highlights in the image
  titleDoc.justification = ParagraphJustification.CENTER_JUSTIFY;
  titleDocProp.setValue(titleDoc);

  // Center the title inside the text precomp by moving its anchor to the visual center
  var rect = titleLayer.sourceRectAtTime(0, false);
  titleLayer.property("ADBE Transform Group").property("ADBE Anchor Point")
    .setValue([rect.left + rect.width / 2, rect.top + rect.height / 2]);
  titleLayer.property("ADBE Transform Group").property("ADBE Position")
    .setValue([textComp.width / 2, textComp.height / 2]);

  // -------- 4) Main comp (black bg, both precomps animating) --------
  dropExisting("Dubai Police Main", CompItem);
  var mainComp = project.items.addComp("Dubai Police Main", W, H, 1, DUR, FR);
  mainComp.bgColor = [0, 0, 0];

  // Add text first so image sits on top in the layer stack
  var textLayerInMain = mainComp.layers.add(textComp);
  var imageLayerInMain = mainComp.layers.add(imageComp);

  // Scale image down if it's larger than ~60% of main comp height
  var imgScale = 100;
  if (imageItem.height > H * 0.6) {
    imgScale = (H * 0.6) / imageItem.height * 100;
    imageLayerInMain.property("ADBE Transform Group").property("ADBE Scale")
      .setValue([imgScale, imgScale, 100]);
  }
  var scaledImageHeight = imageItem.height * (imgScale / 100);

  // Layout: image in upper portion, text below
  var imgRest = [W / 2, H * 0.40];
  var txtRest = [W / 2, H * 0.80];

  // Image slides UP from below the comp -> rest
  var imgPos = imageLayerInMain.property("ADBE Transform Group").property("ADBE Position");
  imgPos.setValueAtTime(0,   [imgRest[0], H + scaledImageHeight / 2 + 50]);
  imgPos.setValueAtTime(1.4, imgRest);

  // Text slides DOWN from above the comp -> rest
  var txtPos = textLayerInMain.property("ADBE Transform Group").property("ADBE Position");
  txtPos.setValueAtTime(0,   [txtRest[0], -textComp.height / 2 - 50]);
  txtPos.setValueAtTime(1.4, txtRest);

  // Smooth ease-out on the landing
  var easeOut = new KeyframeEase(0, 75);
  imgPos.setTemporalEaseAtKey(2, [easeOut], [easeOut]);
  txtPos.setTemporalEaseAtKey(2, [easeOut], [easeOut]);

  // Park playhead mid-animation and open the comp in the viewer
  mainComp.time = 0.85;
  mainComp.openInViewer();

  return {
    main: { name: mainComp.name, size: [mainComp.width, mainComp.height], bgColor: mainComp.bgColor },
    imagePrecomp: { name: imageComp.name, size: [imageComp.width, imageComp.height] },
    textPrecomp: { name: textComp.name, size: [textComp.width, textComp.height] },
    imageNativeSize: [imageItem.width, imageItem.height],
    imageScalePercent: imgScale,
    restPositions: { image: imgRest, text: txtRest }
  };
} finally {
  app.endUndoGroup();
}
