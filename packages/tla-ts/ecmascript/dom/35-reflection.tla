\* Attributes that reflect a content attribute (HTML §2.6.1). A reflection r has name, the content
\* attribute's, attribute, the interface and the IDL attribute, mode, the extended attribute that
\* makes it reflect, t, its type, default, a value or Absent, and range, its two limits or <<>>.
WebSetText(s, element, local, units) == Ok(WebPutAttr(s, element, Null, Null, local, units), Undefined)
WebDropAttr(s, element, local) ==
  LET i == WebAttrAt(s, element, Null, local) IN Ok(IF i = 0 THEN s ELSE WebRemoveAttr(s, element, i), Undefined)
WebReflectGet(s, this, r) == IF WebIs(s, this, "ElementInternals") THEN WebInternalsGet(s, this, r) ELSE WebReflectAttr(s, this, r)
WebReflectAttr(s, this, r) ==
  LET text == WebAttrOrAbsent(s, this, r.name)
      units == IF text = Absent THEN <<>> ELSE text
      default == IF r.default # Absent THEN r.default ELSE IF r.mode = "ReflectNonNegative" THEN IntV(-1) ELSE IntV(IF r.mode \in {"ReflectPositive", "ReflectPositiveWithFallback"} THEN 1 ELSE 0)
  IN CASE r.mode = "ReflectURL" -> Ok(s, Str(WebReflectedUrl(s, this, units, text = Absent)))
       [] r.t.k = "boolean" -> Ok(s, Bool(text # Absent))
       [] r.t.k = "DOMString" -> Ok(s, Str(units))
       [] r.t.k = "USVString" -> Ok(s, Str(WebScalars(units)))
       [] r.t.k = "nullable" /\ r.t.t.k = "DOMString" -> Ok(s, IF text = Absent THEN Null ELSE Str(text))
       [] r.t.k = "nullable" /\ r.t.t.k = "interface" ->
            LET linked == WebLinked(s, this, r, r.t.t.name) IN Ok(s, IF linked = Absent \/ linked = <<>> THEN Null ELSE linked[1])
       [] r.t.k = "nullable" /\ r.t.t.k = "FrozenArray" -> WebLinkedArray(s, this, r)
       [] r.t.k = "integer" -> Ok(s, IF text = Absent THEN default ELSE WebReflectedInteger(WebParseInteger(text), r, default))
       [] r.t.k = "float" ->
            LET n == IF text = Absent THEN Absent ELSE WebParseFloat(text) IN
            Ok(s, IF n = Absent \/ (r.mode = "ReflectPositive" /\ ~NumLess(PosZero, n)) THEN IF r.default # Absent THEN r.default ELSE IntV(0) ELSE Num(n))
       [] r.t.k = "interface" /\ r.t.name = "DOMTokenList" ->
            WebSame(s, this, "tokens " \o r.attribute[2], "DOMTokenList", [element |-> this, local |-> r.name])
       [] OTHER -> WebStop(r.attribute)
WebReflectSet(s, this, r, v) == IF WebIs(s, this, "ElementInternals") THEN WebInternalsSet(s, this, r, v) ELSE WebReflectAttrSet(s, this, r, v)
WebReflectAttrSet(s, this, r, v) ==
  LET isPositive == r.mode \in {"ReflectPositive", "ReflectPositiveWithFallback"}
      isInRange == v.value.k = "int" /\ v.value.i >= (IF isPositive THEN 1 ELSE 0)
      number == IF isInRange THEN v ELSE IF r.default # Absent THEN r.default ELSE IntV(IF isPositive THEN 1 ELSE 0)
  IN CASE r.t.k = "boolean" -> IF v = True THEN WebSetText(s, this, r.name, <<>>) ELSE WebDropAttr(s, this, r.name)
       [] r.t.k \in {"DOMString", "USVString"} -> WebSetText(s, this, r.name, v.value)
       [] r.t.k = "nullable" /\ r.t.t.k = "FrozenArray" -> IF v = Absent THEN WebDropAttr(s, this, r.name) ELSE WebSetLinked(s, this, r.name, v)
       [] r.t.k = "nullable" /\ v = Null -> WebDropAttr(s, this, r.name)
       [] r.t.k = "nullable" /\ r.t.t.k = "DOMString" -> WebSetText(s, this, r.name, v.value)
       [] r.t.k = "nullable" /\ r.t.t.k = "interface" -> WebSetLinked(s, this, r.name, <<v>>)
       [] r.t.k = "integer" /\ r.t.signed ->
            IF r.mode = "ReflectNonNegative" /\ NumLess(v.value, PosZero) THEN WebThrow(s, "IndexSizeError")
            ELSE WebSetText(s, this, r.name, NumToString(v.value))
       [] r.t.k = "integer" ->
            IF r.mode = "ReflectPositive" /\ v = IntV(0) THEN WebThrow(s, "IndexSizeError") ELSE WebSetText(s, this, r.name, NumToString(number.value))
       [] r.t.k = "float" ->
            IF r.mode = "ReflectPositive" /\ ~NumLess(PosZero, v.value) THEN Ok(s, Undefined) ELSE WebSetText(s, this, r.name, NumToString(v.value))
       [] OTHER -> WebStop(r.attribute)
WebReflectedUrl(s, element, units, isAbsent) ==
  LET parsed == WebEncodingParse(s, O(s, element).slots.doc, units)
  IN IF isAbsent THEN <<>> ELSE IF parsed.ok THEN WebWriteUrl(parsed.url) ELSE WebScalars(units)

\* The rules for parsing integers and floating-point numbers (§2.3.4), whose result is a number, or
\* Absent for an error.
WebNumberStart(units, i) == IF i <= Len(units) /\ units[i] \in WebAsciiSpace THEN WebNumberStart(units, i + 1) ELSE i
WebAsciiSpace == {9, 10, 12, 13, 32}
WebParseInteger(units) ==
  LET start == WebNumberStart(units, 1)
      isSigned == start <= Len(units) /\ units[start] \in {43, 45}
      first == IF isSigned THEN start + 1 ELSE start
      end == WebDigitsEnd(units, first)
      value == StrToNum(SubSeq(units, first, end - 1))
  IN IF end = first THEN Absent ELSE IF ~isSigned \/ units[start] = 43 \/ value = PosZero THEN value ELSE NumNeg(value)
WebParseFloat(units) ==
  LET start == WebNumberStart(units, 1)
      isSigned == start <= Len(units) /\ units[start] \in {43, 45}
      first == IF isSigned THEN start + 1 ELSE start
      whole == WebDigitsEnd(units, first)
      fraction == IF whole <= Len(units) /\ units[whole] = 46 THEN WebDigitsEnd(units, whole + 1) ELSE whole
      hasDigits == whole > first \/ fraction > whole + 1
      exponent == IF fraction <= Len(units) /\ units[fraction] \in {69, 101} THEN fraction + 1 ELSE 0
      digits == IF exponent # 0 /\ exponent <= Len(units) /\ units[exponent] \in {43, 45} THEN exponent + 1 ELSE exponent
      end == IF exponent = 0 THEN fraction ELSE LET last == WebDigitsEnd(units, digits) IN IF last = digits THEN fraction ELSE last
      value == StrToNum(SubSeq(units, first, end - 1))
  IN IF ~hasDigits \/ ~NumIsFinite(value) THEN Absent ELSE IF isSigned /\ units[start] = 45 THEN NumNeg(value) ELSE value
WebReflectedInteger(n, r, default) ==
  LET low == IF r.range # <<>> THEN r.range[1] ELSE IF r.mode \in {"ReflectPositive", "ReflectPositiveWithFallback"} THEN 1 ELSE 0
      isLimited == ~r.t.signed \/ r.mode = "ReflectNonNegative"
  IN IF n = Absent \/ (isLimited /\ NumLess(n, PosZero)) THEN default
     ELSE IF r.range # <<>> /\ NumLess(NumFromInt(r.range[2]), n) THEN IntV(r.range[2])
     ELSE IF n.k # "int" THEN default
     ELSE IF isLimited /\ n.i < low THEN IF r.range = <<>> THEN default ELSE IntV(low)
     ELSE Num(n)

\* Elements that an attribute refers to, by the IDs in it or as a script set them. An element's
\* linked slot holds the latter as [name, elements], and its linkedArrays the arrays made of either.
WebElementsSet(s, element, key, name) ==
  LET slots == O(s, element).slots IN IF key \notin DOMAIN slots THEN <<>> ELSE SelectSeq(slots[key], LAMBDA entry : entry.name = name)
WebElementsPut(s, element, key, entry) ==
  LET slots == O(s, element).slots
      others == IF key \notin DOMAIN slots THEN <<>> ELSE SelectSeq(slots[key], LAMBDA other : other.name # entry.name)
  IN SetSlots(s, element, key :> Append(others, entry))
WebSetLinked(s, this, name, elements) ==
  Ok(WebElementsPut(WebSetText(s, this, name, <<>>).s, this, "linked", [name |-> name, elements |-> elements]), Undefined)
WebUnlink(s, element, name) ==
  IF "linked" \notin DOMAIN O(s, element).slots THEN s
  ELSE SetSlots(s, element, [linked |-> SelectSeq(O(s, element).slots.linked, LAMBDA entry : entry.name # name)])
WebIsInScope(s, element, linked) ==
  LET root == WebRoot(s, linked) IN root # linked /\ WebIsIncludingAncestor(s, root, WebIncludingParent(s, element))
\* The elements that an attribute refers to, or Absent where it is absent and none were set.
WebLinked(s, this, r, name) ==
  LET set == WebElementsSet(s, this, "linked", r.name)
      text == WebAttrOrAbsent(s, this, r.name)
      ids == IF r.t.t.k = "interface" THEN <<text>> ELSE WebSplit(text, 1, 1, <<>>)
      inTree == WebInclusiveDescendants(s, WebRoot(s, this))
      Found(id) == LET found == SelectSeq(inTree, LAMBDA node : WebIs(s, node, name) /\ id # <<>> /\ WebAttrOf(s, node, N("id")) = id)
                   IN IF found = <<>> THEN <<>> ELSE <<found[1]>>
  IN IF set # <<>> THEN SelectSeq(set[1].elements, LAMBDA linked : WebIsInScope(s, this, linked))
     ELSE IF text = Absent THEN Absent ELSE ConcatMap(ids, Found)
WebLinkedArray(s, this, r) ==
  LET elements == WebLinked(s, this, r, r.t.t.t.name)
      cached == WebElementsSet(s, this, "linkedArrays", r.name)
      array == CreateArrayFromList(s, elements)
      frozen == SetIntegrityLevel(array.s, Val(array), "frozen")
  IN IF elements = Absent THEN Ok(s, Null)
     ELSE IF cached # <<>> /\ cached[1].elements = elements THEN Ok(s, cached[1].array)
     ELSE Ok(WebElementsPut(frozen.s, this, "linkedArrays", [name |-> r.name, elements |-> elements, array |-> Val(array)]), Val(array))

\* Enumerated attributes (§2.3.3) that are limited to only known values. Each of known's states is
\* the keyword that it reads as.
WebKnown(s, this, local, known) ==
  LET text == WebAttrOrAbsent(s, this, local)
      word == WebLower(text)
  IN Ok(s, IF text = Absent THEN known.missing
           ELSE IF word \in known.words THEN Str(word)
           ELSE IF text = <<>> THEN known.empty ELSE known.invalid)
WebWordsOr(words, default) == [words |-> words, missing |-> default, invalid |-> default, empty |-> default]
WebDirections == WebWordsOr({N("ltr"), N("rtl"), N("auto")}, EmptyStr)
WebReferrerPolicies ==
  WebWordsOr({N("no-referrer"), N("no-referrer-when-downgrade"), N("same-origin"), N("origin"), N("strict-origin"), N("origin-when-cross-origin"),
              N("strict-origin-when-cross-origin"), N("unsafe-url")}, EmptyStr)
WebCrossOrigins ==
  [words |-> {N("anonymous"), N("use-credentials")}, missing |-> Null, invalid |-> SV("anonymous"), empty |-> SV("anonymous")]
WebFetchPriorities == WebWordsOr({N("high"), N("low"), N("auto")}, SV("auto"))
WebLoadings == WebWordsOr({N("lazy"), N("eager")}, SV("eager"))
WebEncodings == {N("application/x-www-form-urlencoded"), N("multipart/form-data"), N("text/plain")}
WebDestinations ==
  WebWordsOr({N("fetch"), N("font"), N("image"), N("script"), N("style"), N("track"), N("json"), N("text"), N("audioworklet"), N("paintworklet"),
              N("serviceworker"), N("sharedworker"), N("worker")}, EmptyStr)
WebInputTypes ==
  WebWordsOr({N("hidden"), N("text"), N("search"), N("tel"), N("url"), N("email"), N("password"), N("date"), N("month"), N("week"), N("time"),
              N("datetime-local"), N("number"), N("range"), N("color"), N("checkbox"), N("radio"), N("file"), N("submit"), N("image"), N("reset"),
              N("button")}, SV("text"))
HTMLElement_get_dir(s, this) == WebKnown(s, this, N("dir"), WebDirections)
HTMLElement_set_dir(s, this, v) == WebSetText(s, this, N("dir"), v.value)
Document_get_dir(s, this) ==
  LET root == WebDocumentElement(s, this) IN IF root = Null \/ ~WebIsHtml(s, root, {N("html")}) THEN Ok(s, EmptyStr) ELSE HTMLElement_get_dir(s, root)
Document_set_dir(s, this, v) ==
  LET root == WebDocumentElement(s, this) IN IF root = Null \/ ~WebIsHtml(s, root, {N("html")}) THEN Ok(s, Undefined) ELSE HTMLElement_set_dir(s, root, v)
HTMLElement_get_popover(s, this) ==
  WebKnown(s, this, N("popover"), [words |-> {N("auto"), N("manual"), N("hint")}, missing |-> Null, invalid |-> SV("manual"), empty |-> SV("auto")])
HTMLElement_set_popover(s, this, v) == IF v = Null THEN WebDropAttr(s, this, N("popover")) ELSE WebSetText(s, this, N("popover"), v.value)
ElementContentEditable_get_enterKeyHint(s, this) ==
  WebKnown(s, this, N("enterkeyhint"), WebWordsOr({N("enter"), N("done"), N("go"), N("next"), N("previous"), N("search"), N("send")}, EmptyStr))
ElementContentEditable_set_enterKeyHint(s, this, v) == WebSetText(s, this, N("enterkeyhint"), v.value)
ElementContentEditable_get_inputMode(s, this) ==
  WebKnown(s, this, N("inputmode"),
           WebWordsOr({N("none"), N("text"), N("tel"), N("url"), N("email"), N("numeric"), N("decimal"), N("search")}, EmptyStr))
ElementContentEditable_set_inputMode(s, this, v) == WebSetText(s, this, N("inputmode"), v.value)
ElementContentEditable_get_contentEditable(s, this) ==
  WebKnown(s, this, N("contenteditable"),
           [words |-> WebEditables, missing |-> SV("inherit"), invalid |-> SV("inherit"), empty |-> SV("true")])
WebEditables == {N("true"), N("false"), N("plaintext-only")}
ElementContentEditable_set_contentEditable(s, this, v) ==
  LET word == WebLower(v.value) IN
  IF word = N("inherit") THEN WebDropAttr(s, this, N("contenteditable"))
  ELSE IF word \in WebEditables THEN WebSetText(s, this, N("contenteditable"), word) ELSE WebThrow(s, "SyntaxError")
HTMLLinkElement_get_crossOrigin(s, this) == WebKnown(s, this, N("crossorigin"), WebCrossOrigins)
HTMLLinkElement_set_crossOrigin(s, this, v) ==
  IF v = Null THEN WebDropAttr(s, this, N("crossorigin")) ELSE WebSetText(s, this, N("crossorigin"), v.value)
HTMLImageElement_get_crossOrigin(s, this) == HTMLLinkElement_get_crossOrigin(s, this)
HTMLImageElement_set_crossOrigin(s, this, v) == HTMLLinkElement_set_crossOrigin(s, this, v)
HTMLMediaElement_get_crossOrigin(s, this) == HTMLLinkElement_get_crossOrigin(s, this)
HTMLMediaElement_set_crossOrigin(s, this, v) == HTMLLinkElement_set_crossOrigin(s, this, v)
HTMLScriptElement_get_crossOrigin(s, this) == HTMLLinkElement_get_crossOrigin(s, this)
HTMLScriptElement_set_crossOrigin(s, this, v) == HTMLLinkElement_set_crossOrigin(s, this, v)
HTMLLinkElement_get_referrerPolicy(s, this) == WebKnown(s, this, N("referrerpolicy"), WebReferrerPolicies)
HTMLLinkElement_set_referrerPolicy(s, this, v) == WebSetText(s, this, N("referrerpolicy"), v.value)
HTMLAnchorElement_get_referrerPolicy(s, this) == HTMLLinkElement_get_referrerPolicy(s, this)
HTMLAnchorElement_set_referrerPolicy(s, this, v) == HTMLLinkElement_set_referrerPolicy(s, this, v)
HTMLImageElement_get_referrerPolicy(s, this) == HTMLLinkElement_get_referrerPolicy(s, this)
HTMLImageElement_set_referrerPolicy(s, this, v) == HTMLLinkElement_set_referrerPolicy(s, this, v)
HTMLIFrameElement_get_referrerPolicy(s, this) == HTMLLinkElement_get_referrerPolicy(s, this)
HTMLIFrameElement_set_referrerPolicy(s, this, v) == HTMLLinkElement_set_referrerPolicy(s, this, v)
HTMLAreaElement_get_referrerPolicy(s, this) == HTMLLinkElement_get_referrerPolicy(s, this)
HTMLAreaElement_set_referrerPolicy(s, this, v) == HTMLLinkElement_set_referrerPolicy(s, this, v)
HTMLScriptElement_get_referrerPolicy(s, this) == HTMLLinkElement_get_referrerPolicy(s, this)
HTMLScriptElement_set_referrerPolicy(s, this, v) == HTMLLinkElement_set_referrerPolicy(s, this, v)
HTMLLinkElement_get_fetchPriority(s, this) == WebKnown(s, this, N("fetchpriority"), WebFetchPriorities)
HTMLLinkElement_set_fetchPriority(s, this, v) == WebSetText(s, this, N("fetchpriority"), v.value)
HTMLImageElement_get_fetchPriority(s, this) == HTMLLinkElement_get_fetchPriority(s, this)
HTMLImageElement_set_fetchPriority(s, this, v) == HTMLLinkElement_set_fetchPriority(s, this, v)
HTMLScriptElement_get_fetchPriority(s, this) == HTMLLinkElement_get_fetchPriority(s, this)
HTMLScriptElement_set_fetchPriority(s, this, v) == HTMLLinkElement_set_fetchPriority(s, this, v)
HTMLImageElement_get_loading(s, this) == WebKnown(s, this, N("loading"), WebLoadings)
HTMLImageElement_set_loading(s, this, v) == WebSetText(s, this, N("loading"), v.value)
HTMLIFrameElement_get_loading(s, this) == HTMLImageElement_get_loading(s, this)
HTMLIFrameElement_set_loading(s, this, v) == HTMLImageElement_set_loading(s, this, v)
HTMLMediaElement_get_loading(s, this) == HTMLImageElement_get_loading(s, this)
HTMLMediaElement_set_loading(s, this, v) == HTMLImageElement_set_loading(s, this, v)
HTMLImageElement_get_decoding(s, this) == WebKnown(s, this, N("decoding"), WebWordsOr({N("sync"), N("async"), N("auto")}, SV("auto")))
HTMLImageElement_set_decoding(s, this, v) == WebSetText(s, this, N("decoding"), v.value)
HTMLLinkElement_get_as(s, this) == WebKnown(s, this, N("as"), WebDestinations)
HTMLLinkElement_set_as(s, this, v) == WebSetText(s, this, N("as"), v.value)
HTMLMediaElement_get_preload(s, this) ==
  IF MediaOf(s, this).isStream THEN Ok(s, SV("none")) ELSE
  WebKnown(s, this, N("preload"),
           [words |-> {N("none"), N("metadata"), N("auto")}, missing |-> SV("metadata"), invalid |-> SV("metadata"), empty |-> SV("auto")])
HTMLMediaElement_set_preload(s, this, v) == IF MediaOf(s, this).isStream THEN Ok(s, Undefined) ELSE WebSetText(s, this, N("preload"), v.value)
HTMLTrackElement_get_kind(s, this) ==
  WebKnown(s, this, N("kind"),
           [words |-> {N("subtitles"), N("captions"), N("descriptions"), N("chapters"), N("metadata")}, missing |-> SV("subtitles"),
            invalid |-> SV("metadata"), empty |-> SV("metadata")])
HTMLTrackElement_set_kind(s, this, v) == WebSetText(s, this, N("kind"), v.value)
HTMLTableCellElement_get_scope(s, this) ==
  WebKnown(s, this, N("scope"), WebWordsOr({N("row"), N("col"), N("rowgroup"), N("colgroup")}, EmptyStr))
HTMLTableCellElement_set_scope(s, this, v) == WebSetText(s, this, N("scope"), v.value)
HTMLFormElement_get_autocomplete(s, this) == WebKnown(s, this, N("autocomplete"), WebWordsOr({N("on"), N("off")}, SV("on")))
HTMLFormElement_set_autocomplete(s, this, v) == WebSetText(s, this, N("autocomplete"), v.value)
HTMLFormElement_get_enctype(s, this) == WebKnown(s, this, N("enctype"), WebWordsOr(WebEncodings, SV("application/x-www-form-urlencoded")))
HTMLFormElement_set_enctype(s, this, v) == WebSetText(s, this, N("enctype"), v.value)
HTMLFormElement_get_encoding(s, this) == HTMLFormElement_get_enctype(s, this)
HTMLFormElement_set_encoding(s, this, v) == HTMLFormElement_set_enctype(s, this, v)
HTMLFormElement_get_method(s, this) == WebKnown(s, this, N("method"), WebWordsOr(WebMethods, SV("get")))
HTMLFormElement_set_method(s, this, v) == WebSetText(s, this, N("method"), v.value)
WebMethods == {N("get"), N("post"), N("dialog")}
HTMLInputElement_get_formEnctype(s, this) ==
  WebKnown(s, this, N("formenctype"), [WebWordsOr(WebEncodings, SV("application/x-www-form-urlencoded")) EXCEPT !.missing = EmptyStr])
HTMLInputElement_set_formEnctype(s, this, v) == WebSetText(s, this, N("formenctype"), v.value)
HTMLInputElement_get_formMethod(s, this) == WebKnown(s, this, N("formmethod"), [WebWordsOr(WebMethods, SV("get")) EXCEPT !.missing = EmptyStr])
HTMLInputElement_set_formMethod(s, this, v) == WebSetText(s, this, N("formmethod"), v.value)
HTMLButtonElement_get_formEnctype(s, this) == HTMLInputElement_get_formEnctype(s, this)
HTMLButtonElement_set_formEnctype(s, this, v) == HTMLInputElement_set_formEnctype(s, this, v)
HTMLButtonElement_get_formMethod(s, this) == HTMLInputElement_get_formMethod(s, this)
HTMLButtonElement_set_formMethod(s, this, v) == HTMLInputElement_set_formMethod(s, this, v)
HTMLInputElement_get_colorSpace(s, this) ==
  WebKnown(s, this, N("colorspace"), WebWordsOr({N("limited-srgb"), N("display-p3")}, SV("limited-srgb")))
HTMLInputElement_set_colorSpace(s, this, v) == WebSetText(s, this, N("colorspace"), v.value)
HTMLInputElement_get_type(s, this) == WebKnown(s, this, N("type"), WebInputTypes)
HTMLTemplateElement_get_shadowRootMode(s, this) ==
  WebKnown(s, this, N("shadowrootmode"), WebWordsOr({N("open"), N("closed")}, EmptyStr))
HTMLTemplateElement_set_shadowRootMode(s, this, v) == WebSetText(s, this, N("shadowrootmode"), v.value)
HTMLTemplateElement_get_shadowRootSlotAssignment(s, this) ==
  WebKnown(s, this, N("shadowrootslotassignment"), WebWordsOr({N("named"), N("manual")}, SV("named")))
HTMLTemplateElement_set_shadowRootSlotAssignment(s, this, v) == WebSetText(s, this, N("shadowrootslotassignment"), v.value)
PopoverTargetAttributes_get_popoverTargetAction(s, this) ==
  WebKnown(s, this, N("popovertargetaction"), WebWordsOr({N("toggle"), N("show"), N("hide")}, SV("toggle")))
PopoverTargetAttributes_set_popoverTargetAction(s, this, v) == WebSetText(s, this, N("popovertargetaction"), v.value)

\* Attributes whose getter isn't their reflection.
WebParentElement(s, node) == LET parent == WebLink(s, node, "parent") IN IF parent # Null /\ WebIs(s, parent, "Element") THEN parent ELSE Null
WebActionUrl(s, this, local) ==
  LET text == WebAttrOrAbsent(s, this, local) IN
  Ok(s, Str(IF text = Absent \/ text = <<>> THEN O(s, O(s, this).slots.doc).slots.url ELSE WebReflectedUrl(s, this, text, FALSE)))
HTMLFormElement_get_action(s, this) == WebActionUrl(s, this, N("action"))
HTMLInputElement_get_formAction(s, this) == WebActionUrl(s, this, N("formaction"))
HTMLButtonElement_get_formAction(s, this) == WebActionUrl(s, this, N("formaction"))
HTMLBaseElement_get_href(s, this) ==
  LET text == WebAttrOrAbsent(s, this, N("href"))
      units == IF text = Absent THEN <<>> ELSE text
      doc == O(s, this).slots.doc
      parsed == WebEncodedFrom(s, doc, WebFallbackBaseUrl(s, doc), units)
  IN Ok(s, Str(IF parsed.ok THEN WebWriteUrl(parsed.url) ELSE units))
HTMLBaseElement_set_href(s, this, v) == WebSetText(s, this, N("href"), v.value)
HTMLOrSVGOrMathMLElement_get_tabIndex(s, this) ==
  LET text == WebAttrOrAbsent(s, this, N("tabindex"))
      n == IF text = Absent THEN Absent ELSE WebParseInteger(text)
      parent == WebLink(s, this, "parent")
      isSummary == /\ WebIsHtml(s, this, {N("summary")}) /\ parent # Null /\ WebIsHtml(s, parent, {N("details")})
                   /\ WebHtmlFrom(s, WebLink(s, parent, "first"), {N("summary")}) = this
      isFocusable == isSummary \/ WebIsHtml(s, this, {N("a"), N("area"), N("button"), N("frame"), N("iframe"), N("input"), N("object"), N("select"), N("textarea")} \cup GateNames \cup CaptureButtons)
                     \/ O(s, this).slots.ns = SV("http://www.w3.org/1998/Math/MathML")
                     \/ (O(s, this).slots.ns = SV("http://www.w3.org/2000/svg") /\ O(s, this).slots.local = N("a"))
  IN Ok(s, IF n # Absent /\ n.k = "int" THEN Num(n) ELSE IntV(IF isFocusable THEN 0 ELSE -1))
HTMLElement_get_translate(s, this) == Ok(s, Bool(WebIsTranslated(s, this)))
WebIsTranslated(s, element) ==
  LET word == WebLower(WebAttrOr(s, element, N("translate"), N("inherit")))
      parent == WebParentElement(s, element)
  IN IF WebIsHtml(s, element, {O(s, element).slots.local}) /\ word \in {<<>>, N("yes"), N("no")} THEN word # N("no")
     ELSE IF parent = Null THEN TRUE ELSE WebIsTranslated(s, parent)
WebAttrOr(s, element, local, default) == LET text == WebAttrOrAbsent(s, element, local) IN IF text = Absent THEN default ELSE text
\* The loop count of a marquee (HTML §16.3.1).
HTMLMarqueeElement_get_loop(s, this) == LET count == WebParseInteger(WebAttrOr(s, this, N("loop"), <<>>)) IN Ok(s, IF count = Absent \/ NumLess(count, NumFromInt(1)) THEN IntV(-1) ELSE Num(count))
HTMLMarqueeElement_set_loop(s, this, v) ==
  IF v = Val(HTMLMarqueeElement_get_loop(s, this)) \/ (v # IntV(-1) /\ ~NumLess(PosZero, v.value)) THEN Ok(s, Undefined) ELSE WebSetText(s, this, N("loop"), NumToString(v.value))
HTMLMarqueeElement_start(s, this, a) == Ok(SetSlots(s, this, [isOff |-> FALSE]), Undefined)
HTMLMarqueeElement_stop(s, this, a) == Ok(SetSlots(s, this, [isOff |-> TRUE]), Undefined)
HTMLElement_set_translate(s, this, v) == WebSetText(s, this, N("translate"), IF v = True THEN N("yes") ELSE N("no"))
HTMLElement_get_draggable(s, this) ==
  LET word == WebLower(WebAttrOr(s, this, N("draggable"), N("auto"))) IN
  Ok(s, Bool(word = N("true") \/ (word # N("false") /\ (WebIsHtml(s, this, {N("img")}) \/ (WebIsHtml(s, this, {N("a")}) /\ WebAttrOrAbsent(s, this, N("href")) # Absent)))))
HTMLElement_set_draggable(s, this, v) == WebSetText(s, this, N("draggable"), IF v = True THEN N("true") ELSE N("false"))
HTMLElement_get_hidden(s, this) ==
  LET text == WebAttrOrAbsent(s, this, N("hidden")) IN
  Ok(s, IF text = Absent THEN False ELSE IF WebLower(text) = N("until-found") THEN SV("until-found") ELSE True)
HTMLElement_set_hidden(s, this, v) ==
  IF v.type = "string" /\ WebLower(v.value) = N("until-found") THEN WebSetText(s, this, N("hidden"), N("until-found"))
  ELSE IF v = Null \/ ~ToBooleanValue(v) THEN WebDropAttr(s, this, N("hidden")) ELSE WebSetText(s, this, N("hidden"), <<>>)
\* Spelling is checked by default, as in browsers, where an element inherits it.
HTMLElement_get_spellcheck(s, this) == Ok(s, Bool(WebIsSpellchecked(s, this)))
WebIsSpellchecked(s, element) ==
  LET word == WebLower(WebAttrOr(s, element, N("spellcheck"), N("default")))
      parent == WebParentElement(s, element)
  IN IF word \in {<<>>, N("true"), N("false")} THEN word # N("false") ELSE IF parent = Null THEN TRUE ELSE WebIsSpellchecked(s, parent)
HTMLElement_set_spellcheck(s, this, v) == WebSetText(s, this, N("spellcheck"), IF v = True THEN N("true") ELSE N("false"))
HTMLElement_get_writingSuggestions(s, this) == Ok(s, IF WebHasSuggestions(s, this) THEN SV("true") ELSE SV("false"))
WebHasSuggestions(s, element) ==
  LET text == WebAttrOrAbsent(s, element, N("writingsuggestions"))
      parent == WebParentElement(s, element)
  IN IF text # Absent THEN WebLower(text) # N("false") ELSE IF parent = Null THEN TRUE ELSE WebHasSuggestions(s, parent)
HTMLAnchorElement_get_text(s, this) == Node_get_textContent(s, this)
HTMLAnchorElement_set_text(s, this, v) == Node_set_textContent(s, this, v)
HTMLTitleElement_get_text(s, this) == Ok(s, Str(WebChildText(s, this)))
HTMLTitleElement_set_text(s, this, v) == Node_set_textContent(s, this, v)
HTMLScriptElement_get_src(s, this) ==
  LET text == WebAttrOrAbsent(s, this, N("src")) IN Ok(s, Str(WebReflectedUrl(s, this, IF text = Absent THEN <<>> ELSE text, text = Absent)))
HTMLScriptElement_set_src(s, this, v) == TrustThen(s, WebHomeOf(s, this), "TrustedScriptURL", v, N("HTMLScriptElement src"), LAMBDA t, text : WebSetText(t, this, N("src"), text.value))
HTMLScriptElement_set_text(s, this, v) == TrustSetText(s, this, v, N("HTMLScriptElement text"), LAMBDA t, text : Node_set_textContent(t, this, text))
HTMLScriptElement_get_textContent(s, this) == Node_get_textContent(s, this)
HTMLScriptElement_set_textContent(s, this, v) == TrustSetText(s, this, v, N("HTMLScriptElement textContent"), LAMBDA t, text : Node_set_textContent(t, this, text))
HTMLScriptElement_get_text(s, this) == Ok(s, Str(WebChildText(s, this)))
\* The host has no assistive technology that would tell of it (WAI-ARIA §10.3).
ARIANotifyMixin_ariaNotify(s, this, a) == Ok(s, Undefined)
