\* Forms (HTML §4.10). A control's form owner is worked out from the tree, unless the parser gave it
\* one, its slot parserForm. An agent's hasForms is TRUE once it has made a control, whose state then
\* depends on where it is in a tree.
WebListed == {N("button"), N("fieldset"), N("input"), N("object"), N("output"), N("select"), N("textarea")}
WebStateful == {N("input"), N("option"), N("select")}
WebAncestor(s, node, names) ==
  LET parent == O(s, node).slots.parent IN IF parent = Null \/ WebIsHtml(s, parent, names) THEN parent ELSE WebAncestor(s, parent, names)
WebById(s, root, id) ==
  LET found == SelectSeq(WebInclusiveDescendants(s, root), LAMBDA x : WebIs(s, x, "Element") /\ WebAttrOf(s, x, N("id")) = id)
  IN IF id = <<>> \/ found = <<>> THEN Null ELSE found[1]
WebFormOwner(s, node) ==
  LET slots == O(s, node).slots
      sought == WebById(s, WebRoot(s, node), WebAttrOf(s, node, N("form")))
  IN IF "parserForm" \in DOMAIN slots THEN slots.parserForm
     ELSE IF WebAttrAt(s, node, Null, N("form")) # 0 /\ WebIsListed(s, node) /\ WebIsConnected(s, node)
     THEN IF sought # Null /\ WebIsHtml(s, sought, {N("form")}) THEN sought ELSE Null
     ELSE WebAncestor(s, node, {N("form")})
\* Associates an element that the parser made with a form in the tree of its intended parent.
WebAssociate(s, node, form, parent) ==
  IF /\ form # Null /\ WebIsHtml(s, node, WebListed \cup {N("img")})
     /\ ~(WebIsHtml(s, node, WebListed) /\ WebAttrAt(s, node, Null, N("form")) # 0)
     /\ WebRoot(s, form) = WebRoot(s, parent)
  THEN SetWebState(SetSlots(SetSlots(s, node, [parserForm |-> form]), form, [parserFields |-> Append(WebSlotOr(s, form, "parserFields", <<>>), node)]), [hasParserForm |-> TRUE]) ELSE s
\* Ends the parser's associations of removed nodes with forms, or of forms with fields, that stay in another tree. Moved nodes, which are in
\* moved, keep only those among themselves (https://html.spec.whatwg.org/multipage/infrastructure.html#html-moving-steps).
WebDissociate(s, nodes, moved) ==
  IF nodes = <<>> THEN s ELSE
  LET node == Head(nodes)
      form == WebSlotOr(s, node, "parserForm", Null)
      IsTogether(one, other) == IF moved = {} THEN WebRoot(s, one) = WebRoot(s, other) ELSE {one, other} \subseteq moved
      freed == IF form = Null THEN s ELSE IF IsTogether(form, node) THEN s ELSE DropSlot(s, node, "parserForm")
      Free(acc, field) == IF WebSlotOr(acc, field, "parserForm", Null) # node \/ IsTogether(field, node) THEN acc ELSE DropSlot(acc, field, "parserForm")
  IN WebDissociate(WebFold(Free, freed, WebSlotOr(s, node, "parserFields", <<>>)), Tail(nodes), moved)
DropSlot(s, v, name) == LET o == O(s, v) IN SetO(WebUnlaid(s), v, [o EXCEPT !.slots = [key \in DOMAIN @ \ {name} |-> @[key]]])

\* An input element's type, and the mode of its value IDL attribute.
WebInputType(s, node) == HTMLInputElement_get_type(s, node).c.value.value
WebTypeOf(text) == IF text = Absent \/ WebLower(text) \notin WebInputTypes.words THEN N("text") ELSE WebLower(text)
WebValueMode(type) ==
  CASE type \in {N("hidden"), N("submit"), N("image"), N("reset"), N("button")} -> "default"
    [] type \in {N("checkbox"), N("radio")} -> "default/on"
    [] type = N("file") -> "filename"
    [] OTHER -> "value"
WebDropNewlines(units) == SelectSeq(units, LAMBDA c : c \notin {10, 13})
WebStrip(units) ==
  LET used == {i \in DOMAIN units : units[i] \notin WebSpaces} IN
  IF used = {} THEN <<>> ELSE SubSeq(units, CHOOSE i \in used : \A j \in used : i <= j, CHOOSE i \in used : \A j \in used : i >= j)
WebSplitAt(units, c, start, i, acc) ==
  IF i > Len(units) THEN Append(acc, SubSeq(units, start, i - 1))
  ELSE IF units[i] = c THEN WebSplitAt(units, c, i + 1, i + 1, Append(acc, SubSeq(units, start, i - 1))) ELSE WebSplitAt(units, c, start, i + 1, acc)
WebJoinWith(list, c) == IF list = <<>> THEN <<>> ELSE list[1] \o ConcatMap(Tail(list), LAMBDA x : <<c>> \o x)
WebIsFloat(units) ==
  LET start == IF units # <<>> /\ units[1] = 45 THEN 2 ELSE 1 IN
  /\ units # <<>> /\ start <= Len(units) /\ units[start] \in WebAsciiDigits \cup {46}
  /\ units[Len(units)] \in WebAsciiDigits
  /\ WebHasNone(units, 0..42 \cup {44, 47} \cup 58..68 \cup 70..100 \cup 102..65535)
  /\ NumIsFinite(StrToNum(units))
\* The dates and times of §2.3.5, as [y, m, d] and the like, or Absent.
WebDigitsAt(units, i, n) == i + n - 1 <= Len(units) /\ \A j \in i..(i + n - 1) : units[j] \in WebAsciiDigits
WebNumberAt(units, i, n) == StrToNum(SubSeq(units, i, i + n - 1)).i
WebDaysInMonth(y, m) ==
  IF m = 2 THEN IF (y % 4) = 0 /\ ((y % 100) # 0 \/ (y % 400) = 0) THEN 29 ELSE 28 ELSE IF m \in {4, 6, 9, 11} THEN 30 ELSE 31
WebYearSize(units) == WebDigitsEnd(units, 1) - 1
WebIsYear(units) == WebYearSize(units) \in 4..6 /\ WebNumberAt(units, 1, WebYearSize(units)) \in 1..275760
WebIsMonth(units) ==
  LET n == WebYearSize(units) IN
  WebIsYear(units) /\ Len(units) = n + 3 /\ units[n + 1] = 45 /\ WebDigitsAt(units, n + 2, 2) /\ WebNumberAt(units, n + 2, 2) \in 1..12
WebIsDate(units) ==
  LET n == WebYearSize(units) IN
  /\ Len(units) = n + 6 /\ WebIsMonth(SubSeq(units, 1, n + 3)) /\ units[n + 4] = 45 /\ WebDigitsAt(units, n + 5, 2)
  /\ WebNumberAt(units, n + 5, 2) \in 1..WebDaysInMonth(WebNumberAt(units, 1, n), WebNumberAt(units, n + 2, 2))
\* The day of the week that a year starts on, counting from Sunday.
WebYearStart(y) == (y + ((y - 1) \div 4) - ((y - 1) \div 100) + ((y - 1) \div 400)) % 7
WebWeeksIn(y) == IF WebYearStart(y) = 4 \/ (WebYearStart(y) = 3 /\ WebDaysInMonth(y, 2) = 29) THEN 53 ELSE 52
WebIsWeek(units) ==
  LET n == WebYearSize(units) IN
  /\ WebIsYear(units) /\ Len(units) = n + 4 /\ SubSeq(units, n + 1, n + 2) = <<45, 87>> /\ WebDigitsAt(units, n + 3, 2)
  /\ WebNumberAt(units, n + 3, 2) \in 1..WebWeeksIn(WebNumberAt(units, 1, n))
WebIsTime(units) ==
  /\ Len(units) \in {5, 8, 10, 11, 12} /\ WebDigitsAt(units, 1, 2) /\ units[3] = 58 /\ WebDigitsAt(units, 4, 2)
  /\ WebNumberAt(units, 1, 2) <= 23 /\ WebNumberAt(units, 4, 2) <= 59
  /\ Len(units) > 5 => units[6] = 58 /\ WebDigitsAt(units, 7, 2) /\ WebNumberAt(units, 7, 2) <= 59
  /\ Len(units) > 8 => units[9] = 46 /\ WebDigitsAt(units, 10, Len(units) - 9)
WebShortTime(units) ==
  LET zeros == Len(units) > 8 /\ \A i \in 10..Len(units) : units[i] = 48
      Trim(text) == IF text[Len(text)] = 48 THEN SubSeq(text, 1, Len(text) - 1) ELSE text
  IN IF Len(units) = 5 THEN units
     ELSE IF Len(units) = 8 \/ zeros THEN IF SubSeq(units, 7, 8) = <<48, 48>> THEN SubSeq(units, 1, 5) ELSE SubSeq(units, 1, 8)
     ELSE Trim(Trim(units))
WebLocalTime(units) ==
  LET at == {i \in DOMAIN units : units[i] \in {32, 84}}
      i == CHOOSE i \in at : TRUE
      time == SubSeq(units, i + 1, Len(units))
  IN IF Cardinality(at) # 1 \/ ~WebIsDate(SubSeq(units, 1, i - 1)) \/ ~WebIsTime(time) THEN <<>> ELSE SubSeq(units, 1, i - 1) \o <<84>> \o WebShortTime(time)
WebIsHexColor(units) == Len(units) = 7 /\ units[1] = 35 /\ \A i \in 2..7 : units[i] \in WebHexDigits
WebSanitizeRange(s, node, units) ==
  LET Attr(name, default) == LET n == WebParseFloat(WebAttrOf(s, node, name)) IN IF n = Absent THEN default ELSE n
      low == Attr(N("min"), NumFromInt(0))
      high == Attr(N("max"), NumFromInt(100))
      step == WebAttrOf(s, node, N("step"))
      size == Attr(N("step"), NumFromInt(1))
      middle == IF NumLess(high, low) THEN low ELSE NumAdd(low, NumDivide(NumSubtract(high, low), NumFromInt(2)))
      value == IF WebIsFloat(units) THEN StrToNum(units) ELSE middle
      clamped == IF NumLess(value, low) THEN low ELSE IF NumLess(high, value) /\ ~NumLess(high, low) THEN high ELSE value
      base == IF WebIsFloat(WebAttrOf(s, node, N("min"))) THEN low ELSE IF WebIsFloat(WebAttrOf(s, node, N("value"))) THEN StrToNum(WebAttrOf(s, node, N("value"))) ELSE NumFromInt(0)
      used == IF NumLess(PosZero, size) THEN size ELSE NumFromInt(1)
      steps == NumDivide(NumSubtract(clamped, base), used)
      isWhole == MathFloor(steps) = steps
  IN IF WebLower(step) = N("any") \/ isWhole \/ NumLess(high, low) THEN IF WebIsFloat(units) /\ clamped = value THEN units ELSE NumToString(clamped)
     ELSE LET near == NumAdd(base, NumMultiply(MathFloor(NumAdd(steps, NumDivide(NumFromInt(1), NumFromInt(2)))), used))
          IN NumToString(WebTidied(IF NumLess(high, near) THEN NumSubtract(near, used) ELSE near))
\* The value of a color well (§4.10.5.1.14), where a text that isn't a color stands for black.
WebWellColor(s, node, units) ==
  LET hasAlpha == WebHasAttr(s, node, N("alpha"))
      given == CssGivenColor(units, (CssChannelKey(N("currentcolor")) :> CanvasBlack) @@ (CssChannelKey(N("scheme")) :> 1) @@ CssAbsolute)
      color == IF given = Absent THEN CanvasBlack ELSE given
      In(space) ==
        LET is == CssConverted(color, space)
            Filled(n) == IF n = Absent THEN PosZero ELSE n
        IN CssColorOf(space, [i \in 1..3 |-> Filled(is.c[i])] \o <<>>, IF hasAlpha THEN Filled(is.alpha) ELSE OneNum)
      plain == In(N("srgb"))
      bytes == [i \in 1..3 |-> MathRound(CssClamp(NumMul(plain.c[i], CanvasByte), 0, 255))] \o <<>>
  IN IF WebLower(WebAttrOf(s, node, N("colorspace"))) = N("display-p3") THEN CssColorText(In(N("display-p3")))
     ELSE IF hasAlpha THEN CssColorText([plain EXCEPT !.c = [i \in 1..3 |-> NumDiv(bytes[i], CanvasByte)] \o <<>>]) ELSE CanvasColorText(CssColorOf(N("rgb"), bytes, OneNum))
\* The value sanitization algorithm.
WebSanitize(s, node, type, units) ==
  LET OrEmpty(isValid) == IF isValid THEN units ELSE <<>> IN
  CASE type \in {N("text"), N("search"), N("tel"), N("password")} -> WebDropNewlines(units)
    [] type = N("url") \/ (type = N("email") /\ ~WebHasAttr(s, node, N("multiple"))) -> WebStrip(WebDropNewlines(units))
    [] type = N("email") -> LET list == WebSplitAt(units, 44, 1, 1, <<>>) IN WebJoinWith([i \in DOMAIN list |-> WebStrip(list[i])], 44)
    [] type = N("date") -> OrEmpty(WebIsDate(units))
    [] type = N("month") -> OrEmpty(WebIsMonth(units))
    [] type = N("week") -> OrEmpty(WebIsWeek(units))
    [] type = N("time") -> OrEmpty(WebIsTime(units))
    [] type = N("datetime-local") -> WebLocalTime(units)
    [] type = N("number") -> OrEmpty(WebIsFloat(units))
    [] type = N("range") -> WebSanitizeRange(s, node, units)
    [] type = N("color") ->
         IF WebHasAttr(s, node, N("alpha")) \/ WebHasAttr(s, node, N("colorspace")) \/ ~WebIsHexColor(units) THEN WebWellColor(s, node, units) ELSE WebLower(units)
    [] OTHER -> units
WebControlValue(s, node) == LET slots == O(s, node).slots IN IF "value" \in DOMAIN slots THEN slots.value ELSE WebSanitize(s, node, WebInputType(s, node), <<>>)
WebSetControlValue(s, node, units) ==
  LET value == WebSanitize(s, node, WebInputType(s, node), units)
      isMoved == WebFlag(s, node, "isDirty") /\ WebControlValue(s, node) # value
  IN SetSlots(TrailMarked(s, node), node, [value |-> value, isEdited |-> FALSE] @@ (IF isMoved THEN [selection |-> [start |-> Len(value), end |-> Len(value), direction |-> "none"]] ELSE <<>>))

\* Checkedness, and radio button groups (§4.10.5.1.16).
WebIsRadio(s, node) == WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) = N("radio")
WebRadioGroup(s, node) ==
  LET name == WebAttrOf(s, node, N("name"))
      owner == WebFormOwner(s, node)
  IN IF name = <<>> THEN <<>>
     ELSE SelectSeq(WebInclusiveDescendants(s, WebRoot(s, node)), LAMBDA x : x # node /\ WebIsRadio(s, x) /\ WebAttrOf(s, x, N("name")) = name /\ WebFormOwner(s, x) = owner)
WebClearFlag(s, nodes, name) == IF nodes = <<>> THEN s ELSE WebClearFlag(SetSlots(s, Head(nodes), name :> FALSE), Tail(nodes), name)
WebSettleRadio(s, node) == IF WebIsRadio(s, node) /\ WebFlag(s, node, "isChecked") THEN WebClearFlag(s, WebRadioGroup(s, node), "isChecked") ELSE s
WebSetChecked(s, node, isChecked) == WebSettleRadio(SetSlots(s, node, [isChecked |-> isChecked]), node)
WebInputChanged(s, node, local, old, value) ==
  CASE local = N("src") -> IF value # Absent /\ WebIsImageButton(s, node) THEN ImageButton(s, node) ELSE s
    [] local = N("value") -> IF WebFlag(s, node, "isDirty") THEN s ELSE WebSetControlValue(s, node, IF value = Absent THEN <<>> ELSE value)
    [] local = N("checked") -> IF WebFlag(s, node, "isCheckedDirty") \/ (old = Absent) = (value = Absent) THEN s ELSE WebSetChecked(s, node, value # Absent)
    [] local = N("type") ->
         LET before == WebTypeOf(old)
             after == WebTypeOf(value)
             from == WebValueMode(before)
             to == WebValueMode(after)
             held == LET slots == O(s, node).slots IN IF "value" \in DOMAIN slots THEN slots.value ELSE <<>>
             s1 == CASE before = after -> s
                     [] from = "value" /\ held # <<>> /\ to \in {"default", "default/on"} -> WebPutAttr(s, node, Null, Null, N("value"), held)
                     [] from # "value" /\ to = "value" -> SetSlots(s, node, [isDirty |-> FALSE, value |-> WebAttrOf(s, node, N("value"))])
                     [] from # "filename" /\ to = "filename" -> SetSlots(s, node, [value |-> <<>>])
                     [] OTHER -> s
             selects == {N("text"), N("search"), N("tel"), N("url"), N("password")}
             start == IF before \notin selects /\ after \in selects THEN [selection |-> [start |-> 0, end |-> 0, direction |-> "none"]] ELSE <<>>
             settled == WebSettleRadio(SetSlots(s1, node, [value |-> WebSanitize(s1, node, after, WebHeld(s1, node))] @@ start), node)
         IN IF before = after THEN s ELSE IF after = N("image") /\ ImageOf(s, node).source # WebAttrOrAbsent(s, node, N("src")) THEN ImageButton(settled, node) ELSE settled
    [] local \in {N("alpha"), N("colorspace")} /\ WebInputType(s, node) = N("color") ->
         SetSlots(s, node, [value |-> WebSanitize(s, node, N("color"), IF WebFlag(s, node, "isDirty") THEN WebHeld(s, node) ELSE WebAttrOf(s, node, N("value")))])
    [] local = N("multiple") /\ WebInputType(s, node) = N("email") -> SetSlots(s, node, [value |-> WebSanitize(s, node, N("email"), WebHeld(s, node))])
    [] local \in {N("name"), N("form")} -> WebSettleRadio(IF local = N("form") THEN DropSlot(s, node, "parserForm") ELSE s, node)
    [] local \in {N("min"), N("max"), N("step")} /\ WebInputType(s, node) = N("range") ->
         SetSlots(s, node, [value |-> WebSanitizeRange(s, node, IF WebFlag(s, node, "isDirty") THEN WebHeld(s, node) ELSE WebAttrOf(s, node, N("value")))])
    [] OTHER -> s
WebHeld(s, node) == LET slots == O(s, node).slots IN IF "value" \in DOMAIN slots THEN slots.value ELSE <<>>

\* A select element's options, and their selectedness (§4.10.7 and §4.10.10).
WebSelectOf(s, option) == WebSelectFrom(s, O(s, option).slots.parent, FALSE)
WebSelectFrom(s, node, isInGroup) ==
  IF node = Null \/ WebIsHtml(s, node, {N("datalist"), N("hr"), N("option"), N("selectedcontent")}) THEN Null
  ELSE IF WebIsHtml(s, node, {N("select")}) THEN node
  ELSE LET isGroup == WebIsHtml(s, node, {N("optgroup")}) IN IF isGroup /\ isInGroup THEN Null ELSE WebSelectFrom(s, O(s, node).slots.parent, isInGroup \/ isGroup)
WebOptions(s, select) == WebOptionsFrom(s, WebFollowing(s, select, select), select, <<>>)
WebOptionsFrom(s, node, select, acc) ==
  IF node = Null THEN acc ELSE
  LET isOption == WebIsHtml(s, node, {N("option")})
      isClosed == \/ isOption \/ WebIsHtml(s, node, {N("select"), N("hr"), N("datalist"), N("selectedcontent")})
                  \/ WebIsHtml(s, node, {N("optgroup")}) /\ WebIsGrouped(s, O(s, node).slots.parent, select)
  IN WebOptionsFrom(s, IF isClosed THEN WebAfter(s, node, select) ELSE WebFollowing(s, node, select), select, IF isOption THEN Append(acc, node) ELSE acc)
WebIsGrouped(s, node, select) == node # select /\ (WebIsHtml(s, node, {N("optgroup")}) \/ WebIsGrouped(s, O(s, node).slots.parent, select))
WebIsMultiple(s, select) == WebHasAttr(s, select, N("multiple"))
WebDisplaySize(s, select) ==
  LET size == WebParseInteger(WebAttrOf(s, select, N("size"))) IN
  IF size # Absent /\ ~NumLess(size, PosZero) THEN size ELSE NumFromInt(IF WebIsMultiple(s, select) THEN 4 ELSE 1)
WebSelected(s, select) == SelectSeq(WebOptions(s, select), LAMBDA x : WebFlag(s, x, "isSelected"))
\* The selectedness setting algorithm.
WebResetSelectedness(s, select) ==
  LET selected == WebSelected(s, select)
      enabled == SelectSeq(WebOptions(s, select), LAMBDA x : ~WebIsDisabled(s, x))
  IN CASE select = Null -> s
       [] WebIsMultiple(s, select) -> s
       [] Len(selected) > 1 -> WebClearFlag(s, SubSeq(selected, 1, Len(selected) - 1), "isSelected")
       [] selected = <<>> /\ enabled # <<>> /\ WebDisplaySize(s, select) = NumFromInt(1) -> SetSlots(s, enabled[1], [isSelected |-> TRUE])
       [] OTHER -> s
WebReselect(s, select, isForced) ==
  LET s1 == WebResetSelectedness(s, select) IN
  IF select = Null THEN s ELSE IF ~WebState(s).hasMirrors THEN s1 ELSE IF isForced \/ WebSelected(s1, select) # WebSelected(s, select) THEN WebUpdateMirrors(s1, select) ELSE s1
WebSetSelected(s, option, isSelected) ==
  LET select == WebSelectOf(s, option)
      s1 == IF ~isSelected \/ select = Null \/ WebIsMultiple(s, select) THEN s ELSE WebClearFlag(s, WebSelected(s, select), "isSelected")
  IN WebReselect(SetSlots(s1, option, [isSelected |-> isSelected]), select, TRUE)
WebSelectChanged(s, select, local, old, value) ==
  LET selected == WebSelected(s, select)
      cleared == IF value = Absent /\ selected # <<>> THEN WebClearFlag(s, Tail(selected), "isSelected") ELSE s
      s1 == WebReselect(cleared, select, TRUE)
  IN CASE local = N("size") -> WebReselect(s, select, FALSE)
       [] local # N("multiple") \/ (old = Absent) = (value = Absent) -> s
       [] OTHER -> IF old = Absent THEN WebCloneOptions(s1, select) ELSE s1
WebOptionChanged(s, option, local, old, value) ==
  CASE (old = Absent) = (value = Absent) -> s
    [] local = N("selected") -> IF WebFlag(s, option, "isSelectedDirty") THEN s ELSE WebSetSelected(s, option, value # Absent)
    [] local = N("disabled") -> WebReselect(s, WebSelectOf(s, option), FALSE)
    [] OTHER -> s
\* An option's insertion, removing and moving steps. Its slot select is its cached nearest ancestor select, and placed the
\* nodes that a selected option is inserted with, whose others lose their selectedness.
WebOptionPlaced(s, option, placed, isQuiet) ==
  LET old == WebSlotOr(s, option, "select", Null)
      new == WebSelectOf(s, option)
      isSelected == WebFlag(s, option, "isSelected")
      others == IF new = Null \/ ~isSelected THEN <<>> ELSE IF WebIsMultiple(s, new) THEN <<>> ELSE SelectSeq(WebSelected(s, new), LAMBDA x : x \notin placed)
      Step(acc, select) ==
        LET s1 == WebResetSelectedness(acc, select) IN
        IF ~WebState(s).hasMirrors \/ isQuiet THEN s1
        ELSE IF isSelected \/ WebIsMultiple(s1, select) \/ WebSelected(s1, select) # WebSelected(acc, select) THEN WebQueueMirrors(s1, select) ELSE s1
  IN IF old = new THEN s ELSE WebFold(Step, WebClearFlag(SetSlots(s, option, [select |-> new]), others, "isSelected"), SelectSeq(<<old, new>>, LAMBDA x : x # Null))
WebOptionsPlaced(s, nodes, placed, isQuiet) ==
  WebFold(LAMBDA acc, option : WebOptionPlaced(acc, option, placed, isQuiet), s, SelectSeq(nodes, LAMBDA x : WebIsHtml(s, x, {N("option")})))

\* The selectedcontent elements that show a select element's selected option, or all of its options where it takes several
\* (§4.10.18). An agent's hasMirrors is TRUE once it has made one. A clone of an option has the slot source.
WebMirrorSelect(s, mirror) == WebMirrorUp(s, O(s, mirror).slots.parent, Null)
WebMirrorUp(s, node, select) ==
  CASE node = Null -> select
    [] WebIsHtml(s, node, {N("select")}) -> IF select = Null THEN WebMirrorUp(s, O(s, node).slots.parent, node) ELSE Absent
    [] WebIsHtml(s, node, {N("option"), N("selectedcontent")}) -> Absent
    [] OTHER -> WebMirrorUp(s, O(s, node).slots.parent, select)
WebMirrors(s, select) == SelectSeq(WebDescendants(s, select), LAMBDA x : WebIsHtml(s, x, {N("selectedcontent")}) /\ WebMirrorSelect(s, x) \notin {Absent, Null})
WebQueueMirrors(s, select) ==
  LET isWaiting == \/ WebIsMultiple(s, select) /\ WebFlag(s, select, "isParsing")
                   \/ WebFlag(s, select, "isMirrorPending") \/ ~\E x \in Range(WebDescendants(s, select)) : WebIsHtml(s, x, {N("selectedcontent")})
  IN IF isWaiting THEN s ELSE EnqueueJob(SetSlots(s, select, [isMirrorPending |-> TRUE]), [kind |-> "mirrors", select |-> select])
WebPerformMirrors(s, select) ==
  IF ~WebFlag(s, select, "isMirrorPending") THEN s ELSE IF WebIsMultiple(s, select) THEN WebCloneOptions(s, select) ELSE WebUpdateMirrors(s, select)
WebUpdateMirrors(s, select) ==
  LET mirrors == WebMirrors(s, select)
      Sync(acc, clone) ==
        LET source == WebSlotOr(acc, clone, "source", Null) IN IF source = Null THEN acc ELSE SetSlots(acc, clone, [isSelected |-> WebFlag(acc, source, "isSelected")])
      Refresh(acc, mirror) == WebFold(Sync, acc, WebChildren(acc, mirror))
      Show(acc, mirror) ==
        LET selected == WebSelected(acc, select)
            fragment == WebNewNode(acc, "DocumentFragment", O(acc, mirror).slots.doc, [host |-> Null])
            filled == WebCloneContent(fragment.s, selected[1], fragment.v)
        IN IF WebMirrorSelect(acc, mirror) \in {Absent, Null} THEN acc ELSE IF selected = <<>> THEN WebReplaceAll(acc, Null, mirror) ELSE WebReplaceAll(filled, fragment.v, mirror)
  IN IF ~WebState(s).hasMirrors THEN s ELSE IF WebIsMultiple(s, select) THEN WebFold(Refresh, s, mirrors) ELSE WebFold(Show, SetSlots(s, select, [isMirrorPending |-> FALSE]), mirrors)
WebCloneOptions(s, select) ==
  LET s1 == SetSlots(s, select, [isMirrorPending |-> FALSE])
      Copy(acc, option) ==
        LET copy == WebClone(acc.s, option, O(acc.s, option).slots.doc, FALSE, Null, Null)
            marked == SetSlots(copy.s, copy.v, [source |-> option, isSelected |-> WebFlag(acc.s, option, "isSelected")])
        IN [s |-> WebInsert(WebCloneContent(marked, option, copy.v), copy.v, acc.v, Null), v |-> acc.v]
      Show(acc, mirror) ==
        LET fragment == WebNewNode(acc, "DocumentFragment", O(acc, mirror).slots.doc, [host |-> Null])
            filled == WebFold(Copy, [s |-> fragment.s, v |-> fragment.v], WebOptions(acc, select))
        IN WebReplaceAll(filled.s, fragment.v, mirror)
  IN IF ~WebState(s).hasMirrors THEN s ELSE IF WebFlag(s, select, "isParsing") THEN s1 ELSE WebFold(Show, s1, WebMirrors(s1, select))
WebIsUnmirrored(s, node) ==
  \/ WebIsHtml(s, node, {N("script"), N("frame"), N("iframe"), N("embed"), N("object")})
  \/ WebIs(s, node, "Element") /\ O(s, node).slots.ns = HtmlNamespaces.svg /\ O(s, node).slots.local = N("script")
WebCloneContent(s, option, target) ==
  SetWebState(WebCloneEach(SetWebState(s, [isMirroring |-> TRUE]), WebChildren(s, option), O(s, option).slots.doc, target, Null), [isMirroring |-> FALSE])
\* The steps of nodes that enter a document, after which its select elements show what is selected.
WebMirrorsConnected(s, node) ==
  LET select == IF WebIsHtml(s, node, {N("option")}) THEN WebSlotOr(s, node, "select", Null) ELSE WebMirrorSelect(s, node) IN
  IF select \in {Null, Absent} THEN s ELSE IF WebIsHtml(s, node, {N("option")}) /\ WebIsMultiple(s, select) THEN s ELSE WebPerformMirrors(s, select)
WebMirrorPlaced(s, mirror) ==
  LET select == WebMirrorSelect(s, mirror) IN IF select \in {Null, Absent} \/ ~WebIsConnected(s, mirror) THEN s ELSE WebQueueMirrors(s, select)
\* The children parsed steps of the elements that the parser pops.
WebParsedEach(s, elements) ==
  LET Step(acc, element) ==
        LET select == WebSlotOr(acc, element, "select", Null) IN
        CASE WebIsHtml(acc, element, {N("style")}) -> WebStyleChanged(SetSlots(acc, element, [isOpen |-> FALSE]), element)
          [] MediaIs(acc, element) -> MediaParsed(acc, element)
          [] EmbedIsObject(acc, element) -> EmbedParsed(acc, element)
          [] WebIsHtml(acc, element, {N("select")}) ->
               LET s1 == SetSlots(acc, element, [isParsing |-> FALSE]) IN IF WebIsMultiple(acc, element) THEN WebCloneOptions(s1, element) ELSE s1
          [] WebIsHtml(acc, element, {N("option")}) /\ WebFlag(acc, element, "isSelected") /\ select # Null ->
               IF WebIsMultiple(acc, select) THEN acc ELSE WebUpdateMirrors(acc, select)
          [] OTHER -> acc
  IN WebFold(Step, s, elements)
\* A form control's attribute change steps, with its old and new values, each Absent for none.
WebControlChanged(s, node, local, old, value) ==
  CASE WebIsHtml(s, node, {N("input")}) -> WebInputChanged(s, node, local, old, value)
    [] WebIsHtml(s, node, {N("option")}) -> WebOptionChanged(s, node, local, old, value)
    [] WebIsHtml(s, node, {N("select")}) -> WebSelectChanged(s, node, local, old, value)
    [] WebIsHtml(s, node, {N("details")}) -> IF local = N("open") THEN WebDetailsChanged(s, node, old, value) ELSE IF local = N("name") THEN WebDetailsYield(s, node) ELSE s
    [] WebIsHtml(s, node, WebListed) /\ local = N("form") -> DropSlot(s, node, "parserForm")
    [] OTHER -> s
\* The insertion steps of nodes, and the removing steps of nodes that parent held.
WebControlsInserted(s, nodes) ==
  LET placed == WebControlsPlaced(s, nodes, Range(nodes))
      \* An element with an ID can give those with a form attribute another form owner (HTML §4.10.17.3).
      isNamed == \E i \in DOMAIN nodes : WebIs(s, nodes[i], "Element") /\ WebAttrAt(s, nodes[i], Null, N("id")) # 0
      all == WebInclusiveDescendants(placed, WebRoot(placed, nodes[1]))
  IN IF WebState(s).hasAssociated /\ isNamed THEN WebNoteEach(placed, SelectSeq(all, LAMBDA node : WebIs(placed, node, "Element") /\ WebAttrAt(placed, node, Null, N("form")) # 0)) ELSE placed
\* A radio button that is inserted unchecks its group, but for the nodes inserted with it that come in after it.
WebSettlePlaced(s, node, later, placed) ==
  LET IsHere(other) == other \notin Range(later) \/ WebTopAmong(s, other, placed) = WebTopAmong(s, node, placed)
  IN IF WebIsRadio(s, node) /\ WebFlag(s, node, "isChecked") THEN WebClearFlag(s, SelectSeq(WebRadioGroup(s, node), IsHere), "isChecked") ELSE s
WebTopAmong(s, node, placed) == LET parent == WebLink(s, node, "parent") IN IF parent \in placed THEN WebTopAmong(s, parent, placed) ELSE node
WebControlsPlaced(s, nodes, placed) ==
  IF nodes = <<>> THEN s ELSE
  LET node == Head(nodes)
      s1 == CASE ~WebIsHtml(s, node, WebStateful) ->
                   LET noted == IF WebState(s).hasAssociated THEN WebNoteEach(s, IF WebIsHtml(s, node, {N("legend")}) THEN WebInclusiveDescendants(s, WebLink(s, node, "parent")) ELSE <<node>>) ELSE s IN
                   IF WebIsHtml(s, node, {N("details")}) THEN WebDetailsYield(noted, node) ELSE IF WebState(s).hasMirrors /\ WebIsHtml(s, node, {N("selectedcontent")}) THEN WebMirrorPlaced(noted, node) ELSE noted
              [] WebIsHtml(s, node, {N("option")}) -> WebOptionPlaced(s, node, placed, ~WebIsConnected(s, node))
              [] OTHER -> IF WebIsConnected(s, node) \/ WebFormOwner(s, node) # Null THEN WebSettlePlaced(s, node, Tail(nodes), placed) ELSE s
  IN WebControlsPlaced(s1, Tail(nodes), placed)
WebControlsRemoved(s, node, parent) ==
  LET nodes == WebInclusiveDescendants(s, node)
      s1 == IF WebState(s).hasParserForm THEN WebDissociate(s, nodes, {}) ELSE s
      s2 == IF WebState(s1).hasAssociated THEN WebNoteEach(WebNoteEach(s1, nodes), WebInclusiveDescendants(s1, WebRoot(s1, parent))) ELSE s1
      \* A radio button whose form attribute counts no longer joins the group of the form around it.
      Rejoined(acc, x) == IF WebIsRadio(acc, x) /\ WebAttrAt(acc, x, Null, N("form")) # 0 /\ WebFormOwner(acc, x) # Null THEN WebSettleRadio(acc, x) ELSE acc
  IN WebOptionsPlaced(WebFold(Rejoined, s2, SelectSeq(nodes, LAMBDA x : WebIs(s, x, "Element"))), nodes, {}, FALSE)
WebControlsMoved(s, node) ==
  LET nodes == WebInclusiveDescendants(s, node)
      Settle(acc, x) ==
        CASE WebIsHtml(acc, x, {N("selectedcontent")}) -> WebMirrorPlaced(acc, x)
          [] WebIsHtml(acc, x, {N("option")}) ->
               LET select == WebSelectOf(acc, x)
                   isReordered == select # Null /\ select = WebSlotOr(acc, x, "select", Null) /\ select \notin Range(nodes)
               IN IF ~isReordered THEN WebOptionPlaced(acc, x, {x}, FALSE) ELSE IF WebState(acc).hasMirrors /\ WebIsMultiple(acc, select) THEN WebQueueMirrors(acc, select) ELSE acc
          [] OTHER -> WebSettleRadio(acc, x)
      parsed == IF WebState(s).hasParserForm THEN WebDissociate(s, nodes, Range(nodes)) ELSE s
      s1 == WebFold(Settle, parsed, nodes)
  IN IF WebState(s1).hasAssociated THEN WebNoteEach(s1, nodes) ELSE s1
\* The cloning steps of a control, which copy its state.
WebCloneState(s, node, copy) ==
  LET slots == O(s, node).slots
      kept == DOMAIN slots \cap {"value", "isDirty", "isChecked", "isCheckedDirty", "isIndeterminate", "isStarted"}
  IN IF kept = {} \/ ~(WebIsHtml(s, node, {N("input"), N("textarea")}) \/ WebIsScript(s, node)) THEN s ELSE SetSlots(s, copy, [key \in kept |-> slots[key]])

\* Resetting (§4.10.22.4 and each element).
WebResetEach(s, nodes) ==
  IF nodes = <<>> THEN s ELSE
  LET node == Head(nodes)
      options == IF WebIsHtml(s, node, {N("select")}) THEN WebOptions(s, node) ELSE <<>>
      s1 == CASE WebIsHtml(s, node, {N("input")}) ->
                   LET s2 == SetSlots(s, node, [isDirty |-> FALSE, isCheckedDirty |-> FALSE,
                                                value |-> WebSanitize(s, node, WebInputType(s, node), WebAttrOf(s, node, N("value")))])
                   IN WebSetChecked(s2, node, WebHasAttr(s, node, N("checked")))
              [] WebIsHtml(s, node, {N("select")}) -> WebReselect(WebResetOptions(s, options), node, TRUE)
              [] WebIsHtml(s, node, {N("textarea")}) -> SetSlots(DropSlot(s, node, "value"), node, [isDirty |-> FALSE])
              [] WebIsHtml(s, node, {N("output")}) -> WebOutputReset(s, node)
              [] WebIsListed(s, node) /\ ~WebIsHtml(s, node, WebListed) -> WebEnqueueCallback(s, node, "formResetCallback", <<>>)
              [] OTHER -> s
  IN WebResetEach(s1, Tail(nodes))
WebResetOptions(s, options) ==
  IF options = <<>> THEN s
  ELSE WebResetOptions(SetSlots(s, Head(options), [isSelectedDirty |-> FALSE, isSelected |-> WebHasAttr(s, Head(options), N("selected"))]), Tail(options))
WebResetForm(s, form) ==
  LET fired == WebFireWith(s, form, "Event", N("reset"), [bubbles |-> True, cancelable |-> True]) IN
  IF Val(fired) = False THEN fired.s ELSE WebResetEach(fired.s, WebControls(fired.s, form, WebListed))
HTMLFormElement_reset(s, this, a) ==
  IF WebFlag(s, this, "isResetting") THEN Ok(s, Undefined)
  ELSE LET reset == WebResetForm(SetSlots(s, this, [isResetting |-> TRUE]), this)
           calm == WebFold(LAMBDA acc, x : IF WebFlag(acc, x, "isJudged") THEN SetSlots(acc, x, [isJudged |-> FALSE]) ELSE acc, reset, WebControls(reset, this, WebListed))
       IN Ok(SetSlots(calm, this, [isResetting |-> FALSE]), Undefined)

\* A form's controls and named properties (§4.10.3), whose past names map is the slot past.
WebControls(s, form, names) ==
  SelectSeq(WebInclusiveDescendants(s, WebRoot(s, form)), LAMBDA x : (WebIsHtml(s, x, names) \/ (N("fieldset") \in names /\ WebIsListed(s, x))) /\ WebFormOwner(s, x) = form)
WebIsImageButton(s, node) == WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) = N("image")
WebFormElements(s, form) == SelectSeq(WebControls(s, form, WebListed), LAMBDA x : ~WebIsImageButton(s, x))
WebHasName(s, node, name) == name # <<>> /\ (WebAttrOf(s, node, N("id")) = name \/ WebAttrOf(s, node, N("name")) = name)
WebPastNames(s, form) ==
  LET slots == O(s, form).slots IN IF "past" \notin DOMAIN slots THEN <<>> ELSE SelectSeq(slots.past, LAMBDA x : WebFormOwner(s, x.node) = form)
HTMLFormElement_get_elements(s, this) == WebSame(s, this, "elements", "HTMLFormControlsCollection", [root |-> this, filter |-> [kind |-> "controls"]])
HTMLFormElement_get_length(s, this) == Ok(s, IntV(Len(WebFormElements(s, this))))
HTMLFormElement_count(s, this) == Len(WebFormElements(s, this))
HTMLFormElement_at(s, this, i) == Ok(s, WebFormElements(s, this)[i + 1])
HTMLFormElement_names(s, this) ==
  LET past == WebPastNames(s, this)
      Named(x) == <<WebAttrOf(s, x, N("id")), WebAttrOf(s, x, N("name"))>> \o
                  LET own == SelectSeq(past, LAMBDA entry : entry.node = x) IN [i \in DOMAIN own |-> own[i].name]
      nodes == SelectSeq(WebControls(s, this, WebListed \cup {N("img")}), LAMBDA x : ~WebIsImageButton(s, x))
  IN WebDistinct(SelectSeq(ConcatMap(nodes, Named), LAMBDA name : name # <<>>), <<>>)
HTMLFormElement_named(s, this, name) ==
  LET controls == SelectSeq(WebFormElements(s, this), LAMBDA x : WebHasName(s, x, name))
      images == SelectSeq(WebControls(s, this, {N("img")}), LAMBDA x : WebHasName(s, x, name))
      found == IF controls # <<>> THEN controls ELSE images
      past == WebPastNames(s, this)
  IN CASE found = <<>> -> Ok(s, SelectSeq(past, LAMBDA x : x.name = name)[1].node)
       [] Len(found) > 1 -> WebCollection(s, "RadioNodeList", this, [kind |-> "formNamed", name |-> name, isImage |-> controls = <<>>])
       [] OTHER -> Ok(SetSlots(s, this, [past |-> Append(SelectSeq(past, LAMBDA x : x.name # name), [name |-> name, node |-> found[1]])]), found[1])
WebFormNodes(s, form, filter) ==
  CASE filter.kind = "controls" -> WebFormElements(s, form)
    [] filter.kind = "formNamed" ->
         SelectSeq(IF filter.isImage THEN WebControls(s, form, {N("img")}) ELSE WebFormElements(s, form), LAMBDA x : WebHasName(s, x, filter.name))
    [] filter.kind = "fieldset" -> SelectSeq(WebDescendants(s, form), LAMBDA x : WebIs(s, x, "Element") /\ WebIsListed(s, x) /\ (filter.name = <<>> \/ WebHasName(s, x, filter.name)))
    [] filter.kind = "options" -> WebOptions(s, form)
    [] filter.kind = "selected" -> WebSelected(s, form)
    [] filter.kind = "labels" -> SelectSeq(WebInclusiveDescendants(s, WebRoot(s, form)), LAMBDA x : WebIsHtml(s, x, {N("label")}) /\ WebLabeled(s, x) = form)
HTMLFormControlsCollection_named(s, this, name) ==
  LET slots == O(s, this).slots
      found == SelectSeq(WebNodes(s, this), LAMBDA x : WebHasName(s, x, name))
  IN CASE found = <<>> -> Ok(s, Null)
       [] Len(found) = 1 -> Ok(s, found[1])
       [] OTHER -> WebCollection(s, "RadioNodeList", slots.root,
                                 IF slots.filter.kind = "controls" THEN [kind |-> "formNamed", name |-> name, isImage |-> FALSE] ELSE [kind |-> "fieldset", name |-> name])
HTMLFormControlsCollection_namedItem(s, this, a) == HTMLFormControlsCollection_named(s, this, a[1].value)
RadioNodeList_get_value(s, this) ==
  LET checked == SelectSeq(WebNodes(s, this), LAMBDA x : WebIsRadio(s, x) /\ WebFlag(s, x, "isChecked")) IN
  IF checked = <<>> THEN Ok(s, EmptyStr) ELSE HTMLInputElement_get_value(s, checked[1])
RadioNodeList_set_value(s, this, v) ==
  LET found == SelectSeq(WebNodes(s, this), LAMBDA x : WebIsRadio(s, x) /\ Val(HTMLInputElement_get_value(s, x)) = v) IN
  Ok(IF found = <<>> THEN s ELSE WebSetChecked(s, found[1], TRUE), Undefined)
HTMLFieldSetElement_get_elements(s, this) == WebSame(s, this, "elements", "HTMLCollection", [root |-> this, filter |-> [kind |-> "fieldset", name |-> <<>>]])
HTMLFieldSetElement_get_type(s, this) == Ok(s, SV("fieldset"))
WebOwnerOf(s, this) == Ok(s, WebFormOwner(s, this))
HTMLButtonElement_get_form(s, this) == WebOwnerOf(s, this)
HTMLFieldSetElement_get_form(s, this) == WebOwnerOf(s, this)
HTMLInputElement_get_form(s, this) == WebOwnerOf(s, this)
HTMLObjectElement_get_form(s, this) == WebOwnerOf(s, this)
HTMLOutputElement_get_form(s, this) == WebOwnerOf(s, this)
HTMLSelectElement_get_form(s, this) == WebOwnerOf(s, this)
HTMLTextAreaElement_get_form(s, this) == WebOwnerOf(s, this)
HTMLOptionElement_get_form(s, this) == LET select == WebSelectOf(s, this) IN Ok(s, IF select = Null THEN Null ELSE WebFormOwner(s, select))
HTMLLegendElement_get_form(s, this) ==
  LET parent == O(s, this).slots.parent IN Ok(s, IF parent # Null /\ WebIsHtml(s, parent, {N("fieldset")}) THEN WebFormOwner(s, parent) ELSE Null)

\* The attributes of input elements (§4.10.5).
HTMLInputElement_set_type(s, this, v) == WebSetText(s, this, N("type"), v.value)
HTMLInputElement_get_value(s, this) ==
  LET mode == WebValueMode(WebInputType(s, this))
      text == WebAttrOrAbsent(s, this, N("value"))
  IN Ok(s, Str(CASE mode = "value" -> WebControlValue(s, this)
                 [] mode = "filename" -> FilePathOf(s, this)
                 [] text # Absent -> text
                 [] mode = "default" -> <<>>
                 [] OTHER -> N("on")))
HTMLInputElement_set_value(s, this, v) ==
  LET mode == WebValueMode(WebInputType(s, this)) IN
  CASE mode = "value" -> Ok(WebSetControlValue(SetSlots(s, this, [isDirty |-> TRUE, typed |-> Absent]), this, v.value), Undefined)
    [] mode = "filename" -> IF v = EmptyStr THEN Ok(SetSlots(s, this, [files |-> Null]), Undefined) ELSE WebThrow(s, "InvalidStateError")
    [] OTHER -> WebSetText(s, this, N("value"), v.value)
HTMLInputElement_get_checked(s, this) == Ok(s, Bool(WebFlag(s, this, "isChecked")))
HTMLInputElement_set_checked(s, this, v) == Ok(WebSetChecked(SetSlots(s, this, [isCheckedDirty |-> TRUE]), this, v = True), Undefined)
HTMLInputElement_get_indeterminate(s, this) == Ok(s, Bool(WebFlag(s, this, "isIndeterminate")))
HTMLInputElement_set_indeterminate(s, this, v) == Ok(SetSlots(s, this, [isIndeterminate |-> v = True]), Undefined)
HTMLInputElement_get_list(s, this) ==
  LET list == WebById(s, WebRoot(s, this), WebAttrOf(s, this, N("list")))
      isApplied == WebInputType(s, this) \notin {N("hidden"), N("password"), N("checkbox"), N("radio"), N("file"), N("submit"), N("image"), N("reset"), N("button")}
  IN Ok(s, IF isApplied /\ list # Null /\ WebIsHtml(s, list, {N("datalist")}) THEN list ELSE Null)
HTMLDataListElement_get_options(s, this) ==
  WebSame(s, this, "options", "HTMLCollection", [root |-> this, filter |-> [kind |-> "tagNS", ns |-> WebHtmlNamespace, local |-> N("option")]])

\* Text areas (§4.10.11).
WebRawValue(s, node) == LET slots == O(s, node).slots IN IF "value" \in DOMAIN slots THEN slots.value ELSE WebChildText(s, node)
HTMLTextAreaElement_get_type(s, this) == Ok(s, SV("textarea"))
HTMLTextAreaElement_get_value(s, this) == Ok(s, Str(HtmlInput(WebRawValue(s, this))))
HTMLTextAreaElement_set_value(s, this, v) ==
  LET size == Len(HtmlInput(v.value))
      isMoved == HtmlInput(WebRawValue(s, this)) # HtmlInput(v.value)
  IN Ok(SetSlots(TrailMarked(s, this), this, [value |-> v.value, isDirty |-> TRUE, isEdited |-> FALSE] @@ (IF isMoved THEN [selection |-> [start |-> size, end |-> size, direction |-> "none"]] ELSE <<>>)), Undefined)
HTMLTextAreaElement_get_textLength(s, this) == Ok(s, IntV(Len(HtmlInput(WebRawValue(s, this)))))
HTMLTextAreaElement_get_defaultValue(s, this) == Ok(s, Str(WebChildText(s, this)))
HTMLTextAreaElement_set_defaultValue(s, this, v) == Node_set_textContent(s, this, v)

\* Options (§4.10.10).
WebOptionText(s, node) ==
  LET texts == SelectSeq(WebDescendants(s, node), LAMBDA x : WebIs(s, x, "Text") /\ ~WebIsInScript(s, O(s, x).slots.parent, node))
  IN WebJoined(WebSplit(ConcatMap(texts, LAMBDA x : O(s, x).slots.data), 1, 1, <<>>))
WebIsInScript(s, node, root) ==
  node # root /\ (WebIsHtml(s, node, {N("script"), N("img")}) \/ (O(s, node).slots.ns = HtmlNamespaces.svg /\ O(s, node).slots.local = N("script"))
                  \/ WebIsInScript(s, O(s, node).slots.parent, root))
WebOptionValue(s, node) == LET text == WebAttrOrAbsent(s, node, N("value")) IN IF text = Absent THEN WebOptionText(s, node) ELSE text
HTMLOptionElement_get_text(s, this) == Ok(s, Str(WebOptionText(s, this)))
HTMLOptionElement_set_text(s, this, v) == Node_set_textContent(s, this, v)
HTMLOptionElement_get_value(s, this) == Ok(s, Str(WebOptionValue(s, this)))
HTMLOptionElement_get_label(s, this) == LET text == WebAttrOrAbsent(s, this, N("label")) IN Ok(s, Str(IF text = Absent THEN WebOptionText(s, this) ELSE text))
HTMLOptionElement_get_selected(s, this) == Ok(s, Bool(WebFlag(s, this, "isSelected")))
HTMLOptionElement_set_selected(s, this, v) == Ok(WebSetSelected(SetSlots(s, this, [isSelectedDirty |-> TRUE]), this, v = True), Undefined)
WebIndexIn(list, x) == LET at == {i \in DOMAIN list : list[i] = x} IN IF at = {} THEN 0 ELSE CHOOSE i \in at : TRUE
HTMLOptionElement_get_index(s, this) ==
  LET select == WebSelectOf(s, this) IN Ok(s, IntV(IF select = Null THEN 0 ELSE WebIndexIn(WebOptions(s, select), this) - 1))

\* Select elements and their options collections (§2.6.4.3 and §4.10.7).
HTMLSelectElement_get_type(s, this) == Ok(s, IF WebIsMultiple(s, this) THEN SV("select-multiple") ELSE SV("select-one"))
HTMLSelectElement_get_options(s, this) == WebSame(s, this, "options", "HTMLOptionsCollection", [root |-> this, filter |-> [kind |-> "options"]])
HTMLSelectElement_get_selectedOptions(s, this) == WebSame(s, this, "selectedOptions", "HTMLCollection", [root |-> this, filter |-> [kind |-> "selected"]])
HTMLSelectElement_get_length(s, this) == Ok(s, IntV(Len(WebOptions(s, this))))
HTMLSelectElement_count(s, this) == Len(WebOptions(s, this))
HTMLSelectElement_at(s, this, i) == Ok(s, WebOptions(s, this)[i + 1])
HTMLSelectElement_item(s, this, a) == WebItemOr(s, this, a[1])
HTMLSelectElement_namedItem(s, this, a) ==
  LET found == SelectSeq(WebOptions(s, this), LAMBDA x : WebHasName(s, x, a[1].value)) IN Ok(s, IF found = <<>> THEN Null ELSE found[1])
HTMLSelectElement_get_selectedIndex(s, this) ==
  LET selected == WebSelected(s, this) IN Ok(s, IntV(IF selected = <<>> THEN -1 ELSE WebIndexIn(WebOptions(s, this), selected[1]) - 1))
\* Selects the first of a select element's options that passes a test, or none.
WebPick(s, select, found) ==
  LET s1 == WebClearFlag(s, WebSelected(s, select), "isSelected") IN
  Ok(WebUpdateMirrors(IF found = <<>> THEN s1 ELSE SetSlots(s1, found[1], [isSelected |-> TRUE, isSelectedDirty |-> TRUE]), select), Undefined)
\* Tells a select's page that its user has picked (select update notifications).
WebRunPicked(s, select) ==
  LET mirrored == WebUpdateMirrors(SetSlots(s, select, [isJudged |-> TRUE]), select)
      told == WebFireWith(mirrored, select, "Event", N("input"), [bubbles |-> True, composed |-> True]).s
  IN WebFireWith(told, select, "Event", N("change"), [bubbles |-> True]).s
HTMLSelectElement_set_selectedIndex(s, this, v) ==
  LET options == WebOptions(s, this) IN WebPick(s, this, SelectSeq(options, LAMBDA x : IntV(WebIndexIn(options, x) - 1) = v))
HTMLSelectElement_get_value(s, this) == LET selected == WebSelected(s, this) IN Ok(s, Str(IF selected = <<>> THEN <<>> ELSE WebOptionValue(s, selected[1])))
HTMLSelectElement_set_value(s, this, v) == WebPick(s, this, SelectSeq(WebOptions(s, this), LAMBDA x : WebOptionValue(s, x) = v.value))
WebNewHtml(s, doc, local) == WebNewElement(s, doc, WebHtmlNamespace, Null, local)
WebAddOptions(s, select, n) ==
  IF n = 0 THEN s ELSE LET option == WebNewHtml(s, O(s, select).slots.doc, N("option")) IN WebAddOptions(WebInsert(option.s, option.v, select, Null), select, n - 1)
HTMLSelectElement_set_length(s, this, v) ==
  LET options == WebOptions(s, this)
      n == Len(options)
  IN CASE v.value.k # "int" -> Ok(s, Undefined)
       [] v.value.i > 100000 -> Ok(s, Undefined)
       [] v.value.i < n -> Ok(WebRemoveEach(s, SubSeq(options, v.value.i + 1, n)), Undefined)
       [] OTHER -> Ok(WebAddOptions(s, this, v.value.i - n), Undefined)
HTMLSelectElement_setAt(s, this, i, v) ==
  LET n == Len(WebOptions(s, this))
      s1 == IF i > n THEN WebAddOptions(s, this, i - n) ELSE s
      old == WebOptions(s1, this)[i + 1]
  IN CASE v = Null -> HTMLSelectElement_remove(s, this, <<IntV(i)>>)
       [] i >= n -> WebPreInsert(s1, v, this, Null)
       [] OTHER -> Node_replaceChild(s, O(s, old).slots.parent, <<v, old>>)
HTMLSelectElement_add(s, this, a) ==
  LET options == WebOptions(s, this)
      isNode == a[2] # Null /\ IsObject(a[2])
      before == CASE a[2] = Null -> Null
                  [] isNode -> a[2]
                  [] a[2].value.k = "int" /\ a[2].value.i \in 0..(Len(options) - 1) -> options[a[2].value.i + 1]
                  [] OTHER -> Null
  IN CASE WebIsInclusiveAncestor(s, a[1], this) -> WebThrow(s, "HierarchyRequestError")
       [] isNode /\ (before = this \/ ~WebIsInclusiveAncestor(s, this, before)) -> WebThrow(s, "NotFoundError")
       [] a[1] = before -> Ok(s, Undefined)
       [] OTHER -> LET r == WebPreInsert(s, a[1], IF before = Null THEN this ELSE O(s, before).slots.parent, before) IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Undefined)
HTMLSelectElement_remove(s, this, a) ==
  LET options == WebOptions(s, this) IN
  CASE a = <<>> \/ a[1] = Absent -> Ok(IF O(s, this).slots.parent = Null THEN s ELSE WebRemove(s, this), Undefined)
    [] a[1].value.k = "int" /\ a[1].value.i \in 0..(Len(options) - 1) -> Ok(WebRemove(s, options[a[1].value.i + 1]), Undefined)
    [] OTHER -> Ok(s, Undefined)
WebSelectRoot(s, this) == O(s, this).slots.root
HTMLOptionsCollection_get_length(s, this) == HTMLSelectElement_get_length(s, WebSelectRoot(s, this))
HTMLOptionsCollection_set_length(s, this, v) == HTMLSelectElement_set_length(s, WebSelectRoot(s, this), v)
HTMLOptionsCollection_setAt(s, this, i, v) == HTMLSelectElement_setAt(s, WebSelectRoot(s, this), i, v)
HTMLOptionsCollection_add(s, this, a) == HTMLSelectElement_add(s, WebSelectRoot(s, this), a)
HTMLOptionsCollection_remove(s, this, a) == HTMLSelectElement_remove(s, WebSelectRoot(s, this), a)
HTMLOptionsCollection_get_selectedIndex(s, this) == HTMLSelectElement_get_selectedIndex(s, WebSelectRoot(s, this))
HTMLOptionsCollection_set_selectedIndex(s, this, v) == HTMLSelectElement_set_selectedIndex(s, WebSelectRoot(s, this), v)

\* Labels (§4.10.4).
WebIsLabelable(s, node) ==
  \/ WebIsHtml(s, node, {N("button"), N("meter"), N("output"), N("progress"), N("select"), N("textarea")})
  \/ WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) # N("hidden")
  \/ WebIs(s, node, "Element") /\ WebIsListed(s, node) /\ ~WebIsHtml(s, node, WebListed)
WebLabeled(s, label) ==
  LET sought == WebById(s, WebRoot(s, label), WebAttrOf(s, label, N("for")))
      inside == SelectSeq(WebDescendants(s, label), LAMBDA x : WebIsLabelable(s, x))
  IN IF WebHasAttr(s, label, N("for")) THEN IF sought # Null /\ WebIsLabelable(s, sought) THEN sought ELSE Null ELSE IF inside = <<>> THEN Null ELSE inside[1]
HTMLLabelElement_get_control(s, this) == Ok(s, WebLabeled(s, this))
HTMLLabelElement_get_form(s, this) == LET control == WebLabeled(s, this) IN Ok(s, IF control = Null THEN Null ELSE WebFormOwner(s, control))
WebLabels(s, this) == WebSame(s, this, "labels", "NodeList", [root |-> this, filter |-> [kind |-> "labels"]])
HTMLButtonElement_get_labels(s, this) == WebLabels(s, this)
HTMLInputElement_get_labels(s, this) == IF WebInputType(s, this) = N("hidden") THEN Ok(s, Null) ELSE WebLabels(s, this)
HTMLMeterElement_get_labels(s, this) == WebLabels(s, this)
HTMLOutputElement_get_labels(s, this) == WebLabels(s, this)
HTMLProgressElement_get_labels(s, this) == WebLabels(s, this)
HTMLSelectElement_get_labels(s, this) == WebLabels(s, this)
HTMLTextAreaElement_get_labels(s, this) == WebLabels(s, this)

\* Details (§4.11.1), whose toggle events coalesce.
\* The first other open details element of the same name.
WebDetailsOther(s, node) ==
  LET name == WebAttrOf(s, node, N("name"))
      others == IF name = <<>> THEN <<>>
                ELSE SelectSeq(WebInclusiveDescendants(s, WebRoot(s, node)), LAMBDA x : x # node /\ WebIsHtml(s, x, {N("details")}) /\ WebAttrOf(s, x, N("name")) = name /\ WebHasAttr(s, x, N("open")))
  IN IF others = <<>> THEN Null ELSE others[1]
WebDetailsChanged(s, node, old, value) ==
  LET isOpen == value # Absent
      s1 == WebQueueToggle(s, node, "detailsToggle", IF isOpen THEN N("closed") ELSE N("open"), IF isOpen THEN N("open") ELSE N("closed"), Null)
      other == WebDetailsOther(s, node)
  IN IF (old = Absent) = (value = Absent) THEN s ELSE IF ~isOpen \/ other = Null THEN s1 ELSE WebDropAttr(s1, other, N("open")).s
WebDetailsYield(s, node) == IF WebHasAttr(s, node, N("open")) /\ WebDetailsOther(s, node) # Null THEN WebDropAttr(s, node, N("open")).s ELSE s

\* Activation behavior (DOM §2.7), which HTML gives these elements.
WebActivated == {N("a"), N("area"), N("button"), N("input"), N("label"), N("summary"), N("portal")} \cup CaptureButtons \cup GateNames
WebHasActivation(s, target) == IF WebIsHtml(s, target, {N("label")}) THEN WebLabeled(s, target) # Null ELSE WebIsHtml(s, target, WebActivated) \/ WebIsLink(s, target)
WebPreActivate(s, target) ==
  LET type == IF WebIsHtml(s, target, {N("input")}) THEN WebInputType(s, target) ELSE <<>>
      group == SelectSeq(WebRadioGroup(s, target), LAMBDA x : WebFlag(s, x, "isChecked"))
      was == [isChecked |-> WebFlag(s, target, "isChecked"), isIndeterminate |-> WebFlag(s, target, "isIndeterminate"),
              radio |-> IF type # N("radio") \/ group = <<>> THEN Null ELSE group[1]]
      s1 == SetSlots(s, target, [was |-> was])
  IN CASE type = N("checkbox") -> SetSlots(s1, target, [isChecked |-> ~was.isChecked, isIndeterminate |-> FALSE])
       [] type = N("radio") -> WebSetChecked(s1, target, TRUE)
       [] OTHER -> s
WebCanceledActivate(s, target) ==
  LET type == IF WebIsHtml(s, target, {N("input")}) THEN WebInputType(s, target) ELSE <<>>
      was == O(s, target).slots.was
  IN CASE type = N("checkbox") -> SetSlots(s, target, [isChecked |-> was.isChecked, isIndeterminate |-> was.isIndeterminate])
       [] type = N("radio") ->
            IF was.radio # Null /\ was.radio \in Range(WebRadioGroup(s, target)) THEN WebSetChecked(s, was.radio, TRUE)
            ELSE SetSlots(s, target, [isChecked |-> was.radio = Null /\ was.isChecked])
       [] OTHER -> s
WebButtonType(s, node) ==
  LET type == WebLower(WebAttrOf(s, node, N("type")))
      isPlain == WebHasAttr(s, node, N("command")) \/ WebHasAttr(s, node, N("commandfor")) \/ WebIsHtml(s, O(s, node).slots.parent, {N("select")})
  IN IF type \in {N("button"), N("reset"), N("submit")} THEN type ELSE IF isPlain THEN N("button") ELSE N("submit")
\* Notes the point of an image button that the user clicked.
WebPointed(s, button, event) ==
  LET at == O(s, event).slots
      x == ViewMouseWithin(s, event, button, 1, TRUE)
      y == ViewMouseWithin(x.s, event, button, 2, TRUE)
      isPlaced == at.isTrusted /\ at.iface = "PointerEvent" /\ Val(WebEventGet(s, event, "pointerId", IntV(-1))) # IntV(-1)
  IN IF ~isPlaced THEN s ELSE IF x.n = Absent THEN x.s ELSE SetSlots(y.s, button, [point |-> <<NumToString(MathFloor(x.n)), NumToString(MathFloor(y.n))>>])
WebPointOf(s, button) == WebSlotOr(s, button, "point", <<N("0"), N("0")>>)
WebActivate(s, target, event) ==
  LET isInput == WebIsHtml(s, target, {N("input")})
      type == IF isInput THEN WebInputType(s, target) ELSE WebButtonType(s, target)
      form == WebFormOwner(s, target)
      isActive == WebPageOfNode(s, target) # 0
      changed == WebFireWith(s, target, "Event", N("input"), [bubbles |-> True, composed |-> True]).s
  IN CASE WebIsLink(s, target) ->
            IF WebLinkHref(s, target) = Absent \/ ~(WebIsHtml(s, target, {N("a")}) \/ WebIsConnected(s, target)) \/ ~isActive \/ WebIsMutableHost(s, target) THEN s ELSE WebFollow(s, target, O(s, event).slots.isTrusted)
       [] WebIsHtml(s, target, {N("label")}) -> WebActivateLabel(s, target, event)
       [] WebIsHtml(s, target, {N("summary")}) -> WebActivateSummary(s, target)
       [] WebIsHtml(s, target, {N("portal")}) -> PortalPress(s, target)
       [] WebIsHtml(s, target, CaptureButtons) -> CapturePress(s, target, event)
       [] WebIsHtml(s, target, GateNames) -> IF isActive THEN GatePress(s, target, event) ELSE s
       [] isInput /\ type \in {N("checkbox"), N("radio")} ->
            IF WebIsConnected(s, target) THEN WebFireWith(changed, target, "Event", N("change"), [bubbles |-> True]).s ELSE s
       [] WebIsDisabled(s, target) \/ ~isActive -> s
       [] form # Null /\ type \in {N("submit"), N("image")} -> WebSubmit(IF type = N("image") THEN WebPointed(s, target, event) ELSE s, form, target, O(s, event).slots.isTrusted)
       [] form # Null /\ type = N("reset") -> HTMLFormElement_reset(s, form, <<>>).s
       [] form # Null /\ ~isInput /\ WebLower(WebAttrOf(s, target, N("type"))) # N("button") -> s
       [] \E name \in {N("popovertarget"), N("commandfor"), N("command")} : WebHasAttr(s, target, name) -> WebActivateTarget(s, target, O(s, event).slots.target)
       [] OTHER -> s
\* Whether an event's target is in an interactive element inside a label, which then does nothing.
WebIsInteractive(s, node, label) ==
  node # Null /\ node # label /\
  (WebIsHtml(s, node, {N("button"), N("details"), N("embed"), N("iframe"), N("label"), N("select"), N("textarea")} \cup CaptureButtons \cup GateNames)
   \/ (WebIsHtml(s, node, {N("audio"), N("video")}) /\ WebHasAttr(s, node, N("controls"))) \/ (WebIsHtml(s, node, {N("img")}) /\ WebHasAttr(s, node, N("usemap")))
   \/ (WebIsLink(s, node) /\ ~WebIsHtml(s, node, {N("area")}) /\ WebLinkHref(s, node) # Absent) \/ (WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) # N("hidden"))
   \/ WebIsInteractive(s, O(s, node).slots.parent, label))
WebActivateLabel(s, label, event) ==
  LET control == WebLabeled(s, label)
      target == O(s, event).slots.target
  IN IF control = Null \/ (WebIsNode(s, target) /\ WebIsInteractive(s, target, label)) \/ WebIsDisabled(s, control) THEN s
     ELSE WebClick(IF WebFocusArea(s, control) # Null THEN WebFocusOn(IF O(s, event).slots.isTrusted THEN SetWebState(s, [isPointed |-> TRUE]) ELSE s, control, <<<<>>>>).s ELSE s, control, O(s, event).slots.isTrusted)
WebActivateSummary(s, summary) ==
  LET details == O(s, summary).slots.parent IN
  IF \/ details = Null \/ ~WebIsHtml(s, details, {N("details")}) \/ WebHtmlFrom(s, O(s, details).slots.first, {N("summary")}) # summary THEN s
  ELSE WebToggleDetails(s, details)
WebToggleDetails(s, details) == IF WebHasAttr(s, details, N("open")) THEN WebDropAttr(s, details, N("open")).s ELSE WebSetText(s, details, N("open"), <<>>).s
\* Submission (§4.10.22), up to the navigation that it plans.
WebSubmit(s, form, submitter, isByUser) ==
  LET isUnchecked == WebHasAttr(s, form, N("novalidate")) \/ (submitter # form /\ WebHasAttr(s, submitter, N("formnovalidate")))
      judged == WebFold(LAMBDA acc, x : SetSlots(acc, x, [isJudged |-> TRUE]), SetSlots(s, form, [isSubmitting |-> TRUE]), WebControls(s, form, WebListed))
      checked == IF isUnchecked THEN Ok(judged, True) ELSE WebCheckForm(judged, form)
      fired == WebFireWith(checked.s, form, "SubmitEvent", N("submit"),
                           [bubbles |-> True, cancelable |-> True, submitter |-> IF submitter = form THEN Null ELSE submitter])
      Ended(t) == SetSlots(t, form, [isSubmitting |-> FALSE])
  IN CASE ~WebIsConnected(s, form) \/ WebFlag(s, form, "isSubmitting") -> s
       [] Val(checked) = False -> Ended(checked.s)
       [] Val(fired) = False -> Ended(fired.s)
       [] OTHER -> NavSubmit(Ended(fired.s), form, submitter, isByUser)
HTMLFormElement_requestSubmit(s, this, a) ==
  LET submitter == a[1]
      isButton == \/ WebIsHtml(s, submitter, {N("button")}) /\ WebButtonType(s, submitter) = N("submit")
                  \/ WebIsHtml(s, submitter, {N("input")}) /\ WebInputType(s, submitter) \in {N("submit"), N("image")}
  IN CASE submitter = Null -> Ok(WebSubmit(s, this, this, FALSE), Undefined)
       [] ~isButton -> ThrowTypeError(s)
       [] WebFormOwner(s, submitter) # this -> WebThrow(s, "NotFoundError")
       [] OTHER -> Ok(WebSubmit(s, this, submitter, FALSE), Undefined)

\* Clicks (§6.2 and UI Events).
WebClick(s, element, isTrusted) == WebClickAsked(s, element, isTrusted).s
WebClickAsked(s, element, isTrusted) ==
  LET s1 == SetSlots(s, element, [isClicking |-> TRUE])
      fields == [bubbles |-> True, cancelable |-> True, composed |-> True, view |-> IF WebPageOfNode(s, element) = 0 THEN Null ELSE WebWindowAt(s, WebPageOfNode(s, element)), pointerId |-> IntV(-1)]
      fired == WebInPage(s1, WebPageOfNode(s1, element), LAMBDA t :
                 LET e == WebCreateEvent(t, "PointerEvent", N("click"), fields) IN WebDispatch(SetSlots(e.s, e.v, [isTrusted |-> isTrusted]), e.v, element, FALSE))
  IN IF WebFlag(s, element, "isClicking") THEN Ok(s, True) ELSE Ok(SetSlots(fired.s, element, [isClicking |-> FALSE]), Val(fired))
HTMLElement_click(s, this, a) ==
  Ok(IF WebIsHtml(s, this, WebCanDisable \ {N("optgroup"), N("option")}) /\ WebIsDisabled(s, this) THEN s ELSE WebClick(s, this, FALSE), Undefined)

\* Constraint validation (§4.10.20), for the constraints that a script's own values can break.
WebIsBarred(s, node) ==
  \/ ~WebIsHtml(s, node, {N("button"), N("input"), N("select"), N("textarea")}) /\ (WebIsHtml(s, node, WebListed) \/ ~WebIsListed(s, node))
  \/ WebIsDisabled(s, node)
  \/ WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) \in {N("hidden"), N("reset"), N("button")}
  \/ WebIsHtml(s, node, {N("button")}) /\ WebButtonType(s, node) # N("submit")
  \/ ~WebIsHtml(s, node, {N("button"), N("select")}) /\ WebHasAttr(s, node, N("readonly"))
  \/ WebAncestor(s, node, {N("datalist")}) # Null
WebCustomError(s, node) == LET slots == O(s, node).slots IN IF "customError" \in DOMAIN slots THEN slots.customError ELSE <<>>
WebIsMissing(s, node) ==
  LET type == WebInputType(s, node)
      group == <<node>> \o WebRadioGroup(s, node)
      selected == WebSelected(s, node)
      isPlaceholder == WebOptions(s, node)[1] = selected[1] /\ WebOptionValue(s, selected[1]) = <<>> /\ WebAncestor(s, selected[1], {N("select"), N("optgroup")}) = node
                       /\ ~WebIsMultiple(s, node) /\ WebDisplaySize(s, node) = NumFromInt(1)
      isRequired == WebHasAttr(s, node, N("required"))
      isMutable == ~WebIsDisabled(s, node) /\ ~WebHasAttr(s, node, N("readonly"))
  IN CASE WebIsHtml(s, node, {N("select")}) -> isRequired /\ (selected = <<>> \/ (Len(selected) = 1 /\ isPlaceholder))
       [] WebIsHtml(s, node, {N("textarea")}) -> isRequired /\ isMutable /\ WebRawValue(s, node) = <<>>
       [] ~WebIsHtml(s, node, {N("input")}) -> FALSE
       [] type = N("radio") -> (\E i \in DOMAIN group : WebHasAttr(s, group[i], N("required"))) /\ \A i \in DOMAIN group : ~WebFlag(s, group[i], "isChecked")
       [] type = N("checkbox") -> isRequired /\ ~WebFlag(s, node, "isChecked")
       [] type = N("file") -> isRequired /\ (LET files == WebSlotOr(s, node, "files", Null) IN IF files = Null THEN TRUE ELSE Slots(s, files).files = <<>>)
       [] type \in {N("hidden"), N("range"), N("color"), N("submit"), N("image"), N("reset"), N("button")} -> FALSE
       [] OTHER -> isRequired /\ isMutable /\ WebControlValue(s, node) = <<>>
WebValidity(s, this) == WebSame(s, this, "validity", "ValidityState", [element |-> this])
WebHasFlaw(s, this, name) == Ok(s, Bool(name \in WebFlaws(s, O(s, this).slots.element)))
ValidityState_get_valueMissing(s, this) == WebHasFlaw(s, this, "valueMissing")
ValidityState_get_typeMismatch(s, this) == WebHasFlaw(s, this, "typeMismatch")
ValidityState_get_patternMismatch(s, this) == WebHasFlaw(s, this, "patternMismatch")
ValidityState_get_tooLong(s, this) == WebHasFlaw(s, this, "tooLong")
ValidityState_get_tooShort(s, this) == WebHasFlaw(s, this, "tooShort")
ValidityState_get_rangeUnderflow(s, this) == WebHasFlaw(s, this, "rangeUnderflow")
ValidityState_get_rangeOverflow(s, this) == WebHasFlaw(s, this, "rangeOverflow")
ValidityState_get_stepMismatch(s, this) == WebHasFlaw(s, this, "stepMismatch")
ValidityState_get_badInput(s, this) == WebHasFlaw(s, this, "badInput")
ValidityState_get_customError(s, this) == WebHasFlaw(s, this, "customError")
ValidityState_get_valid(s, this) == Ok(s, Bool(WebFlaws(s, O(s, this).slots.element) = {}))
WebCheck(s, node) ==
  IF WebIsBarred(s, node) \/ WebFlaws(s, node) = {} THEN Ok(s, True) ELSE Ok(WebFireWith(s, node, "Event", N("invalid"), [cancelable |-> True]).s, False)
WebCheckEach(s, nodes, isValid) ==
  IF nodes = <<>> THEN Ok(s, Bool(isValid)) ELSE LET r == WebCheck(s, Head(nodes)) IN WebCheckEach(r.s, Tail(nodes), isValid /\ Val(r) = True)
WebCheckForm(s, form) == WebCheckEach(s, WebControls(s, form, WebListed), TRUE)
HTMLFormElement_checkValidity(s, this, a) == WebCheckForm(s, this)
HTMLFormElement_reportValidity(s, this, a) == WebCheckForm(s, this)
WebWillValidate(s, this) == Ok(s, Bool(~WebIsBarred(s, this)))
WebSetCustomError(s, this, a) == Ok(SetSlots(s, this, [customError |-> HtmlInput(a[1].value)]), Undefined)
WebMessage(s, this) ==
  IF WebIsBarred(s, this) \/ WebFlaws(s, this) = {} THEN Ok(s, EmptyStr)
  ELSE Ok(s, Str(IF "customError" \in WebFlaws(s, this) THEN WebCustomError(s, this) ELSE WebFlawText(WebFlaws(s, this))))
HTMLButtonElement_get_willValidate(s, this) == WebWillValidate(s, this)
HTMLButtonElement_get_validity(s, this) == WebValidity(s, this)
HTMLButtonElement_get_validationMessage(s, this) == WebMessage(s, this)
HTMLButtonElement_checkValidity(s, this, a) == WebCheck(s, this)
HTMLButtonElement_reportValidity(s, this, a) == WebCheck(s, this)
HTMLButtonElement_setCustomValidity(s, this, a) == WebSetCustomError(s, this, a)
HTMLFieldSetElement_get_willValidate(s, this) == WebWillValidate(s, this)
HTMLFieldSetElement_get_validity(s, this) == WebValidity(s, this)
HTMLFieldSetElement_get_validationMessage(s, this) == WebMessage(s, this)
HTMLFieldSetElement_checkValidity(s, this, a) == WebCheck(s, this)
HTMLFieldSetElement_reportValidity(s, this, a) == WebCheck(s, this)
HTMLFieldSetElement_setCustomValidity(s, this, a) == WebSetCustomError(s, this, a)
HTMLInputElement_get_willValidate(s, this) == WebWillValidate(s, this)
HTMLInputElement_get_validity(s, this) == WebValidity(s, this)
HTMLInputElement_get_validationMessage(s, this) == WebMessage(s, this)
HTMLInputElement_checkValidity(s, this, a) == WebCheck(s, this)
HTMLInputElement_reportValidity(s, this, a) == WebCheck(s, this)
HTMLInputElement_setCustomValidity(s, this, a) == WebSetCustomError(s, this, a)
HTMLObjectElement_get_willValidate(s, this) == WebWillValidate(s, this)
HTMLObjectElement_get_validity(s, this) == WebValidity(s, this)
HTMLObjectElement_get_validationMessage(s, this) == WebMessage(s, this)
HTMLObjectElement_checkValidity(s, this, a) == WebCheck(s, this)
HTMLObjectElement_reportValidity(s, this, a) == WebCheck(s, this)
HTMLObjectElement_setCustomValidity(s, this, a) == WebSetCustomError(s, this, a)
HTMLOutputElement_get_willValidate(s, this) == WebWillValidate(s, this)
HTMLOutputElement_get_validity(s, this) == WebValidity(s, this)
HTMLOutputElement_get_validationMessage(s, this) == WebMessage(s, this)
HTMLOutputElement_checkValidity(s, this, a) == WebCheck(s, this)
HTMLOutputElement_reportValidity(s, this, a) == WebCheck(s, this)
HTMLOutputElement_setCustomValidity(s, this, a) == WebSetCustomError(s, this, a)
HTMLSelectElement_get_willValidate(s, this) == WebWillValidate(s, this)
HTMLSelectElement_get_validity(s, this) == WebValidity(s, this)
HTMLSelectElement_get_validationMessage(s, this) == WebMessage(s, this)
HTMLSelectElement_checkValidity(s, this, a) == WebCheck(s, this)
HTMLSelectElement_reportValidity(s, this, a) == WebCheck(s, this)
HTMLSelectElement_setCustomValidity(s, this, a) == WebSetCustomError(s, this, a)
HTMLTextAreaElement_get_willValidate(s, this) == WebWillValidate(s, this)
HTMLTextAreaElement_get_validity(s, this) == WebValidity(s, this)
HTMLTextAreaElement_get_validationMessage(s, this) == WebMessage(s, this)
HTMLTextAreaElement_checkValidity(s, this, a) == WebCheck(s, this)
HTMLTextAreaElement_reportValidity(s, this, a) == WebCheck(s, this)
HTMLTextAreaElement_setCustomValidity(s, this, a) == WebSetCustomError(s, this, a)
