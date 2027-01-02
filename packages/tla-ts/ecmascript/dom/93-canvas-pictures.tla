\* The pixels of image files, as images of the kind "octets", or "halves" for samples of 16 bits, with red, green, blue and alpha for each pixel by rows.
PictureOf(width, height, octets) == [k |-> "octets", width |-> width, height |-> height, block |-> BlockStore(ZeroBlock(Len(octets)), 0, octets), space |-> N("srgb")]
\* The value of a sample of some bits at a place of a row.
PictureSample(row, i, bits) ==
  LET place == (i - 1) * bits
      octet == row[place \div 8 + 1]
  IN CASE bits = 8 -> octet [] bits = 16 -> 256 * row[2 * i - 1] + row[2 * i] [] OTHER -> (octet \div (2 ^ (8 - bits - (place % 8)))) % (2 ^ bits)
PictureTurned(picture, turn) ==
  LET wide == picture.width
      high == picture.height
      From(x, y) ==
        CASE turn = 2 -> <<wide - 1 - x, y>> [] turn = 3 -> <<wide - 1 - x, high - 1 - y>> [] turn = 4 -> <<x, high - 1 - y>> [] turn = 5 -> <<y, x>>
          [] turn = 6 -> <<y, high - 1 - x>> [] turn = 7 -> <<wide - 1 - y, high - 1 - x>> [] turn = 8 -> <<wide - 1 - y, x>> [] OTHER -> <<x, y>>
      width == IF turn \in 5..8 THEN high ELSE wide
      height == IF turn \in 5..8 THEN wide ELSE high
      size == IF picture.k = "halves" THEN 8 ELSE 4
      At(i) == LET p == From(i % width, i \div width) IN BlockBytes(picture.block, size * (p[2] * wide + p[1]), size)
  IN IF turn \notin 2..8 THEN picture ELSE [PictureOf(width, height, FoldLeftSeq([i \in 1..(width * height) |-> At(i - 1)] \o <<>>)) EXCEPT !.k = picture.k]

\* PNG (https://www.w3.org/TR/png-3/). A chunk is [name, data].
PngChunks(bytes, at, acc) ==
  LET size == ImageBig(bytes, at + 1, 3) IN
  IF at + 11 > Len(bytes) \/ (IF at + 11 > Len(bytes) THEN TRUE ELSE bytes[at] # 0 \/ at + 11 + size > Len(bytes)) THEN acc
  ELSE PngChunks(bytes, at + 12 + size, Append(acc, [name |-> SubSeq(bytes, at + 4, at + 7), data |-> SubSeq(bytes, at + 8, at + 7 + size)]))
PngPaeth(a, b, c) ==
  LET Size(n) == IF n < 0 THEN 0 - n ELSE n
      p == a + b - c
      one == Size(p - a)
      two == Size(p - b)
      three == Size(p - c)
  IN IF one <= two /\ one <= three THEN a ELSE IF two <= three THEN b ELSE c
\* A row before its filter (§9.2), octet by octet where one depends on those to its left.
PngUnfiltered(kind, raw, prior, step, i, acc) ==
  LET left == IF i <= step THEN 0 ELSE acc[i - step]
      up == prior[i]
      corner == IF i <= step THEN 0 ELSE prior[i - step]
      guess == CASE kind = 1 -> left [] kind = 3 -> (left + up) \div 2 [] OTHER -> PngPaeth(left, up, corner)
  IN IF i > Len(raw) THEN acc ELSE PngUnfiltered(kind, raw, prior, step, i + 1, Append(acc, (raw[i] + guess) % 256))
PngRows(bytes, at, size, step, count, prior, acc) ==
  LET raw == SubSeq(bytes, at + 1, at + size)
      kind == bytes[at]
      row == CASE kind = 0 -> raw [] kind = 2 -> [i \in 1..size |-> (raw[i] + prior[i]) % 256] \o <<>> [] OTHER -> PngUnfiltered(kind, raw, prior, step, 1, <<>>)
  IN IF count = 0 THEN acc ELSE IF at + size > Len(bytes) THEN acc ELSE PngRows(bytes, at + size + 1, size, step, count - 1, row, Append(acc, row))
\* The passes of Adam7 (§8.1): the first column and row, and the steps between columns and rows.
PngPasses == <<<<0, 0, 8, 8>>, <<4, 0, 8, 8>>, <<0, 4, 4, 8>>, <<2, 0, 4, 4>>, <<0, 2, 2, 4>>, <<1, 0, 2, 2>>, <<0, 1, 1, 2>>>>
PngDecode(bytes) == PngPicture(PngChunks(bytes, 9, <<>>))
PngPicture(chunks) ==
  LET Data(name) == LET found == SelectSeq(chunks, LAMBDA chunk : chunk.name = name) IN IF found = <<>> THEN <<>> ELSE found[1].data
      head == Data(N("IHDR"))
      width == ImageBig(head, 2, 3)
      height == ImageBig(head, 6, 3)
      bits == head[9]
      kind == head[10]
      samples == CASE kind = 2 -> 3 [] kind = 4 -> 2 [] kind = 6 -> 4 [] OTHER -> 1
      step == IntegerMax(1, (samples * bits) \div 8)
      packed == FoldLeftSeq([i \in DOMAIN chunks |-> IF chunks[i].name = N("IDAT") THEN chunks[i].data ELSE <<>>] \o <<>>)
      raw == FontUnpacked("deflate", packed)
      palette == Data(N("PLTE"))
      clear == Data(N("tRNS"))
      Pixel(row, x) ==
        LET first == (x - 1) * samples
            Value(k) == PictureSample(row, first + k, bits)
            Gray(n) == IF bits >= 8 THEN n ELSE (n * 255) \div (2 ^ bits - 1)
            Exact(k) == IF bits = 16 THEN <<row[2 * (first + k) - 1], row[2 * (first + k)]>> ELSE <<0, Value(k)>>
            full == IF bits = 16 THEN 65535 ELSE 255
            isClear == clear # <<>> /\ (IF clear = <<>> THEN FALSE ELSE \A k \in 1..samples : Exact(k) = SubSeq(clear, 2 * k - 1, 2 * k))
            entry == Value(1)
        IN CASE kind = 0 -> LET gray == Gray(entry) IN <<gray, gray, gray, IF isClear THEN 0 ELSE full>>
             [] kind = 2 -> <<Value(1), Value(2), Value(3), IF isClear THEN 0 ELSE full>>
             [] kind = 3 -> IF 3 * entry + 3 > Len(palette) THEN <<0, 0, 0, 255>> ELSE SubSeq(palette, 3 * entry + 1, 3 * entry + 3) \o <<IF entry < Len(clear) THEN clear[entry + 1] ELSE 255>>
             [] kind = 4 -> LET gray == Value(1) IN <<gray, gray, gray, Value(2)>>
             [] OTHER -> <<Value(1), Value(2), Value(3), Value(4)>>
      Size(columns) == (columns * samples * bits + 7) \div 8
      Read(at, columns, rows) == PngRows(raw, at, Size(columns), step, rows, Repeat(0, Size(columns)), <<>>)
      rows == Read(1, width, height)
      Row(row) == FoldLeftSeq([x \in 1..width |-> Pixel(row, x)] \o <<>>)
      Extent(size, first, by) == (size - first + by - 1) \div by
      Take(acc, pass) ==
        LET columns == Extent(width, pass[1], pass[3])
            count == Extent(height, pass[2], pass[4])
        IN IF columns = 0 \/ count = 0 THEN [acc EXCEPT !.lists = Append(@, <<>>)] ELSE [at |-> acc.at + count * (Size(columns) + 1), lists |-> Append(acc.lists, Read(acc.at, columns, count))]
      passes == WebFold(Take, [at |-> 1, lists |-> <<>>], PngPasses).lists
      Woven(x, y) ==
        LET k == CHOOSE i \in 1..7 : LET pass == PngPasses[i] IN x >= pass[1] /\ y >= pass[2] /\ (x - pass[1]) % pass[3] = 0 /\ (y - pass[2]) % pass[4] = 0
                                          /\ \A before \in 1..(i - 1) : LET other == PngPasses[before] IN x < other[1] \/ y < other[2] \/ (x - other[1]) % other[3] # 0 \/ (y - other[2]) % other[4] # 0
            pass == PngPasses[k]
        IN Pixel(passes[k][(y - pass[2]) \div pass[4] + 1], (x - pass[1]) \div pass[3] + 1)
      Made(values) ==
        LET Half(n) == NumericToRawBytes("float16", Num(NumDiv(NumFromInt(n), NumFromInt(65535))), TRUE)
            packing == Data(N("iCCP"))
            mark == WebFirstOf(packing, {0}, 1)
            profile == IF packing = <<>> \/ Data(N("cICP")) # <<>> \/ kind \in {0, 4} THEN <<>> ELSE FontUnpacked("deflate", WebFrom(packing, mark + 2))
            isProfiled == IF profile \in {<<>>, Absent} THEN FALSE ELSE IccSpace(profile) = N("RGB ") /\ ~IccIsPlain(profile)
            pixels == [i \in 1..(Len(values) \div 4) |-> <<SubSeq(values, 4 * i - 3, 4 * i - 1), values[4 * i]>>] \o <<>>
        IN IF isProfiled THEN IccPicture(profile, width, height, pixels, IF bits = 16 THEN 65535 ELSE 255) ELSE
        [IF bits = 16 THEN [PictureOf(width, height, FoldLeftSeq([i \in DOMAIN values |-> Half(values[i])] \o <<>>)) EXCEPT !.k = "halves"] ELSE PictureOf(width, height, values)
           EXCEPT !.space = LET code == Data(N("cICP")) IN IF code \in DOMAIN PngSpaces THEN PngSpaces[code] ELSE @]
  IN IF Len(head) # 13 THEN Absent ELSE IF raw = Absent THEN Absent
     ELSE IF head[13] = 1 THEN Made(FoldLeftSeq([i \in 1..(width * height) |-> Woven((i - 1) % width, (i - 1) \div width)] \o <<>>))
     ELSE IF Len(rows) < height THEN Absent ELSE Made(FoldLeftSeq([y \in 1..height |-> Row(rows[y])] \o <<>>))
\* What a cICP chunk says of the color spaces of a canvas (ITU-T H.273).
PngSpaces == (<<12, 13, 0, 1>> :> N("display-p3")) @@ (<<12, 8, 0, 1>> :> N("display-p3-linear")) @@ (<<1, 8, 0, 1>> :> N("srgb-linear"))
\* A PNG file of an image [width, height, space, bits, octets], whose samples have 8 or 16 bits.
PngEncode(picture) ==
  LET Word(n) == <<n \div 16777216, (n \div 65536) % 256, (n \div 256) % 256, n % 256>>
      Chunk(name, data) == LET crc == PackCrc(PackHeap(name \o data), 1, 65535, 65535) IN Word(Len(data)) \o name \o data \o <<crc[1] \div 256, crc[1] % 256, crc[2] \div 256, crc[2] % 256>>
      size == (picture.bits \div 2) * picture.width
      raw == FoldLeftSeq([y \in 1..picture.height |-> <<0>> \o SubSeq(picture.octets, (y - 1) * size + 1, y * size)] \o <<>>)
      profile == IF picture.space = N("srgb") THEN Chunk(N("sRGB"), <<0>>) ELSE Chunk(N("cICP"), CHOOSE code \in DOMAIN PngSpaces : PngSpaces[code] = picture.space)
  IN <<137, 80, 78, 71, 13, 10, 26, 10>> \o Chunk(N("IHDR"), Word(picture.width) \o Word(picture.height) \o <<picture.bits, 6, 0, 0, 0>>) \o profile \o Chunk(N("IDAT"), PackAll("deflate", raw)) \o Chunk(N("IEND"), <<>>)

\* GIF (https://www.w3.org/Graphics/GIF/spec-gif89a.txt): the first image on the logical screen.
GifBlocks(bytes, at, acc) == IF at > Len(bytes) THEN [at |-> at, data |-> acc] ELSE IF bytes[at] = 0 THEN [at |-> at + 1, data |-> acc] ELSE GifBlocks(bytes, at + bytes[at] + 1, acc \o FetchAt(bytes, at + 1, bytes[at]))
GifTable(flags) == IF flags >= 128 THEN 3 * 2 ^ ((flags % 8) + 1) ELSE 0
\* LZW's codes. The table has the string of each code from the first free one on.
GifUnpacked(data, at, size, least, table, last, out, count) ==
  LET code == PackBits(data, at, size)
      free == 2 ^ least + 2
      isKnown == code < free + Len(table)
      string == IF code < 2 ^ least THEN <<code>> ELSE IF isKnown THEN table[code - free + 1] ELSE Append(last, last[1])
      grown == IF last = <<>> \/ Len(table) + free > 4095 THEN table ELSE Append(table, Append(last, string[1]))
      wider == IF Len(grown) + free = 2 ^ size /\ size < 12 THEN size + 1 ELSE size
  IN IF ChunkLen(out) >= count \/ at + size > 8 * Len(data) \/ code = 2 ^ least + 1 THEN ChunkValues(out)
     ELSE IF code = 2 ^ least THEN GifUnpacked(data, at + size, least + 1, least, <<>>, <<>>, out, count)
     ELSE IF code > free + Len(table) \/ (~isKnown /\ last = <<>>) THEN ChunkValues(out)
     ELSE GifUnpacked(data, at + size, wider, least, grown, string, WebFold(ChunkAppend, out, string), count)
GifFrame(bytes, at, colors, clear) ==
  LET kind == bytes[at]
      isControl == kind = 33 /\ bytes[at + 1] = 249
      flags == bytes[at + 9]
      own == GifTable(flags)
      wide == ImageLittle(bytes, at + 5, 2)
      high == ImageLittle(bytes, at + 7, 2)
      start == at + 10 + own
      least == bytes[start]
  IN IF at + 1 > Len(bytes) THEN Absent
     ELSE IF kind = 33 THEN GifFrame(bytes, GifBlocks(bytes, at + 2, <<>>).at, colors, IF ~isControl THEN clear ELSE IF bytes[at + 3] % 2 = 1 THEN bytes[at + 6] ELSE -1)
     ELSE IF kind # 44 THEN Absent
     ELSE [left |-> ImageLittle(bytes, at + 1, 2), top |-> ImageLittle(bytes, at + 3, 2), width |-> wide, height |-> high, isWoven |-> (flags \div 64) % 2 = 1, clear |-> clear,
           colors |-> IF own = 0 THEN colors ELSE SubSeq(bytes, at + 10, at + 9 + own),
           list |-> GifUnpacked(GifBlocks(bytes, start + 1, <<>>).data, 0, least + 1, least, <<>>, <<>>, NoChunks, wide * high)]
\* The colors <<red, green, blue, alpha>> of a frame's own pixels.
GifPixels(frame) ==
  LET Rows(first, by) == IntegerMax(0, (frame.height - first + by - 1) \div by)
      Line(y) == IF ~frame.isWoven THEN y ELSE CASE y % 8 = 0 -> y \div 8 [] y % 8 = 4 -> Rows(0, 8) + y \div 8 [] y % 4 = 2 -> Rows(0, 8) + Rows(4, 8) + y \div 4 [] OTHER -> Rows(0, 8) + Rows(4, 8) + Rows(2, 4) + y \div 2
      Pixel(x, y) ==
        LET place == Line(y) * frame.width + x + 1
            entry == IF place <= Len(frame.list) THEN frame.list[place] ELSE -1
        IN IF entry < 0 \/ entry = frame.clear \/ 3 * entry + 3 > Len(frame.colors) THEN <<0, 0, 0, 0>> ELSE SubSeq(frame.colors, 3 * entry + 1, 3 * entry + 3) \o <<255>>
  IN [i \in 1..(frame.width * frame.height) |-> Pixel((i - 1) % frame.width, (i - 1) \div frame.width)] \o <<>>
\* The pixels of a screen of some width with a frame's own pixels over them, from the frame's left and top.
PictureLaid(under, width, frame, pixels) ==
  LET Over(one, two) ==
        LET rest == two[4] * (255 - one[4])
            total == one[4] * 255 + rest
            Mix(k) == (one[k] * one[4] * 255 + two[k] * rest + total \div 2) \div total
        IN IF one[4] = 255 THEN one ELSE IF one[4] = 0 THEN two ELSE <<Mix(1), Mix(2), Mix(3), (total + 127) \div 255>>
      One(i) ==
        LET x == ((i - 1) % width) - frame.left
            y == (i - 1) \div width - frame.top
        IN IF x \in 0..(frame.width - 1) /\ y \in 0..(frame.height - 1) THEN Over(pixels[y * frame.width + x + 1], under[i]) ELSE under[i]
  IN [i \in DOMAIN under |-> One(i)] \o <<>>
GifDecode(bytes) ==
  LET width == ImageLittle(bytes, 7, 2)
      height == ImageLittle(bytes, 9, 2)
      table == GifTable(bytes[11])
      frame == GifFrame(bytes, 14 + table, SubSeq(bytes, 14, 13 + table), -1)
  IN IF frame = Absent THEN Absent ELSE PictureOf(width, height, FoldLeftSeq(PictureLaid(Repeat(<<0, 0, 0, 0>>, width * height), width, frame, GifPixels(frame))))

\* BMP with a BITMAPINFOHEADER or a later header (https://learn.microsoft.com/en-us/windows/win32/gdi/bitmap-storage).
BmpDecode(bytes) ==
  LET Word(at) == ImageLittle(bytes, at, 3)
      width == Word(19)
      isDown == bytes[26] = 255
      height == IF isDown THEN 16777216 - Word(23) ELSE Word(23)
      bits == bytes[29]
      start == Word(11)
      stride == ((bits * width + 31) \div 32) * 4
      colors == 15 + Word(15)
      Pixel(x, y) ==
        LET row == start + 1 + (IF isDown THEN y ELSE height - 1 - y) * stride
            at == row + (x * bits) \div 8
            entry == colors + 4 * ((bytes[at] \div 2 ^ (8 - bits - ((x * bits) % 8))) % 2 ^ bits)
            place == IF bits <= 8 THEN entry ELSE at
            pair == bytes[at] + 256 * bytes[at + 1]
            Wide(five) == (five * 255 + 15) \div 31
        IN IF bits = 16 THEN <<Wide((pair \div 1024) % 32), Wide((pair \div 32) % 32), Wide(pair % 32), 255>> ELSE <<bytes[place + 2], bytes[place + 1], bytes[place], 255>>
  IN IF Word(15) < 40 \/ Word(31) # 0 THEN WebStopWhere("a canvas with a compressed bitmap or an old one")
     ELSE IF bits \notin {1, 4, 8, 16, 24, 32} \/ start + stride * height > Len(bytes) THEN Absent
     ELSE PictureOf(width, height, FoldLeftSeq([i \in 1..(width * height) |-> Pixel((i - 1) % width, (i - 1) \div width)] \o <<>>))

\* The pixels of a file, or Absent where it's broken.
PictureDecode(bytes) ==
  CASE FetchStarts(bytes, <<137, 80, 78, 71>>) -> PictureTurned(PngDecode(bytes), ImagePngTags(bytes, 9).turn)
    [] FetchStarts(bytes, N("GIF8")) -> GifDecode(bytes)
    [] FetchStarts(bytes, <<255, 216, 255>>) -> JpegDecode(bytes)
    [] FetchStarts(bytes, N("BM")) -> BmpDecode(bytes)
    [] FetchStarts(bytes, N("RIFF")) -> WebpDecode(bytes)
    [] OTHER -> WebStopWhere("a canvas with an image of this format")
