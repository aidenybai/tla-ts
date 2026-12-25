\* WebP (RFC 9649). A chunk is [name, from, size], and a list of them stops before the first one that isn't whole.
WebpChunks(bytes, at, end, acc) ==
  LET size == ImageLittle(bytes, at + 4, 3)
  IN IF at + 7 > end THEN acc ELSE IF bytes[at + 7] > 0 \/ at + 7 + size > end THEN acc
     ELSE WebpChunks(bytes, at + 8 + size + (size % 2), end, Append(acc, [name |-> SubSeq(bytes, at, at + 3), from |-> at + 8, size |-> size]))
WebpData(bytes, chunk) == SubSeq(bytes, chunk.from, chunk.from + chunk.size - 1)
\* The chunks of one picture as [image, alpha], or Absent.
WebpPart(chunks) ==
  LET images == SelectSeq(chunks, LAMBDA chunk : chunk.name \in {N("VP8 "), N("VP8L")})
      alphas == SelectSeq(chunks, LAMBDA chunk : chunk.name = N("ALPH"))
  IN IF images = <<>> THEN Absent ELSE [image |-> images[1], alpha |-> IF alphas = <<>> \/ images[1].name = N("VP8L") THEN Absent ELSE alphas[1]]
WebpIsFile(bytes) == IF Len(bytes) < 30 THEN FALSE ELSE SubSeq(bytes, 1, 4) = N("RIFF") /\ SubSeq(bytes, 9, 12) = N("WEBP")
\* The width and height that the first chunk gives, or Absent.
WebpSides(bytes) ==
  LET name == SubSeq(bytes, 13, 16) IN
  CASE name = N("VP8X") -> <<ImageLittle(bytes, 25, 3) + 1, ImageLittle(bytes, 28, 3) + 1>>
    [] name = N("VP8L") -> <<(bytes[23] % 64) * 256 + bytes[22] + 1, (bytes[25] % 16) * 1024 + bytes[24] * 4 + bytes[23] \div 64 + 1>>
    [] name = N("VP8 ") -> <<ImageLittle(bytes, 27, 2) % 16384, ImageLittle(bytes, 29, 2) % 16384>>
    [] OTHER -> Absent
\* What a file has so far, as [width, height, isAnimated, loops, profile, frames].
WebpFile(bytes) ==
  LET end == IF bytes[8] > 0 THEN Len(bytes) ELSE IntegerMin(Len(bytes), 8 + ImageLittle(bytes, 5, 3))
      chunks == WebpChunks(bytes, 13, end, <<>>)
      Named(name) == SelectSeq(chunks, LAMBDA chunk : chunk.name = name)
      isExtended == SubSeq(bytes, 13, 16) = N("VP8X")
      isAnimated == isExtended /\ (bytes[21] \div 2) % 2 = 1
      sides == WebpSides(bytes)
      width == sides[1]
      height == sides[2]
      controls == Named(N("ANIM"))
      profiles == Named(N("ICCP"))
      moving == Named(N("ANMF"))
      Frame(chunk) ==
        LET Whole(at) == ImageLittle(bytes, chunk.from + at, 3)
            flags == bytes[chunk.from + 15]
            left == 2 * Whole(0)
            top == 2 * Whole(3)
            wide == Whole(6) + 1
            high == Whole(9) + 1
        IN [left |-> left, top |-> top, width |-> wide, height |-> high, dispose |-> 1 + (flags % 2), delay |-> StillTime(Whole(12), 1000), isOver |-> (flags \div 2) % 2 = 0,
            part |-> IF left + wide > width \/ top + high > height THEN Absent ELSE WebpPart(WebpChunks(bytes, chunk.from + 16, chunk.from + chunk.size - 1, <<>>))]
      whole == SelectSeq(moving, LAMBDA chunk : chunk.size >= 16)
      still == WebpPart(chunks)
  IN IF sides = Absent THEN Absent ELSE
     [width |-> width, height |-> height, isAnimated |-> isAnimated, profile |-> IF profiles = <<>> THEN <<>> ELSE WebpData(bytes, profiles[1]),
      loops |-> IF controls = <<>> THEN 0 ELSE IF controls[1].size < 6 THEN 0 ELSE ImageLittle(bytes, controls[1].from + 4, 2),
      frames |-> IF isAnimated THEN [i \in DOMAIN whole |-> Frame(whole[i])] \o <<>> ELSE IF still = Absent THEN <<>>
                 ELSE <<[left |-> 0, top |-> 0, width |-> width, height |-> height, dispose |-> 1, delay |-> Absent, isOver |-> TRUE, part |-> still]>>]
\* A decoded frame of VP8 with the size that the file says, or Absent.
WebpFrameOf(data, width, height) == LET decoded == VpDecode(Absent, data) IN IF decoded = Absent THEN Absent ELSE IF decoded.isShown /\ decoded.memory.width = width /\ decoded.memory.height = height THEN decoded ELSE Absent
\* The frame of a file that has nothing but one, whose planes can show as they are.
WebpFilm(file, bytes) ==
  LET part == file.frames[1].part IN
  IF file.isAnimated \/ file.frames = <<>> THEN Absent ELSE IF WebpIsProfiled(file) \/ part.alpha # Absent \/ part.image.name = N("VP8L") THEN Absent ELSE WebpFrameOf(WebpData(bytes, part.image), file.width, file.height)
\* The picture of the chunks of a part, which must have the size that the file says. It is Absent where it's broken.
WebpPicture(bytes, part, width, height) ==
  LET data == WebpData(bytes, part.image)
      isShort == Len(data) < 6
      isPlain == IF isShort THEN FALSE ELSE data[1] = 47 /\ data[5] \div 32 = 0 /\ (data[3] % 64) * 256 + data[2] + 1 = width /\ (data[5] % 16) * 1024 + data[4] * 4 + data[3] \div 64 + 1 = height
      film == WebpFrameOf(data, width, height)
      alphas == IF part.alpha = Absent THEN Absent ELSE WebpAlpha(WebpOffsets, WebpData(bytes, part.alpha), width, height)
      block == IF part.image.name = N("VP8L") THEN IF isPlain THEN WebpLossless(WebpOffsets, WebFrom(data, 6), width, height) ELSE Absent
               ELSE IF film = Absent \/ (part.alpha # Absent /\ alphas = Absent) THEN Absent ELSE WebpColored(film.frame, alphas, width, height)
  IN IF part = Absent THEN Absent ELSE IF block = Absent THEN Absent ELSE [k |-> "octets", width |-> width, height |-> height, block |-> block, space |-> N("srgb")]
WebpIsProfiled(file) == IF file.profile = <<>> THEN FALSE ELSE IccSpace(file.profile) = N("RGB ") /\ ~IccIsPlain(file.profile)
WebpPixels(picture) == [i \in 1..(picture.width * picture.height) |-> BlockBytes(picture.block, 4 * (i - 1), 4)] \o <<>>
\* The first picture of a file.
WebpDecode(bytes) ==
  LET file == WebpFile(bytes)
      frame == file.frames[1]
      picture == WebpPicture(bytes, frame.part, frame.width, frame.height)
      pixels == WebpPixels(picture)
      laid == PictureLaid(Repeat(<<0, 0, 0, 0>>, file.width * file.height), file.width, frame, pixels)
  IN IF ~WebpIsFile(bytes) THEN Absent ELSE IF file = Absent THEN Absent ELSE IF file.frames = <<>> THEN Absent ELSE IF picture = Absent THEN Absent
     ELSE IF WebpIsProfiled(file) THEN IF file.isAnimated THEN WebStopWhere("an animated WebP with a color profile") ELSE IccPicture(file.profile, file.width, file.height, [i \in DOMAIN pixels |-> <<SubSeq(pixels[i], 1, 3), pixels[i][4]>>] \o <<>>, 255)
     ELSE IF file.isAnimated THEN PictureOf(file.width, file.height, FoldLeftSeq(laid)) ELSE picture

\* The lossless format (section 3). A pixel is <<red, green, blue, alpha>>. The first distances are places near a pixel, each as its columns and rows.
WebpOffsets ==
  <<0, 1, 1, 0, 1, 1, -1, 1, 0, 2, 2, 0, 1, 2, -1, 2, 2, 1, -2, 1, 2, 2, -2, 2, 0, 3, 3, 0, 1, 3, -1, 3, 3, 1, -3, 1, 2, 3, -2, 3, 3, 2, -3, 2, 0, 4, 4, 0, 1, 4, -1, 4, 4, 1, -4, 1, 3, 3, -3, 3, 2, 4, -2, 4, 4, 2, -4, 2, 0, 5, 3, 4, -3, 4, 4, 3, -4, 3, 5, 0, 1, 5, -1, 5, 5, 1, -5, 1, 2, 5, -2, 5, 5, 2, -5, 2, 4, 4, -4, 4, 3, 5, -3, 5, 5, 3, -5, 3, 0, 6, 6, 0, 1, 6, -1, 6, 6, 1, -6, 1, 2, 6, -2, 6, 6, 2, -6, 2, 4, 5, -4, 5, 5, 4, -5, 4, 3, 6, -3, 6, 6, 3, -6, 3, 0, 7, 7, 0, 1, 7, -1, 7, 5, 5, -5, 5, 7, 1, -7, 1, 4, 6, -4, 6, 6, 4, -6, 4, 2, 7, -2, 7, 7, 2, -7, 2, 3, 7, -3, 7, 7, 3, -7, 3, 5, 6, -5, 6, 6, 5, -6, 5, 8, 0, 4, 7, -4, 7, 7, 4, -7, 4, 8, 1, 8, 2, 6, 6, -6, 6, 8, 3, 5, 7, -5, 7, 7, 5, -7, 5, 8, 4, 6, 7, -6, 7, 7, 6, -7, 6, 8, 5, 7, 7, -7, 7, 8, 6, 8, 7>>
WebpOrder == <<17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15>>
WebpRounded(count, bits) == (count + 2 ^ bits - 1) \div 2 ^ bits
\* A code from the lengths of its symbols, which must fill the space of codes, or Absent.
WebpMade(lengths) ==
  LET used == SelectSeq([i \in DOMAIN lengths |-> i], LAMBDA i : lengths[i] > 0)
  IN IF used = <<>> THEN Absent ELSE IF Len(used) = 1 THEN [only |-> used[1] - 1, rows |-> <<>>] ELSE IF PackSpace(lengths) # 0 THEN Absent ELSE PackCode(lengths)
\* Reads a code for some symbols, as [code, at] with the code Absent where it's broken.
WebpCode(input, at, size) ==
  LET hasTwo == PackBits(input, at + 1, 1) = 1
      wide == IF PackBits(input, at + 2, 1) = 1 THEN 8 ELSE 1
      first == PackBits(input, at + 3, wide)
      second == IF hasTwo THEN PackBits(input, at + 3 + wide, 8) ELSE first
      given == PackBits(input, at + 1, 4) + 4
      Place(symbol) == CHOOSE place \in 1..19 : WebpOrder[place] = symbol
      small == WebpMade([i \in 1..19 |-> LET place == Place(i - 1) IN IF place <= given THEN PackBits(input, at + 5 + 3 * (place - 1), 3) ELSE 0] \o <<>>)
      next == at + 5 + 3 * given
      isShort == PackBits(input, next, 1) = 1
      count == 2 + 2 * PackBits(input, next + 1, 3)
      most == IF isShort THEN PackBits(input, next + 4, count) + 2 ELSE size
      read == WebpLengths(input, IF isShort THEN next + 4 + count ELSE next + 1, small, size, most, 8, <<>>)
  IN IF PackBits(input, at, 1) = 1 THEN [code |-> WebpMade([i \in 1..size |-> IF i - 1 \in {first, second} THEN 1 ELSE 0] \o <<>>), at |-> at + 3 + wide + (IF hasTwo THEN 8 ELSE 0)]
     ELSE IF small = Absent \/ most > size THEN [code |-> Absent, at |-> next] ELSE [code |-> WebpMade(read.v), at |-> read.at]
WebpLengths(input, at, code, size, left, previous, acc) ==
  LET symbol == PackSymbol(input, at, code)
      extra == CASE symbol.v = 16 -> 2 [] symbol.v = 17 -> 3 [] OTHER -> 7
      count == PackBits(input, symbol.at, extra) + (IF symbol.v = 18 THEN 11 ELSE 3)
  IN IF Len(acc) = size \/ left = 0 THEN [v |-> acc \o Repeat(0, size - Len(acc)), at |-> at]
     ELSE IF symbol.v < 16 THEN WebpLengths(input, symbol.at, code, size, left - 1, IF symbol.v > 0 THEN symbol.v ELSE previous, Append(acc, symbol.v))
     ELSE IF Len(acc) + count > size THEN [v |-> <<>>, at |-> symbol.at]
     ELSE WebpLengths(input, symbol.at + extra, code, size, left - 1, previous, acc \o Repeat(IF symbol.v = 16 THEN previous ELSE 0, count))
\* Reads five codes for each group: green with lengths and cached colors, red, blue, alpha and distance.
WebpCodes(input, at, count, cached, acc) ==
  LET role == Len(acc) % 5
      read == WebpCode(input, at, CASE role = 0 -> 280 + cached [] role = 4 -> 40 [] OTHER -> 256)
  IN IF Len(acc) = count THEN [codes |-> acc, at |-> at] ELSE IF read.code = Absent THEN [codes |-> Absent, at |-> read.at] ELSE WebpCodes(input, read.at, count, cached, Append(acc, read.code))
\* A length or a distance from its prefix, as [v, at].
WebpAmount(input, at, prefix) ==
  LET extra == (prefix - 2) \div 2
  IN IF prefix < 4 THEN [v |-> prefix + 1, at |-> at] ELSE [v |-> (2 + (prefix % 2)) * 2 ^ extra + PackBits(input, at, extra) + 1, at |-> at + extra]
\* The place of a color in a cache, which is the first bits of its product with 16#1e35a7bd in 32 bits.
WebpPlace(p, bits) ==
  LET low == 256 * p[2] + p[3]
      carry == (42941 * p[2] + (42941 * p[3]) \div 256) \div 256
      high == (((42941 * p[4]) % 65536) * 256 + 42941 * p[1]) % 65536
  IN ((carry + 7733 * low + high) % 65536) \div 2 ^ (16 - bits)
WebpCached(cache, pixels, i, bits) ==
  IF cache.size > 0 /\ i > pixels.size THEN cache
  ELSE WebpCached(HeapSet(cache, WebpPlace(HeapGet(pixels, i), bits) + 1, HeapGet(pixels, i)), pixels, i + 1, bits)
\* Reads pixels, as [list, at] with the list Absent where they're broken. Only the picture itself can have more groups of codes than one.
WebpRead(input, at, width, height, isMain) ==
  LET isCached == PackBits(input, at, 1) = 1
      bits == IF isCached THEN PackBits(input, at + 1, 4) ELSE 0
      start == IF isCached THEN at + 5 ELSE at + 1
      isGrouped == IF isMain THEN PackBits(input, start, 1) = 1 ELSE FALSE
      side == PackBits(input, start + 1, 3) + 2
      across == WebpRounded(width, side)
      groups == WebpRead(input, start + 4, across, WebpRounded(height, side), FALSE)
      metas == IF isGrouped THEN [i \in DOMAIN groups.list |-> 256 * groups.list[i][1] + groups.list[i][2]] \o <<>> ELSE <<0>>
      most == WebFold(LAMBDA got, meta : IntegerMax(got, meta), 0, metas)
      cached == IF isCached THEN 2 ^ bits ELSE 0
      codes == WebpCodes(input, IF isGrouped THEN groups.at ELSE IF isMain THEN start + 1 ELSE start, 5 * (most + 1), cached, <<>>)
      info == [width |-> width, count |-> width * height, isGrouped |-> isGrouped, side |-> side, across |-> across, metas |-> metas, codes |-> codes.codes, bits |-> bits]
      isBroken == IF isCached /\ bits \notin 1..11 THEN TRUE ELSE IF isGrouped THEN groups.list = Absent ELSE FALSE
  IN IF isBroken THEN [list |-> Absent, at |-> start] ELSE IF codes.codes = Absent THEN [list |-> Absent, at |-> codes.at]
     ELSE WebpDraw(input, codes.at, info, PackHeap(<<>>), PackHeap(Repeat(<<0, 0, 0, 0>>, cached) \o <<>>), 1)
WebpDraw(input, at, info, pixels, cache, seen) ==
  LET index == pixels.size
      group == IF info.isGrouped THEN 5 * info.metas[((index \div info.width) \div 2 ^ info.side) * info.across + (index % info.width) \div 2 ^ info.side + 1] ELSE 0
      green == PackSymbol(input, at, info.codes[group + 1])
      red == PackSymbol(input, green.at, info.codes[group + 2])
      blue == PackSymbol(input, red.at, info.codes[group + 3])
      alpha == PackSymbol(input, blue.at, info.codes[group + 4])
      size == WebpAmount(input, green.at, green.v - 256)
      prefix == PackSymbol(input, size.at, info.codes[group + 5])
      far == WebpAmount(input, prefix.at, prefix.v)
      distance == IF far.v > 120 THEN far.v - 120 ELSE IntegerMax(1, WebpOffsets[2 * far.v - 1] + WebpOffsets[2 * far.v] * info.width)
      filled == WebpCached(cache, pixels, seen, info.bits)
  IN IF index = info.count THEN [list |-> [i \in 1..index |-> HeapGet(pixels, i)] \o <<>>, at |-> at]
     ELSE IF at > 8 * Len(input) THEN [list |-> Absent, at |-> at]
     ELSE IF green.v < 256 THEN WebpDraw(input, alpha.at, info, HeapAppend(pixels, <<red.v, green.v, blue.v, alpha.v>>), cache, seen)
     ELSE IF green.v >= 280 THEN WebpDraw(input, green.at, info, HeapAppend(pixels, HeapGet(filled, green.v - 279)), filled, index + 1)
     ELSE IF distance > index \/ index + size.v > info.count THEN [list |-> Absent, at |-> far.at]
     ELSE WebpDraw(input, far.at, info, PackCopy(pixels, distance, size.v), cache, seen)

\* The transforms (section 3.5), as [kind, bits, width, list], and then the picture without them from the last to the first.
WebpTurns(input, at, width, height, acc) ==
  LET kind == PackBits(input, at + 1, 2)
      side == PackBits(input, at + 3, 3) + 2
      count == PackBits(input, at + 3, 8) + 1
      blocks == WebpRead(input, at + 6, WebpRounded(width, side), WebpRounded(height, side), FALSE)
      colors == WebpRead(input, at + 11, count, 1, FALSE)
      bits == CASE count > 16 -> 0 [] count > 4 -> 1 [] count > 2 -> 2 [] OTHER -> 3
      Next(from, inner, list, size) == WebpTurns(input, from, inner, height, Append(acc, [kind |-> kind, bits |-> size, width |-> width, list |-> list]))
      broken == [turns |-> Absent, width |-> width, at |-> at]
  IN IF PackBits(input, at, 1) = 0 THEN [turns |-> acc, width |-> width, at |-> at + 1] ELSE IF \E i \in DOMAIN acc : acc[i].kind = kind THEN broken
     ELSE CASE kind = 2 -> Next(at + 3, width, <<>>, 0)
            [] kind = 3 -> IF colors.list = Absent THEN broken ELSE Next(colors.at, WebpRounded(width, bits), WebpSummed(colors.list, 2, <<colors.list[1]>>), bits)
            [] OTHER -> IF blocks.list = Absent THEN broken ELSE Next(blocks.at, width, blocks.list, side)
WebpPlus(one, two) == [k \in 1..4 |-> (one[k] + two[k]) % 256] \o <<>>
WebpSummed(list, i, acc) == IF i > Len(list) THEN acc ELSE WebpSummed(list, i + 1, Append(acc, WebpPlus(list[i], acc[i - 1])))
WebpMean(one, two) == [k \in 1..4 |-> (one[k] + two[k]) \div 2] \o <<>>
WebpClamped(Channel(_)) == [k \in 1..4 |-> IntegerMin(255, IntegerMax(0, Channel(k)))] \o <<>>
WebpSpread(one, two) == LET Apart(k) == IF one[k] < two[k] THEN two[k] - one[k] ELSE one[k] - two[k] IN Apart(1) + Apart(2) + Apart(3) + Apart(4)
WebpHalf(n) == IF n < 0 THEN -((-n) \div 2) ELSE n \div 2
WebpGuess(mode, left, above, right, corner) ==
  LET middle == WebpMean(left, above) IN
  CASE mode = 1 -> left [] mode = 2 -> above [] mode = 3 -> right [] mode = 4 -> corner
    [] mode = 5 -> WebpMean(WebpMean(left, right), above)
    [] mode = 6 -> WebpMean(left, corner)
    [] mode = 7 -> middle
    [] mode = 8 -> WebpMean(corner, above)
    [] mode = 9 -> WebpMean(above, right)
    [] mode = 10 -> WebpMean(WebpMean(left, corner), WebpMean(above, right))
    [] mode = 11 -> IF WebpSpread(above, corner) < WebpSpread(left, corner) THEN left ELSE above
    [] mode = 12 -> WebpClamped(LAMBDA k : left[k] + above[k] - corner[k])
    [] mode = 13 -> WebpClamped(LAMBDA k : middle[k] + WebpHalf(middle[k] - corner[k]))
    [] OTHER -> <<0, 0, 0, 255>>
WebpBlock(turn, i) == turn.list[(((i - 1) \div turn.width) \div 2 ^ turn.bits) * WebpRounded(turn.width, turn.bits) + ((i - 1) % turn.width) \div 2 ^ turn.bits + 1]
WebpGuessed(turn, list, i, acc) ==
  LET width == turn.width
      Back(n) == HeapGet(acc, i - n)
      guess == IF i = 1 THEN <<0, 0, 0, 255>> ELSE IF i <= width THEN Back(1) ELSE IF i % width = 1 \/ width = 1 THEN Back(width)
               ELSE WebpGuess(WebpBlock(turn, i)[2] % 16, Back(1), Back(width), Back(width - 1), Back(width + 1))
  IN IF acc.size >= 0 /\ i > Len(list) THEN [k \in 1..acc.size |-> HeapGet(acc, k)] \o <<>> ELSE WebpGuessed(turn, list, i + 1, HeapAppend(acc, WebpPlus(list[i], guess)))
WebpTinted(p, factors) ==
  LET Signed(n) == IF n > 127 THEN n - 256 ELSE n
      Delta(factor, channel) == (Signed(factor) * Signed(channel)) \div 32
      red == (p[1] + Delta(factors[3], p[2])) % 256
  IN <<red, p[2], (p[3] + Delta(factors[2], p[2]) + Delta(factors[1], red)) % 256, p[4]>>
WebpIndexed(turn, list, height) ==
  LET across == WebpRounded(turn.width, turn.bits)
      many == 2 ^ turn.bits
      size == 8 \div many
      Entry(x, y) == (list[y * across + x \div many + 1][2] \div 2 ^ ((x % many) * size)) % 2 ^ size
      Color(entry) == IF entry < Len(turn.list) THEN turn.list[entry + 1] ELSE <<0, 0, 0, 0>>
  IN [i \in 1..(turn.width * height) |-> Color(Entry((i - 1) % turn.width, (i - 1) \div turn.width))] \o <<>>
WebpUndone(turn, list, height) ==
  CASE turn.kind = 0 -> WebpGuessed(turn, list, 1, PackHeap(<<>>))
    [] turn.kind = 1 -> [i \in DOMAIN list |-> WebpTinted(list[i], WebpBlock(turn, i))] \o <<>>
    [] turn.kind = 2 -> [i \in DOMAIN list |-> WebpPlus(list[i], <<list[i][2], 0, list[i][2], 0>>)] \o <<>>
    [] OTHER -> WebpIndexed(turn, list, height)
WebpStored(bytes) == BlockStore(ZeroBlock(Len(bytes)), 0, bytes)
\* The octets of the pixels, or Absent where they're broken.
WebpLossless(offsets, input, width, height) ==
  LET read == WebpTurns(input, 0, width, height, <<>>)
      drawn == WebpRead(input, read.at, read.width, height, TRUE)
  IN IF read.turns = Absent THEN Absent ELSE IF drawn.list = Absent \/ drawn.at > 8 * Len(input) THEN Absent
     ELSE WebpStored(FoldLeftSeq(WebFold(LAMBDA list, turn : WebpUndone(turn, list, height), drawn.list, Reverse(read.turns))))

\* The transparency of a picture (section 2.7.1.2), an octet for each pixel.
WebpAlpha(offsets, bytes, width, height) ==
  LET method == bytes[1] % 4
      count == width * height
      plain == WebFrom(bytes, 2)
      packed == WebpLossless(offsets, plain, width, height)
      values == IF method = 0 THEN SubSeq(plain, 1, count) ELSE [i \in 1..count |-> BlockBytes(packed, 4 * i - 3, 1)[1]] \o <<>>
      isBroken == IF bytes = <<>> THEN TRUE ELSE IF method = 0 THEN Len(plain) < count ELSE IF method = 1 THEN packed = Absent ELSE TRUE
  IN IF isBroken THEN Absent ELSE WebpStored(IF (bytes[1] \div 4) % 4 = 0 THEN values ELSE WebpUnfiltered(values, width, (bytes[1] \div 4) % 4, 1, PackHeap(<<>>)))
WebpUnfiltered(values, width, filter, i, acc) ==
  LET Back(n) == HeapGet(acc, i - n)
      guess == IF i = 1 THEN 0 ELSE IF i <= width THEN Back(1) ELSE IF width = 1 \/ i % width = 1 \/ filter = 2 THEN Back(width) ELSE IF filter = 1 THEN Back(1)
               ELSE IntegerMin(255, IntegerMax(0, Back(1) + Back(width) - Back(width + 1)))
  IN IF acc.size >= 0 /\ i > Len(values) THEN [k \in 1..acc.size |-> HeapGet(acc, k)] \o <<>> ELSE WebpUnfiltered(values, width, filter, i + 1, HeapAppend(acc, (values[i] + guess) % 256))
\* The octets of a frame of VP8 in the colors of BT.601, with libwebp's way to spread two chroma samples over four pixels.
WebpColored(frame, alphas, width, height) ==
  LET planes == VpPlanes(FrameUp(width, 16), FrameUp(height, 16))
      Sample(k, x, y) == BlockBytes(frame, planes[k][1] + y * planes[k][2] + x, 1)[1]
      Beside(n, most) == IntegerMin(most, IntegerMax(0, n \div 2 + (IF n % 2 = 1 THEN 1 ELSE -1)))
      Tint(k, x, y) ==
        LET column == Beside(x, (width - 1) \div 2)
            row == Beside(y, (height - 1) \div 2)
            near == Sample(k, x \div 2, y \div 2)
        IN ((near + 3 * (Sample(k, column, y \div 2) + Sample(k, x \div 2, row)) + Sample(k, column, row) + 8) \div 8 + near) \div 2
      Clamped(n) == IntegerMin(255, IntegerMax(0, n \div 64))
      Pixel(x, y, i) ==
        LET luma == (Sample(1, x, y) * 19077) \div 256
            blueness == Tint(2, x, y)
            redness == Tint(3, x, y)
        IN <<Clamped(luma + (redness * 26149) \div 256 - 14234), Clamped(luma - (blueness * 6419) \div 256 - (redness * 13320) \div 256 + 8708), Clamped(luma + (blueness * 33050) \div 256 - 17685),
             IF alphas = Absent THEN 255 ELSE BlockBytes(alphas, i - 1, 1)[1]>>
  IN WebpStored(FoldLeftSeq([i \in 1..(width * height) |-> Pixel((i - 1) % width, (i - 1) \div width, i)] \o <<>>))
