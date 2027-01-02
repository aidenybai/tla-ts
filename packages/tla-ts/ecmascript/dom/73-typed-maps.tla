\* The property maps of CSS Typed OM, and how the values of properties are reified (§5.1).

TypedProperty(units) == LET name == WebStyleName(units) IN IF name \in DOMAIN WebStyles \/ TypedIsVariable(name) THEN name ELSE Absent
\* The properties whose values are lists, one item for each layer, transition or animation.
TypedLists ==
  {N("animation-composition"), N("animation-delay"), N("animation-direction"), N("animation-duration"), N("animation-fill-mode"), N("animation-iteration-count"), N("animation-name"),
   N("animation-play-state"), N("animation-timeline"), N("animation-timing-function"), N("background-attachment"), N("background-blend-mode"), N("background-clip"), N("background-image"),
   N("background-origin"), N("background-size"), N("mask-clip"), N("mask-composite"), N("mask-image"), N("mask-mode"), N("mask-origin"), N("mask-position"), N("mask-repeat"), N("mask-size"),
   N("transition-behavior"), N("transition-delay"), N("transition-duration"), N("transition-timing-function")}
\* The properties that a script appends functions to.
TypedChains == {N("filter"), N("backdrop-filter")}
\* The words that have objects, for the properties whose other words are names in a list.
TypedWords ==
  (N("transition-property") :> {N("none")}) @@ (N("will-change") :> {N("auto")}) @@ (N("font-palette") :> {N("normal"), N("light"), N("dark")}) @@ (N("font-family") :> {})
  @@ (N("counter-increment") :> {N("none")}) @@ (N("counter-reset") :> {N("none")}) @@ (N("counter-set") :> {N("none")})
TypedImages == {N("background-image"), N("border-image-source"), N("list-style-image"), N("mask-image"), N("mask-border-source"), N("shape-outside")}
\* The properties whose computed values have several parts, whatever their texts leave out.
TypedCorners ==
  {N("border-top-left-radius"), N("border-top-right-radius"), N("border-bottom-right-radius"), N("border-bottom-left-radius"), N("border-start-start-radius"), N("border-start-end-radius"),
   N("border-end-start-radius"), N("border-end-end-radius")}
TypedManyParts == TypedCorners \cup {N("border-image-outset"), N("border-image-repeat"), N("border-image-slice"), N("border-image-width"), N("scroll-snap-align"),
                                     N("column-rule-style"), N("column-rule-width"), N("row-rule-style"), N("row-rule-width")}
TypedEnds(name, end) == Len(name) >= Len(end) /\ SubSeq(name, Len(name) - Len(end) + 1, Len(name)) = end
TypedHasColor(name) == name \in {N("color"), N("fill"), N("stroke")} \/ TypedEnds(name, N("-color"))
\* The items of a list-valued property's text.
TypedItems(name, text) ==
  LET ts == CssTokensOf(text)
      items == CssSplit(ts, 1, 1, <<>>)
      Sized(item) == IF Len(item) = 3 /\ CssIsWord(item, 3, N("auto")) /\ ~CssIsWord(item, 1, N("auto")) THEN <<item[1]>> ELSE item
      isSize == name \in {N("background-size"), N("mask-size")}
  IN IF name \in TypedLists /\ ~CssHasSubstitution(ts) THEN [i \in DOMAIN items |-> CssRawText(IF isSize THEN Sized(CssTrim(items[i])) ELSE items[i])] ELSE <<text>>
\* The shorthands of two sides, which one value fills.
TypedPairs ==
  {N("margin-block"), N("margin-inline"), N("padding-block"), N("padding-inline"), N("inset-block"), N("inset-inline"), N("border-inline-color"), N("border-inline-style"),
   N("border-inline-width"), N("border-inline"), N("border-inline-start"), N("border-inline-end"), N("overflow-clip-margin"), N("text-decoration-skip")}
\* Reifies one item, to [s, v]. For a custom property isRaw tells that it has no syntax.
TypedOf(s, name, text, isComputed, isRaw) ==
  LET tokens == CssTrim(CssTokensOf(text))
      ts == CssNoSpace(tokens)
      first == ts[1]
      word == WebLower(first.v)
      Plain == WebAlloc(s, "CSSStyleValue", [property |-> name, value |-> text, text |-> Absent])
      isShort == IF WebIsCustomStyle(name) THEN FALSE ELSE WebStyles[name].longhands # <<>>
      isSingle == Len(ts) = 1
      isNamedColor == TypedHasColor(name) /\ word # N("currentcolor") /\ CssColorAt(ts, 1) # Absent
      isGiven == IF name \in DOMAIN TypedWords THEN word \in TypedWords[name] ELSE ~isNamedColor
      isImage == (first.t = "url" \/ (first.t = "function" /\ word \in {N("url"), N("src"), N("image"), N("image-set"), N("-webkit-image-set"), N("cross-fade"), N("element"), N("paint")}) \/ (first.t = "function" /\ TypedEnds(word, N("gradient"))))
      isTransform == \A i \in DOMAIN ts : ts[i].t = "function" /\ (IF ts[i].t = "function" THEN WebLower(ts[i].v) \in DOMAIN MatrixFunctions ELSE FALSE)
      parts == TypedEach(s, ts, TypedComponent)
      number == TypedOfToken(s, first, N("number"))
  IN CASE isRaw \/ CssHasSubstitution(tokens) -> TypedUnparsed(s, tokens)
       [] isSingle /\ first.t = "ident" /\ (IF first.t = "ident" THEN word \in WebStyleWide ELSE FALSE) -> TypedWord(s, word)
       [] ts = <<>> \/ (isShort /\ name \notin TypedPairs \cup {N("all"), N("white-space")}) -> Plain
       [] isComputed /\ (name \in TypedManyParts \/ (name = N("offset-rotate") /\ first.t = "ident")) -> Plain
       [] isTransform /\ (name = N("transform") \/ WebIsCustomStyle(name)) -> IF \E i \in DOMAIN parts.v : parts.v[i] = Absent THEN Plain ELSE WebAlloc(parts.s, "CSSTransformValue", [items |-> parts.v])
       [] ~isSingle \/ (name \in CssGridLines /\ first.t # "ident") -> Plain
       [] first.t = "ident" -> IF isGiven THEN TypedWord(s, first.v) ELSE Plain
       [] isImage -> IF name \in TypedImages \/ WebIsCustomStyle(name) THEN WebAlloc(s, "CSSImageValue", [property |-> name, value |-> text, text |-> Absent]) ELSE Plain
       [] number.v = Absent -> Plain
       [] OTHER -> number

\* CSSStyleValue.parse and parseAll.
TypedParse(s, a) ==
  LET name == TypedProperty(a[1].value)
      found == TypedStored(name, a[2].value)
      text == IF TypedIsVariable(name) THEN found[1].value ELSE IF Len(found) = 1 THEN found[1].value ELSE WebStyleShort(WebStylePutEach(<<>>, found, FALSE), name)
  IN IF name = Absent THEN ThrowTypeError(s) ELSE IF found = Absent THEN ThrowTypeError(s) ELSE IF a[2].value = <<>> THEN ThrowTypeError(s)
     ELSE Ok(s, [name |-> name, items |-> TypedItems(name, text)])
\* What a property's text parses to, kept as it is where it has substitutions.
TypedStored(name, text) ==
  LET parsed == WebStyleParsed(name, text, FALSE) IN IF parsed = Absent THEN Absent ELSE IF CssHasSubstitution(CssTokensOf(text)) THEN CssKept(parsed, WebStrip(text)) ELSE parsed
\* Keeps the string that a script gave.
TypedGiven(made, text) == Ok(IF "text" \in DOMAIN O(made.s, made.v).slots THEN SetSlots(made.s, made.v, [text |-> text]) ELSE made.s, made.v)
CSSStyleValue_parse(s, this, a) ==
  LET got == TypedParse(s, a) IN IF IsAbrupt(got) THEN got ELSE
  LET items == Val(got).items
      made == TypedOf(s, Val(got).name, items[1], FALSE, WebIsCustomStyle(Val(got).name))
  IN IF Len(items) = 1 THEN TypedGiven(made, WebStrip(a[2].value)) ELSE Ok(made.s, made.v)
CSSStyleValue_parseAll(s, this, a) ==
  LET got == TypedParse(s, a) IN IF IsAbrupt(got) THEN got ELSE
  LET made == TypedEach(s, Val(got).items, LAMBDA t, text : TypedOf(t, Val(got).name, text, FALSE, WebIsCustomStyle(Val(got).name))) IN CreateArrayFromList(made.s, made.v)

\* The maps, which have the slots of the declaration blocks that they show.
ElementCSSInlineStyle_get_attributeStyleMap(s, this) == WebSame(s, this, "styleMap", "StylePropertyMap", [element |-> this])
CSSStyleRule_get_styleMap(s, this) == WebSame(s, this, "styleMap", "StylePropertyMap", [rule |-> this])
Element_computedStyleMap(s, this, a) == WebSame(s, this, "computedMap", "StylePropertyMapReadOnly", [computed |-> [node |-> this, pseudo |-> <<>>]])
\* The text of a target's computed value of a property, or Absent.
TypedComputed(s, cx, target, name) ==
  LET registered == CssRegistration(cx, name)
      isRaw == WebIsCustomStyle(name) /\ (IF registered = Absent THEN TRUE ELSE registered.node = Empty)
      value == IF WebIsCustomStyle(name) THEN CssCustomText(s, cx, target, name)
               ELSE IF WebHasLonghands(name) THEN WebStyleShort(CssBlockOfAll(name, LAMBDA longhand : CssComputed(s, cx, target, longhand)), name) ELSE LET text == CssComputed(s, cx, target, name) IN IF name = N("letter-spacing") /\ text = N("0px") THEN N("normal") ELSE text
  IN [s |-> s, v |-> value, isRaw |-> isRaw]
\* The text that a map has for a property, or Absent. A paint callback's map has its values in the slot styles.
TypedHeld(s, this, name) ==
  LET target == O(s, this).slots.computed
      ready == CssReady(s, target.node)
      block == WebStyleOf(s, this)
      one == WebStyleFind(block, name)
      text == IF WebHasLonghands(name) THEN WebStyleShort(block, name) ELSE IF one.typed # Absent THEN one.typed ELSE one.value
      Held(value, isBare) == [s |-> s, v |-> value, isRaw |-> isBare]
      given == SelectSeq(block, LAMBDA entry : entry.name = name)
  IN IF "styles" \in DOMAIN O(s, this).slots THEN IF given = <<>> THEN Held(Absent, FALSE) ELSE Held(given[1].value, given[1].isRaw)
     ELSE IF ~WebIsComputed(s, this) THEN IF ~WebHasLonghands(name) /\ one = Absent THEN Held(Absent, FALSE) ELSE IF text = <<>> /\ ~WebIsCustomStyle(name) THEN TypedPending(s, one, name) ELSE Held(text, WebIsCustomStyle(name))
     ELSE IF ~CssHasStyle(s, target) THEN Held(Absent, FALSE) ELSE TypedComputed(ready.s, CssRecalled(ready.s, ready.cx), target, name)
\* A longhand that waits for the substitutions of its shorthand has only an empty value.
TypedPending(s, one, name) == [s |-> s, v |-> IF WebHasLonghands(name) THEN Absent ELSE <<>>, isRaw |-> TRUE]
TypedGet(s, this, name) ==
  LET held == TypedHeld(s, this, name)
      isComputed == WebIsComputed(s, this)
  IN IF held.v = Absent THEN [s |-> held.s, v |-> <<>>] ELSE TypedEach(held.s, TypedItems(name, held.v), LAMBDA t, text : TypedOf(t, name, text, isComputed, held.isRaw))
StylePropertyMapReadOnly_get(s, this, a) ==
  LET name == TypedProperty(a[1].value)
      got == TypedGet(s, this, name)
  IN IF name = Absent THEN ThrowTypeError(s) ELSE Ok(got.s, IF got.v = <<>> THEN Undefined ELSE got.v[1])
StylePropertyMapReadOnly_getAll(s, this, a) ==
  LET name == TypedProperty(a[1].value)
      got == TypedGet(s, this, name)
  IN IF name = Absent THEN ThrowTypeError(s) ELSE CreateArrayFromList(got.s, got.v)
StylePropertyMapReadOnly_has(s, this, a) ==
  LET name == TypedProperty(a[1].value)
      held == TypedHeld(s, this, name)
  IN IF name = Absent THEN ThrowTypeError(s) ELSE Ok(held.s, Bool(held.v # Absent))
TypedNames(s, this) == IF WebIsComputed(s, this) THEN CssComputedList(s, this) ELSE LET block == WebStyleOf(s, this) IN [i \in DOMAIN block |-> block[i].name]
StylePropertyMapReadOnly_get_size(s, this) == Ok(s, IntV(Len(TypedNames(s, this))))
\* The pairs of a map, whose values are made when they're read.
StylePropertyMapReadOnly_pairs(s, this) == LET names == TypedNames(s, this) IN [i \in DOMAIN names |-> <<Str(names[i]), [map |-> this, name |-> names[i]]>>]
\* One pair or Absent, without the custom properties of a computed style where it isn't one of theirs.
TypedPairAt(s, this, index) ==
  LET isEarly == WebIsComputed(s, this) /\ index <= Len(CssComputedNames)
      names == TypedNames(s, this)
      name == IF isEarly THEN CssComputedNames[index] ELSE names[index]
      hasIt == IF isEarly THEN CssHasStyle(s, CssStyledOf(s, this)) ELSE index <= Len(names)
  IN IF hasIt THEN <<Str(name), [map |-> this, name |-> name]>> ELSE Absent
\* A pair with its value, as [s, v].
WebPairMade(s, pair) ==
  LET isLazy == "map" \in DOMAIN pair[2]
      got == TypedGet(s, pair[2].map, pair[2].name)
      list == CreateArrayFromList(got.s, got.v)
  IN IF isLazy THEN [s |-> list.s, v |-> <<pair[1], Val(list)>>] ELSE [s |-> s, v |-> pair]

\* The text that a script's value sets a property to (§3, create an internal representation), or Absent.
TypedInput(s, name, v, isOnly) ==
  LET slots == O(s, v).slots
      isString == v.type = "string"
      text == TypedText(s, v)
      IsFit(units) == TypedStored(name, units) # Absent
      \* A zero without a unit isn't a length here.
      isZero == slots.iface = "CSSUnitValue" /\ (IF slots.iface = "CSSUnitValue" THEN slots.unit = N("number") /\ NumIsZero(slots.value) ELSE FALSE)
      called == N("calc(") \o text \o <<41>>
      word == CssIdentText(slots.value)
  IN CASE isString -> IF IsFit(v.value) /\ (isOnly \/ ~CssHasSubstitution(CssTokensOf(v.value))) THEN v.value ELSE Absent
       [] slots.iface = "CSSUnparsedValue" -> IF isOnly THEN text ELSE Absent
       [] slots.iface = "CSSStyleValue" -> IF slots.property = name THEN slots.value ELSE Absent
       [] slots.iface = "CSSKeywordValue" -> IF IsFit(word) THEN word ELSE Absent
       [] slots.iface = "CSSUnitValue" -> IF isZero /\ ~IsFit(called) THEN Absent ELSE IF IsFit(TypedUnitText(slots)) THEN TypedUnitText(slots) ELSE IF IsFit(called) THEN called ELSE Absent
       [] TypedIsNumeric(s, v) -> LET whole == TypedMathText(s, v, FALSE, FALSE) IN IF IsFit(whole) THEN whole ELSE Absent
       [] OTHER -> IF IsFit(text) THEN text ELSE Absent
\* Writes a property's text at the end of the block.
TypedWrite(s, this, name, text) ==
  LET found == TypedStored(name, text)
      names == {name} \cup Range(CssFacts(name).longhands)
      kept == SelectSeq(WebStyleOf(s, this), LAMBDA one : one.name \notin names)
  IN IF found = Absent THEN ThrowTypeError(s) ELSE WebStyleUpdate(s, this, WebStylePutEach(kept, found, FALSE))
StylePropertyMap_set(s, this, a) ==
  LET name == TypedProperty(a[1].value)
      texts == [i \in DOMAIN a[2] |-> TypedInput(s, name, a[2][i], Len(a[2]) = 1)] \o <<>>
  IN IF name = Absent \/ (Len(a[2]) > 1 /\ name \notin TypedLists) THEN ThrowTypeError(s) ELSE IF \E i \in DOMAIN texts : texts[i] = Absent THEN ThrowTypeError(s)
     ELSE IF texts = <<>> THEN StylePropertyMap_delete(s, this, a) ELSE TypedWrite(s, this, name, SvgJoin(texts, N(", ")))
StylePropertyMap_append(s, this, a) ==
  LET name == TypedProperty(a[1].value)
      texts == [i \in DOMAIN a[2] |-> TypedInput(s, name, a[2][i], FALSE)] \o <<>>
      one == WebStyleFind(WebStyleOf(s, this), name)
      isOpen == IF one = Absent THEN TRUE ELSE one.value # <<>> /\ ~CssHasSubstitution(CssTokensOf(one.value))
      before == IF one = Absent THEN <<>> ELSE <<one.value>>
  IN IF name \notin TypedLists \cup TypedChains THEN ThrowTypeError(s) ELSE IF texts = <<>> THEN Ok(s, Undefined)
     ELSE IF ~isOpen \/ \E i \in DOMAIN texts : texts[i] = Absent THEN ThrowTypeError(s)
     ELSE IF \E i \in DOMAIN texts : WebLower(WebStrip(texts[i])) \in WebStyleWide THEN ThrowTypeError(s)
     ELSE TypedWrite(s, this, name, SvgJoin(before \o texts, IF name \in TypedLists THEN N(", ") ELSE <<32>>))
StylePropertyMap_delete(s, this, a) ==
  LET name == TypedProperty(a[1].value)
      names == {name} \cup Range(CssFacts(name).longhands)
      block == WebStyleOf(s, this)
      kept == SelectSeq(block, LAMBDA one : one.name \notin names)
  IN IF name = Absent THEN ThrowTypeError(s) ELSE IF Len(kept) = Len(block) THEN Ok(s, Undefined) ELSE WebStyleUpdate(s, this, kept)
StylePropertyMap_clear(s, this, a) == IF WebStyleOf(s, this) = <<>> THEN Ok(s, Undefined) ELSE WebStyleUpdate(s, this, <<>>)
