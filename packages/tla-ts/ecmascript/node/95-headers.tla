\* The header compression of HTTP/2 (RFC 7541) as nghttp2 writes it (lib/nghttp2_hd.c and lib/nghttp2_hd_huffman.c).
\* A header is [name, value, isSecret], each of the two a list of octets. A table has the entries <<name, value>>, the newest first, and
\* size counts 32 more octets for each. H2Most stands for all numbers from there up to 2^32 - 1.
H2Most == 2147483647
H2Statics ==
  <<<<N(":authority"), <<>>>>, <<N(":method"), N("GET")>>, <<N(":method"), N("POST")>>, <<N(":path"), N("/")>>, <<N(":path"), N("/index.html")>>, <<N(":scheme"), N("http")>>, <<N(":scheme"), N("https")>>,
   <<N(":status"), N("200")>>, <<N(":status"), N("204")>>, <<N(":status"), N("206")>>, <<N(":status"), N("304")>>, <<N(":status"), N("400")>>, <<N(":status"), N("404")>>, <<N(":status"), N("500")>>, <<N("accept-charset"), <<>>>>,
   <<N("accept-encoding"), N("gzip, deflate")>>, <<N("accept-language"), <<>>>>, <<N("accept-ranges"), <<>>>>, <<N("accept"), <<>>>>, <<N("access-control-allow-origin"), <<>>>>, <<N("age"), <<>>>>, <<N("allow"), <<>>>>,
   <<N("authorization"), <<>>>>, <<N("cache-control"), <<>>>>, <<N("content-disposition"), <<>>>>, <<N("content-encoding"), <<>>>>, <<N("content-language"), <<>>>>, <<N("content-length"), <<>>>>, <<N("content-location"), <<>>>>,
   <<N("content-range"), <<>>>>, <<N("content-type"), <<>>>>, <<N("cookie"), <<>>>>, <<N("date"), <<>>>>, <<N("etag"), <<>>>>, <<N("expect"), <<>>>>, <<N("expires"), <<>>>>, <<N("from"), <<>>>>, <<N("host"), <<>>>>,
   <<N("if-match"), <<>>>>, <<N("if-modified-since"), <<>>>>, <<N("if-none-match"), <<>>>>, <<N("if-range"), <<>>>>, <<N("if-unmodified-since"), <<>>>>, <<N("last-modified"), <<>>>>, <<N("link"), <<>>>>, <<N("location"), <<>>>>,
   <<N("max-forwards"), <<>>>>, <<N("proxy-authenticate"), <<>>>>, <<N("proxy-authorization"), <<>>>>, <<N("range"), <<>>>>, <<N("referer"), <<>>>>, <<N("refresh"), <<>>>>, <<N("retry-after"), <<>>>>, <<N("server"), <<>>>>,
   <<N("set-cookie"), <<>>>>, <<N("strict-transport-security"), <<>>>>, <<N("transfer-encoding"), <<>>>>, <<N("user-agent"), <<>>>>, <<N("vary"), <<>>>>, <<N("via"), <<>>>>, <<N("www-authenticate"), <<>>>>>>
H2StaticCount == Len(H2Statics)
\* The first entry from i on with a name, and with a value unless that is Absent, or 0.
H2Find(entries, name, value, i) ==
  IF i > Len(entries) THEN 0 ELSE IF entries[i][1] = name /\ (value = Absent \/ entries[i][2] = value) THEN i ELSE H2Find(entries, name, value, i + 1)
H2Room(name, value) == 32 + Len(name) + Len(value)
\* A table without its oldest entries until there is room for so many octets.
H2Evict(coder, room) ==
  IF coder.table = <<>> \/ coder.size + room <= coder.most THEN coder
  ELSE LET oldest == coder.table[Len(coder.table)]
       IN H2Evict([coder EXCEPT !.table = SubSeq(@, 1, Len(@) - 1), !.size = @ - H2Room(oldest[1], oldest[2])], room)
H2Enter(coder, name, value) ==
  LET room == H2Room(name, value)
      kept == H2Evict(coder, room)
  IN IF room > coder.most THEN kept ELSE [kept EXCEPT !.table = <<<<name, value>>>> \o @, !.size = @ + room]
H2EntryAt(coder, i) == IF i > H2StaticCount THEN coder.table[i - H2StaticCount] ELSE H2Statics[i]

\* The Huffman code has one code for each octet and one for the end. Codes of one size follow each other in the order of their symbols.
H2CodeSizes ==
  <<13, 23, 28, 28, 28, 28, 28, 28, 28, 24, 30, 28, 28, 30, 28, 28, 28, 28, 28, 28, 28, 28, 30, 28, 28, 28, 28, 28, 28, 28, 28, 28, 6, 10, 10, 12, 13, 6, 8, 11, 10, 10, 8, 11, 8, 6, 6, 6, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 7, 8, 15, 6,
   12, 10, 13, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 8, 7, 8, 13, 19, 13, 14, 6, 15, 5, 6, 5, 6, 5, 6, 6, 6, 5, 7, 7, 6, 6, 6, 5, 6, 7, 6, 5, 5, 6, 7, 7, 7, 7, 7, 15, 11, 14, 13, 28, 20, 22, 20, 20,
   22, 22, 22, 23, 22, 23, 23, 23, 23, 23, 24, 23, 24, 24, 22, 23, 24, 23, 23, 23, 23, 21, 22, 23, 22, 23, 23, 24, 22, 21, 20, 22, 22, 23, 23, 21, 23, 22, 22, 24, 21, 22, 23, 23, 21, 21, 22, 21, 23, 22, 23, 23, 20, 22, 22, 22,
   23, 22, 22, 23, 26, 26, 20, 19, 22, 23, 22, 25, 26, 26, 26, 27, 27, 26, 24, 25, 19, 21, 26, 27, 27, 26, 27, 24, 21, 21, 26, 26, 28, 27, 27, 27, 20, 24, 20, 21, 22, 21, 21, 23, 22, 22, 25, 25, 24, 24, 26, 23, 26, 27, 26, 26,
   27, 27, 27, 27, 27, 28, 27, 27, 27, 27, 27, 26, 30>>
H2CodeSymbols(size) == SelectSeq([i \in 1..257 |-> i - 1] \o <<>>, LAMBDA symbol : H2CodeSizes[symbol + 1] = size)
\* The rows [size, first, limit, symbols], where limit is above each code of the size when 30 bits have it at the top.
H2CodeRowsFrom(size, first) ==
  LET symbols == H2CodeSymbols(size)
      row == [size |-> size, first |-> first, limit |-> IF size = 30 THEN H2Most ELSE (first + Len(symbols)) * PackPowers[30 - size], symbols |-> symbols]
  IN (IF symbols = <<>> THEN <<>> ELSE <<row>>) \o (IF size = 30 THEN <<>> ELSE H2CodeRowsFrom(size + 1, (first + Len(symbols)) * 2))
H2CodeRows == H2CodeRowsFrom(5, 0)
H2CodeOf(symbol) ==
  LET row == H2CodeRows[CHOOSE i \in 1..Len(H2CodeRows) : H2CodeRows[i].size = H2CodeSizes[symbol + 1]]
  IN row.first + (CHOOSE i \in 1..Len(row.symbols) : row.symbols[i] = symbol) - 1
H2Codes == [i \in 1..256 |-> H2CodeOf(i - 1)] \o <<>>
H2CodedSize(octets) == LET Step(bits, octet) == bits + H2CodeSizes[octet + 1] IN (WebFold(Step, 0, octets) + 7) \div 8
\* A writer has the octets that are full and the bits that aren't one yet, as [out, held, count].
H2PutBits(writer, value, count) ==
  LET held == writer.held * PackPowers[count] + value
      bits == writer.count + count
  IN CASE count > 15 -> H2PutBits(H2PutBits(writer, value \div PackPowers[15], count - 15), value % PackPowers[15], 15)
       [] bits >= 16 -> [out |-> ChunkAppend(ChunkAppend(writer.out, held \div PackPowers[bits - 8]), (held \div PackPowers[bits - 16]) % 256), held |-> held % PackPowers[bits - 16], count |-> bits - 16]
       [] bits >= 8 -> [out |-> ChunkAppend(writer.out, held \div PackPowers[bits - 8]), held |-> held % PackPowers[bits - 8], count |-> bits - 8]
       [] OTHER -> [out |-> writer.out, held |-> held, count |-> bits]
H2CodedFrom(octets, i, writer) ==
  IF writer.held >= 0 /\ Len(writer.out.chunk) >= 0 /\ i <= Len(octets) THEN H2CodedFrom(octets, i + 1, H2PutBits(writer, H2Codes[octets[i] + 1], H2CodeSizes[octets[i] + 1]))
  ELSE ChunkValues(IF writer.count = 0 THEN writer.out ELSE ChunkAppend(writer.out, (writer.held + 1) * PackPowers[8 - writer.count] - 1))
H2Coded(octets) == H2CodedFrom(octets, 1, [out |-> NoChunks, held |-> 0, count |-> 0])
\* The next 30 bits, with zeros after the end.
H2Peek(octets, at) ==
  LET first == at \div 8
      skipped == at % 8
      Octet(i) == IF first + i <= Len(octets) THEN octets[first + i] ELSE 0
  IN (Octet(1) % PackPowers[8 - skipped]) * PackPowers[22 + skipped] + Octet(2) * PackPowers[14 + skipped] + Octet(3) * PackPowers[6 + skipped]
       + (IF skipped <= 2 THEN Octet(4) \div PackPowers[2 - skipped] ELSE Octet(4) * PackPowers[skipped - 2] + (Octet(5) \div PackPowers[10 - skipped]))
H2RowOf(bits, i) == IF bits < H2CodeRows[i].limit THEN H2CodeRows[i] ELSE H2RowOf(bits, i + 1)
\* What a Huffman code says, or Empty. The bits after the last symbol are the start of the end's code, seven of them at most.
H2UncodedFrom(octets, at, out) ==
  LET left == 8 * Len(octets) - at
      bits == H2Peek(octets, at)
      row == H2RowOf(bits, 1)
      symbol == row.symbols[(bits \div PackPowers[30 - row.size]) - row.first + 1]
  IN CASE Len(out.chunk) < 0 -> Empty
       [] row.size > left -> IF left < 8 /\ bits \div PackPowers[30 - left] = PackPowers[left] - 1 THEN ChunkValues(out) ELSE Empty
       [] symbol = 256 -> Empty
       [] OTHER -> H2UncodedFrom(octets, at + row.size, ChunkAppend(out, symbol))
H2Uncoded(octets) == H2UncodedFrom(octets, 0, NoChunks)

\* A number whose first part shares its octet with other bits.
H2Number(first, number, prefix) ==
  LET most == PackPowers[prefix] - 1 IN IF number < most THEN <<first + number>> ELSE <<first + most>> \o H2NumberRest(number - most)
H2NumberRest(number) == IF number < 128 THEN <<number>> ELSE <<128 + (number % 128)>> \o H2NumberRest(number \div 128)
H2String(octets) ==
  LET size == H2CodedSize(octets) IN IF size < Len(octets) THEN H2Number(128, size, 7) \o H2Coded(octets) ELSE H2Number(0, Len(octets), 7) \o octets

\* The encoder has the size that the peer allows in most, the size that it never goes above in cap, the least size since its last block in
\* least, and tells whether it still has to announce its size.
H2NewEncoder(cap) == [table |-> <<>>, size |-> 0, most |-> IF cap < 4096 THEN cap ELSE 4096, cap |-> cap, least |-> H2Most, isChanged |-> cap < 4096]
H2ResizeEncoder(encoder, allowed) ==
  LET most == IF allowed < encoder.cap THEN allowed ELSE encoder.cap
  IN H2Evict([encoder EXCEPT !.most = most, !.least = IF most < @ THEN most ELSE @, !.isChanged = TRUE], 0)
H2NeverEntered ==
  {N(":path"), N("age"), N("content-length"), N("etag"), N("if-modified-since"), N("if-none-match"), N("location"), N("set-cookie")}
H2EncodeHeader(encoder, header) ==
  LET name == header.name
      value == header.value
      isSecret == header.isSecret \/ name = N("authorization") \/ (name = N("cookie") /\ Len(value) < 20)
      isEntered == ~isSecret /\ name \notin H2NeverEntered /\ H2Room(name, value) <= (encoder.most * 3) \div 4
      same == IF isSecret THEN 0 ELSE H2Find(encoder.table, name, value, 1)
      known == H2Find(H2Statics, name, Absent, 1)
      sameKnown == IF isSecret \/ known = 0 THEN 0 ELSE H2Find(H2Statics, name, value, known)
      named == H2Find(encoder.table, name, Absent, 1)
      index == IF known > 0 THEN known ELSE IF named > 0 THEN H2StaticCount + named ELSE 0
      first == IF isEntered THEN 64 ELSE IF isSecret THEN 16 ELSE 0
  IN CASE same > 0 -> [encoder |-> encoder, octets |-> H2Number(128, H2StaticCount + same, 7)]
       [] sameKnown > 0 -> [encoder |-> encoder, octets |-> H2Number(128, sameKnown, 7)]
       [] OTHER -> [encoder |-> IF isEntered THEN H2Enter(encoder, name, value) ELSE encoder,
                    octets |-> (IF index = 0 THEN <<first>> \o H2String(name) ELSE H2Number(first, index, IF isEntered THEN 6 ELSE 4)) \o H2String(value)]
H2Encode(encoder, headers) ==
  LET least == IF encoder.most > encoder.least THEN H2Number(32, encoder.least, 5) ELSE <<>>
      sizes == IF encoder.isChanged THEN least \o H2Number(32, encoder.most, 5) ELSE <<>>
      Step(acc, header) == LET next == H2EncodeHeader(acc.encoder, header) IN [encoder |-> next.encoder, parts |-> Append(acc.parts, next.octets)]
      done == WebFold(Step, [encoder |-> IF encoder.isChanged THEN [encoder EXCEPT !.isChanged = FALSE, !.least = H2Most] ELSE encoder, parts |-> <<sizes>>], headers)
  IN [encoder |-> done.encoder, octets |-> FoldLeftSeq(done.parts)]
\* The most octets that headers can take.
H2Bound(headers) == LET Step(sum, header) == sum + 12 + Len(header.name) + Len(header.value) IN WebFold(Step, 12, headers)

\* The decoder has the size that the program allows in allowed, and in phase "expect" where a size must come, "start" where one may come, or
\* "open". input has the octets that came and at the place of the next representation.
H2NewDecoder == [table |-> <<>>, size |-> 0, most |-> 4096, allowed |-> 4096, least |-> H2Most, phase |-> "start", input |-> <<>>, at |-> 1]
H2ResizeDecoder(decoder, allowed) ==
  IF decoder.most <= allowed THEN [decoder EXCEPT !.allowed = allowed]
  ELSE H2Evict([decoder EXCEPT !.allowed = allowed, !.phase = "expect", !.least = allowed, !.most = allowed], 0)
H2Feed(decoder, octets) == [decoder EXCEPT !.input = SubSeq(@, decoder.at, Len(@)) \o octets, !.at = 1]
H2EndHeaders(decoder) == [decoder EXCEPT !.phase = "start", !.input = <<>>, !.at = 1]
\* A number at a place, as [v, at]: v is -1 when the input ends first and -2 when it is above most or has too many octets.
H2ReadNumber(input, at, prefix, most) ==
  LET top == PackPowers[prefix] - 1
      number == input[at] % PackPowers[prefix]
  IN CASE at > Len(input) -> [v |-> 0 - 1, at |-> at]
       [] number > most -> [v |-> 0 - 2, at |-> at]
       [] number < top -> [v |-> number, at |-> at + 1]
       [] OTHER -> H2ReadNumberRest(input, at + 1, 0, number, most)
H2ReadNumberRest(input, at, shift, number, most) ==
  LET octet == input[at]
      part == octet % 128
      isWide == shift > 28 \/ (shift = 28 /\ part > 7)
      sum == part * PackPowers[shift]
  IN CASE at > Len(input) -> [v |-> 0 - 1, at |-> at]
       [] isWide -> [v |-> 0 - 2, at |-> at]
       [] sum > most - number -> [v |-> 0 - 2, at |-> at]
       [] octet < 128 -> [v |-> number + sum, at |-> at + 1]
       [] OTHER -> H2ReadNumberRest(input, at + 1, shift + 7, number + sum, most)
\* A string at a place, as [v, at], where v is as for a number or the octets.
H2ReadString(input, at) ==
  LET size == H2ReadNumber(input, at, 7, 65536)
      end == size.at + size.v
      raw == SubSeq(input, size.at, end - 1)
      text == IF input[at] >= 128 THEN H2Uncoded(raw) ELSE raw
  IN CASE size.v < 0 -> [error |-> size.v, v |-> <<>>, at |-> at]
       [] end - 1 > Len(input) -> [error |-> 0 - 1, v |-> <<>>, at |-> at]
       [] text = Empty -> [error |-> 0 - 2, v |-> <<>>, at |-> at]
       [] OTHER -> [error |-> 0, v |-> text, at |-> end]
\* The next header, as [kind, decoder, header]: "header", "done" when the input has no whole one, or "bad".
H2DecodeNext(decoder, isFinal) ==
  LET input == decoder.input
      at == decoder.at
      octet == input[at]
      Stop(error) == [kind |-> IF error = 0 - 2 \/ isFinal THEN "bad" ELSE "done", decoder |-> decoder]
      resized == H2ReadNumber(input, at, 5, IF decoder.least < decoder.allowed THEN decoder.least ELSE decoder.allowed)
      index == H2ReadNumber(input, at, 7, Len(decoder.table) + H2StaticCount)
      entry == H2EntryAt(decoder, index.v)
      isEntered == octet >= 64
      isNew == octet \in {0, 16, 64}
      nameIndex == H2ReadNumber(input, at, IF isEntered THEN 6 ELSE 4, Len(decoder.table) + H2StaticCount)
      newName == H2ReadString(input, at + 1)
      name == IF isNew THEN newName ELSE IF nameIndex.v < 0 THEN [error |-> nameIndex.v] ELSE [error |-> 0, v |-> H2EntryAt(decoder, nameIndex.v)[1], at |-> nameIndex.at]
      value == H2ReadString(input, name.at)
      next == [decoder EXCEPT !.phase = "open", !.at = value.at]
  IN CASE at > Len(input) -> [kind |-> IF isFinal /\ decoder.phase = "expect" THEN "bad" ELSE "done", decoder |-> decoder]
       [] octet \div 32 = 1 ->
            IF decoder.phase = "open" THEN [kind |-> "bad", decoder |-> decoder] ELSE IF resized.v < 0 THEN Stop(resized.v)
            ELSE H2DecodeNext(H2Evict([decoder EXCEPT !.least = H2Most, !.most = resized.v, !.phase = "start", !.at = resized.at], 0), isFinal)
       [] decoder.phase = "expect" -> [kind |-> "bad", decoder |-> decoder]
       [] octet >= 128 ->
            IF index.v < 0 THEN Stop(index.v) ELSE IF index.v = 0 THEN [kind |-> "bad", decoder |-> decoder]
            ELSE [kind |-> "header", decoder |-> [decoder EXCEPT !.phase = "open", !.at = index.at], header |-> [name |-> entry[1], value |-> entry[2], isSecret |-> FALSE]]
       [] name.error < 0 -> Stop(name.error)
       [] value.error < 0 -> Stop(value.error)
       [] OTHER -> [kind |-> "header", decoder |-> IF isEntered THEN H2Enter(next, name.v, value.v) ELSE next, header |-> [name |-> name.v, value |-> value.v, isSecret |-> octet \div 16 = 1]]
