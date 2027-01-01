\* Images that the content property puts in place of an element, or among the text that a pseudo-element makes (CSS Content 3 §2).
\* The image that a token names, as [k "image", url, density], or [k "paint", paint] for one that is drawn from its text, or Absent.
StandImage(token) ==
  LET url == CssUrlPart(token)
      word == WebLower(token.v)
      best == DrawnChosen(token)
      image == StandImage(best.token)
      tints == CssNoSpace(token.args)
      isTint == Len(tints) = 1 /\ tints[1].t \in {"ident", "hash", "function"} /\ CssUrlPart(tints[1]) = Absent
  IN IF token.t \notin {"url", "function"} THEN Absent ELSE IF url # Absent THEN [k |-> "image", url |-> url.v, density |-> OneNum]
     ELSE CASE word \in {N("image-set"), N("-webkit-image-set")} -> IF best = Absent THEN Absent ELSE IF image = Absent THEN Absent ELSE IF image.k = "image" THEN [image EXCEPT !.density = best.density] ELSE image
            [] word = N("image") -> IF isTint THEN [k |-> "paint", paint |-> N("linear-gradient(") \o CssRawText(token.args) \o <<41>>] ELSE Absent
            [] FetchFind(word, N("gradient"), 1) # 0 -> [k |-> "paint", paint |-> CssRawText(<<token>>)] [] OTHER -> Absent
StandHasImage(text) == ~WebHasNone(text, {40})
\* What stands for a node's own content, or Absent. A file's image is only a part of the content of a pseudo-element, since pages rely on
\* that (https://github.com/w3c/csswg-drafts/issues/2889).
StandOf(node, v) ==
  LET tokens == CssNoSpace(CssTokensOf(v[N("content")]))
      slash == WebFirstOf([i \in DOMAIN tokens |-> CssIsChar(tokens, i, 47)] \o <<>>, {TRUE}, 1)
      shown == IF slash = 0 THEN tokens ELSE SubSeq(tokens, 1, slash - 1)
      image == StandImage(shown[1])
  IN IF ~StandHasImage(v[N("content")]) THEN Absent ELSE IF Len(shown) # 1 \/ image = Absent THEN Absent ELSE IF node.type = "pseudo" /\ image.k = "image" THEN Absent ELSE image
StandMark(target) == [target EXCEPT !.pseudo = @ \o N("::-image")]
\* The natural size of an image, as that of an img element. One that isn't there has none. The image of a marker that lacks
\* a size gets it from a square as wide as the font (CSS Lists 3 §3.3).
StandSize(g, node, image) ==
  LET data == ImageFacing(g, LayoutTarget(node), StandRequest(g, image).data)
      wide == WebFieldOr(image, "side", NumFromInt(300))
      tall == WebFieldOr(image, "side", NumFromInt(150))
  IN IF image.k = "morph" THEN [isScaled |-> image.ratio # Absent, isSized |-> TRUE, isFilling |-> FALSE, ratio |-> image.ratio, width |-> image.w, height |-> image.h] ELSE IF image.k = "paint" THEN [isScaled |-> FALSE, isSized |-> FALSE, isFilling |-> FALSE, ratio |-> Absent, width |-> wide, height |-> tall] 
     ELSE IF data = Absent THEN Absent ELSE (IF "side" \in DOMAIN image THEN [isFilling |-> FALSE] ELSE <<>>) @@ ImageSizeOver(data, StandRequest(g, image).density, wide, tall)
\* The box of an image among other content.
StandBoxes(g, node, image) ==
  LET mark == StandMark(LayoutTarget(node))
      v == LayoutValues(g, LayoutPseudo(mark.node, mark.pseudo))
      box == [k |-> "atom", node |-> LayoutPseudo(mark.node, mark.pseudo), v |-> [v EXCEPT ![N("writing-mode")] = N("horizontal-tb")], kids |-> <<>>, flow |-> "flow", display |-> N("embedded"), stands |-> image]
  IN IF StandSize(g, box.node, image) = Absent THEN <<>> ELSE <<ModeSeen(box, ModeWay(N("horizontal-tb"), v[N("writing-mode")]))>>
\* The image as an img element would have it, whose data is Absent where it isn't there. A vector image has no resolution.
StandRequest(g, image) ==
  LET answer == TallyPicture(g, image.url)
      data == IF answer = Absent \/ NumIsZero(image.density) THEN Absent ELSE ImageData(g.s, answer, image.url)
  IN [url |-> WebWriteUrl(WebParseUrl(image.url, WebBaseUrl(g.s, g.cx.doc)).url), density |-> IF data = Absent THEN image.density ELSE IF data.isVector THEN OneNum ELSE image.density, state |-> "available", data |-> IF data = Absent THEN Absent ELSE [isShared |-> answer.kind # "opaque"] @@ data]
