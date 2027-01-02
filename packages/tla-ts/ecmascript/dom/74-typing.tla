\* What a user types into text controls (HTML §4.10.5.5, §4.10.18 and Input Events §5). A control that a user edits keeps the text as typed in
\* its slot typed, since a number's value has no text that isn't a number, and the value from before the edit in wasValue.
EditIsText(s, node) ==
  IF WebIsHtml(s, node, {N("textarea")}) THEN TRUE ELSE IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \in {N("text"), N("search"), N("tel"), N("url"), N("email"), N("password"), N("number")} ELSE FALSE
EditTextOf(s, node) ==
  LET value == WebTextOf(s, node)
      typed == WebSlotOr(s, node, "typed", Absent)
  IN IF WebIsHtml(s, node, {N("textarea")}) \/ typed = Absent THEN value ELSE IF WebSanitize(s, node, WebInputType(s, node), typed) = value THEN typed ELSE value
EditRange(s, node) ==
  LET kept == WebSlotOr(s, node, "selection", [start |-> 0, end |-> 0, direction |-> "none"])
      size == Len(EditTextOf(s, node))
  IN [kept EXCEPT !.start = WebFewer(@, size), !.end = WebFewer(@, size)]
\* The place of a caret in a text field. One at the end of a text is on the side where lines of the field's direction end, as in browsers.
FieldCaret(one, isEnd, isRtl) ==
  LET isFirst == isRtl # (one.mode = N("sideways-lr"))
  IN IF ~isEnd THEN one ELSE IF ModeIsTall(one.mode) THEN [one EXCEPT !.y = IF isFirst THEN @ ELSE @ + one.h, !.h = 0] ELSE [one EXCEPT !.x = IF isFirst THEN @ ELSE @ + one.w, !.w = 0]
\* Scrolls a focused text field to its caret, as browsers do when it gets the focus and when its user edits it.
FieldShown(s, node, how) ==
  LET range == EditRange(s, node)
      caret == IF range.direction = "backward" THEN range.start ELSE range.end
      isEnd == caret > 0 /\ caret = Len(EditTextOf(s, node))
      got == ViewOf(s, node)
      boxes == ViewTextBoxes(got, got.s, LayoutPseudo(node, N("::marker")), IF isEnd THEN 0 ELSE caret, caret)
      place == ViewBounds(ViewBoxes(got, <<FieldCaret(boxes[Len(boxes)], isEnd, LayoutValues(got, node)[N("direction")] = N("rtl"))>>))
  IN IF WebFocusedOf(s, node) # node THEN s ELSE IF got.cx = Absent THEN got.s ELSE IF got.own = <<>> \/ boxes = <<>> THEN got.s
     ELSE WebInPage(got.s, WebPageOfNode(s, node), LAMBDA t : ViewShowWithin([got EXCEPT !.s = t], node, place, [behavior |-> N("auto")] @@ how)).s
FieldTyped(s, node) == FieldShown(s, node, [block |-> "nearest", inline |-> "nearest", isNearest |-> FALSE])
\* An input that loses the focus shows the start of its text again.
FieldRewound(s, node) == IF WebIsHtml(s, node, {N("input")}) /\ WebSlotOr(s, node, "scroll", <<0, 0>>) # <<0, 0>> THEN ViewSetPosition(s, node, LAMBDA now : 0, LAMBDA now : 0).s ELSE s
\* Tells of a selection that a user changed.
EditSelectAs(s, node, range) ==
  LET set == SetSlots(s, node, [selection |-> range])
      s1 == WebAddTimer(SetSlots(set, node, [isChanging |-> TRUE]), NumFromInt(0), [kind |-> "selectionChanged", element |-> node]).s
      s2 == IF range.start = range.end \/ ~WebCanSelect(s, node) THEN s1 ELSE WebAddTimer(s1, NumFromInt(0), [kind |-> "event", target |-> node, iface |-> "Event", type |-> N("select"), init |-> [bubbles |-> True]]).s
  IN FieldTyped(IF range = EditRange(s, node) THEN set ELSE IF WebFlag(s, node, "isChanging") THEN set ELSE s2, node)
EditSelect(s, node, from, to) == EditSelectAs(s, node, [start |-> from, end |-> to, direction |-> "none"])
\* Moves the caret, which leaves the other end of the selection where it is when the move extends it.
EditCaretTo(s, node, at, isExtending) ==
  LET now == EditRange(s, node)
      anchor == IF now.direction = "backward" THEN now.end ELSE now.start
  IN EditSelectAs(s, node, IF ~isExtending THEN [start |-> at, end |-> at, direction |-> "none"] ELSE IF at < anchor THEN [start |-> at, end |-> anchor, direction |-> "backward"] ELSE [start |-> anchor, end |-> at, direction |-> "forward"])
EditTell(s, node, isChange) ==
  LET told == WebFireWith(s, node, "Event", N("input"), [bubbles |-> True, composed |-> True]).s IN
  IF isChange THEN WebFireWith(SetSlots(told, node, [isJudged |-> TRUE]), node, "Event", N("change"), [bubbles |-> True]).s ELSE told
EditFire(s, target, type, kind, data) ==
  WebFireWith(s, target, "InputEvent", type, [inputType |-> Str(kind), data |-> IF data = Absent THEN Null ELSE Str(data), view |-> WebWindowAt(s, WebPageOfNode(s, target)), bubbles |-> True, cancelable |-> Bool(type = N("beforeinput")), composed |-> True])
\* Asks a page whether an edit may be, with the obsolete event textInput for what is a text (UI Events §3.7 and its Text Event).
EditAsk(s, target, kind, data, text) ==
  LET before == EditFire(s, target, N("beforeinput"), kind, data)
      isTold == text # Absent
      told == WebFireWith(before.s, target, "TextEvent", N("textInput"), [data |-> Str(text), view |-> WebWindowAt(s, WebPageOfNode(s, target)), bubbles |-> True, cancelable |-> True, composed |-> True])
  IN IF Val(before) = False \/ ~isTold THEN before ELSE told
EditPut(s, node, start, end, units) ==
  LET old == EditTextOf(s, node)
      text == SubSeq(old, 1, start) \o units \o SubSeq(old, end + 1, Len(old))
      isArea == WebIsHtml(s, node, {N("textarea")})
      value == IF isArea THEN text ELSE WebSanitize(s, node, WebInputType(s, node), text)
      caret == start + Len(units)
      was == WebSlotOr(s, node, "wasValue", Absent)
  IN EditCaretTo(SetSlots(TrailMarked(s, node), node, [value |-> value, isDirty |-> TRUE, isEdited |-> TRUE, wasValue |-> IF was = Absent THEN WebTextOf(s, node) ELSE was, typed |-> IF isArea THEN Absent ELSE text]), node, caret, FALSE)
\* What of a text still fits in a control.
EditFitting(s, node, units) ==
  LET most == WebParseInteger(WebAttrOf(s, node, N("maxlength")))
      now == EditRange(s, node)
      room == NumToInt(most) - (Len(EditTextOf(s, node)) - (now.end - now.start))
      plain == IF WebIsHtml(s, node, {N("textarea")}) THEN units ELSE WebDropNewlines(units)
      kept == IF ~WebIsHtml(s, node, {N("input")}) THEN plain ELSE IF WebInputType(s, node) = N("number") THEN SelectSeq(plain, LAMBDA unit : unit \in 48..57 \cup {43, 45, 46, 69, 101}) ELSE plain
      isFree == IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) = N("number") ELSE FALSE
  IN IF most = Absent \/ isFree THEN kept ELSE IF NumLess(most, PosZero) \/ Len(kept) <= room THEN kept ELSE SubSeq(kept, 1, LayoutMax(0, room))
\* Whether an edit still reaches a control after the page's listeners ran.
EditIsOpen(s, node) == WebFocusedOf(s, node) = node /\ WebIsRendered(s, node)
EditInsert(s, node, kind, data, units) ==
  LET asked == EditAsk(s, node, kind, data, IF kind = N("insertLineBreak") THEN IF WebIsHtml(s, node, {N("textarea")}) THEN <<10>> ELSE Absent ELSE data)
      now == EditRange(asked.s, node)
      fitting == EditFitting(asked.s, node, units)
      put == EditPut(asked.s, node, now.start, now.end, fitting)
  IN IF Val(asked) = False \/ ~EditIsOpen(asked.s, node) THEN asked.s
     ELSE IF fitting = <<>> /\ now.start = now.end THEN asked.s ELSE EditFire(put, node, N("input"), kind, data).s
EditDelete(s, node, isBack, isWordAsked) ==
  LET isWord == isWordAsked /\ EditRange(s, node).start = EditRange(s, node).end
      kind == N("delete") \o (IF isWord THEN N("Word") ELSE N("Content")) \o (IF isBack THEN N("Backward") ELSE N("Forward"))
      asked == EditAsk(s, node, kind, Absent, Absent)
      now == EditRange(asked.s, node)
      units == EditTextOf(asked.s, node)
      isOne == now.start = now.end
      from == IF isOne /\ isBack THEN EditBeside(units, now.start, FALSE, isWord) ELSE now.start
      to == IF isOne /\ ~isBack THEN EditBeside(units, now.end, TRUE, isWord) ELSE now.end
  IN IF Val(asked) = False \/ from = to \/ ~EditIsOpen(asked.s, node) THEN asked.s ELSE EditFire(EditPut(asked.s, node, from, to, <<>>), node, N("input"), kind, Absent).s
\* The offset that a caret's step from another leads to, by a character or a word.
EditIsWord(unit) == unit \in 48..57 \cup 65..90 \cup 97..122 \cup {95} \/ unit > 127
EditBeside(units, at, isForward, isWord) ==
  LET size == Len(units)
      isPair == IF isForward THEN at + 2 <= size /\ (IF at < size THEN units[at + 1] \in 55296..56319 ELSE FALSE) ELSE at >= 2 /\ (IF at >= 1 THEN units[at] \in 56320..57343 ELSE FALSE)
      from == IF isForward THEN CaretRunEnd(units, at, "space") ELSE CaretRunStart(units, at, "space")
  IN IF isForward THEN IF at >= size THEN size ELSE IF ~isWord THEN at + (IF isPair THEN 2 ELSE 1) ELSE IF from >= size THEN size ELSE CaretRunEnd(units, from, CaretKind(units[from + 1]))
     ELSE IF at <= 0 THEN 0 ELSE IF ~isWord THEN at - (IF isPair THEN 2 ELSE 1) ELSE IF from = 0 THEN 0 ELSE CaretRunStart(units, from, CaretKind(units[from]))
\* The offset a line above or below another, at the same column.
EditByLine(units, at, isDown) ==
  LET before == SubSeq(units, 1, at)
      breaks == {i \in DOMAIN units : units[i] = 10}
      Latest(set) == IF set = {} THEN 0 ELSE CHOOSE i \in set : \A k \in set : i >= k
      Next(from) == LET set == {i \in breaks : i > from} IN IF set = {} THEN Len(units) + 1 ELSE CHOOSE i \in set : \A k \in set : i <= k
      start == Latest({i \in breaks : i <= at})
      column == at - start
      end == Next(at)
      upper == Latest({i \in breaks : i < start})
  IN IF isDown THEN IF end > Len(units) THEN Len(units) ELSE WebFewer(end + column, Next(end) - 1) ELSE IF start = 0 THEN 0 ELSE WebFewer(upper + column, start - 1)
EditKey(s, node, name, units, modifiers) ==
  LET now == EditRange(s, node)
      text == EditTextOf(s, node)
      isArea == WebIsHtml(s, node, {N("textarea")})
      isNumber == ~isArea /\ (IF isArea THEN FALSE ELSE WebInputType(s, node) = N("number"))
      isWord == modifiers.ctrlKey = True \/ modifiers.altKey = True
      isShifted == modifiers.shiftKey = True
      isPlain == modifiers.ctrlKey = False /\ modifiers.metaKey = False
      focus == IF now.direction = "backward" THEN now.start ELSE now.end
      isRange == now.start # now.end
      lineStart == LET breaks == {i \in DOMAIN text : text[i] = 10 /\ i <= focus} IN IF breaks = {} THEN 0 ELSE CHOOSE i \in breaks : \A k \in breaks : i >= k
      lineEnd == WebFirstOf(text, {10}, focus + 1) - 1
      Go(at) == EditCaretTo(s, node, at, isShifted)
      Sideways(isForward) == IF isRange /\ ~isShifted /\ ~isWord THEN Go(IF isForward THEN now.end ELSE now.start) ELSE Go(EditBeside(text, focus, isForward, isWord))
      isMutable == WebIsMutable(s, node)
  IN CASE name = N("ArrowLeft") -> Sideways(FALSE) [] name = N("ArrowRight") -> Sideways(TRUE)
       [] name \in {N("ArrowUp"), N("ArrowDown")} -> IF isNumber THEN IF isMutable THEN EditSteps(s, node, name = N("ArrowUp")) ELSE s ELSE IF isArea THEN Go(EditByLine(text, focus, name = N("ArrowDown"))) ELSE Go(IF name = N("ArrowUp") THEN 0 ELSE Len(text))
       [] name = N("Home") -> Go(IF isWord THEN 0 ELSE lineStart) [] name = N("End") -> Go(IF isWord THEN Len(text) ELSE lineEnd)
       [] WebLower(name) = N("a") /\ ~isPlain -> EditSelect(s, node, 0, Len(text))
       [] ~isMutable -> IF name = N("Enter") /\ ~isArea THEN KeySubmits(s, node) ELSE s
       [] name = N("Backspace") -> EditDelete(s, node, TRUE, isWord) [] name = N("Delete") -> EditDelete(s, node, FALSE, isWord)
       [] name = N("Enter") ->
            LET put == EditInsert(s, node, N("insertLineBreak"), Absent, IF isArea THEN <<10>> ELSE <<>>)
                asked == EditFire(s, node, N("beforeinput"), N("insertLineBreak"), Absent)
            IN IF isArea THEN put ELSE IF Val(asked) = False THEN asked.s ELSE KeySubmits(asked.s, node)
       [] KeyIsPrinted(units) /\ isPlain -> EditInsert(s, node, N("insertText"), name, name)
       [] OTHER -> s
EditSteps(s, node, isUp) ==
  LET units == WebTextOf(s, node)
      asked == IF WebInputType(s, node) = N("number") THEN EditAsk(s, node, N("insertReplacementText"), Absent, Absent) ELSE Ok(s, True)
      isAny == WebStepOf(asked.s, node) = Absent
      stepped == WebStepBy(SetSlots(asked.s, node, [typed |-> Absent]), node, IntV(1), isUp)
  IN IF Val(asked) = False \/ isAny \/ ~WebIsConnected(asked.s, node) \/ WebIsDisabled(asked.s, node) THEN asked.s ELSE IF WebTextOf(stepped.s, node) = units THEN stepped.s ELSE EditTell(stepped.s, node, TRUE)
\* The change event of a control that its user edited, when the focus leaves it or a key submits its form.
WebChangeOnBlur(s, element) ==
  LET was == IF WebIsHtml(s, element, {N("input"), N("textarea")}) THEN WebSlotOr(s, element, "wasValue", Absent) ELSE Absent
      s1 == SetSlots(s, element, [wasValue |-> Absent, isJudged |-> TRUE])
  IN IF was = Absent THEN s ELSE IF was = WebTextOf(s, element) THEN SetSlots(s, element, [wasValue |-> Absent]) ELSE WebFireWith(s1, element, "Event", N("change"), [bubbles |-> True]).s

\* What Enter does, which makes no element in a host for plain text.
EditEnters(editable, isShifted) == IF isShifted \/ WebLower(editable) = N("plaintext-only") THEN N("insertLineBreak") ELSE N("insertParagraph")
\* A key in an editing host (execCommand §4).
EditHosted(s, host, name, isShifted, isWordAsked) ==
  LET isWord == isWordAsked /\ (IF WebPage(s).selected = Null THEN TRUE ELSE WebIsCollapsed(s, WebPage(s).selected))
      kind == CASE name = N("Backspace") -> IF isWord THEN N("deleteWordBackward") ELSE N("deleteContentBackward") [] name = N("Delete") -> IF isWord THEN N("deleteWordForward") ELSE N("deleteContentForward") [] name = N("Enter") -> EditEnters(WebAttrOr(s, host, N("contenteditable"), <<>>), isShifted) [] OTHER -> N("insertText")
      isInsert == kind = N("insertText")
      asked == EditAsk(s, host, kind, IF isInsert THEN name ELSE Absent, IF isInsert THEN name ELSE IF name = N("Enter") THEN <<10>> ELSE Absent)
  IN IF Val(asked) = False THEN asked.s ELSE EditApply(asked.s, host, kind, name)
\* https://w3c.github.io/editing/docs/execCommand/#canonical-space-sequence
EditSpaces(size, isStart, isEnd) ==
  LET first == IF isStart THEN 160 ELSE 32
      last == IF isEnd THEN 160 ELSE 32
  IN CASE size = 0 -> <<>> [] size = 1 -> <<IF isStart \/ isEnd THEN 160 ELSE 32>> [] size = 2 -> <<first, IF isStart /\ ~isEnd THEN 32 ELSE 160>>
       [] size = 3 -> <<first, IF isStart /\ isEnd THEN 32 ELSE 160, last>> [] OTHER -> <<first, IF isStart THEN 32 ELSE 160>> \o EditSpaces(size - 2, isStart, isEnd)
\* Keeps the spaces around an edited place from collapsing, where its style would collapse them.
EditSpaced(s, node, offset, isSpace) ==
  LET units == O(s, node).slots.data
      others == {i \in DOMAIN units : units[i] \notin {32, 160}}
      before == {i \in others : i <= offset}
      after == {i \in others : i > offset}
      from == IF before = {} THEN 0 ELSE CHOOSE i \in before : \A j \in before : j <= i
      to == IF after = {} THEN Len(units) ELSE (CHOOSE i \in after : \A j \in after : i <= j) - 1
      hasDouble == \E i \in (from + 1)..(to - 1) : units[i] = 32 /\ units[i + 1] = 32
      got == ViewOf(s, node)
      lines == CaretLinesAround(got, node)
      start == CaretOf(got.s, lines, WebPoint(node, from))
      end == CaretOf(got.s, lines, WebPoint(node, to))
      isBare == lines = <<>>
      spaces == EditSpaces(to - from, IF isBare THEN TRUE ELSE start.at = 0, IF isBare THEN TRUE ELSE end.at = Len(lines[end.line].items))
  IN IF from = to \/ (hasDouble /\ ~isSpace) THEN s ELSE IF got.cx = Absent THEN s ELSE IF JoinSpacing(got, node)[1] \notin {N("collapse"), N("preserve-breaks")} \/ spaces = SubSeq(units, from + 1, to) THEN s
     ELSE WebReplaceData(got.s, node, from, to - from, spaces).s
\* Does so for the texts beside a place between nodes. A new line leaves the one before it as it is.
EditSpacedBeside(s, place, kind) ==
  LET kids == WebChildren(s, place.node)
      hasAfter == place.offset < Len(kids) /\ kind # N("insertParagraph")
      hasBefore == place.offset > 0 /\ kind \notin {N("insertParagraph"), N("insertLineBreak")}
      after == IF ~hasAfter THEN s ELSE IF WebIs(s, kids[place.offset + 1], "Text") THEN EditSpaced(s, kids[place.offset + 1], 0, FALSE) ELSE s
  IN IF ~hasBefore THEN after ELSE IF WebIs(s, kids[place.offset], "Text") THEN EditSpaced(after, kids[place.offset], Len(O(s, kids[place.offset]).slots.data), FALSE) ELSE after
EditAt(s, point) == LET selection == WebSelection(s) IN Selection_collapse(selection.s, Val(selection), <<point.node, IntV(point.offset)>>).s
EditIsBare(s, host) ==
  LET slots == O(s, WebPage(s).selected).slots IN
  IF WebPage(s).selected = Null THEN TRUE ELSE ~WebIsIncludingAncestor(s, host, slots.start.node) \/ ~WebIsIncludingAncestor(s, host, slots.end.node)
EditHasRange(s, host) == IF EditIsBare(s, host) THEN FALSE ELSE LET slots == O(s, WebPage(s).selected).slots IN slots.start # slots.end
\* Deletes what is selected in an editing host and joins the lines around it. The selection is then a caret in the host.
EditCleared(s, host) ==
  LET range == WebPage(s).selected
      slots == O(s, range).slots
      cut == Range_deleteContents(s, range, <<>>).s
      joined == JoinCut(cut, host, slots.start, slots.end)
  IN IF EditIsBare(s, host) THEN EditAt(s, WebPoint(host, 0)) ELSE IF slots.start = slots.end THEN s ELSE IF joined = Absent THEN cut ELSE EditAt(joined.s, joined.at)
\* Changes an editing host at the selection, and tells of it. The text is only what insertText inserts.
EditApply(s, host, kind, text) ==
  LET isBack == kind \in {N("deleteContentBackward"), N("deleteWordBackward")}
      isWord == kind \in {N("deleteWordBackward"), N("deleteWordForward")}
      At(state, node, offset) == EditAt(state, WebPoint(node, offset))
      isRange == EditHasRange(s, host)
      cleared == EditCleared(s, host)
      point == O(cleared, WebPage(cleared).selected).slots.start
      isText == WebIs(cleared, point.node, "Text")
      units == IF isText THEN O(cleared, point.node).slots.data ELSE <<>>
      made == WebNewText(cleared, O(cleared, host).slots.doc, text)
      kids == WebChildren(cleared, point.node)
      inserted == IF isText THEN At(WebReplaceData(cleared, point.node, point.offset, 0, text).s, point.node, point.offset + Len(text))
                  ELSE At(WebInsert(made.s, made.v, point.node, IF point.offset < Len(kids) THEN kids[point.offset + 1] ELSE Null), made.v, Len(text))
      from == IF isBack THEN EditBeside(units, point.offset, FALSE, isWord) ELSE point.offset
      to == IF isBack THEN point.offset ELSE EditBeside(units, point.offset, TRUE, isWord)
      beside == JoinBeside(cleared, host, point, isBack, isWord)
      isBreak == kind = N("deleteContentForward") /\ from # to /\ units[from + 1] = 10 /\ beside # Absent
      broken == ParaBroken(cleared, host, point, kind = N("insertParagraph"))
      changed ==
        CASE kind = N("insertText") -> inserted
          [] kind \in {N("insertParagraph"), N("insertLineBreak")} -> At(broken.s, broken.at.node, broken.at.offset)
          [] isRange -> cleared
          [] isText /\ ~isWord /\ from # to /\ ~isBreak -> At(WebReplaceData(cleared, point.node, from, to - from, <<>>).s, point.node, from)
          [] beside = Absent -> cleared
          [] OTHER -> At(beside.s, beside.at.node, beside.at.offset)
      place == O(changed, WebPage(changed).selected).slots.start
      spaced ==
        IF ~WebIs(changed, place.node, "Text") THEN EditSpacedBeside(changed, place, kind) ELSE IF kind = N("insertParagraph") /\ 32 \notin Range(O(changed, place.node).slots.data) THEN changed ELSE IF kind # N("insertText") THEN EditSpaced(changed, place.node, place.offset, FALSE)
        ELSE EditSpaced(EditSpaced(changed, place.node, place.offset, 32 \in Range(text)), place.node, place.offset - Len(text), FALSE)
      edited == IF WebIs(changed, place.node, "Text") THEN At(spaced, place.node, place.offset) ELSE spaced
      doc == O(s, host).slots.doc
      waiting == DressWaiting(s, doc)
      isDressed == kind = N("insertText") /\ DOMAIN waiting.states \cup DOMAIN waiting.values # {}
      dressed == IF isDressed THEN DressTyped(edited, [name |-> <<>>, isCss |-> WebSlotOr(s, doc, "isCssStyled", FALSE), host |-> host], waiting, Len(text)) ELSE edited
  IN EditFire(dressed, host, N("input"), kind, IF kind = N("insertText") THEN text ELSE Absent).s
