\* Input values as numbers and dates, steps, and constraint validation (HTML §4.10.5.3 to §4.10.5.5 and
\* §4.10.20).
WebNumberTypes == {N("date"), N("month"), N("week"), N("time"), N("datetime-local"), N("number"), N("range")}
WebDayTime(units) ==
  LET fraction == Len(units) > 8 IN
  MakeTime(NumFromInt(WebNumberAt(units, 1, 2)), NumFromInt(WebNumberAt(units, 4, 2)), NumFromInt(IF Len(units) > 5 THEN WebNumberAt(units, 7, 2) ELSE 0),
           NumFromInt(IF fraction THEN WebNumberAt(SubSeq(units, 10, Len(units)) \o <<48, 48, 48>>, 1, 3) ELSE 0))
WebDateDay(units) ==
  LET n == WebYearSize(units) IN MakeDay(NumFromInt(WebNumberAt(units, 1, n)), NumFromInt(WebNumberAt(units, n + 2, 2) - 1), NumFromInt(WebNumberAt(units, n + 5, 2)))
\* The day of the Monday that starts an ISO week.
WebWeekDay(year, week) ==
  LET fourth == NumToInt(MakeDay(NumFromInt(year), PosZero, NumFromInt(4))) IN fourth - ((fourth + 3) % 7) + 7 * (week - 1)
\* A value as a number, or Absent.
WebValueNumber(type, units) ==
  LET n == WebYearSize(units)
      local == WebLocalTime(units)
      split == CHOOSE i \in DOMAIN local : local[i] = 84
  IN CASE type \in {N("number"), N("range")} -> IF WebIsFloat(units) THEN StrToNum(units) ELSE Absent
       [] type = N("date") -> IF WebIsDate(units) THEN MakeDate(WebDateDay(units), PosZero) ELSE Absent
       [] type = N("month") -> IF WebIsMonth(units) THEN NumFromInt((WebNumberAt(units, 1, n) - 1970) * 12 + WebNumberAt(units, n + 2, 2) - 1) ELSE Absent
       [] type = N("week") -> IF WebIsWeek(units) THEN MakeDate(NumFromInt(WebWeekDay(WebNumberAt(units, 1, n), WebNumberAt(units, n + 3, 2))), PosZero) ELSE Absent
       [] type = N("time") -> IF WebIsTime(units) THEN WebDayTime(units) ELSE Absent
       [] type = N("datetime-local") -> IF local = <<>> THEN Absent ELSE MakeDate(WebDateDay(SubSeq(local, 1, split - 1)), WebDayTime(SubSeq(local, split + 1, Len(local))))
       [] OTHER -> Absent
WebPadded(n, size) == LET text == NumToString(NumFromInt(n)) IN [i \in 1..(IF Len(text) < size THEN size - Len(text) ELSE 0) |-> 48] \o text
WebYearText(year, month) == WebPadded(year, 4) \o <<45>> \o WebPadded(month + 1, 2)
WebDateText(fields) == WebYearText(fields.year, fields.month) \o <<45>> \o WebPadded(fields.date, 2)
WebTimeText(fields) ==
  WebPadded(fields.hour, 2) \o <<58>> \o WebPadded(fields.minute, 2)
  \o (IF fields.second = 0 /\ fields.ms = 0 THEN <<>> ELSE <<58>> \o WebPadded(fields.second, 2)) \o (IF fields.ms = 0 THEN <<>> ELSE <<46>> \o WebPadded(fields.ms, 3))
\* A number as a value, which is empty where the type has no value for it.
WebNumberValue(type, n) ==
  LET fields == DateFields(n)
      day == Day(n)
      thursday == DateFields(NumMultiply(NumFromInt(day - ((day + 3) % 7) + 3), NumFromInt(MsPerDay)))
      months == NumToInt(n)
      isYear == NumIsFinite(n) /\ (type = N("time") \/ (type = N("month") /\ NumLess(NumAbs(n), NumFromInt(3285488))) \/ (type # N("month") /\ NumLess(NumAbs(n), StrToNum(N("8640000000000001")))))
  IN CASE type \in {N("number"), N("range")} -> NumToString(n)
       [] ~isYear -> <<>>
       [] type = N("month") -> IF 1970 + (months \div 12) < 1 THEN <<>> ELSE WebYearText(1970 + (months \div 12), months % 12)
       [] type = N("time") -> WebTimeText(DateFields(NumFromInt(NumModInt(n, MsPerDay))))
       [] fields.year < 1 -> <<>>
       [] type = N("date") -> WebDateText(fields)
       [] type = N("week") -> WebPadded(thursday.year, 4) \o <<45, 87>> \o WebPadded((Day(NumMultiply(NumFromInt(day - ((day + 3) % 7) + 3), NumFromInt(MsPerDay))) - DayFromYear(thursday.year)) \div 7 + 1, 2)
       [] OTHER -> WebDateText(fields) \o <<84>> \o WebTimeText(fields)

\* The minimum, maximum, step and step base.
WebBound(s, node, name) ==
  LET type == WebInputType(s, node)
      n == WebValueNumber(type, WebAttrOf(s, node, name))
  IN IF n = Absent /\ type = N("range") THEN NumFromInt(IF name = N("min") THEN 0 ELSE 100) ELSE n
WebStepScale(type) ==
  CASE type = N("date") -> 86400000 [] type = N("week") -> 604800000 [] type \in {N("time"), N("datetime-local")} -> 1000 [] OTHER -> 1
WebStepOf(s, node) ==
  LET type == WebInputType(s, node)
      text == WebAttrOrAbsent(s, node, N("step"))
      n == IF text = Absent THEN Absent ELSE WebParseFloat(text)
      default == IF type \in {N("time"), N("datetime-local")} THEN 60 ELSE 1
      isWhole == type \notin {N("number"), N("range")}
      used == IF n = Absent THEN NumFromInt(default) ELSE IF ~NumLess(PosZero, n) THEN NumFromInt(default) ELSE n
      scaled == NumMultiply(used, NumFromInt(WebStepScale(type)))
      rounded == MathFloor(NumAdd(scaled, NumDivide(NumFromInt(1), NumFromInt(2))))
      \* A time's step counts whole milliseconds, a date's whole days.
      unit == IF type \in {N("date"), N("month"), N("week")} THEN NumFromInt(WebStepScale(type)) ELSE NumFromInt(1)
      whole == NumMultiply(MathFloor(NumAdd(NumDivide(scaled, unit), NumDivide(NumFromInt(1), NumFromInt(2)))), unit)
  IN IF text # Absent /\ WebLower(IF text = Absent THEN <<>> ELSE text) = N("any") THEN Absent ELSE IF ~isWhole THEN scaled ELSE IF NumLess(whole, unit) THEN unit ELSE whole
WebStepBase(s, node) ==
  LET type == WebInputType(s, node)
      low == WebValueNumber(type, WebAttrOf(s, node, N("min")))
      value == WebValueNumber(type, WebAttrOf(s, node, N("value")))
  IN IF low # Absent THEN low ELSE IF value # Absent THEN value ELSE IF type = N("week") THEN NumFromInt(-259200000) ELSE PosZero
\* The multiple of the step from the base that is nearest to n, below it or above it by side.
WebAligned(n, base, step, side) ==
  LET steps == NumDivide(NumSubtract(n, base), step)
      near == MathFloor(NumAdd(steps, NumDivide(NumFromInt(1), NumFromInt(2))))
      isNear == NumLess(NumAbs(NumSubtract(steps, near)), StrToNum(N("5.9604644775390625e-8")))
      count == IF isNear THEN near ELSE IF side = "below" THEN MathFloor(steps) ELSE NumAdd(MathFloor(steps), NumFromInt(1))
  IN [isIt |-> isNear, v |-> IF isNear THEN n ELSE NumAdd(base, NumMultiply(count, step))]
\* Rounds away the error that adding steps to a decimal leaves.
WebTidied(n) == IF NumIsIntegral(n) THEN n ELSE StrToNum(NumToPrecision(n, 15))
WebStepBy(s, this, count, isUp) ==
  LET type == WebInputType(s, this)
      step == WebStepOf(s, this)
      base == WebStepBase(s, this)
      low == WebBound(s, this, N("min"))
      high == WebBound(s, this, N("max"))
      lowest == IF low = Absent THEN Absent ELSE WebAligned(low, base, step, "above").v
      highest == IF high = Absent THEN Absent ELSE WebAligned(high, base, step, "below").v
      isBarren == low # Absent /\ high # Absent /\ (NumLess(high, low) \/ NumLess(high, lowest))
      given == WebValueNumber(type, WebControlValue(s, this))
      start == IF given = Absent THEN PosZero ELSE given
      aligned == WebAligned(start, base, step, IF isUp THEN "above" ELSE "below")
      delta == NumMultiply(count.value, step)
      moved == IF ~aligned.isIt THEN aligned.v ELSE IF isUp THEN NumAdd(start, delta) ELSE NumSubtract(start, delta)
      above == IF low # Absent THEN IF NumLess(moved, low) THEN lowest ELSE moved ELSE moved
      clamped == IF high # Absent THEN IF NumLess(high, above) THEN highest ELSE above ELSE above
      isBack == IF isUp THEN NumLess(clamped, start) ELSE NumLess(start, clamped)
  IN IF type \notin WebNumberTypes \/ step = Absent THEN WebThrow(s, "InvalidStateError")
     ELSE IF isBarren \/ isBack THEN Ok(s, Undefined)
     ELSE Ok(WebSetControlValue(SetSlots(s, this, [isDirty |-> TRUE]), this, WebNumberValue(type, WebTidied(clamped))), Undefined)
HTMLInputElement_stepUp(s, this, a) == WebStepBy(s, this, a[1], TRUE)
HTMLInputElement_stepDown(s, this, a) == WebStepBy(s, this, a[1], FALSE)
HTMLInputElement_get_valueAsNumber(s, this) ==
  LET n == WebValueNumber(WebInputType(s, this), WebControlValue(s, this)) IN Ok(s, Num(IF WebInputType(s, this) \notin WebNumberTypes THEN NaN ELSE IF n = Absent THEN NaN ELSE n))
HTMLInputElement_set_valueAsNumber(s, this, v) ==
  LET type == WebInputType(s, this)
      n == v.value
      text == IF NumIsNaN(n) THEN <<>> ELSE WebNumberValue(type, n)
  IN IF ~NumIsNaN(n) /\ ~NumIsFinite(n) THEN ThrowTypeError(s) ELSE IF type \notin WebNumberTypes THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(WebSetControlValue(SetSlots(s, this, [isDirty |-> TRUE]), this, text), Undefined)
WebDateTypes == {N("date"), N("month"), N("week"), N("time")}
HTMLInputElement_get_valueAsDate(s, this) ==
  LET type == WebInputType(s, this)
      n == WebValueNumber(type, WebControlValue(s, this))
      time == IF type = N("month") THEN MakeDate(MakeDay(NumFromInt(1970), n, NumFromInt(1)), PosZero) ELSE n
      made == Alloc(s, MakeObject(Intrinsic(s, "DatePrototype"), "date", [data |-> Num(time)]))
  IN IF type \notin WebDateTypes \/ n = Absent THEN Ok(s, Null) ELSE Ok(made.s, made.v)
HTMLInputElement_set_valueAsDate(s, this, v) ==
  LET type == WebInputType(s, this)
      isDate == IsObject(v) /\ HasClass(s, v, "date")
      time == O(s, v).slots.data.value
      fields == DateFields(time)
      n == IF type = N("month") THEN NumFromInt((fields.year - 1970) * 12 + fields.month) ELSE time
      text == IF v = Null THEN <<>> ELSE IF NumIsNaN(time) THEN <<>> ELSE WebNumberValue(type, n)
  IN IF type \notin WebDateTypes THEN WebThrow(s, "InvalidStateError") ELSE IF v # Null /\ ~isDate THEN ThrowTypeError(s)
     ELSE Ok(WebSetControlValue(SetSlots(s, this, [isDirty |-> TRUE]), this, text), Undefined)

\* Constraints of a value (§4.10.5.3), of which only a user's edits can break the lengths.
WebEmailUnits == WebAsciiDigits \cup 65..90 \cup 97..122 \cup {33, 35, 36, 37, 38, 39, 42, 43, 45, 46, 47, 61, 63, 94, 95, 96, 123, 124, 125, 126}
WebIsEmail(units) ==
  LET ats == {i \in DOMAIN units : units[i] = 64}
      at == CHOOSE i \in ats : TRUE
      labels == WebSplitOn(SubSeq(units, at + 1, Len(units)), 46)
      Alphanumeric == WebAsciiDigits \cup 65..90 \cup 97..122
      IsLabel(label) == Len(label) \in 1..63 /\ Range(label) \subseteq Alphanumeric \cup {45} /\ label[1] # 45 /\ label[Len(label)] # 45
  IN Cardinality(ats) = 1 /\ (IF ats = {} THEN FALSE ELSE at > 1 /\ Range(SubSeq(units, 1, at - 1)) \subseteq WebEmailUnits /\ \A i \in DOMAIN labels : IsLabel(labels[i]))
WebEmails(s, node, value) ==
  IF WebInputType(s, node) = N("email") /\ WebHasAttr(s, node, N("multiple")) THEN LET list == WebSplitOn(value, 44) IN [i \in DOMAIN list |-> WebStrip(list[i])] ELSE <<value>>
\* Whether a pattern matches all of each value, where it is a valid regular expression.
WebFitsPattern(s, pattern, values) ==
  LET bare == RegExpCreate(s, Str(pattern), SV("v"))
      made == RegExpCreate(s, Str(N("^(?:") \o pattern \o N(")$")), SV("v"))
      Fits(value) == LET r == RegExpBuiltinExec(made.s, Val(made), Str(value)) IN Val(r) # Null
  IN IF IsAbrupt(bare) \/ IsAbrupt(made) THEN TRUE ELSE \A i \in DOMAIN values : Fits(values[i])
WebValueFlaws(s, node) ==
  LET type == WebInputType(s, node)
      value == WebControlValue(s, node)
      values == WebEmails(s, node, value)
      pattern == WebAttrOrAbsent(s, node, N("pattern"))
      n == WebValueNumber(type, value)
      low == WebBound(s, node, N("min"))
      high == WebBound(s, node, N("max"))
      step == WebStepOf(s, node)
      isReversed == type = N("time") /\ low # Absent /\ high # Absent /\ (IF low = Absent \/ high = Absent THEN FALSE ELSE NumLess(high, low))
      isUnder == IF low = Absent THEN FALSE ELSE NumLess(n, low)
      isOver == IF high = Absent THEN FALSE ELSE NumLess(high, n)
      isWrongType == (type = N("url") /\ ~WebParseUrl(value, Empty).ok) \/ (type = N("email") /\ \E i \in DOMAIN values : ~WebIsEmail(values[i]))
      hasPattern == type \in {N("text"), N("search"), N("url"), N("tel"), N("email"), N("password")} /\ pattern # Absent
      numeric == IF type \notin WebNumberTypes \/ n = Absent THEN {}
                 ELSE (IF (IF isReversed THEN isUnder /\ isOver ELSE isUnder) THEN {"rangeUnderflow"} ELSE {}) \cup (IF (IF isReversed THEN isUnder /\ isOver ELSE isOver) THEN {"rangeOverflow"} ELSE {})
                      \cup (IF (IF step = Absent THEN TRUE ELSE WebAligned(n, WebStepBase(s, node), step, "below").isIt) THEN {} ELSE {"stepMismatch"})
  IN IF ~WebIsHtml(s, node, {N("input")}) \/ WebValueMode(type) # "value" \/ value = <<>> THEN {}
     ELSE (IF isWrongType THEN {"typeMismatch"} ELSE {}) \cup (IF hasPattern /\ (IF hasPattern THEN ~WebFitsPattern(s, pattern, values) ELSE FALSE) THEN {"patternMismatch"} ELSE {}) \cup numeric
\* A length is wrong only after a user's edit (§4.10.18.3 and §4.10.18.4).
WebLengthFlaws(s, node) ==
  LET size == NumFromInt(Len(IF WebIsHtml(s, node, {N("textarea")}) THEN HtmlInput(WebRawValue(s, node)) ELSE WebControlValue(s, node)))
      Limit(name) == WebParseInteger(WebAttrOf(s, node, name))
      most == Limit(N("maxlength"))
      least == Limit(N("minlength"))
      isText == IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \in {N("text"), N("search"), N("url"), N("tel"), N("email"), N("password")} ELSE WebIsHtml(s, node, {N("textarea")})
  IN IF ~isText \/ ~WebFlag(s, node, "isEdited") THEN {} ELSE (IF most # Absent /\ (IF most = Absent THEN FALSE ELSE ~NumLess(most, PosZero) /\ NumLess(most, size)) THEN {"tooLong"} ELSE {}) \cup (IF least # Absent /\ (IF least = Absent THEN FALSE ELSE NumLess(PosZero, size) /\ NumLess(size, least)) THEN {"tooShort"} ELSE {})
WebFlaws(s, node) ==
  IF WebIsAssociated(s, node) THEN WebSlotOr(s, node, "flaws", {})
  ELSE (IF WebCustomError(s, node) = <<>> THEN {} ELSE {"customError"}) \cup (IF WebIsMissing(s, node) THEN {"valueMissing"} ELSE {}) \cup WebValueFlaws(s, node) \cup WebLengthFlaws(s, node)
\* A browser's message, whose text the standard leaves open.
WebFlawText(flaws) ==
  CASE "valueMissing" \in flaws -> N("Please fill out this field.") [] "typeMismatch" \in flaws -> N("Please enter a value of the right type.")
    [] "patternMismatch" \in flaws -> N("Please match the requested format.") [] "rangeUnderflow" \in flaws -> N("Value is too low.") [] "rangeOverflow" \in flaws -> N("Value is too high.") [] "tooLong" \in flaws -> N("Please use fewer characters.") [] "tooShort" \in flaws -> N("Please use more characters.")
    [] OTHER -> N("Please enter a valid value.")

\* Reads of :valid, :in-range and the like (HTML §4.16.3).
WebHasRange(s, node) ==
  LET type == WebInputType(s, node) IN
  WebIsHtml(s, node, {N("input")}) /\ (IF WebIsHtml(s, node, {N("input")}) THEN type \in WebNumberTypes /\ ~WebIsBarred(s, node) /\ (WebBound(s, node, N("min")) # Absent \/ WebBound(s, node, N("max")) # Absent) ELSE FALSE)
WebIsValidity(s, node, isValid) ==
  LET controls == WebDescendants(s, node)
      IsBad(x) == IF ~(WebIs(s, x, "Element") /\ (WebIsHtml(s, x, WebListed) \/ WebIsAssociated(s, x))) THEN FALSE ELSE ~WebIsBarred(s, x) /\ WebFlaws(s, x) # {}
  IN CASE WebIsHtml(s, node, {N("form")}) -> (\A x \in Range(WebControls(s, node, WebListed)) : ~IsBad(x)) = isValid
       [] WebIsHtml(s, node, {N("fieldset")}) -> (\A x \in Range(controls) : ~IsBad(x)) = isValid
       [] ~(WebIsHtml(s, node, WebListed) \/ WebIsAssociated(s, node)) \/ WebIsBarred(s, node) -> FALSE
       [] OTHER -> (WebFlaws(s, node) = {}) = isValid
WebIsMutable(s, node) ==
  LET isText == WebIsHtml(s, node, {N("input")}) /\ (IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \in (WebNumberTypes \ {N("range")}) \cup {N("text"), N("search"), N("url"), N("tel"), N("email"), N("password")} ELSE FALSE)
  IN IF isText \/ WebIsHtml(s, node, {N("textarea")}) THEN ~WebIsDisabled(s, node) /\ ~WebHasAttr(s, node, N("readonly")) ELSE O(s, node).slots.ns = WebHtmlNamespace /\ WebIsMutableHost(s, node)
WebIsMutableHost(s, node) ==
  LET word == WebLower(WebAttrOf(s, node, N("contenteditable")))
      isMarked == WebHasAttr(s, node, N("contenteditable")) /\ word \in {<<>>, N("true"), N("plaintext-only"), N("false")}
      parent == O(s, node).slots.parent
  IN CASE ScribeOf(s, node) # Null -> TRUE
       [] isMarked -> word # N("false")
       [] parent = Null -> FALSE
       [] WebIs(s, parent, "Document") -> WebSlotOr(s, parent, "isDesigned", FALSE)
       [] OTHER -> WebIs(s, parent, "HTMLElement") /\ WebIsMutableHost(s, parent)
ElementContentEditable_get_isContentEditable(s, this) == Ok(s, Bool(WebIsMutableHost(s, this)))
WebIsPlaceholder(s, node) ==
  \/ WebIsHtml(s, node, {N("textarea")}) /\ WebHasAttr(s, node, N("placeholder")) /\ WebRawValue(s, node) = <<>>
  \/ WebIsHtml(s, node, {N("input")}) /\ WebHasAttr(s, node, N("placeholder")) /\ (IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \in {N("text"), N("search"), N("url"), N("tel"), N("email"), N("password"), N("number")} /\ WebControlValue(s, node) = <<>> ELSE FALSE)
\* The default button of a form, and controls that start out chosen.
WebIsDefault(s, node) ==
  LET form == WebFormOwner(s, node)
      IsSubmit(x) == (WebIsHtml(s, x, {N("button")}) /\ WebButtonType(s, x) = N("submit")) \/ (WebIsHtml(s, x, {N("input")}) /\ WebInputType(s, x) \in {N("submit"), N("image")})
      buttons == SelectSeq(WebControls(s, form, {N("button"), N("input")}), IsSubmit)
  IN CASE WebIsHtml(s, node, {N("option")}) -> WebHasAttr(s, node, N("selected"))
       [] ~WebIsHtml(s, node, {N("button"), N("input")}) -> FALSE
       [] IsSubmit(node) -> form # Null /\ (IF form = Null THEN FALSE ELSE buttons[1] = node)
       [] OTHER -> WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) \in {N("checkbox"), N("radio")} /\ WebHasAttr(s, node, N("checked"))
WebIsIndeterminate(s, node) ==
  CASE WebIsHtml(s, node, {N("progress")}) -> ~WebHasAttr(s, node, N("value"))
    [] ~WebIsHtml(s, node, {N("input")}) -> FALSE
    [] WebInputType(s, node) = N("checkbox") -> WebFlag(s, node, "isIndeterminate")
    [] WebInputType(s, node) = N("radio") -> WebAttrOf(s, node, N("name")) # <<>> /\ ~WebFlag(s, node, "isChecked") /\ \A x \in Range(WebRadioGroup(s, node)) : ~WebFlag(s, x, "isChecked")
    [] OTHER -> FALSE
CssMatchesInput(s, name, node) ==
  CASE name \in {"valid", "invalid"} -> WebIsValidity(s, node, name = "valid")
    [] name \in {"user-valid", "user-invalid"} -> WebFlag(s, node, "isJudged") /\ WebIsValidity(s, node, name = "user-valid")
    [] name = "in-range" -> WebHasRange(s, node) /\ (IF WebHasRange(s, node) THEN WebFlaws(s, node) \cap {"rangeUnderflow", "rangeOverflow"} = {} ELSE FALSE)
    [] name = "out-of-range" -> WebHasRange(s, node) /\ (IF WebHasRange(s, node) THEN WebFlaws(s, node) \cap {"rangeUnderflow", "rangeOverflow"} # {} ELSE FALSE)
    [] name = "read-write" -> WebIsMutable(s, node)
    [] name = "read-only" -> ~WebIsMutable(s, node)
    [] name = "placeholder-shown" -> WebIsPlaceholder(s, node)
    [] name = "default" -> WebIsDefault(s, node)
    [] name = "indeterminate" -> WebIsIndeterminate(s, node)
    [] name = "blank" -> FALSE
