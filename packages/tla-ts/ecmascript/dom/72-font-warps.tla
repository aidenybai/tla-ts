\* The outlines of a variable font at a place on its axes (OpenType's gvar table). A glyph's points count from 0, and four more follow them that
\* tell its sides. In a glyph made of others, each part counts as a point.
\* Point numbers in runs, as [at, list], where at is what follows them.
FontPointRuns(bytes, at, count, acc) ==
  LET control == bytes[at + 1]
      size == (control % 128) + 1
      isWide == control > 127
      Step(list, i) == Append(list, (IF list = <<>> THEN 0 ELSE list[Len(list)]) + (IF isWide THEN FontShort(bytes, at + 2 * i - 1) ELSE bytes[at + i + 1]))
  IN IF Len(acc) >= count THEN [at |-> at, list |-> acc] ELSE FontPointRuns(bytes, at + 1 + size * (IF isWide THEN 2 ELSE 1), count, WebFold(Step, acc, [i \in 1..size |-> i] \o <<>>))
FontPoints(bytes, at, total) ==
  LET first == bytes[at + 1]
  IN IF first = 0 THEN [at |-> at + 1, list |-> [i \in 1..total |-> i - 1] \o <<>>]
     ELSE IF first > 127 THEN FontPointRuns(bytes, at + 2, (first - 128) * 256 + bytes[at + 2], <<>>) ELSE FontPointRuns(bytes, at + 1, first, <<>>)
\* How far some points move along an axis, in runs.
FontSteps(bytes, at, count, acc) ==
  LET kind == bytes[at + 1] \div 64
      size == (bytes[at + 1] % 64) + 1
      Value(i) == CASE kind >= 2 -> 0 [] kind = 1 -> FontSigned(bytes, at + 2 * i - 1) [] OTHER -> LET byte == bytes[at + i + 1] IN IF byte > 127 THEN byte - 256 ELSE byte
  IN IF Len(acc) >= count THEN [at |-> at, list |-> acc] ELSE FontSteps(bytes, at + 1 + (IF kind >= 2 THEN 0 ELSE IF kind = 1 THEN 2 * size ELSE size), count, acc \o [i \in 1..size |-> Value(i)] \o <<>>)
\* How far every point of a glyph moves along an axis, where only some are told. The others of a contour follow the told ones around them.
FontInferred(told, steps, ends, places, total) ==
  LET Told(i) == IF i > Len(told) THEN total ELSE told[i]
      Next(point) == FontSearch(Told, 1, Len(told) + 1, point)
      \* A point that is told more than once moves by all of its steps.
      Sum(i) == LET one == Next(Told(i)) IN WebFold(LAMBDA acc, step : acc + step, 0, SubSeq(steps, one, Next(Told(i) + 1) - 1))
      Between(one, other, here) ==
        LET a == places[told[one] + 1]
            b == places[told[other] + 1]
        IN CASE a = b -> NumFromInt(IF Sum(one) = Sum(other) THEN Sum(one) ELSE 0)
             [] here <= LayoutMin(a, b) -> NumFromInt(Sum(IF a < b THEN one ELSE other))
             [] here >= LayoutMax(a, b) -> NumFromInt(Sum(IF a < b THEN other ELSE one))
             [] OTHER -> NumAdd(NumFromInt(Sum(one)), NumDiv(NumMul(NumFromInt(Sum(other) - Sum(one)), NumFromInt(here - a)), NumFromInt(b - a)))
      Contour(c) ==
        LET from == IF c = 1 THEN 0 ELSE ends[c - 1]
            low == Next(from)
            high == Next(ends[c]) - 1
            Of(point) ==
              LET next == Next(point)
              IN IF low > high THEN PosZero ELSE IF Told(next) = point THEN NumFromInt(Sum(next)) ELSE Between(IF next > low THEN next - 1 ELSE high, IF next <= high THEN next ELSE low, places[point + 1])
        IN [k \in 1..(ends[c] - from) |-> Of(from + k - 1)] \o <<>>
      first == IF ends = <<>> THEN 0 ELSE ends[Len(ends)]
      Own(point) == IF Told(Next(point)) = point THEN NumFromInt(Sum(Next(point))) ELSE PosZero
  IN FoldLeftSeq([c \in DOMAIN ends |-> Contour(c)] \o <<>>) \o [k \in 1..(total - first) |-> Own(first + k - 1)] \o <<>>
\* How far a font at a place moves the points of a glyph, as [across, up], or Absent where it moves none. The contours end before the points in
\* ends, which is empty for a glyph made of others.
FontWarps(font, glyph, ends, across, up, total) ==
  LET bytes == font.bytes
      base == font.tables[N("gvar")].at
      axes == FontShort(bytes, base + 4)
      isLong == FontShort(bytes, base + 14) % 2 = 1
      Offset(i) == IF isLong THEN FontLong(bytes, base + 20 + 4 * i) ELSE 2 * FontShort(bytes, base + 20 + 2 * i)
      at == base + FontLong(bytes, base + 16) + Offset(glyph)
      head == FontShort(bytes, at)
      data == at + FontShort(bytes, at + 2)
      shared == IF head > 32767 THEN FontPoints(bytes, data, total) ELSE [at |-> data, list |-> <<>>]
      Step(acc, _index) ==
        LET index == FontShort(bytes, acc.at + 2)
            isOwn == index > 32767
            isBetween == (index \div 16384) % 2 = 1
            peaks == IF isOwn THEN acc.at + 4 ELSE base + FontLong(bytes, base + 8) + 2 * axes * (index % 4096)
            sides == acc.at + 4 + (IF isOwn THEN 2 * axes ELSE 0)
            Along(i) ==
              LET peak == FontFraction(bytes, peaks + 2 * i - 2)
                  low == IF isBetween THEN FontFraction(bytes, sides + 2 * i - 2) ELSE MathMin2(peak, PosZero)
                  high == IF isBetween THEN FontFraction(bytes, sides + 2 * axes + 2 * i - 2) ELSE MathMax2(peak, PosZero)
                  here == font.spot[i]
              IN CASE NumIsZero(peak) \/ here = peak -> OneNum [] ~NumLess(low, here) \/ ~NumLess(here, high) -> PosZero
                   [] NumLess(here, peak) -> NumDiv(NumSub(here, low), NumSub(peak, low)) [] OTHER -> NumDiv(NumSub(high, here), NumSub(high, peak))
            share == WebFold(LAMBDA product, i : IF NumIsZero(product) THEN product ELSE NumMul(product, Along(i)), OneNum, [i \in 1..axes |-> i] \o <<>>)
            told == IF (index \div 8192) % 2 = 1 THEN FontPoints(bytes, acc.data, total) ELSE [shared EXCEPT !.at = acc.data]
            right == FontSteps(bytes, told.at, Len(told.list), <<>>)
            above == FontSteps(bytes, right.at, Len(told.list), <<>>)
            Add(sums, steps, places) == LET all == FontInferred(told.list, steps, ends, places, total) IN [i \in DOMAIN sums |-> NumAdd(sums[i], NumMul(share, all[i]))] \o <<>>
        IN [at |-> sides + (IF isBetween THEN 4 * axes ELSE 0), data |-> acc.data + FontShort(bytes, acc.at),
            across |-> IF NumIsZero(share) THEN acc.across ELSE Add(acc.across, right.list, across), up |-> IF NumIsZero(share) THEN acc.up ELSE Add(acc.up, above.list, up)]
      still == Repeat(PosZero, total)
      moved == WebFold(Step, [at |-> at + 4, data |-> shared.at, across |-> still, up |-> still], [i \in 1..(head % 4096) |-> i] \o <<>>)
  IN IF "spot" \notin DOMAIN font \/ N("gvar") \notin DOMAIN font.tables THEN Absent ELSE IF Offset(glyph) = Offset(glyph + 1) THEN Absent ELSE [across |-> moved.across, up |-> moved.up]
