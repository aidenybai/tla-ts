\* The columns that text takes in a terminal (node_i18n.cc). A run of code points is the hexadecimal digits of its first one, then its
\* width, plus 3 where the width is 2 for East Asian text, plus 6 for emoji.
NodeWidthRuns == NodeShape_icu_widths.v.value
NodeWidthDigits(at, count) == WebFold(LAMBDA sum, i : 16 * sum + HexValue(NodeWidthRuns[at + i]), 0, [i \in 1..count |-> i])
NodeWidthRun(code, low, high) ==
  LET middle == (low + high + 1) \div 2 IN IF low = high THEN NodeWidthDigits(7 * low + 6, 1) ELSE IF NodeWidthDigits(7 * middle, 6) <= code THEN NodeWidthRun(code, middle, high) ELSE NodeWidthRun(code, low, middle - 1)
NodeWidthOf(code) == IF code \in 32..126 THEN 1 ELSE NodeWidthRun(code, 0, (Len(NodeWidthRuns) \div 7) - 1)
Node_icu_getStringWidth(s, this, a) ==
  LET units == a[1].value
      isLead(i) == IF i >= Len(units) THEN FALSE ELSE units[i] \in 55296..56319 /\ units[i + 1] \in 56320..57343
      isWide == Arg(a, 2) = True
      isWhole == Arg(a, 3) # False
      Step(got, i) ==
        LET code == IF isLead(i) THEN 65536 + 1024 * (units[i] - 55296) + units[i + 1] - 56320 ELSE units[i]
            kind == NodeWidthOf(code)
            width == IF isWide /\ (kind \div 3) % 2 = 1 THEN 2 ELSE kind % 3
        IN IF got.skip THEN [got EXCEPT !.skip = FALSE] ELSE [skip |-> isLead(i), last |-> code, width |-> got.width + (IF ~isWhole /\ got.last = 8205 /\ kind >= 6 THEN 0 ELSE width)]
  IN Ok(s, IntV(WebFold(Step, [skip |-> FALSE, last |-> 0, width |-> 0], [i \in DOMAIN units |-> i]).width))
