\* Tables (HTML §4.9), and the output, progress and meter elements (§4.10.12 to §4.10.14).
WebTableRows(s, table) ==
  LET children == WebChildren(s, table)
      Under(names) == ConcatMap(children, LAMBDA x : IF WebIsHtml(s, x, names) THEN WebChildrenNamed(s, x, {N("tr")}) ELSE <<>>)
      body == ConcatMap(children, LAMBDA x : IF WebIsHtml(s, x, {N("tr")}) THEN <<x>> ELSE IF WebIsHtml(s, x, {N("tbody")}) THEN WebChildrenNamed(s, x, {N("tr")}) ELSE <<>>)
  IN Under({N("thead")}) \o body \o Under({N("tfoot")})
WebChildrenNamed(s, node, names) == SelectSeq(WebChildren(s, node), LAMBDA x : WebIsHtml(s, x, names))
WebTableNodes(s, root, filter) == IF filter.kind = "tableRows" THEN WebTableRows(s, root) ELSE WebChildrenNamed(s, root, filter.names)
WebNamedChildren(s, this, key, names) == WebSame(s, this, key, "HTMLCollection", [root |-> this, filter |-> [kind |-> "childrenNamed", names |-> names]])
HTMLTableElement_get_rows(s, this) == WebSame(s, this, "rows", "HTMLCollection", [root |-> this, filter |-> [kind |-> "tableRows"]])
HTMLTableElement_get_tBodies(s, this) == WebNamedChildren(s, this, "tBodies", {N("tbody")})
HTMLTableSectionElement_get_rows(s, this) == WebNamedChildren(s, this, "rows", {N("tr")})
HTMLTableRowElement_get_cells(s, this) == WebNamedChildren(s, this, "cells", {N("td"), N("th")})
WebTablePart(s, table, local) == LET found == WebChildrenNamed(s, table, {local}) IN IF found = <<>> THEN Null ELSE found[1]
WebDropPart(s, table, local) == LET part == WebTablePart(s, table, local) IN IF part = Null THEN s ELSE WebRemove(s, part)
\* Where a new head goes: before the first child that is neither a caption nor a colgroup.
WebHeadPlace(s, table) ==
  LET after == SelectSeq(WebElementChildren(s, table), LAMBDA x : ~WebIsHtml(s, x, {N("caption"), N("colgroup")})) IN IF after = <<>> THEN Null ELSE after[1]
WebPlacePart(s, table, local, part) ==
  WebPreInsert(s, part, table, IF local = N("caption") THEN O(s, table).slots.first ELSE IF local = N("thead") THEN WebHeadPlace(s, table) ELSE Null)
WebCreatePart(s, table, local) ==
  LET part == WebTablePart(s, table, local)
      made == WebNewHtml(s, O(s, table).slots.doc, local)
  IN IF part # Null THEN Ok(s, part) ELSE Ok(WebPlacePart(made.s, table, local, made.v).s, made.v)
WebSetPart(s, table, local, part) ==
  LET dropped == WebDropPart(s, table, local)
      r == WebPlacePart(dropped, table, local, part)
  IN IF part = Null THEN Ok(dropped, Undefined) ELSE IF ~WebIsHtml(s, part, {local}) THEN WebThrow(s, "HierarchyRequestError") ELSE IF IsAbrupt(r) THEN r ELSE Ok(r.s, Undefined)
HTMLTableElement_get_caption(s, this) == Ok(s, WebTablePart(s, this, N("caption")))
HTMLTableElement_set_caption(s, this, v) == WebSetPart(s, this, N("caption"), v)
HTMLTableElement_createCaption(s, this, a) == WebCreatePart(s, this, N("caption"))
HTMLTableElement_deleteCaption(s, this, a) == Ok(WebDropPart(s, this, N("caption")), Undefined)
HTMLTableElement_get_tHead(s, this) == Ok(s, WebTablePart(s, this, N("thead")))
HTMLTableElement_set_tHead(s, this, v) == WebSetPart(s, this, N("thead"), v)
HTMLTableElement_createTHead(s, this, a) == WebCreatePart(s, this, N("thead"))
HTMLTableElement_deleteTHead(s, this, a) == Ok(WebDropPart(s, this, N("thead")), Undefined)
HTMLTableElement_get_tFoot(s, this) == Ok(s, WebTablePart(s, this, N("tfoot")))
HTMLTableElement_set_tFoot(s, this, v) == WebSetPart(s, this, N("tfoot"), v)
HTMLTableElement_createTFoot(s, this, a) == WebCreatePart(s, this, N("tfoot"))
HTMLTableElement_deleteTFoot(s, this, a) == Ok(WebDropPart(s, this, N("tfoot")), Undefined)
HTMLTableElement_createTBody(s, this, a) ==
  LET bodies == WebChildrenNamed(s, this, {N("tbody")})
      made == WebNewHtml(s, O(s, this).slots.doc, N("tbody"))
  IN Ok(WebInsert(made.s, made.v, this, IF bodies = <<>> THEN Null ELSE O(s, bodies[Len(bodies)]).slots.next), made.v)
\* Inserts a new element at an index of a list of parent's children, and removes the one at an index.
WebInsertInto(s, parent, list, local, index) ==
  LET made == WebNewHtml(s, O(s, parent).slots.doc, local)
      at == NumToInt(index)
  IN IF at < -1 \/ at > Len(list) THEN WebThrow(s, "IndexSizeError") ELSE Ok(WebInsert(made.s, made.v, parent, IF at \in {-1, Len(list)} THEN Null ELSE list[at + 1]), made.v)
WebDeleteFrom(s, list, index) ==
  LET at == NumToInt(index) IN
  IF at < -1 \/ at >= Len(list) THEN WebThrow(s, "IndexSizeError") ELSE IF list = <<>> THEN Ok(s, Undefined) ELSE Ok(WebRemove(s, list[IF at = -1 THEN Len(list) ELSE at + 1]), Undefined)
HTMLTableElement_insertRow(s, this, a) ==
  LET rows == WebTableRows(s, this)
      at == NumToInt(a[1].value)
      doc == O(s, this).slots.doc
      bodies == WebChildrenNamed(s, this, {N("tbody")})
      row == WebNewHtml(s, doc, N("tr"))
      made == WebNewHtml(row.s, doc, N("tbody"))
      body == IF bodies = <<>> THEN made.v ELSE bodies[Len(bodies)]
      s1 == WebInsert(IF bodies = <<>> THEN made.s ELSE row.s, row.v, body, Null)
  IN CASE at < -1 \/ at > Len(rows) -> WebThrow(s, "IndexSizeError")
       [] rows = <<>> -> Ok(IF bodies = <<>> THEN WebInsert(s1, body, this, Null) ELSE s1, row.v)
       [] at \in {-1, Len(rows)} -> Ok(WebInsert(row.s, row.v, O(s, rows[Len(rows)]).slots.parent, Null), row.v)
       [] OTHER -> Ok(WebInsert(row.s, row.v, O(s, rows[at + 1]).slots.parent, rows[at + 1]), row.v)
HTMLTableElement_deleteRow(s, this, a) == WebDeleteFrom(s, WebTableRows(s, this), a[1].value)
HTMLTableSectionElement_insertRow(s, this, a) == WebInsertInto(s, this, WebChildrenNamed(s, this, {N("tr")}), N("tr"), a[1].value)
HTMLTableSectionElement_deleteRow(s, this, a) == WebDeleteFrom(s, WebChildrenNamed(s, this, {N("tr")}), a[1].value)
HTMLTableRowElement_insertCell(s, this, a) == WebInsertInto(s, this, WebChildrenNamed(s, this, {N("td"), N("th")}), N("td"), a[1].value)
HTMLTableRowElement_deleteCell(s, this, a) == WebDeleteFrom(s, WebChildrenNamed(s, this, {N("td"), N("th")}), a[1].value)
WebSections == {N("tbody"), N("tfoot"), N("thead")}
HTMLTableRowElement_get_rowIndex(s, this) ==
  LET parent == O(s, this).slots.parent
      table == IF WebIsHtml(s, parent, WebSections) THEN O(s, parent).slots.parent ELSE parent
  IN Ok(s, IntV(IF WebIsHtml(s, table, {N("table")}) THEN WebIndexIn(WebTableRows(s, table), this) - 1 ELSE -1))
HTMLTableRowElement_get_sectionRowIndex(s, this) ==
  LET parent == O(s, this).slots.parent IN
  Ok(s, IntV(IF WebIsHtml(s, parent, {N("table")}) THEN WebIndexIn(WebTableRows(s, parent), this) - 1
             ELSE IF WebIsHtml(s, parent, WebSections) THEN WebIndexIn(WebChildrenNamed(s, parent, {N("tr")}), this) - 1 ELSE -1))
HTMLTableCellElement_get_cellIndex(s, this) ==
  LET parent == O(s, this).slots.parent IN Ok(s, IntV(IF WebIsHtml(s, parent, {N("tr")}) THEN WebIndexIn(WebChildrenNamed(s, parent, {N("td"), N("th")}), this) - 1 ELSE -1))

\* An output element's slot fallback holds its default value override, which is Absent for null.
WebOutputText(s, output) == Val(Node_get_textContent(s, output))
WebOutputDefault(s, output) == LET fallback == WebSlotOr(s, output, "fallback", Absent) IN IF fallback = Absent THEN WebOutputText(s, output) ELSE fallback
WebOutputReset(s, output) == SetSlots(Node_set_textContent(s, output, WebOutputDefault(s, output)).s, output, [fallback |-> Absent])
HTMLOutputElement_get_type(s, this) == Ok(s, SV("output"))
HTMLOutputElement_get_value(s, this) == Ok(s, WebOutputText(s, this))
HTMLOutputElement_set_value(s, this, v) == Node_set_textContent(SetSlots(s, this, [fallback |-> WebOutputDefault(s, this)]), this, v)
HTMLOutputElement_get_defaultValue(s, this) == Ok(s, WebOutputDefault(s, this))
HTMLOutputElement_set_defaultValue(s, this, v) ==
  IF WebSlotOr(s, this, "fallback", Absent) = Absent THEN Node_set_textContent(s, this, v) ELSE Ok(SetSlots(s, this, [fallback |-> v]), Undefined)

\* A number that an attribute gives, or the default.
WebDoubleOr(s, element, name, default) ==
  LET text == WebAttrOrAbsent(s, element, name)
      number == IF text = Absent THEN Absent ELSE WebParseFloat(text)
  IN IF number = Absent THEN default ELSE number
WebAtLeast(number, least) == IF NumLess(number, least) THEN least ELSE number
WebAtMost(number, most) == IF NumLess(most, number) THEN most ELSE number
WebProgressMax(s, bar) == LET max == WebDoubleOr(s, bar, N("max"), OneNum) IN IF NumLess(PosZero, max) THEN max ELSE OneNum
WebProgressValue(s, bar) == WebAtMost(WebAtLeast(WebDoubleOr(s, bar, N("value"), PosZero), PosZero), WebProgressMax(s, bar))
HTMLProgressElement_get_value(s, this) == Ok(s, Num(WebProgressValue(s, this)))
HTMLProgressElement_get_position(s, this) ==
  Ok(s, IF WebHasAttr(s, this, N("value")) THEN Num(NumDivide(WebProgressValue(s, this), WebProgressMax(s, this))) ELSE IntV(-1))
WebMeter(s, meter) ==
  LET min == WebDoubleOr(s, meter, N("min"), PosZero)
      max == WebAtLeast(WebDoubleOr(s, meter, N("max"), OneNum), min)
      Within(number, least) == WebAtMost(WebAtLeast(number, least), max)
      low == Within(WebDoubleOr(s, meter, N("low"), min), min)
      middle == NumDivide(NumAdd(min, max), NumFromInt(2))
  IN [min |-> min, max |-> max, low |-> low, value |-> Within(WebDoubleOr(s, meter, N("value"), PosZero), min),
      high |-> Within(WebDoubleOr(s, meter, N("high"), max), low), optimum |-> Within(WebDoubleOr(s, meter, N("optimum"), middle), min)]
HTMLMeterElement_get_value(s, this) == Ok(s, Num(WebMeter(s, this).value))
HTMLMeterElement_get_min(s, this) == Ok(s, Num(WebMeter(s, this).min))
HTMLMeterElement_get_max(s, this) == Ok(s, Num(WebMeter(s, this).max))
HTMLMeterElement_get_low(s, this) == Ok(s, Num(WebMeter(s, this).low))
HTMLMeterElement_get_high(s, this) == Ok(s, Num(WebMeter(s, this).high))
HTMLMeterElement_get_optimum(s, this) == Ok(s, Num(WebMeter(s, this).optimum))

\* Text control selections (§4.10.20), which the slot selection holds as [start, end, direction].
WebCanSelect(s, node) == ~WebIsHtml(s, node, {N("input")}) \/ WebInputType(s, node) \in {N("text"), N("search"), N("tel"), N("url"), N("password")}
WebTextOf(s, node) == Val(IF WebIsHtml(s, node, {N("input")}) THEN HTMLInputElement_get_value(s, node) ELSE HTMLTextAreaElement_get_value(s, node)).value
WebFewer(x, y) == IF x < y THEN x ELSE y
WebSelectionOf(s, node) ==
  LET kept == WebSlotOr(s, node, "selection", [start |-> 0, end |-> 0, direction |-> "none"])
      size == Len(EditTextOf(s, node))
  IN [kept EXCEPT !.start = WebFewer(kept.start, size), !.end = WebFewer(kept.end, size)]
WebSelectText(s, node, from, to, direction) ==
  LET size == Len(EditTextOf(s, node))
      last == WebFewer(to, size)
      next == [start |-> WebFewer(from, last), end |-> last, direction |-> direction]
      s1 == SetSlots(s, node, [selection |-> next])
      s2 == WebAddTimer(s1, NumFromInt(0), [kind |-> "event", target |-> node, iface |-> "Event", type |-> N("select"), init |-> [bubbles |-> True]]).s
      s3 == WebAddTimer(SetSlots(s2, node, [isChanging |-> TRUE]), NumFromInt(0), [kind |-> "selectionChanged", element |-> node]).s
  IN IF next = WebSelectionOf(s, node) THEN s1 ELSE IF WebFlag(s, node, "isChanging") THEN s2 ELSE s3
WebDirectionOf(units) == IF units = N("backward") THEN "backward" ELSE IF units = N("forward") THEN "forward" ELSE "none"
WebTextOffset(v) == IF v \in {Null, Absent} THEN 0 ELSE IF NumLess(NumFromInt(2147483647), v.value) THEN 2147483647 ELSE NumToInt(v.value)
WebGetSelection(s, node, v) == Ok(s, IF WebCanSelect(s, node) THEN v ELSE Null)
WebSetSelection(s, node, from, to, direction) == IF WebCanSelect(s, node) THEN Ok(WebSelectText(s, node, from, to, direction), Undefined) ELSE WebThrow(s, "InvalidStateError")
WebSetStart(s, node, v) ==
  LET now == WebSelectionOf(s, node)
      start == WebTextOffset(v)
  IN WebSetSelection(s, node, start, IF now.end < start THEN start ELSE now.end, now.direction)
WebSetEnd(s, node, v) == LET now == WebSelectionOf(s, node) IN WebSetSelection(s, node, now.start, WebTextOffset(v), now.direction)
WebSetDirection(s, node, v) == LET now == WebSelectionOf(s, node) IN WebSetSelection(s, node, now.start, now.end, IF v = Null THEN "none" ELSE WebDirectionOf(v.value))
WebSetRange(s, node, a) == WebSetSelection(s, node, WebTextOffset(a[1]), WebTextOffset(a[2]), IF a[3] \in {Null, Absent} THEN "none" ELSE WebDirectionOf(a[3].value))
WebDirectionText(now) == CASE now.direction = "none" -> SV("none") [] now.direction = "forward" -> SV("forward") [] OTHER -> SV("backward")
WebReplaceRange(s, node, a) ==
  LET now == WebSelectionOf(s, node)
      units == WebTextOf(s, node)
      isWhole == Len(a) = 1 \/ (IF Len(a) = 1 THEN TRUE ELSE a[2] = Absent)
      from == IF isWhole THEN now.start ELSE WebTextOffset(a[2])
      to == IF isWhole THEN now.end ELSE WebTextOffset(a[3])
      start == WebFewer(from, Len(units))
      end == WebFewer(to, Len(units))
      text == a[1].value
      last == start + Len(text)
      mode == IF isWhole THEN SV("preserve") ELSE a[4]
      Moved(at, inside) == IF at > end THEN at + last - end ELSE IF at > start THEN inside ELSE at
      s1 == SetSlots(s, node, [value |-> SubSeq(units, 1, start) \o text \o SubSeq(units, end + 1, Len(units)), isDirty |-> TRUE, isEdited |-> FALSE])
  IN CASE ~WebCanSelect(s, node) -> WebThrow(s, "InvalidStateError")
       [] from > to -> WebThrow(s, "IndexSizeError")
       [] mode = SV("select") -> Ok(WebSelectText(s1, node, start, last, "none"), Undefined)
       [] mode = SV("start") -> Ok(WebSelectText(s1, node, start, start, "none"), Undefined)
       [] mode = SV("end") -> Ok(WebSelectText(s1, node, last, last, "none"), Undefined)
       [] OTHER -> Ok(WebSelectText(s1, node, Moved(now.start, start), Moved(now.end, last), "none"), Undefined)
HTMLInputElement_select(s, this, a) ==
  IF WebCanSelect(s, this) \/ WebInputType(s, this) \in {N("email"), N("number")} THEN Ok(WebSelectText(s, this, 0, Len(EditTextOf(s, this)), "none"), Undefined) ELSE Ok(s, Undefined)
HTMLInputElement_get_selectionStart(s, this) == WebGetSelection(s, this, IntV(WebSelectionOf(s, this).start))
HTMLInputElement_get_selectionEnd(s, this) == WebGetSelection(s, this, IntV(WebSelectionOf(s, this).end))
HTMLInputElement_get_selectionDirection(s, this) == WebGetSelection(s, this, WebDirectionText(WebSelectionOf(s, this)))
HTMLInputElement_set_selectionStart(s, this, v) == WebSetStart(s, this, v)
HTMLInputElement_set_selectionEnd(s, this, v) == WebSetEnd(s, this, v)
HTMLInputElement_set_selectionDirection(s, this, v) == WebSetDirection(s, this, v)
HTMLInputElement_setSelectionRange(s, this, a) == WebSetRange(s, this, a)
HTMLInputElement_setRangeText(s, this, a) == WebReplaceRange(s, this, a)
HTMLTextAreaElement_select(s, this, a) == Ok(WebSelectText(s, this, 0, Len(WebTextOf(s, this)), "none"), Undefined)
HTMLTextAreaElement_get_selectionStart(s, this) == HTMLInputElement_get_selectionStart(s, this)
HTMLTextAreaElement_get_selectionEnd(s, this) == HTMLInputElement_get_selectionEnd(s, this)
HTMLTextAreaElement_get_selectionDirection(s, this) == HTMLInputElement_get_selectionDirection(s, this)
HTMLTextAreaElement_set_selectionStart(s, this, v) == WebSetStart(s, this, v)
HTMLTextAreaElement_set_selectionEnd(s, this, v) == WebSetEnd(s, this, v)
HTMLTextAreaElement_set_selectionDirection(s, this, v) == WebSetDirection(s, this, v)
HTMLTextAreaElement_setSelectionRange(s, this, a) == WebSetRange(s, this, a)
HTMLTextAreaElement_setRangeText(s, this, a) == WebReplaceRange(s, this, a)
