\* The color profiles of image files (ICC.1:2022), whose colors become sRGB's, which 16-bit floats also hold outside of its gamut. at is a tag's place.
IccTag(profile, name) ==
  LET Entry(i) == 133 + 12 * (i - 1)
      found == SelectSeq([i \in 1..ImageBig(profile, 130, 3) |-> i] \o <<>>, LAMBDA i : SubSeq(profile, Entry(i), Entry(i) + 3) = name)
  IN IF Len(profile) < 144 THEN 0 ELSE IF found = <<>> THEN 0 ELSE ImageBig(profile, Entry(found[1]) + 5, 3) + 1
IccShort(bytes, at) == bytes[at] * 256 + bytes[at + 1]
IccNumber(profile, at) == NumAdd(NumFromInt(LET n == IccShort(profile, at) IN IF n > 32767 THEN n - 65536 ELSE n), NumDiv(NumFromInt(IccShort(profile, at + 2)), NumFromInt(65536)))
\* The value of a table of numbers up to most at a place from 0 to 1.
IccBetween(count, most, x, Entry(_)) ==
  LET place == NumMul(MathMin2(OneNum, MathMax2(PosZero, x)), NumFromInt(count - 1))
      low == NumToInt(MathFloor(place))
      part == NumSub(place, NumFromInt(low))
      Value(i) == NumDiv(NumFromInt(Entry(i)), NumFromInt(most))
  IN IF low >= count - 1 THEN Value(count - 1) ELSE NumAdd(NumMul(Value(low), NumSub(OneNum, part)), NumMul(Value(low + 1), part))
IccCurved(profile, at, x) ==
  LET count == ImageBig(profile, at + 9, 3)
      kind == IccShort(profile, at + 8)
      Given(i) == IccNumber(profile, at + 12 + 4 * i)
      raised == NumExp(NumAdd(NumMul(Given(1), x), Given(2)), Given(0))
      isAbove == IF kind \in {1, 2} THEN ~NumLess(NumAdd(NumMul(Given(1), x), Given(2)), PosZero) ELSE ~NumLess(x, Given(4))
  IN IF SubSeq(profile, at, at + 3) = N("curv")
     THEN IF count = 0 THEN x ELSE IF count = 1 THEN NumExp(x, NumDiv(NumFromInt(IccShort(profile, at + 12)), NumFromInt(256))) ELSE IccBetween(count, 65535, x, LAMBDA i : IccShort(profile, at + 12 + 2 * i))
     ELSE CASE kind = 0 -> NumExp(x, Given(0))
            [] kind = 1 -> IF isAbove THEN raised ELSE PosZero
            [] kind = 2 -> IF isAbove THEN NumAdd(raised, Given(3)) ELSE Given(3)
            [] kind = 3 -> IF isAbove THEN raised ELSE NumMul(Given(3), x)
            [] OTHER -> IF isAbove THEN NumAdd(raised, Given(5)) ELSE NumAdd(NumMul(Given(3), x), Given(6))
\* What the lookup table of a tag gives for some channels (§10.10 and §10.11).
IccLooked(profile, at, c) ==
  LET isShort == SubSeq(profile, at, at + 3) = N("mft2")
      inputs == Len(c)
      outputs == profile[at + 9]
      grid == profile[at + 10]
      before == IF isShort THEN IccShort(profile, at + 48) ELSE 256
      after == IF isShort THEN IccShort(profile, at + 50) ELSE 256
      size == IF isShort THEN 2 ELSE 1
      most == IF isShort THEN 65535 ELSE 255
      first == at + (IF isShort THEN 52 ELSE 48)
      Read(i) == IF isShort THEN IccShort(profile, i) ELSE profile[i]
      cube == first + size * before * inputs
      last == cube + size * outputs * grid ^ inputs
      p == [k \in 1..inputs |-> NumMul(IccBetween(before, most, c[k], LAMBDA i : Read(first + size * ((k - 1) * before + i))), NumFromInt(grid - 1))] \o <<>>
      low == [k \in 1..inputs |-> IntegerMin(grid - 2, NumToInt(MathFloor(p[k])))] \o <<>>
      \* The corners of the cell, as the bits of a number.
      Corner(corner, output) ==
        LET Bit(k) == (corner \div 2 ^ (k - 1)) % 2
            place == WebFold(LAMBDA acc, k : acc * grid + low[k] + Bit(k), 0, [k \in 1..inputs |-> k])
            share == WebFold(LAMBDA acc, k : LET part == NumSub(p[k], NumFromInt(low[k])) IN NumMul(acc, IF Bit(k) = 1 THEN part ELSE NumSub(OneNum, part)), OneNum, [k \in 1..inputs |-> k])
        IN IF NumIsZero(share) THEN PosZero ELSE NumMul(share, NumDiv(NumFromInt(Read(cube + size * (place * outputs + output - 1))), NumFromInt(most)))
      Mixed(output) == WebFold(LAMBDA acc, corner : NumAdd(acc, Corner(corner, output)), PosZero, [i \in 1..(2 ^ inputs) |-> i - 1])
      values == [k \in 1..outputs |-> IccBetween(after, most, Mixed(k), LAMBDA i : Read(last + size * ((k - 1) * after + i)))] \o <<>>
      Times(n, whole) == NumMul(n, NumFromInt(whole))
      \* The 16 bits of a table reach a little above 100 and 127.
      wide == IF isShort THEN NumDiv(NumFromInt(65535), NumFromInt(65280)) ELSE OneNum
  IN IF SubSeq(profile, 21, 24) = N("Lab ")
     THEN CssColorOf(N("lab"), <<NumMul(Times(values[1], 100), wide), NumSub(NumMul(Times(values[2], 255), wide), NumFromInt(128)), NumSub(NumMul(Times(values[3], 255), wide), NumFromInt(128))>>, OneNum)
     ELSE WebStopWhere("a canvas with an image whose color profile has a table of XYZ")
\* A color in sRGB of channels from 0 to 1.
IccColor(profile, c) ==
  LET table == IccTag(profile, N("A2B0"))
      columns == <<IccTag(profile, N("rXYZ")), IccTag(profile, N("gXYZ")), IccTag(profile, N("bXYZ"))>>
      curves == <<IccTag(profile, N("rTRC")), IccTag(profile, N("gTRC")), IccTag(profile, N("bTRC"))>>
      linear == [k \in 1..3 |-> IccCurved(profile, curves[k], c[k])] \o <<>>
      Sum(row) == NumAdd(NumAdd(NumMul(linear[1], IccNumber(profile, columns[1] + 8 + 4 * row)), NumMul(linear[2], IccNumber(profile, columns[2] + 8 + 4 * row))), NumMul(linear[3], IccNumber(profile, columns[3] + 8 + 4 * row)))
      color == IF 0 \notin (Range(columns) \cup Range(curves)) THEN CssColorOf(N("xyz-d50"), <<Sum(0), Sum(1), Sum(2)>>, OneNum)
               ELSE IF table = 0 THEN WebStopWhere("a canvas with an image whose color profile has neither curves nor a table")
               ELSE IF SubSeq(profile, table, table + 3) \notin {N("mft1"), N("mft2")} THEN WebStopWhere("a canvas with an image whose color profile has a table of version 4") ELSE IccLooked(profile, table, c)
  IN CssConverted(color, N("srgb")).c
\* The color space of the channels, such as "RGB " or "CMYK".
IccSpace(profile) == SubSeq(profile, 17, 20)
\* Whether a profile is sRGB's, which most files with one have.
IccIsPlain(profile) ==
  LET Half == NumDiv(OneNum, NumFromInt(2))
      Is(c) == LET other == IccColor(profile, c) IN \A k \in 1..3 : NumLess(NumAbs(NumSub(c[k], other[k])), NumDiv(OneNum, NumFromInt(300)))
  IN IccSpace(profile) = N("RGB ") /\ Is(<<OneNum, PosZero, PosZero>>) /\ Is(<<PosZero, OneNum, PosZero>>) /\ Is(<<PosZero, PosZero, OneNum>>) /\ Is(<<Half, Half, Half>>) /\ Is(<<NumMul(Half, Half), Half, OneNum>>)
\* A picture of pixels <<channels, alpha>> with integers up to most.
IccPicture(profile, width, height, pixels, most) ==
  LET Share(n) == NumDiv(NumFromInt(n), NumFromInt(most))
      Half(n) == NumericToRawBytes("float16", Num(n), TRUE)
      colors == [c \in {pixels[i][1] : i \in DOMAIN pixels} |-> LET color == IccColor(profile, [k \in DOMAIN c |-> Share(c[k])] \o <<>>) IN Half(color[1]) \o Half(color[2]) \o Half(color[3])] @@ <<>>
  IN [PictureOf(width, height, FoldLeftSeq([i \in DOMAIN pixels |-> colors[pixels[i][1]] \o Half(Share(pixels[i][2]))] \o <<>>)) EXCEPT !.k = "halves"]
