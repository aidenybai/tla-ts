\* EditContext (https://w3c.github.io/edit-context). What a user types goes to the EditContext of the editing host that has the focus, not
\* to the document. The host's keyboard has no input method, so nothing is ever composed.
ScribeOf(s, node) == IF node = Null THEN Null ELSE WebSlotOr(s, node, "editContext", Null)
HTMLElement_get_editContext(s, this) == Ok(s, ScribeOf(s, this))
HTMLElement_set_editContext(s, this, v) ==
  LET local == O(s, this).slots.local
      old == ScribeOf(s, this)
      holder == O(s, v).slots.element
      freed == IF old = Null THEN s ELSE SetSlots(s, old, [element |-> Null])
      held == SetSlots(IF v = Null THEN freed ELSE SetSlots(freed, v, [element |-> this]), this, [editContext |-> v])
  IN IF local \notin WebShadowHosts \cup {N("canvas")} /\ ~WebIsCustomName(local) THEN WebThrow(s, "NotSupportedError")
     ELSE IF v = Null THEN Ok(held, Undefined) ELSE IF holder = this THEN Ok(s, Undefined) ELSE IF holder # Null THEN WebThrow(s, "NotSupportedError") ELSE Ok(held, Undefined)
WebSlots_EditContext == {"text", "selectionStart", "selectionEnd", "characterBoundsRangeStart"}
EditContext_new(s, this, a) ==
  Ok(SetSlots(s, this, DeviceTarget @@ [text |-> a[1]["text"], selectionStart |-> a[1]["selectionStart"], selectionEnd |-> a[1]["selectionEnd"], characterBoundsRangeStart |-> IntV(0), rects |-> <<>>, element |-> Null]), this)
ScribeAt(text, offset) == IF NumLess(offset.value, NumFromInt(Len(text))) THEN NumToInt(offset.value) ELSE Len(text)
ScribeWritten(text, from, to, units) == SubSeq(text, 1, IntegerMin(from, to)) \o units \o SubSeq(text, IntegerMax(from, to) + 1, Len(text))
EditContext_updateText(s, this, a) ==
  LET text == O(s, this).slots.text.value IN Ok(SetSlots(s, this, [text |-> Str(ScribeWritten(text, ScribeAt(text, a[1]), ScribeAt(text, a[2]), a[3].value))]), Undefined)
EditContext_updateSelection(s, this, a) == Ok(SetSlots(s, this, [selectionStart |-> a[1], selectionEnd |-> a[2]]), Undefined)
\* The bounds of the control and the selection only place an input method's window.
EditContext_updateControlBounds(s, this, a) == Ok(s, Undefined)
EditContext_updateSelectionBounds(s, this, a) == Ok(s, Undefined)
EditContext_updateCharacterBounds(s, this, a) ==
  LET Copied(rect) == LET slots == O(s, rect).slots IN [x |-> slots.x, y |-> slots.y, width |-> slots.width, height |-> slots.height]
  IN Ok(SetSlots(s, this, [characterBoundsRangeStart |-> a[1], rects |-> [i \in DOMAIN a[2] |-> Copied(a[2][i])] \o <<>>]), Undefined)
EditContext_characterBounds(s, this, a) == LET made == GeometryMakeAll(s, "DOMRect", O(s, this).slots.rects) IN CreateArrayFromList(made.s, made.v)
EditContext_attachedElements(s, this, a) == LET element == O(s, this).slots.element IN CreateArrayFromList(s, IF element = Null THEN <<>> ELSE <<element>>)
WebSlots_TextFormat == {"rangeStart", "rangeEnd", "underlineStyle", "underlineThickness"}
TextFormat_new(s, this, a) ==
  Ok(SetSlots(s, this, [rangeStart |-> a[1]["rangeStart"], rangeEnd |-> a[1]["rangeEnd"], underlineStyle |-> a[1]["underlineStyle"], underlineThickness |-> a[1]["underlineThickness"]]), this)
TextFormatUpdateEvent_getTextFormats(s, this, a) == WebEventList(s, this, "textFormats")

\* The range of the document that an insertion into an editing host is about: the selection inside it, or its start.
ScribeRange(s, host) ==
  LET selected == WebPage(s).selected
      slots == O(s, selected).slots
      isIn == IF selected = Null THEN FALSE ELSE WebIsIncludingAncestor(s, host, slots.start.node) /\ WebIsIncludingAncestor(s, host, slots.end.node)
  IN WebAlloc(s, "StaticRange", IF isIn THEN [start |-> slots.start, end |-> slots.end] ELSE [start |-> WebPoint(host, 0), end |-> WebPoint(host, 0)])
ScribeAsk(s, host, kind, data, more) ==
  WebFireWith(s, host, "InputEvent", N("beforeinput"), more @@ [inputType |-> Str(kind), data |-> IF data = Absent THEN Null ELSE Str(data), view |-> WebWindowAt(s, WebPageOfNode(s, host)),
    bubbles |-> True, cancelable |-> True, composed |-> True])
\* Handles input for the EditContext of an editing host. A deletion takes the selection, or what a caret's step passes over.
ScribeEdit(s, host, kind, units, Reach(_, _)) ==
  LET range == IF units = <<>> \/ WebIsHtml(s, host, {N("canvas")}) THEN [s |-> s, v |-> Absent] ELSE ScribeRange(s, host)
      asked == ScribeAsk(range.s, host, kind, IF units = <<>> THEN Absent ELSE units, IF range.v = Absent THEN <<>> ELSE [targetRanges |-> <<range.v>>])
      context == ScribeOf(asked.s, host)
      slots == O(asked.s, context).slots
      text == slots.text.value
      start == ScribeAt(text, slots.selectionStart)
      end == ScribeAt(text, slots.selectionEnd)
      isCaret == start = end /\ units = <<>>
      from == IF isCaret THEN IntegerMin(start, Reach(text, start)) ELSE IntegerMin(start, end)
      to == IF isCaret THEN IntegerMax(start, Reach(text, start)) ELSE IntegerMax(start, end)
      caret == IntV(from + Len(units))
      put == SetSlots(asked.s, context, [text |-> Str(ScribeWritten(text, from, to, units)), selectionStart |-> caret, selectionEnd |-> caret])
      told == WebFireWith(put, context, "TextUpdateEvent", N("textupdate"), [updateRangeStart |-> IntV(from), updateRangeEnd |-> IntV(to), text |-> Str(units), selectionStart |-> caret, selectionEnd |-> caret])
  IN IF Val(asked) = False \/ context = Null THEN asked.s ELSE IF from = to /\ units = <<>> THEN asked.s ELSE told.s
\* A key for an editing host with an EditContext, which leaves lines, history and what it can't handle to the page.
ScribeKey(s, host, name, isTyped, modifiers) ==
  LET isWord == modifiers.ctrlKey = True \/ modifiers.altKey = True
      isShifted == modifiers.shiftKey = True
      isCommand == modifiers.ctrlKey = True \/ modifiers.metaKey = True
      Erase(isForward) == ScribeEdit(s, host, N("delete") \o (IF isWord THEN N("Word") ELSE N("Content")) \o (IF isForward THEN N("Forward") ELSE N("Backward")), <<>>, LAMBDA text, at : EditBeside(text, at, isForward, isWord))
      Ask(kind) == ScribeAsk(s, host, kind, Absent, <<>>).s
  IN CASE name = N("Backspace") -> Erase(FALSE)
       [] name = N("Delete") -> Erase(TRUE)
       [] name = N("Enter") -> Ask(IF isShifted THEN N("insertLineBreak") ELSE N("insertParagraph"))
       [] isCommand -> IF WebLower(name) = N("z") THEN Ask(IF isShifted THEN N("historyRedo") ELSE N("historyUndo")) ELSE IF WebLower(name) = N("y") THEN Ask(N("historyRedo")) ELSE s
       [] OTHER -> IF isTyped THEN ScribeEdit(s, host, N("insertText"), name, LAMBDA text, at : at) ELSE s
\* Moves the caret in an editing host.
CaretKeys == KeyArrows \cup {N("Home"), N("End")}
CaretKey(s, name, modifiers) ==
  LET isWord == modifiers.ctrlKey = True \/ modifiers.altKey = True
      alter == IF modifiers.shiftKey = True THEN SV("extend") ELSE SV("move")
      selection == WebSelection(s)
      Go(way, unit) == Selection_modify(selection.s, Val(selection), <<alter, way, unit>>).s
      across == IF isWord THEN SV("word") ELSE SV("character")
      edge == IF isWord THEN SV("documentboundary") ELSE SV("lineboundary")
  IN CASE name = N("ArrowLeft") -> Go(SV("left"), across) [] name = N("ArrowRight") -> Go(SV("right"), across) [] name = N("ArrowUp") -> Go(SV("backward"), SV("line"))
       [] name = N("ArrowDown") -> Go(SV("forward"), SV("line")) [] name = N("Home") -> Go(SV("backward"), edge) [] OTHER -> Go(SV("forward"), edge)
