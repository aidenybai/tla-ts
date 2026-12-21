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
     ELSE IF WebIsHtml(s, node, WebListed) /\ WebAttrAt(s, node, Null, N("form")) # 0 /\ WebIsConnected(s, node)
     THEN IF sought # Null /\ WebIsHtml(s, sought, {N("form")}) THEN sought ELSE Null
     ELSE WebAncestor(s, node, {N("form")})
\* Associates an element that the parser made with a form in the tree of its intended parent.
WebAssociate(s, node, form, parent) ==
  IF /\ form # Null /\ WebIsHtml(s, node, WebListed \cup {N("img")})
     /\ ~(WebIsHtml(s, node, WebListed) /\ WebAttrAt(s, node, Null, N("form")) # 0)
     /\ WebRoot(s, form) = WebRoot(s, parent)
  THEN SetWebState(SetSlots(s, node, [parserForm |-> form]), [hasParserForm |-> TRUE]) ELSE s
\* Ends the parser's associations of removed nodes whose forms stay in another tree.
WebDissociate(s, nodes) ==
  IF nodes = <<>> THEN s ELSE
  LET slots == O(s, Head(nodes)).slots IN
  WebDissociate(IF "parserForm" \in DOMAIN slots /\ WebRoot(s, slots.parserForm) # WebRoot(s, Head(nodes)) THEN DropSlot(s, Head(nodes), "parserForm") ELSE s,
                Tail(nodes))
DropSlot(s, v, name) == LET o == O(s, v) IN SetO(s, v, [o EXCEPT !.slots = [key \in DOMAIN @ \ {name} |-> @[key]]])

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
          IN NumToString(IF NumLess(high, near) THEN NumSubtract(near, used) ELSE near)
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
         CASE WebHasAttr(s, node, N("alpha")) \/ WebHasAttr(s, node, N("colorspace")) -> WebStopWhere("a color with an alpha or a color space")
           [] WebIsHexColor(units) -> WebLower(units)
           [] WebHasNone(units, 97..122 \cup 65..90 \cup {35}) -> N("#000000")
           [] OTHER -> WebStopWhere("a color in the syntax of CSS")
    [] OTHER -> units
WebControlValue(s, node) == LET slots == O(s, node).slots IN IF "value" \in DOMAIN slots THEN slots.value ELSE WebSanitize(s, node, WebInputType(s, node), <<>>)
WebSetControlValue(s, node, units) ==
  LET value == WebSanitize(s, node, WebInputType(s, node), units)
      isMoved == WebControlValue(s, node) # value
  IN SetSlots(s, node, [value |-> value] @@ (IF isMoved THEN [selection |-> [start |-> Len(value), end |-> Len(value), direction |-> "none"]] ELSE <<>>))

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
  CASE local = N("value") -> IF WebFlag(s, node, "isDirty") THEN s ELSE WebSetControlValue(s, node, IF value = Absent THEN <<>> ELSE value)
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
         IN IF before = after THEN s ELSE WebSettleRadio(SetSlots(s1, node, [value |-> WebSanitize(s1, node, after, WebHeld(s1, node))]), node)
    [] local = N("multiple") /\ WebInputType(s, node) = N("email") -> SetSlots(s, node, [value |-> WebSanitize(s, node, N("email"), WebHeld(s, node))])
    [] local \in {N("name"), N("form")} -> WebSettleRadio(IF local = N("form") THEN DropSlot(s, node, "parserForm") ELSE s, node)
    [] local \in {N("min"), N("max"), N("step")} /\ WebInputType(s, node) = N("range") -> SetSlots(s, node, [value |-> WebSanitizeRange(s, node, WebHeld(s, node))])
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
WebShowsSelected(s, select) == \E x \in Range(WebDescendants(s, select)) : WebIsHtml(s, x, {N("selectedcontent")})
WebResetSelectedness(s, select) ==
  LET selected == WebSelected(s, select)
      enabled == SelectSeq(WebOptions(s, select), LAMBDA x : ~WebIsDisabled(s, x))
  IN CASE select = Null -> s
       [] WebShowsSelected(s, select) -> WebStopWhere("a selectedcontent element")
       [] WebIsMultiple(s, select) -> s
       [] Len(selected) > 1 -> WebClearFlag(s, SubSeq(selected, 1, Len(selected) - 1), "isSelected")
       [] selected = <<>> /\ enabled # <<>> /\ WebDisplaySize(s, select) = NumFromInt(1) -> SetSlots(s, enabled[1], [isSelected |-> TRUE])
       [] OTHER -> s
WebSetSelected(s, option, isSelected) ==
  LET select == WebSelectOf(s, option)
      s1 == IF ~isSelected \/ select = Null \/ WebIsMultiple(s, select) THEN s ELSE WebClearFlag(s, WebSelected(s, select), "isSelected")
  IN WebResetSelectedness(SetSlots(s1, option, [isSelected |-> isSelected]), select)
WebSelectChanged(s, select, local, old, value) ==
  LET selected == WebSelected(s, select) IN
  CASE local = N("multiple") /\ value = Absent /\ selected # <<>> -> WebResetSelectedness(WebClearFlag(s, Tail(selected), "isSelected"), select)
    [] local = N("size") \/ (local = N("multiple") /\ (old = Absent) # (value = Absent)) -> WebResetSelectedness(s, select)
    [] OTHER -> s
WebOptionChanged(s, option, local, old, value) ==
  CASE (old = Absent) = (value = Absent) -> s
    [] local = N("selected") -> IF WebFlag(s, option, "isSelectedDirty") THEN s ELSE WebSetSelected(s, option, value # Absent)
    [] local = N("disabled") -> WebResetSelectedness(s, WebSelectOf(s, option))
    [] OTHER -> s
\* A form control's attribute change steps, with its old and new values, each Absent for none.
WebControlChanged(s, node, local, old, value) ==
  CASE WebIsHtml(s, node, {N("input")}) -> WebInputChanged(s, node, local, old, value)
    [] WebIsHtml(s, node, {N("option")}) -> WebOptionChanged(s, node, local, old, value)
    [] WebIsHtml(s, node, {N("select")}) -> WebSelectChanged(s, node, local, old, value)
    [] WebIsHtml(s, node, {N("details")}) -> IF local = N("open") THEN WebDetailsChanged(s, node, old, value) ELSE s
    [] WebIsHtml(s, node, WebListed) /\ local = N("form") -> DropSlot(s, node, "parserForm")
    [] OTHER -> s
\* The insertion steps of nodes, and the removing steps of nodes that parent held.
WebControlsInserted(s, nodes) ==
  IF nodes = <<>> THEN s ELSE
  LET node == Head(nodes)
      s1 == CASE ~WebIsHtml(s, node, WebStateful) -> s
              [] WebIsHtml(s, node, {N("option")}) ->
                   IF WebFlag(s, node, "isSelected") THEN WebSetSelected(s, node, TRUE) ELSE WebResetSelectedness(s, WebSelectOf(s, node))
              [] OTHER -> WebSettleRadio(s, node)
  IN WebControlsInserted(s1, Tail(nodes))
WebControlsRemoved(s, node, parent) ==
  LET nodes == WebInclusiveDescendants(s, node)
      s1 == IF WebState(s).hasParserForm THEN WebDissociate(s, nodes) ELSE s
      select == IF WebIsHtml(s, parent, {N("select")}) THEN parent ELSE WebAncestor(s, parent, {N("select")})
  IN IF select = Null \/ ~\E x \in Range(nodes) : WebIsHtml(s, x, {N("option")}) THEN s1 ELSE WebResetSelectedness(s1, select)
\* The cloning steps of a control, which copy its state.
WebCloneState(s, node, copy) ==
  LET slots == O(s, node).slots
      kept == DOMAIN slots \cap {"value", "isDirty", "isChecked", "isCheckedDirty", "isIndeterminate", "isStarted"}
  IN IF kept = {} \/ ~WebIsHtml(s, node, {N("input"), N("textarea"), N("script")}) THEN s ELSE SetSlots(s, copy, [key \in kept |-> slots[key]])

\* Resetting (§4.10.22.4 and each element).
WebResetEach(s, nodes) ==
  IF nodes = <<>> THEN s ELSE
  LET node == Head(nodes)
      options == IF WebIsHtml(s, node, {N("select")}) THEN WebOptions(s, node) ELSE <<>>
      s1 == CASE WebIsHtml(s, node, {N("input")}) ->
                   LET s2 == SetSlots(s, node, [isDirty |-> FALSE, isCheckedDirty |-> FALSE,
                                                value |-> WebSanitize(s, node, WebInputType(s, node), WebAttrOf(s, node, N("value")))])
                   IN WebSetChecked(s2, node, WebHasAttr(s, node, N("checked")))
              [] WebIsHtml(s, node, {N("select")}) -> WebResetSelectedness(WebResetOptions(s, options), node)
              [] WebIsHtml(s, node, {N("textarea")}) -> SetSlots(DropSlot(s, node, "value"), node, [isDirty |-> FALSE])
              [] WebIsHtml(s, node, {N("output")}) -> WebStopWhere("the reset of an output element")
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
  ELSE Ok(SetSlots(WebResetForm(SetSlots(s, this, [isResetting |-> TRUE]), this), this, [isResetting |-> FALSE]), Undefined)

\* A form's controls and named properties (§4.10.3), whose past names map is the slot past.
WebControls(s, form, names) ==
  SelectSeq(WebInclusiveDescendants(s, WebRoot(s, form)), LAMBDA x : WebIsHtml(s, x, names) /\ WebFormOwner(s, x) = form)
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
    [] filter.kind = "fieldset" -> SelectSeq(WebDescendants(s, form), LAMBDA x : WebIsHtml(s, x, WebListed) /\ (filter.name = <<>> \/ WebHasName(s, x, filter.name)))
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
                 [] mode = "filename" -> <<>>
                 [] text # Absent -> text
                 [] mode = "default" -> <<>>
                 [] OTHER -> N("on")))
HTMLInputElement_set_value(s, this, v) ==
  LET mode == WebValueMode(WebInputType(s, this)) IN
  CASE mode = "value" -> Ok(SetSlots(WebSetControlValue(s, this, v.value), this, [isDirty |-> TRUE]), Undefined)
    [] mode = "filename" -> IF v = EmptyStr THEN Ok(s, Undefined) ELSE WebThrow(s, "InvalidStateError")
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
  IN Ok(SetSlots(s, this, [value |-> v.value, isDirty |-> TRUE] @@ (IF isMoved THEN [selection |-> [start |-> size, end |-> size, direction |-> "none"]] ELSE <<>>)), Undefined)
HTMLTextAreaElement_get_textLength(s, this) == Ok(s, IntV(Len(HtmlInput(WebRawValue(s, this)))))
HTMLTextAreaElement_get_defaultValue(s, this) == Ok(s, Str(WebChildText(s, this)))
HTMLTextAreaElement_set_defaultValue(s, this, v) == Node_set_textContent(s, this, v)

\* Options (§4.10.10).
WebOptionText(s, node) ==
  LET texts == SelectSeq(WebDescendants(s, node), LAMBDA x : WebIs(s, x, "Text") /\ ~WebIsInScript(s, O(s, x).slots.parent, node))
  IN WebJoined(WebSplit(ConcatMap(texts, LAMBDA x : O(s, x).slots.data), 1, 1, <<>>))
WebIsInScript(s, node, root) ==
  node # root /\ (WebIsHtml(s, node, {N("script")}) \/ (O(s, node).slots.ns = HtmlNamespaces.svg /\ O(s, node).slots.local = N("script"))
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
  IF WebShowsSelected(s, select) THEN WebStopWhere("a selectedcontent element")
  ELSE Ok(IF found = <<>> THEN s1 ELSE SetSlots(s1, found[1], [isSelected |-> TRUE, isSelectedDirty |-> TRUE]), Undefined)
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
WebDetailsChanged(s, node, old, value) ==
  LET slots == O(s, node).slots
      isOpen == value # Absent
      state == IF isOpen THEN SV("closed") ELSE SV("open")
      isQueued == "toggle" \in DOMAIN slots /\ slots.toggle # Absent
      s1 == IF isQueued THEN s ELSE WebAddTimer(SetSlots(s, node, [toggle |-> state]), NumFromInt(0), [kind |-> "toggle", element |-> node]).s
      name == WebAttrOf(s, node, N("name"))
      others == SelectSeq(WebInclusiveDescendants(s, WebRoot(s, node)), LAMBDA x :
                  x # node /\ WebIsHtml(s, x, {N("details")}) /\ WebAttrOf(s, x, N("name")) = name /\ WebHasAttr(s, x, N("open")))
  IN IF (old = Absent) = (value = Absent) THEN s ELSE IF ~isOpen \/ name = <<>> \/ others = <<>> THEN s1 ELSE WebDropAttr(s1, others[1], N("open")).s
WebToggled(s, task) ==
  LET element == task.element
      isOpen == WebHasAttr(s, element, N("open"))
  IN WebFireWith(SetSlots(s, element, [toggle |-> Absent]), element, "ToggleEvent", N("toggle"),
                 [oldState |-> O(s, element).slots.toggle, newState |-> IF isOpen THEN SV("open") ELSE SV("closed")]).s

\* Activation behavior (DOM §2.7), which HTML gives these elements.
WebActivated == {N("a"), N("area"), N("button"), N("input"), N("label"), N("summary")}
WebHasActivation(s, target) == WebIsHtml(s, target, WebActivated)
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
  LET type == WebLower(WebAttrOf(s, node, N("type"))) IN IF type \in {N("button"), N("reset")} THEN type ELSE N("submit")
WebActivate(s, target, event) ==
  LET isInput == WebIsHtml(s, target, {N("input")})
      type == IF isInput THEN WebInputType(s, target) ELSE WebButtonType(s, target)
      form == WebFormOwner(s, target)
      isActive == O(s, target).slots.doc = WebState(s).document
      changed == WebFireWith(s, target, "Event", N("input"), [bubbles |-> True, composed |-> True]).s
  IN CASE WebIsHtml(s, target, {N("a"), N("area")}) ->
            IF ~WebHasAttr(s, target, N("href")) \/ ~WebIsConnected(s, target) \/ ~isActive THEN s ELSE WebFollow(s, target)
       [] WebIsHtml(s, target, {N("label")}) -> WebActivateLabel(s, target, event)
       [] WebIsHtml(s, target, {N("summary")}) -> WebActivateSummary(s, target)
       [] isInput /\ type \in {N("checkbox"), N("radio")} ->
            IF WebIsConnected(s, target) THEN WebFireWith(changed, target, "Event", N("change"), [bubbles |-> True]).s ELSE s
       [] WebIsDisabled(s, target) \/ ~isActive -> s
       [] \E name \in {N("popovertarget"), N("commandfor"), N("command")} : WebHasAttr(s, target, name) -> WebStopWhere("a button with a command or a popover")
       [] form = Null -> s
       [] type \in {N("submit"), N("image")} -> WebSubmit(s, form, target)
       [] type = N("reset") -> HTMLFormElement_reset(s, form, <<>>).s
       [] OTHER -> s
WebFollow(s, link) ==
  LET url == WebEncodingParse(s, O(s, link).slots.doc, WebAttrOf(s, link, N("href"))) IN
  IF ~url.ok THEN s ELSE IF url.url.fragment = Empty \/ WebHasAttr(s, link, N("target")) \/ WebHasAttr(s, link, N("download")) THEN WebStopWhere("a link to another document")
  ELSE WebAddTimer(s, NumFromInt(0), [kind |-> "navigate", url |-> url.url]).s
\* Whether an event's target is in an interactive element inside a label, which then does nothing.
WebIsInteractive(s, node, label) ==
  node # Null /\ node # label /\
  (WebIsHtml(s, node, {N("button"), N("details"), N("embed"), N("iframe"), N("label"), N("select"), N("textarea")})
   \/ (WebIsHtml(s, node, {N("a")}) /\ WebHasAttr(s, node, N("href"))) \/ (WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) # N("hidden"))
   \/ (WebIs(s, node, "Element") /\ WebHasAttr(s, node, N("tabindex"))) \/ WebIsInteractive(s, O(s, node).slots.parent, label))
WebActivateLabel(s, label, event) ==
  LET control == WebLabeled(s, label)
      target == O(s, event).slots.target
  IN IF control = Null \/ (WebIsNode(s, target) /\ WebIsInteractive(s, target, label)) THEN s ELSE WebClick(s, control)
WebActivateSummary(s, summary) ==
  LET details == O(s, summary).slots.parent IN
  IF \/ details = Null \/ ~WebIsHtml(s, details, {N("details")}) \/ WebHtmlFrom(s, O(s, details).slots.first, {N("summary")}) # summary THEN s
  ELSE IF WebHasAttr(s, details, N("open")) THEN WebDropAttr(s, details, N("open")).s ELSE WebSetText(s, details, N("open"), <<>>).s
\* Submission (§4.10.22), up to the navigation that it plans.
WebSubmit(s, form, submitter) ==
  LET isUnchecked == WebHasAttr(s, form, N("novalidate")) \/ (submitter # form /\ WebHasAttr(s, submitter, N("formnovalidate")))
      checked == IF isUnchecked THEN Ok(s, True) ELSE WebCheckForm(s, form)
      fired == WebFireWith(checked.s, form, "SubmitEvent", N("submit"),
                           [bubbles |-> True, cancelable |-> True, submitter |-> IF submitter = form THEN Null ELSE submitter])
  IN CASE ~WebIsConnected(s, form) \/ WebFlag(s, form, "isSubmitting") -> s
       [] Val(checked) = False -> checked.s
       [] Val(fired) = False -> fired.s
       [] OTHER -> WebStopWhere("a form's submission")
HTMLFormElement_requestSubmit(s, this, a) ==
  LET submitter == a[1]
      isButton == \/ WebIsHtml(s, submitter, {N("button")}) /\ WebButtonType(s, submitter) = N("submit")
                  \/ WebIsHtml(s, submitter, {N("input")}) /\ WebInputType(s, submitter) \in {N("submit"), N("image")}
  IN CASE submitter = Null -> Ok(WebSubmit(s, this, this), Undefined)
       [] ~isButton -> ThrowTypeError(s)
       [] WebFormOwner(s, submitter) # this -> WebThrow(s, "NotFoundError")
       [] OTHER -> Ok(WebSubmit(s, this, submitter), Undefined)

\* Clicks (§6.2 and UI Events).
WebClick(s, element) ==
  LET s1 == SetSlots(s, element, [isClicking |-> TRUE])
      fired == WebFireWith(s1, element, "PointerEvent", N("click"), [bubbles |-> True, cancelable |-> True, composed |-> True, view |-> Intrinsic(s, "GlobalObject")])
  IN IF WebFlag(s, element, "isClicking") THEN s ELSE SetSlots(fired.s, element, [isClicking |-> FALSE])
HTMLElement_click(s, this, a) ==
  Ok(IF WebIsHtml(s, this, WebCanDisable \ {N("optgroup"), N("option")}) /\ WebIsDisabled(s, this) THEN s ELSE WebClick(s, this), Undefined)

\* Constraint validation (§4.10.20), for the constraints that a script's own values can break.
WebIsBarred(s, node) ==
  \/ ~WebIsHtml(s, node, {N("button"), N("input"), N("select"), N("textarea")}) \/ WebIsDisabled(s, node)
  \/ WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) \in {N("hidden"), N("reset"), N("button")}
  \/ WebIsHtml(s, node, {N("button")}) /\ WebButtonType(s, node) # N("submit")
  \/ WebIsHtml(s, node, {N("input"), N("textarea")}) /\ WebHasAttr(s, node, N("readonly"))
  \/ WebAncestor(s, node, {N("datalist")}) # Null
WebCustomError(s, node) == LET slots == O(s, node).slots IN IF "customError" \in DOMAIN slots THEN slots.customError ELSE <<>>
WebIsMissing(s, node) ==
  LET type == WebInputType(s, node)
      group == <<node>> \o WebRadioGroup(s, node)
      selected == WebSelected(s, node)
      isPlaceholder == WebOptions(s, node)[1] = selected[1] /\ WebOptionValue(s, selected[1]) = <<>> /\ O(s, selected[1]).slots.parent = node
                       /\ ~WebIsMultiple(s, node) /\ WebDisplaySize(s, node) = NumFromInt(1)
      isRequired == WebHasAttr(s, node, N("required"))
      isMutable == ~WebIsDisabled(s, node) /\ ~WebHasAttr(s, node, N("readonly"))
  IN CASE WebIsHtml(s, node, {N("select")}) -> isRequired /\ (selected = <<>> \/ (Len(selected) = 1 /\ isPlaceholder))
       [] WebIsHtml(s, node, {N("textarea")}) -> isRequired /\ isMutable /\ WebRawValue(s, node) = <<>>
       [] ~WebIsHtml(s, node, {N("input")}) -> FALSE
       [] type = N("radio") -> (\E i \in DOMAIN group : WebHasAttr(s, group[i], N("required"))) /\ \A i \in DOMAIN group : ~WebFlag(s, group[i], "isChecked")
       [] type = N("checkbox") -> isRequired /\ ~WebFlag(s, node, "isChecked")
       [] type = N("file") -> isRequired
       [] type \in {N("hidden"), N("range"), N("color"), N("submit"), N("image"), N("reset"), N("button")} -> FALSE
       [] OTHER -> isRequired /\ isMutable /\ WebControlValue(s, node) = <<>>
\* Whether a control has a constraint that this model doesn't check.
WebIsUnchecked(s, node) ==
  WebIsHtml(s, node, {N("input")}) /\ WebControlValue(s, node) # <<>> /\
  LET type == WebInputType(s, node) IN
  \/ type \in {N("url"), N("email")} \/ (WebHasAttr(s, node, N("pattern")) /\ WebValueMode(type) = "value")
  \/ type \in {N("number"), N("date"), N("month"), N("week"), N("time"), N("datetime-local")}
WebFlaws(s, node) ==
  IF WebIsUnchecked(s, node) THEN WebStopWhere("the constraints of an input element's value")
  ELSE (IF WebCustomError(s, node) = <<>> THEN {} ELSE {"customError"}) \cup (IF WebIsMissing(s, node) THEN {"valueMissing"} ELSE {})
WebValidity(s, this) == WebSame(s, this, "validity", "ValidityState", [element |-> this])
WebHasFlaw(s, this, name) == Ok(s, Bool(name \in WebFlaws(s, O(s, this).slots.element)))
ValidityState_get_valueMissing(s, this) == WebHasFlaw(s, this, "valueMissing")
ValidityState_get_typeMismatch(s, this) == WebHasFlaw(s, this, "typeMismatch")
ValidityState_get_patternMismatch(s, this) == WebHasFlaw(s, this, "patternMismatch")
ValidityState_get_tooLong(s, this) == Ok(s, False)
ValidityState_get_tooShort(s, this) == Ok(s, False)
ValidityState_get_rangeUnderflow(s, this) == WebHasFlaw(s, this, "rangeUnderflow")
ValidityState_get_rangeOverflow(s, this) == WebHasFlaw(s, this, "rangeOverflow")
ValidityState_get_stepMismatch(s, this) == WebHasFlaw(s, this, "stepMismatch")
ValidityState_get_badInput(s, this) == Ok(s, False)
ValidityState_get_customError(s, this) == Ok(s, Bool(WebCustomError(s, O(s, this).slots.element) # <<>>))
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
  ELSE IF WebFlaws(s, this) = {"customError"} THEN Ok(s, Str(WebCustomError(s, this))) ELSE WebStopWhere("a browser's validation message")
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
