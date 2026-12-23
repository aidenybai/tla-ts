\* Domains outside ASCII: ToASCII of Unicode IDNA compatibility processing (UTS #46 §4) as the URL
\* standard's domain parser runs it, and Punycode (RFC 3492). A failure is Absent.
WebIdnaMap(cp) ==
  LET mapped == UnicodeMapping(WebIdnaRuns, WebIdnaSpecial, cp) IN
  CASE cp < 128 -> <<IF cp \in 65..90 THEN cp + 32 ELSE cp>>
    [] UnicodeInRanges(WebIdnaDisallowed, cp) -> <<cp>>
    [] UnicodeInRanges(WebIdnaIgnored, cp) -> <<>>
    [] mapped # <<>> -> mapped
    [] OTHER -> StringToCodePoints(Normalize(ToLowercase(Normalize(CodePointsToUnits(<<cp>>), "NFKC")), "NFKC"), 0, <<>>)
WebClassOf(table, cp, default) ==
  LET i == UnicodeFloor(table, cp, 1, Len(table)) IN IF i > 0 /\ cp <= table[i][2] THEN table[i][3] ELSE default
WebBidiClass(cp) == WebClassOf(WebBidiClasses, cp, "L")
WebIdnaToAscii(units) ==
  LET cps == StringToCodePoints(units, 0, <<>>)
      mapped == Normalize(CodePointsToUnits(ConcatMap(cps, WebIdnaMap)), "NFC")
      labels == WebSplitOn(StringToCodePoints(mapped, 0, <<>>), 46)
      decoded == [i \in DOMAIN labels |-> WebIdnaDecoded(labels[i])]
      isBidi == \E i \in DOMAIN decoded : \E j \in DOMAIN decoded[i] : WebBidiClass(decoded[i][j]) \in {"R", "AL", "AN"}
      ascii == [i \in DOMAIN labels |-> IF WebIsAscii(decoded[i]) THEN decoded[i] ELSE N("xn--") \o WebPunycode(decoded[i])]
  IN IF \E i \in DOMAIN decoded : decoded[i] = Absent THEN Absent
     ELSE IF \E i \in DOMAIN decoded : ~WebIsValidLabel(decoded[i], isBidi) THEN Absent
     ELSE ascii[1] \o ConcatMap(Tail(ascii), LAMBDA label : <<46>> \o label)
WebIsAscii(cps) == \A i \in DOMAIN cps : cps[i] < 128
WebHasAcePrefix(label) == Len(label) >= 4 /\ SubSeq(label, 1, 4) = N("xn--")
WebIdnaDecoded(label) ==
  LET decoded == WebPunycodeDecode(WebFrom(label, 5)) IN
  IF ~WebHasAcePrefix(label) THEN label
  ELSE IF ~WebIsAscii(label) \/ decoded = Absent THEN Absent ELSE IF WebIsAscii(decoded) THEN Absent ELSE decoded
\* The validity criteria (UTS #46 §4.1).
WebIsValidLabel(label, isBidi) ==
  \/ label = <<>>
  \/ /\ ~WebHasAcePrefix(label) /\ ~RxInRanges(RegExpPropertyRanges[14], label[1])
     /\ \A i \in DOMAIN label : label[i] # 46 /\ WebIdnaMap(label[i]) = <<label[i]>> /\ ~UnicodeInRanges(WebIdnaDisallowed, label[i])
     /\ LET units == CodePointsToUnits(label) IN Normalize(units, "NFC") = units
     /\ \A i \in DOMAIN label : label[i] \in {8204, 8205} => WebIsJoinerValid(label, i)
     /\ isBidi => WebIsBidiValid([i \in DOMAIN label |-> WebBidiClass(label[i])])
\* The ContextJ rules (RFC 5892 §A.1 and §A.2).
WebIsJoinerValid(label, i) ==
  \/ i > 1 /\ CombiningClass(label[i - 1]) = 9
  \/ label[i] = 8204 /\ WebJoinsAt(label, i - 1, -1, {"L", "D"}) /\ WebJoinsAt(label, i + 1, 1, {"R", "D"})
WebJoinsAt(label, i, step, types) ==
  IF i \notin DOMAIN label THEN FALSE
  ELSE LET type == WebClassOf(WebJoiningTypes, label[i], "U") IN IF type = "T" THEN WebJoinsAt(label, i + step, step, types) ELSE type \in types
\* The Bidi rule (RFC 5893 §2).
WebIsBidiValid(classes) ==
  LET kinds == Range(classes)
      last == WebLastStrong(classes, Len(classes))
  IN IF classes[1] \in {"R", "AL"}
     THEN /\ kinds \subseteq {"R", "AL", "AN", "EN", "ES", "CS", "ET", "ON", "BN", "NSM"} /\ last \in {"R", "AL", "EN", "AN"}
          /\ ~{"EN", "AN"} \subseteq kinds
     ELSE classes[1] = "L" /\ kinds \subseteq {"L", "EN", "ES", "CS", "ET", "ON", "BN", "NSM"} /\ last \in {"L", "EN"}
WebLastStrong(classes, i) == IF classes[i] = "NSM" /\ i > 1 THEN WebLastStrong(classes, i - 1) ELSE classes[i]

\* Punycode, whose state p has n, the code point, delta, bias, done, how many code points are in out.
WebPunycodeThreshold(k, bias) == IF k <= bias THEN 1 ELSE IF k >= bias + 26 THEN 26 ELSE k - bias
WebPunycodeAdapt(delta, count, isFirst) ==
  LET halved == IF isFirst THEN delta \div 700 ELSE delta \div 2 IN WebPunycodeBias(halved + halved \div count, 0)
WebPunycodeBias(delta, k) == IF delta > 455 THEN WebPunycodeBias(delta \div 35, k + 36) ELSE k + (36 * delta) \div (delta + 38)
WebPunycode(cps) ==
  LET basic == SelectSeq(cps, LAMBDA cp : cp < 128)
  IN WebPunycodeRounds(cps, [n |-> 128, delta |-> 0, bias |-> 72, done |-> Len(basic), basic |-> Len(basic),
                             out |-> IF basic = <<>> THEN <<>> ELSE Append(basic, 45)])
WebPunycodeRounds(cps, p) ==
  LET later == {i \in DOMAIN cps : cps[i] >= p.n}
      next == cps[CHOOSE i \in later : \A j \in later : cps[i] <= cps[j]]
      q == WebPunycodePass(cps, 1, [p EXCEPT !.n = next, !.delta = p.delta + (next - p.n) * (p.done + 1)])
  IN IF p.done = Len(cps) THEN p.out ELSE WebPunycodeRounds(cps, [q EXCEPT !.n = q.n + 1, !.delta = q.delta + 1])
WebPunycodePass(cps, i, p) ==
  IF i > Len(cps) THEN p
  ELSE IF cps[i] < p.n THEN WebPunycodePass(cps, i + 1, [p EXCEPT !.delta = p.delta + 1])
  ELSE IF cps[i] > p.n THEN WebPunycodePass(cps, i + 1, p)
  ELSE WebPunycodePass(cps, i + 1,
         [p EXCEPT !.out = p.out \o WebPunycodeInteger(p.delta, 36, p.bias), !.done = p.done + 1, !.delta = 0,
                   !.bias = WebPunycodeAdapt(p.delta, p.done + 1, p.done = p.basic)])
WebPunycodeInteger(value, k, bias) ==
  LET threshold == WebPunycodeThreshold(k, bias)
      digit == IF value < threshold THEN value ELSE threshold + ((value - threshold) % (36 - threshold))
      unit == IF digit < 26 THEN digit + 97 ELSE digit + 22
  IN IF value < threshold THEN <<unit>> ELSE <<unit>> \o WebPunycodeInteger((value - threshold) \div (36 - threshold), k + 36, bias)
WebPunycodeDecode(units) ==
  LET hyphens == {i \in DOMAIN units : units[i] = 45}
      basic == IF hyphens = {} THEN 0 ELSE (CHOOSE i \in hyphens : \A j \in hyphens : j <= i) - 1
  IN WebPunycodeInsert(units, IF basic > 0 THEN basic + 2 ELSE 1, 128, 0, 72, SubSeq(units, 1, basic))
WebPunycodeInsert(units, i, n, at, bias, out) ==
  LET read == WebPunycodeRead(units, i, at, 1, 36, bias)
      count == Len(out) + 1
      cp == n + read.value \div count
      place == read.value % count
  IN IF i > Len(units) THEN out
     ELSE IF read = Absent THEN Absent
     ELSE IF cp > 1114111 \/ cp \in 55296..57343 THEN Absent
     ELSE WebPunycodeInsert(units, read.next, cp, place + 1, WebPunycodeAdapt(read.value - at, count, at = 0),
                            SubSeq(out, 1, place) \o <<cp>> \o SubSeq(out, place + 1, Len(out)))
\* A value above what a TLA+ integer holds would be a code point above any.
WebPunycodeRead(units, i, value, weight, k, bias) ==
  IF i > Len(units) THEN Absent ELSE
  LET unit == units[i]
      digit == IF unit \in 97..122 THEN unit - 97 ELSE IF unit \in 48..57 THEN unit - 22 ELSE 36
      threshold == WebPunycodeThreshold(k, bias)
      sum == value + digit * weight
  IN IF digit = 36 THEN Absent
     ELSE IF digit > (2147483647 - value) \div weight THEN Absent
     ELSE IF digit < threshold THEN [value |-> sum, next |-> i + 1]
     ELSE IF weight > 2147483647 \div (36 - threshold) THEN Absent
     ELSE WebPunycodeRead(units, i + 1, sum, weight * (36 - threshold), k + 36, bias)
