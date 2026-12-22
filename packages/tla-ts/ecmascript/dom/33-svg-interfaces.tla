\* The element interface of an element in the SVG namespace (SVG §4.2), by its local name.
WebSvgInterfaceList ==
  <<
    <<N("a"), "SVGAElement">>, <<N("animate"), "SVGAnimateElement">>, <<N("animateMotion"), "SVGAnimateMotionElement">>,
    <<N("animateTransform"), "SVGAnimateTransformElement">>, <<N("circle"), "SVGCircleElement">>, <<N("clipPath"), "SVGClipPathElement">>,
    <<N("defs"), "SVGDefsElement">>, <<N("desc"), "SVGDescElement">>, <<N("ellipse"), "SVGEllipseElement">>,
    <<N("feBlend"), "SVGFEBlendElement">>, <<N("feColorMatrix"), "SVGFEColorMatrixElement">>,
    <<N("feComponentTransfer"), "SVGFEComponentTransferElement">>, <<N("feComposite"), "SVGFECompositeElement">>,
    <<N("feConvolveMatrix"), "SVGFEConvolveMatrixElement">>, <<N("feDiffuseLighting"), "SVGFEDiffuseLightingElement">>,
    <<N("feDisplacementMap"), "SVGFEDisplacementMapElement">>, <<N("feDistantLight"), "SVGFEDistantLightElement">>,
    <<N("feDropShadow"), "SVGFEDropShadowElement">>, <<N("feFlood"), "SVGFEFloodElement">>, <<N("feFuncA"), "SVGFEFuncAElement">>,
    <<N("feFuncB"), "SVGFEFuncBElement">>, <<N("feFuncG"), "SVGFEFuncGElement">>, <<N("feFuncR"), "SVGFEFuncRElement">>,
    <<N("feGaussianBlur"), "SVGFEGaussianBlurElement">>, <<N("feImage"), "SVGFEImageElement">>, <<N("feMerge"), "SVGFEMergeElement">>,
    <<N("feMergeNode"), "SVGFEMergeNodeElement">>, <<N("feMorphology"), "SVGFEMorphologyElement">>, <<N("feOffset"), "SVGFEOffsetElement">>,
    <<N("fePointLight"), "SVGFEPointLightElement">>, <<N("feSpecularLighting"), "SVGFESpecularLightingElement">>,
    <<N("feSpotLight"), "SVGFESpotLightElement">>, <<N("feTile"), "SVGFETileElement">>, <<N("feTurbulence"), "SVGFETurbulenceElement">>,
    <<N("filter"), "SVGFilterElement">>, <<N("foreignObject"), "SVGForeignObjectElement">>, <<N("g"), "SVGGElement">>,
    <<N("image"), "SVGImageElement">>, <<N("line"), "SVGLineElement">>, <<N("linearGradient"), "SVGLinearGradientElement">>,
    <<N("marker"), "SVGMarkerElement">>, <<N("mask"), "SVGMaskElement">>, <<N("metadata"), "SVGMetadataElement">>,
    <<N("mpath"), "SVGMPathElement">>, <<N("path"), "SVGPathElement">>, <<N("pattern"), "SVGPatternElement">>,
    <<N("polygon"), "SVGPolygonElement">>, <<N("polyline"), "SVGPolylineElement">>, <<N("radialGradient"), "SVGRadialGradientElement">>,
    <<N("rect"), "SVGRectElement">>, <<N("script"), "SVGScriptElement">>, <<N("set"), "SVGSetElement">>, <<N("stop"), "SVGStopElement">>,
    <<N("style"), "SVGStyleElement">>, <<N("svg"), "SVGSVGElement">>, <<N("switch"), "SVGSwitchElement">>, <<N("symbol"), "SVGSymbolElement">>,
    <<N("text"), "SVGTextElement">>, <<N("textPath"), "SVGTextPathElement">>, <<N("title"), "SVGTitleElement">>,
    <<N("tspan"), "SVGTSpanElement">>, <<N("use"), "SVGUseElement">>, <<N("view"), "SVGViewElement">>
  >>
WebSvgInterfaces == HtmlTable(WebSvgInterfaceList, 1, Len(WebSvgInterfaceList))
WebSvgInterface(local) == IF local \in DOMAIN WebSvgInterfaces THEN WebSvgInterfaces[local] ELSE "SVGElement"
