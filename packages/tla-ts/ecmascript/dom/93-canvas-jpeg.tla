\* JPEG (ITU-T T.81), with the integer transform, the upsampling and the color conversion of libjpeg, which browsers decode with.
JpegZigzag ==
  <<0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31,
    39, 46, 53, 60, 61, 54, 47, 55, 62, 63>>
\* The tables and the frame before the scan: quantizers and codes by their number, the frame [width, height, parts], and scan, its parts and where its data starts.
JpegStart == [quants |-> <<>>, codes |-> <<>>, frame |-> Absent, every |-> 0, scan |-> Absent, at |-> 0]
JpegQuants(bytes, at, end, acc) ==
  LET isWide == bytes[at] >= 16
      size == IF isWide THEN 128 ELSE 64
  IN IF at >= end THEN acc
     ELSE JpegQuants(bytes, at + 1 + size, end, (bytes[at] % 16 :> [k \in 1..64 |-> IF isWide THEN ImageBig(bytes, at + 2 * k - 1, 2) ELSE bytes[at + k]] \o <<>>) @@ acc)
JpegCodes(bytes, at, end, acc) ==
  LET counts == SubSeq(bytes, at + 1, at + 16)
      Step(rows, count) ==
        LET first == IF rows.list = <<>> THEN 0 ELSE 2 * (rows.list[Len(rows.list)].first + Len(rows.list[Len(rows.list)].symbols)) IN
        [at |-> rows.at + count, list |-> Append(rows.list, [first |-> first, symbols |-> SubSeq(bytes, rows.at, rows.at + count - 1)])]
      rows == WebFold(Step, [at |-> at + 17, list |-> <<>>], counts)
  IN IF at >= end THEN acc ELSE JpegCodes(bytes, rows.at, end, (bytes[at] :> rows.list) @@ acc)
JpegHead(bytes, at, j) ==
  LET marker == bytes[at + 1]
      end == at + 2 + ImageBig(bytes, at + 2, 2)
      Part(k) == LET i == at + 7 + 3 * k IN [id |-> bytes[i], wide |-> bytes[i + 1] \div 16, high |-> bytes[i + 1] % 16, quant |-> bytes[i + 2]]
      Picked(k) == LET i == at + 3 + 2 * k IN [id |-> bytes[i], direct |-> bytes[i + 1] \div 16, other |-> bytes[i + 1] % 16]
  IN IF at + 3 > Len(bytes) THEN j ELSE IF end > Len(bytes) \/ bytes[at] # 255 THEN j
     ELSE CASE marker = 255 -> JpegHead(bytes, at + 1, j)
            [] marker = 219 -> JpegHead(bytes, end, [j EXCEPT !.quants = JpegQuants(bytes, at + 4, end, @)])
            [] marker = 196 -> JpegHead(bytes, end, [j EXCEPT !.codes = JpegCodes(bytes, at + 4, end, @)])
            [] marker = 221 -> JpegHead(bytes, end, [j EXCEPT !.every = ImageBig(bytes, at + 4, 2)])
            [] marker \in {192, 193, 194} -> JpegHead(bytes, end, [j EXCEPT !.frame = [isProgressive |-> marker = 194, height |-> ImageBig(bytes, at + 5, 2), width |-> ImageBig(bytes, at + 7, 2), parts |-> [k \in 1..bytes[at + 9] |-> Part(k)] \o <<>>]])
            [] marker = 218 -> [j EXCEPT !.scan = [k \in 1..bytes[at + 4] |-> Picked(k)] \o <<>>, !.at = end]
            [] OTHER -> JpegHead(bytes, end, j)
\* The data of a scan without its stuffed octets, as one list for each run between restarts.
JpegRuns(bytes, at, open, acc) ==
  LET isMark == bytes[at] = 255
      next == IF at < Len(bytes) THEN bytes[at + 1] ELSE 217
  IN IF at > Len(bytes) THEN Append(acc, ChunkValues(open)) ELSE IF ~isMark THEN JpegRuns(bytes, at + 1, ChunkAppend(open, bytes[at]), acc)
     ELSE IF next = 0 THEN JpegRuns(bytes, at + 2, ChunkAppend(open, 255), acc) ELSE IF next \in 208..215 THEN JpegRuns(bytes, at + 2, NoChunks, Append(acc, ChunkValues(open))) ELSE Append(acc, ChunkValues(open))
\* Some bits, first the highest. What's past the end reads as zeros.
JpegBits(data, at, count) ==
  LET first == at \div 8
      Octet(i) == IF first + i <= Len(data) THEN data[first + i] ELSE 0
  IN ((65536 * Octet(1) + 256 * Octet(2) + Octet(3)) \div (2 ^ (24 - (at % 8) - count))) % (2 ^ count)
JpegSymbol(data, at, rows, size, value) ==
  LET next == 2 * value + JpegBits(data, at, 1)
      row == rows[size]
  IN IF size > 16 THEN [v |-> 0, at |-> at] ELSE IF next - row.first \in 0..(Len(row.symbols) - 1) THEN [v |-> row.symbols[next - row.first + 1], at |-> at + 1] ELSE JpegSymbol(data, at + 1, rows, size + 1, next)
JpegValue(data, at, size) == IF size = 0 THEN 0 ELSE LET n == JpegBits(data, at, size) IN IF n < 2 ^ (size - 1) THEN (n - 2 ^ size) + 1 ELSE n
\* The other coefficients of a block, as <<place, value>> for those that aren't 0.
JpegOthers(data, at, rows, k, acc) ==
  LET symbol == JpegSymbol(data, at, rows, 1, 0)
      size == symbol.v % 16
      place == k + symbol.v \div 16
  IN IF k > 63 THEN [at |-> at, list |-> acc] ELSE IF symbol.v = 0 THEN [at |-> symbol.at, list |-> acc] ELSE IF size = 0 THEN JpegOthers(data, symbol.at, rows, place + 1, acc)
     ELSE JpegOthers(data, symbol.at + size, rows, place + 1, IF place > 63 THEN acc ELSE Append(acc, <<place, JpegValue(data, symbol.at, size)>>))
\* jidctint.c's jpeg_idct_islow: eight values through one pass, before they are scaled down.
JpegPass(v) ==
  LET a == (v[3] + v[7]) * 4433
      two == a - v[7] * 15137
      three == a + v[3] * 6270
      sum == (v[1] + v[5]) * 8192
      gap == (v[1] - v[5]) * 8192
      e0 == sum + three
      e3 == sum - three
      e1 == gap + two
      e2 == gap - two
      z5 == (v[8] + v[4] + v[6] + v[2]) * 9633
      z1 == 0 - (v[8] + v[2]) * 7373
      z2 == 0 - (v[6] + v[4]) * 20995
      z3 == z5 - (v[8] + v[4]) * 16069
      z4 == z5 - (v[6] + v[2]) * 3196
      o0 == v[8] * 2446 + z1 + z3
      o1 == v[6] * 16819 + z2 + z4
      o2 == v[4] * 25172 + z2 + z3
      o3 == v[2] * 12299 + z1 + z4
  IN <<e0 + o3, e1 + o2, e2 + o1, e3 + o0, e3 - o0, e2 - o1, e1 - o2, e0 - o3>>
JpegHeld(n) == IF n < 0 THEN 0 ELSE IF n > 255 THEN 255 ELSE n
JpegBlock(direct, others, quant) ==
  LET flat == JpegHeld((direct * quant[1] * 4 + 16) \div 32 + 128)
      places == {others[i][1] : i \in DOMAIN others}
      natural == [n \in 1..64 |-> 0]
      filled == WebFold(LAMBDA block, one : [block EXCEPT ![JpegZigzag[one[1] + 1] + 1] = one[2] * quant[one[1] + 1]], [natural \o <<>> EXCEPT ![1] = direct * quant[1]], others)
      Column(x) ==
        LET v == [y \in 1..8 |-> filled[8 * y - 8 + x]] \o <<>>
            pass == JpegPass(v)
        IN IF \A y \in 2..8 : v[y] = 0 THEN Repeat(4 * v[1], 8) \o <<>> ELSE [y \in 1..8 |-> (pass[y] + 1024) \div 2048] \o <<>>
      columns == [x \in 1..8 |-> Column(x)] \o <<>>
      Row(y) == LET pass == JpegPass([x \in 1..8 |-> columns[x][y]] \o <<>>) IN [x \in 1..8 |-> JpegHeld((pass[x] + 131072) \div 262144 + 128)] \o <<>>
  IN IF places = {} THEN Repeat(flat, 64) \o <<>> ELSE FoldLeftSeq([y \in 1..8 |-> Row(y)] \o <<>>)
\* Reads the units of a scan. order lists the part of each block of a unit, and d is [run, at, before, blocks], with the last direct coefficient and the
\* blocks of each part.
JpegUnits(j, runs, order, d, unit, count) ==
  LET isFresh == j.every # 0 /\ unit > 0 /\ (IF j.every = 0 THEN FALSE ELSE unit % j.every = 0)
      start == IF isFresh THEN [d EXCEPT !.run = @ + 1, !.at = 0, !.before = [k \in DOMAIN @ |-> 0] \o <<>>] ELSE d
      data == IF start.run > Len(runs) THEN <<>> ELSE runs[start.run]
      Block(acc, k) ==
        LET picked == j.scan[k]
            part == CHOOSE one \in Range(j.frame.parts) : one.id = picked.id
            size == JpegSymbol(data, acc.at, j.codes[picked.direct], 1, 0)
            direct == acc.before[k] + JpegValue(data, size.at, size.v)
            others == JpegOthers(data, size.at + size.v, j.codes[16 + picked.other], 1, <<>>)
        IN [acc EXCEPT !.at = others.at, !.before[k] = direct, !.blocks[k] = ChunkAppend(@, JpegBlock(direct, others.list, j.quants[part.quant]))]
  IN IF ChunkLen(d.blocks[1]) >= 0 /\ unit = count THEN d ELSE JpegUnits(j, runs, order, WebFold(Block, start, order), unit + 1, count)
\* The data of the segments of a kind before the scan.
JpegSegments(bytes, at, kind, acc) ==
  IF at + 3 > Len(bytes) THEN acc ELSE IF bytes[at] # 255 \/ bytes[at + 1] = 218 THEN acc
  ELSE LET size == ImageBig(bytes, at + 2, 2) IN IF size < 2 THEN acc ELSE JpegSegments(bytes, at + 2 + size, kind, IF bytes[at + 1] = kind THEN Append(acc, SubSeq(bytes, at + 4, IntegerMin(Len(bytes), at + 1 + size))) ELSE acc)
\* The parts of the image that a file holds, with the most samples that one has across and down, and their blocks. Absent for a coding that isn't read.
JpegRead(bytes) ==
  LET j == JpegHead(bytes, 3, JpegStart)
      frame == j.frame
      parts == IF frame.isProgressive THEN frame.parts ELSE [k \in DOMAIN j.scan |-> CHOOSE one \in Range(frame.parts) : one.id = j.scan[k].id] \o <<>>
      count == Len(parts)
      wide == IF count = 1 THEN 1 ELSE CHOOSE n \in {parts[k].wide : k \in 1..count} : \A k \in 1..count : parts[k].wide <= n
      high == IF count = 1 THEN 1 ELSE CHOOSE n \in {parts[k].high : k \in 1..count} : \A k \in 1..count : parts[k].high <= n
      sizes == IF count = 1 THEN [parts EXCEPT ![1].wide = 1, ![1].high = 1] ELSE parts
      across == (frame.width + 8 * wide - 1) \div (8 * wide)
      down == (frame.height + 8 * high - 1) \div (8 * high)
      order == FoldLeftSeq([k \in 1..count |-> Repeat(k, sizes[k].wide * sizes[k].high) \o <<>>] \o <<>>)
      read == JpegUnits(j, JpegRuns(bytes, j.at, NoChunks, <<>>), order, [run |-> 1, at |-> 0, before |-> Repeat(0, count) \o <<>>, blocks |-> Repeat(NoChunks, count) \o <<>>], 0, across * down)
      blocks == IF frame.isProgressive THEN JpegProgressed(bytes, [frame EXCEPT !.parts = sizes], [wide |-> wide, high |-> high, across |-> across, down |-> down], JpegScans(bytes, j, <<>>))
                ELSE [k \in 1..count |-> ChunkValues(read.blocks[k])] \o <<>>
      adobe == JpegSegments(bytes, 3, 238, <<>>)
      profile == ConcatMap(SelectSeq(JpegSegments(bytes, 3, 226, <<>>), LAMBDA segment : FetchStarts(segment, N("ICC_PROFILE"))), LAMBDA segment : WebFrom(segment, 15))
  IN IF frame = Absent \/ j.scan = Absent THEN Absent
     ELSE [width |-> frame.width, height |-> frame.height, parts |-> sizes, wide |-> wide, high |-> high, across |-> across, down |-> down, blocks |-> blocks,
           way |-> IF adobe = <<>> THEN 1 ELSE IF FetchStarts(adobe[1], N("Adobe")) /\ Len(adobe[1]) >= 12 THEN adobe[1][12] ELSE 1, profile |-> profile]
\* A sample of a part, whose sides are held at the part's own size.
JpegSample(got, k, x, y) ==
  LET wide == got.parts[k].wide
      high == got.parts[k].high
      column == IntegerMax(0, IntegerMin((got.width * wide + got.wide - 1) \div got.wide - 1, x))
      row == IntegerMax(0, IntegerMin(8 * got.down * high - 1, y))
      unit == (row \div (8 * high)) * got.across + column \div (8 * wide)
      place == ((row \div 8) % high) * wide + ((column \div 8) % wide)
  IN got.blocks[k][unit * wide * high + place + 1][(row % 8) * 8 + (column % 8) + 1]
\* The samples of a color image as they're stored: [format, planes], or Absent for one that isn't YCbCr of a common layout with the plain colors.
JpegPlanes(got) ==
  LET parts == got.parts
      isEven == IF Len(parts) # 3 THEN FALSE ELSE parts[1].wide = got.wide /\ parts[1].high = got.high /\ parts[2].wide = parts[3].wide /\ parts[2].high = parts[3].high
      across == got.wide \div parts[2].wide
      down == got.high \div parts[2].high
      format == CASE across = 2 /\ down = 2 -> N("I420") [] across = 2 /\ down = 1 -> N("I422") [] across = 1 /\ down = 1 -> N("I444") [] OTHER -> Absent
      Plane(k) ==
        LET width == IF k = 1 THEN got.width ELSE FrameUp(got.width, across)
            height == IF k = 1 THEN got.height ELSE FrameUp(got.height, down)
        IN [i \in 1..(width * height) |-> JpegSample(got, k, (i - 1) % width, (i - 1) \div width)] \o <<>>
  IN IF ~isEven \/ got.way = 0 \/ got.profile # <<>> THEN Absent ELSE IF format = Absent THEN Absent ELSE [format |-> format, planes |-> <<Plane(1), Plane(2), Plane(3)>>]
JpegPicture(bytes) ==
  LET frame == JpegRead(bytes)
      parts == frame.parts
      count == Len(parts)
      wide == frame.wide
      high == frame.high
      way == frame.way
      profile == frame.profile
      Wide(k) == parts[k].wide
      High(k) == parts[k].high
      Sample(k, x, y) == JpegSample(frame, k, x, y)
      Part(k, x, y) ==
        LET column == x \div 2
            row == y \div 2
            size == (frame.width * Wide(k) + wide - 1) \div wide
            aside == IF x % 2 = 0 THEN column - 1 ELSE column + 1
            isEnd == aside < 0 \/ aside >= size
            Sum(i) == 3 * Sample(k, i, row) + Sample(k, i, IF y % 2 = 0 THEN row - 1 ELSE row + 1)
        IN CASE Wide(k) = wide /\ High(k) = high -> Sample(k, x, y)
             [] 2 * Wide(k) = wide /\ High(k) = high -> IF isEnd THEN Sample(k, column, y) ELSE (3 * Sample(k, column, y) + Sample(k, aside, y) + 1 + (x % 2)) \div 4
             [] 2 * Wide(k) = wide /\ 2 * High(k) = high -> (3 * Sum(column) + Sum(IF isEnd THEN column ELSE aside) + 8 - (x % 2)) \div 16
             [] OTHER -> Sample(k, (x * Wide(k)) \div wide, (y * High(k)) \div high)
      Pixel(x, y) ==
        LET light == Part(1, x, y)
            blue == Part(2, x, y) - 128
            red == Part(3, x, y) - 128
        IN IF count = 1 THEN <<light, light, light, 255>> ELSE IF count = 3 /\ way = 0 THEN <<light, blue + 128, red + 128, 255>>
           ELSE <<JpegHeld(light + (91881 * red + 32768) \div 65536), JpegHeld(light + (32768 - 22554 * blue - 46802 * red) \div 65536), JpegHeld(light + (116130 * blue + 32768) \div 65536), 255>>
      isProfiled == IF profile = <<>> THEN FALSE ELSE count = 3 /\ IccSpace(profile) = N("RGB ") /\ ~IccIsPlain(profile)
      \* How little of each ink a pixel has, as the files of Adobe's programs have it.
      Inks(x, y) == LET color == Pixel(x, y) IN IF way = 2 THEN <<255 - color[1], 255 - color[2], 255 - color[3], Part(4, x, y)>> ELSE <<Part(1, x, y), Part(2, x, y), Part(3, x, y), Part(4, x, y)>>
      inks == [i \in 1..(frame.width * frame.height) |-> Inks((i - 1) % frame.width, (i - 1) \div frame.width)] \o <<>>
  IN IF frame = Absent THEN WebStopWhere("a canvas with a JPEG image of another coding")
     ELSE IF count \notin {1, 3, 4} THEN Absent
     ELSE IF count = 4 THEN IF profile # <<>> /\ IccSpace(profile) = N("CMYK") THEN IccPicture(profile, frame.width, frame.height, [i \in DOMAIN inks |-> <<[k \in 1..4 |-> 255 - inks[i][k]] \o <<>>, 255>>] \o <<>>, 255)
                            ELSE PictureOf(frame.width, frame.height, FoldLeftSeq([i \in DOMAIN inks |-> LET ink == inks[i] IN <<(ink[1] * ink[4] + 127) \div 255, (ink[2] * ink[4] + 127) \div 255, (ink[3] * ink[4] + 127) \div 255, 255>>] \o <<>>))
     ELSE IF isProfiled THEN IccPicture(profile, frame.width, frame.height, [i \in 1..(frame.width * frame.height) |-> <<SubSeq(Pixel((i - 1) % frame.width, (i - 1) \div frame.width), 1, 3), 255>>] \o <<>>, 255)
     ELSE PictureOf(frame.width, frame.height, FoldLeftSeq([i \in 1..(frame.width * frame.height) |-> Pixel((i - 1) % frame.width, (i - 1) \div frame.width)] \o <<>>))
\* The image as its EXIF orientation shows it.
JpegDecode(bytes) == PictureTurned(JpegPicture(bytes), JpegTurn(bytes, 3))
JpegTurn(bytes, at) ==
  LET marker == bytes[at + 1]
      isExif == marker = 225 /\ (IF at + 9 <= Len(bytes) THEN SubSeq(bytes, at + 4, at + 9) = <<69, 120, 105, 102, 0, 0>> ELSE FALSE)
  IN IF at + 9 > Len(bytes) THEN 1 ELSE IF marker \in 192..195 \cup {218} THEN 1 ELSE IF isExif THEN ImageTags(bytes, at + 10, ImageNoTags).turn ELSE JpegTurn(bytes, at + 2 + ImageBig(bytes, at + 2, 2))
