\* Lists of structured fields (RFC 9651 §4.2.1). Each reader gives where it stopped as i, or 0 for a field that isn't well-formed.
FieldBad == [i |-> 0]
FieldToken == WebAsciiAlpha \cup WebAsciiDigits \cup {33, 35, 36, 37, 38, 39, 42, 43, 45, 46, 47, 58, 94, 95, 96, 124, 126}
FieldAt(units, i) == IF i <= Len(units) THEN units[i] ELSE 0
FieldText(units, i, acc) ==
  LET unit == FieldAt(units, i) IN
  CASE unit = 34 -> [i |-> i + 1, kind |-> "string", v |-> acc]
    [] unit = 92 -> IF FieldAt(units, i + 1) \in {34, 92} THEN FieldText(units, i + 2, Append(acc, units[i + 1])) ELSE FieldBad
    [] unit \in 32..126 -> FieldText(units, i + 1, Append(acc, unit))
    [] OTHER -> FieldBad
FieldNumber(units, i) ==
  LET start == IF FieldAt(units, i) = 45 THEN i + 1 ELSE i
      point == WebSkip(units, start, WebAsciiDigits)
      isWhole == FieldAt(units, point) # 46
      end == IF isWhole THEN point ELSE WebSkip(units, point + 1, WebAsciiDigits)
      isWell == point > start /\ (IF isWhole THEN point - start <= 15 ELSE point - start <= 12 /\ end - point \in 2..4)
  IN IF isWell THEN [i |-> end, kind |-> IF isWhole THEN "integer" ELSE "decimal", v |-> SubSeq(units, i, end - 1)] ELSE FieldBad
FieldDisplay(units, i) ==
  LET end == WebFirstOf(units, {34}, i)
      text == SubSeq(units, i, end - 1)
      IsEscape(at) == at + 2 <= Len(text) /\ (IF at + 2 <= Len(text) THEN {text[at + 1], text[at + 2]} \subseteq WebAsciiDigits \cup (97..102) ELSE FALSE)
      isWell == end <= Len(units) /\ (\A at \in DOMAIN text : text[at] \in 32..126 /\ (text[at] = 37 => IsEscape(at))) /\ WebUtf8Encode(WebUtf8Decode(WebPercentDecode(text))) = WebPercentDecode(text)
  IN IF isWell THEN [i |-> end + 1, kind |-> "display", v |-> WebUtf8Decode(WebPercentDecode(text))] ELSE FieldBad
FieldBare(units, i) ==
  LET first == FieldAt(units, i)
      Until(end, kind, start) == [i |-> end, kind |-> kind, v |-> SubSeq(units, start, end - 1)]
      close == WebFirstOf(units, {58}, i + 1)
      date == FieldNumber(units, i + 1)
  IN CASE first = 34 -> FieldText(units, i + 1, <<>>)
       [] first = 45 \/ first \in WebAsciiDigits -> FieldNumber(units, i)
       [] first = 42 \/ first \in WebAsciiAlpha -> Until(WebSkip(units, i, FieldToken), "token", i)
       [] first = 63 -> IF FieldAt(units, i + 1) \in {48, 49} THEN Until(i + 2, "boolean", i + 1) ELSE FieldBad
       [] first = 58 -> IF close <= Len(units) /\ Range(SubSeq(units, i + 1, close - 1)) \subseteq WebAsciiAlpha \cup WebAsciiDigits \cup {43, 47, 61} THEN [Until(close, "bytes", i + 1) EXCEPT !.i = close + 1] ELSE FieldBad
       [] first = 64 -> IF date.i = 0 THEN FieldBad ELSE IF date.kind = "integer" THEN [date EXCEPT !.kind = "date"] ELSE FieldBad
       [] first = 37 -> IF FieldAt(units, i + 1) = 34 THEN FieldDisplay(units, i + 2) ELSE FieldBad
       [] OTHER -> FieldBad
\* An item with its parameters, a list of <<key, item>> whose last one of a key counts.
FieldParameters(units, item, acc) ==
  LET start == WebSkip(units, item.i + 1, {32})
      end == WebSkip(units, start, (97..122) \cup WebAsciiDigits \cup {42, 45, 46, 95})
      isGiven == FieldAt(units, end) = 61
      value == IF isGiven THEN FieldBare(units, end + 1) ELSE [i |-> end, kind |-> "boolean", v |-> <<49>>]
  IN IF item.i = 0 THEN FieldBad ELSE IF FieldAt(units, item.i) # 59 THEN [parameters |-> acc] @@ item
     ELSE IF FieldAt(units, start) \notin (97..122) \cup {42} THEN FieldBad
     ELSE IF value.i = 0 THEN FieldBad ELSE FieldParameters(units, [item EXCEPT !.i = value.i], Append(acc, <<SubSeq(units, start, end - 1), value>>))
FieldInner(units, i, acc) ==
  LET at == WebSkip(units, i, {32})
      item == FieldParameters(units, FieldBare(units, at), <<>>)
  IN IF FieldAt(units, at) = 41 THEN [i |-> at + 1, kind |-> "list", v |-> acc]
     ELSE IF item.i = 0 THEN FieldBad ELSE IF FieldAt(units, item.i) \notin {32, 41} THEN FieldBad ELSE FieldInner(units, item.i, Append(acc, item))
FieldMember(units, i) == FieldParameters(units, IF FieldAt(units, i) = 40 THEN FieldInner(units, i + 1, <<>>) ELSE FieldBare(units, i), <<>>)
FieldMembers(units, i, isKeyed, acc) ==
  LET key == WebSkip(units, i, (97..122) \cup WebAsciiDigits \cup {42, 45, 46, 95})
      isWell == ~isKeyed \/ FieldAt(units, i) \in (97..122) \cup {42}
      given == IF ~isWell THEN FieldBad ELSE IF ~isKeyed THEN FieldMember(units, i) ELSE IF FieldAt(units, key) = 61 THEN FieldMember(units, key + 1) ELSE FieldParameters(units, [i |-> key, kind |-> "boolean", v |-> <<49>>], <<>>)
      member == IF isKeyed /\ given.i # 0 THEN [key |-> SubSeq(units, i, key - 1)] @@ given ELSE given
      comma == WebSkip(units, member.i, {9, 32})
      next == WebSkip(units, comma + 1, {9, 32})
  IN IF member.i = 0 THEN Absent ELSE IF comma > Len(units) THEN Append(acc, member)
     ELSE IF units[comma] # 44 \/ next > Len(units) THEN Absent ELSE FieldMembers(units, next, isKeyed, Append(acc, member))
FieldRead(units, isKeyed) ==
  LET text == SubSeq(units, 1, LET ends == {i \in DOMAIN units : units[i] # 32} IN IF ends = {} THEN 0 ELSE CHOOSE i \in ends : \A k \in ends : k <= i)
  IN IF text = <<>> THEN <<>> ELSE FieldMembers(text, WebSkip(text, 1, {32}), isKeyed, <<>>)
\* The members of a list, each [kind, v, parameters], or Absent.
FieldList(units) == FieldRead(units, FALSE)
\* The members of a dictionary, which have a key too and of which the last one of a key counts.
FieldDictionary(units) == FieldRead(units, TRUE)
FieldEntry(members, key) == LET found == SelectSeq(members, LAMBDA one : one.key = key) IN IF found = <<>> THEN Absent ELSE found[Len(found)]
FieldParameter(member, key) == LET found == SelectSeq(member.parameters, LAMBDA one : one[1] = key) IN IF found = <<>> THEN Absent ELSE found[Len(found)][2]
