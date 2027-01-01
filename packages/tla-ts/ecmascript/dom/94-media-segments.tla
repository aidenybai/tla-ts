\* The byte streams that a SourceBuffer takes (the byte stream formats of Media Source Extensions). A reading is [init, steps, rest, done, phase, isBad]: the last
\* initialization segment, or Absent, what was read (an init or frames), the octets that wait for more, how much of them has given its frames, whether they
\* are waiting, init or media, and whether the stream broke its format. An init is [file, tracks, scale], whose tracks are each [number, isSound, scale, shift, span, size,
\* isKeyed], and a frame is [number, pts, dts, span, isKey, size], with its times in seconds.
MseFormats ==
  (N("video/mp4") :> "mp4") @@ (N("audio/mp4") :> "mp4") @@ (N("video/webm") :> "webm") @@ (N("audio/webm") :> "webm") @@ (N("audio/mpeg") :> "mpeg") @@ (N("audio/aac") :> "mpeg")
MseFormat(type) ==
  LET mime == MimeParse(type)
      format == IF mime = Absent THEN Absent ELSE IF MimeEssence(mime) \in DOMAIN MseFormats THEN MseFormats[MimeEssence(mime)] ELSE Absent
      codecs == MimeParameter(mime, N("codecs"))
  IN IF format = Absent THEN Absent ELSE IF format = "mpeg" THEN IF codecs = Absent THEN format ELSE Absent ELSE IF ReelCanPlay(type) = N("probably") THEN format ELSE Absent
MseRead(format, bytes, init, done) ==
  LET start == [init |-> init, steps |-> <<>>, rest |-> <<>>, done |-> done, phase |-> "waiting", isBad |-> FALSE]
  IN IF format = "mp4" THEN MseReadMp4(bytes, 1, 1, Absent, start) ELSE IF format = "webm" THEN MseReadWebm(bytes, 1, 1, start) ELSE MseReadSound(bytes, 1, <<>>, start)
MseHeld(bytes, from, reading) == [reading EXCEPT !.rest = WebFrom(bytes, from)]
MseBroken(reading) == [reading EXCEPT !.isBad = TRUE]
MseBegun(bytes, init, reading) == IF init = Absent THEN MseBroken(reading) ELSE [reading EXCEPT !.init = init, !.steps = Append(@, [init |-> init]), !.phase = "waiting", !.done = 0]
MseFramed(reading, frames) == IF frames = <<>> THEN reading ELSE [reading EXCEPT !.steps = Append(@, [frames |-> frames])]

\* ISO BMFF.
MseSkipped == {N("free"), N("skip"), N("sidx"), N("ssix"), N("emsg"), N("prft"), N("uuid"), N("mfra"), N("meta"), N("pdin"), N("udta"), N("pssh"), N("bloc"), N("moof"), N("mdat"), N("styp"), N("ftyp"), N("moov")}
MseReadMp4(bytes, at, from, moof, reading) ==
  LET size == ReelNum(bytes, at, 4)
      type == SubSeq(bytes, at + 4, at + 7)
      isWhole == ~NumLess(NumFromInt(Len(bytes) - at + 1), size)
      next == at + size.i
      isMedia == type \in {N("styp"), N("moof")} \/ (type = N("mdat") /\ moof # Absent)
      phase == IF type \in {N("ftyp"), N("moov")} THEN "init" ELSE IF isMedia THEN "media" ELSE reading.phase
      start == IF reading.phase = "waiting" THEN at ELSE from
      now == [reading EXCEPT !.phase = phase]
      box == [type |-> type, from |-> at + 8, to |-> next - 1]
      got == SelectSeq(MseFragments(bytes, moof, reading.init), LAMBDA frame : frame.to <= Len(bytes) /\ frame.to - start >= reading.done)
      fed == MseFramed(now, MseInOrder(got))
  IN CASE at + 7 > Len(bytes) -> MseHeld(bytes, IF at > Len(bytes) /\ reading.phase = "waiting" THEN at ELSE from, reading)
       [] type \notin MseSkipped \/ NumLess(size, NumFromInt(8)) -> MseBroken(reading)
       [] type = N("moof") /\ reading.init = Absent -> MseBroken(reading)
       [] type = N("mdat") /\ moof # Absent ->
            IF isWhole THEN MseReadMp4(bytes, next, next, Absent, [fed EXCEPT !.phase = "waiting", !.done = 0]) ELSE MseHeld(bytes, start, [fed EXCEPT !.done = Len(bytes) - start + 1])
       [] ~isWhole -> MseHeld(bytes, start, now)
       [] type = N("moov") -> LET made == MseBegun(bytes, MseMp4Init(SubSeq(bytes, start, next - 1)), now) IN IF made.isBad THEN made ELSE MseReadMp4(bytes, next, next, Absent, made)
       [] OTHER -> MseReadMp4(bytes, next, IF phase = "waiting" THEN next ELSE start, IF type = N("moof") THEN box ELSE moof, now)
MseMp4Init(bytes) ==
  LET file == ReelMp4(bytes)
      moov == ReelInner(bytes, ReelPick(ReelBoxes(bytes, 1, Len(bytes), <<>>), N("moov")))
      long == ReelTimed(bytes, ReelPick(moov, N("mvhd")))[1]
      extends == ReelAll(ReelInner(bytes, ReelPick(moov, N("mvex"))), N("trex"))
      Made(trak) ==
        LET told == ReelMp4Track(bytes, trak)
            own == SelectSeq(extends, LAMBDA one : ImageBig(bytes, one.from + 4, 4) = told.number)
            at == own[1].from
            edits == ReelPick(ReelInner(bytes, ReelPick(ReelInner(bytes, trak), N("edts"))), N("elst"))
            word == IF bytes[edits.from] = 1 THEN 8 ELSE 4
            \* The first edits may be empty, and the first that isn't tells where the media starts.
            Edit(acc, i) ==
              LET place == edits.from + 8 + (2 * word + 4) * (i - 1)
                  isEmpty == \A k \in (place + word)..(place + 2 * word - 1) : bytes[k] = 255
              IN IF acc.isDone THEN acc ELSE IF isEmpty THEN [acc EXCEPT !.shift = NumAdd(@, NumDivide(ReelNum(bytes, place, word), long))]
                 ELSE [shift |-> NumSubtract(acc.shift, NumDivide(ReelNum(bytes, place + word, word), told.scale)), isDone |-> TRUE]
            shift == IF edits = Absent THEN PosZero ELSE WebFold(Edit, [shift |-> PosZero, isDone |-> FALSE], [i \in 1..ImageBig(bytes, edits.from + 4, 4) |-> i]).shift
        IN [number |-> told.number, isSound |-> told.type = N("soun"), isKnown |-> ReelIsMp4Codec(told.type, told.format), scale |-> told.scale, shift |-> shift,
            span |-> IF own = <<>> THEN PosZero ELSE ReelNum(bytes, at + 12, 4), size |-> IF own = <<>> THEN 0 ELSE ImageBig(bytes, at + 16, 4), isKeyed |-> IF own = <<>> THEN TRUE ELSE bytes[at + 21] % 2 = 0]
      traks == SelectSeq(ReelAll(moov, N("trak")), LAMBDA trak : ReelMp4Track(bytes, trak).type \in {N("soun"), N("vide")})
      tracks == [i \in DOMAIN traks |-> Made(traks[i])] \o <<>>
  IN IF file = Absent THEN Absent ELSE IF \E i \in DOMAIN tracks : ~tracks[i].isKnown THEN Absent
     ELSE [file |-> [file EXCEPT !.duration = IF @ = PosZero THEN PosInf ELSE @], tracks |-> tracks, scale |-> OneNum]
MseFragments(bytes, moof, init) ==
  LET Of(box) ==
        LET traf == ReelInner(bytes, box)
            tfhd == ReelPick(traf, N("tfhd"))
            tfdt == ReelPick(traf, N("tfdt"))
            flags == bytes[tfhd.from + 3]
            tracks == SelectSeq(init.tracks, LAMBDA one : one.number = ImageBig(bytes, tfhd.from + 4, 4))
            track == tracks[1]
            hasSpan == (flags \div 8) % 2 = 1
            hasSize == (flags \div 16) % 2 = 1
            first == tfhd.from + 8 + (IF flags % 2 = 1 THEN 8 ELSE 0) + (IF (flags \div 2) % 2 = 1 THEN 4 ELSE 0)
            second == first + (IF hasSpan THEN 4 ELSE 0)
            third == second + (IF hasSize THEN 4 ELSE 0)
            defaults == [track EXCEPT !.span = IF hasSpan THEN ReelNum(bytes, first, 4) ELSE @, !.size = IF hasSize THEN ImageBig(bytes, second, 4) ELSE @,
                                      !.isKeyed = IF (flags \div 32) % 2 = 1 THEN bytes[third + 1] % 2 = 0 ELSE @]
            begun == IF tfdt = Absent THEN PosZero ELSE ReelNum(bytes, tfdt.from + 4, IF bytes[tfdt.from] = 1 THEN 8 ELSE 4)
        IN IF tracks = <<>> THEN <<>> ELSE WebFold(LAMBDA acc, run : MseRun(bytes, run, moof.from - 8, defaults, acc), [time |-> begun, at |-> moof.from, frames |-> <<>>], ReelAll(traf, N("trun"))).frames
  IN ConcatMap(ReelAll(ReelInner(bytes, moof), N("traf")), Of)
\* The samples of a run, whose data starts at an offset from the fragment's.
MseRun(bytes, run, base, track, before) ==
  LET low == bytes[run.from + 3]
      high == bytes[run.from + 2]
      hasPlace == low % 2 = 1
      hasFirst == (low \div 4) % 2 = 1
      first == run.from + 8 + (IF hasPlace THEN 4 ELSE 0)
      rows == first + (IF hasFirst THEN 4 ELSE 0)
      spans == high % 2
      sizes == (high \div 2) % 2
      marks == (high \div 4) % 2
      shifts == (high \div 8) % 2
      Sample(acc, i) ==
        LET at == rows + 4 * (spans + sizes + marks + shifts) * (i - 1)
            span == IF spans = 1 THEN ReelNum(bytes, at, 4) ELSE track.span
            size == IF sizes = 1 THEN ImageBig(bytes, at + 4 * spans, 4) ELSE track.size
            place == at + 4 * (spans + sizes + marks)
            plain == ReelNum(bytes, place, 4)
            shift == IF shifts = 0 THEN PosZero ELSE IF bytes[run.from] = 1 /\ bytes[place] > 127 THEN NumSubtract(plain, NumExp(NumFromInt(2), NumFromInt(32))) ELSE plain
            Seconds(ticks) == NumAdd(NumDivide(ticks, track.scale), track.shift)
            isKey == IF i = 1 /\ hasFirst THEN bytes[first + 1] % 2 = 0 ELSE IF marks = 1 THEN bytes[at + 4 * (spans + sizes) + 1] % 2 = 0 ELSE track.isKeyed
        IN [time |-> NumAdd(acc.time, span), at |-> acc.at + size,
            frames |-> Append(acc.frames, [number |-> track.number, pts |-> Seconds(NumAdd(acc.time, shift)), dts |-> Seconds(acc.time), span |-> NumDivide(span, track.scale), isKey |-> isKey, size |-> size, to |-> acc.at + size - 1])]
  IN WebFold(Sample, [before EXCEPT !.at = IF hasPlace THEN base + ImageBig(bytes, run.from + 8, 4) ELSE @], [i \in 1..ImageBig(bytes, run.from + 4, 4) |-> i])
\* Frames of several tracks in the order in which they decode.
MseInOrder(frames) ==
  LET order == SortSeq([i \in DOMAIN frames |-> i] \o <<>>, LAMBDA one, other : NumLess(frames[one].dts, frames[other].dts) \/ (~NumLess(frames[other].dts, frames[one].dts) /\ one < other))
  IN [i \in DOMAIN order |-> frames[order[i]]] \o <<>>

\* WebM. An element is [id, from, to], with Absent for an end that isn't told, or Absent itself while its head is cut off.
MseElement(bytes, at) ==
  LET named == ReelVintSize(bytes[at])
      sized == at + named
      count == ReelVintSize(bytes[sized])
      from == sized + count
      first == bytes[sized] % 2 ^ (8 - count)
      isOpen == first = 2 ^ (8 - count) - 1 /\ \A i \in (sized + 1)..(from - 1) : bytes[i] = 255
      size == NumAdd(NumMul(NumFromInt(first), NumExp(NumFromInt(256), NumFromInt(count - 1))), ReelNum(bytes, sized + 1, count - 1))
  IN IF sized > Len(bytes) THEN Absent ELSE IF from > Len(bytes) + 1 THEN Absent
     ELSE [id |-> IF named > 4 THEN 0 ELSE ImageBig(bytes, at, named), from |-> from, to |-> IF isOpen \/ size.k # "int" THEN Absent ELSE from + size.i - 1]
MseWebmTops == {440786851, 408125543, 290298740, 357149030, 374648427, 475249515, 307544935, 272869232, 423732329, 524531317}
MseReadWebm(bytes, at, from, reading) ==
  LET element == MseElement(bytes, at)
      isWhole == IF element.to = Absent THEN FALSE ELSE element.to <= Len(bytes)
      start == IF reading.phase = "waiting" THEN at ELSE from
      isInit == element.id \in {440786851, 408125543, 357149030, 374648427}
      now == [reading EXCEPT !.phase = IF isInit THEN "init" ELSE @]
      cluster == MseCluster(bytes, element.from, IF element.to = Absent THEN Absent ELSE element.to + 1, reading.init, Absent, <<>>)
      count == cluster.ready
      fed == MseFramed([reading EXCEPT !.phase = "media", !.done = count], WebFrom(SubSeq(cluster.frames, 1, count), reading.done + 1))
  IN CASE at > Len(bytes) -> MseHeld(bytes, IF reading.phase = "waiting" THEN at ELSE from, reading)
       [] element = Absent -> MseHeld(bytes, start, reading)
       [] element.id \notin MseWebmTops \cup {236, 191} -> MseBroken(reading)
       [] element.id = 408125543 -> MseReadWebm(bytes, element.from, start, now)
       [] element.id = 524531317 ->
            IF reading.init = Absent THEN MseBroken(reading) ELSE IF cluster.isBad THEN MseBroken(fed) ELSE IF cluster.next = Absent THEN MseHeld(bytes, start, fed)
            ELSE MseReadWebm(bytes, cluster.next, cluster.next, [fed EXCEPT !.phase = "waiting", !.done = 0])
       [] ~isWhole -> MseHeld(bytes, start, now)
       [] element.id = 374648427 ->
            LET made == MseBegun(bytes, MseWebmInit(SubSeq(bytes, start, element.to)), now) IN IF made.isBad THEN made ELSE MseReadWebm(bytes, element.to + 1, element.to + 1, made)
       [] OTHER -> MseReadWebm(bytes, element.to + 1, IF now.phase = "waiting" THEN element.to + 1 ELSE start, now)
MseChild(list, id) == LET found == SelectSeq(list, LAMBDA one : one.id = id) IN IF found = <<>> THEN Absent ELSE found[1]
MseWhole(bytes, element, default) == IF element = Absent THEN default ELSE ReelNum(bytes, element.from, element.to - element.from + 1)
MseWebmInit(bytes) ==
  LET file == ReelWebm(bytes)
      Kids(element) == IF element = Absent THEN <<>> ELSE ReelElements(bytes, element.from, element.to, <<>>)
      segment == Kids(MseChild(ReelElements(bytes, 1, Len(bytes), <<>>), 408125543))
      scale == NumDivide(MseWhole(bytes, MseChild(Kids(MseChild(segment, 357149030)), 2807729), NumFromInt(1000000)), NumFromInt(1000000000))
      entries == SelectSeq(Kids(MseChild(segment, 374648427)), LAMBDA one : one.id = 174)
      Made(entry) ==
        LET own == Kids(entry)
            codec == MseChild(own, 134)
        IN [number |-> MseWhole(bytes, MseChild(own, 215), PosZero).i, isSound |-> MseWhole(bytes, MseChild(own, 131), PosZero) = NumFromInt(2), isShown |-> MseWhole(bytes, MseChild(own, 131), PosZero) \in {OneNum, NumFromInt(2)},
            isKnown |-> SelectSeq(SubSeq(bytes, codec.from, codec.to), LAMBDA c : c # 0) \in ReelWebmCodecs,
            span |-> NumDivide(MseWhole(bytes, MseChild(own, 2352003), PosZero), NumFromInt(1000000000))]
      tracks == SelectSeq([i \in DOMAIN entries |-> Made(entries[i])] \o <<>>, LAMBDA track : track.isShown)
  IN IF file = Absent THEN Absent ELSE IF \E i \in DOMAIN tracks : ~tracks[i].isKnown THEN Absent ELSE [file |-> file, tracks |-> tracks, scale |-> scale]
\* The frames of a cluster, as [frames, ready, next, isBad]: ready is how many have a known duration, and next is where the cluster ends, or Absent while it's cut off.
MseCluster(bytes, at, end, init, base, blocks) ==
  LET element == IF at > Len(bytes) THEN Absent ELSE MseElement(bytes, at)
      isOver == IF end # Absent THEN at >= end ELSE IF element = Absent THEN FALSE ELSE element.id \in MseWebmTops
      isCut == IF element = Absent THEN TRUE ELSE IF element.to = Absent THEN TRUE ELSE element.to > Len(bytes)
      kids == IF element.id = 160 THEN ReelElements(bytes, element.from, element.to, <<>>) ELSE <<>>
      block == IF element.id = 163 THEN element ELSE MseChild(kids, 161)
      size == ReelVintSize(bytes[block.from])
      place == block.from + size
      number == ImageBig(bytes, block.from, size) - 2 ^ (7 * size)
      ticks == NumAdd(base, NumFromInt(bytes[place] * 256 + bytes[place + 1] - (IF bytes[place] > 127 THEN 65536 ELSE 0)))
      made == [number |-> number, pts |-> NumMul(ticks, init.scale), dts |-> NumMul(ticks, init.scale), span |-> LET told == MseChild(kids, 155) IN IF told = Absent THEN Absent ELSE NumMul(MseWhole(bytes, told, PosZero), init.scale),
               isKey |-> IF element.id = 163 THEN bytes[place + 2] > 127 ELSE MseChild(kids, 251) = Absent, size |-> block.to - place - 2]
      isNamed == \E i \in DOMAIN init.tracks : init.tracks[i].number = number
      Settled(isWhole, next) == LET timed == MseSpanned(blocks, init, isWhole) IN [frames |-> timed, ready |-> WebFold(LAMBDA got, i : IF got = i - 1 /\ timed[i].span # Absent THEN i ELSE got, 0, [i \in DOMAIN timed |-> i] \o <<>>), next |-> next, isBad |-> FALSE]
  IN IF isOver THEN Settled(TRUE, at) ELSE IF isCut THEN Settled(FALSE, Absent)
     ELSE IF element.id = 231 THEN MseCluster(bytes, element.to + 1, end, init, MseWhole(bytes, element, PosZero), blocks)
     ELSE IF element.id \notin {160, 163} THEN MseCluster(bytes, element.to + 1, end, init, base, blocks)
     ELSE IF block = Absent \/ base = Absent THEN [Settled(FALSE, Absent) EXCEPT !.isBad = TRUE] ELSE IF ~isNamed THEN [Settled(FALSE, Absent) EXCEPT !.isBad = TRUE]
     ELSE LET list == Append(blocks, made) IN IF Len(list) = 0 THEN [Settled(FALSE, Absent) EXCEPT !.isBad = TRUE] ELSE MseCluster(bytes, element.to + 1, end, init, base, list)
\* A block lasts until the next of its track. The last of a cluster lasts as long as its track says, or as the one before it.
MseSpanned(blocks, init, isWhole) ==
  LET Step(acc, k) ==
        LET i == Len(blocks) + 1 - k
            block == blocks[i]
            key == block.number
            track == SelectSeq(init.tracks, LAMBDA one : one.number = key)[1]
            before == SelectSeq(SubSeq(blocks, 1, i - 1), LAMBDA one : one.number = key)
            last == IF ~isWhole THEN Absent ELSE IF track.span # PosZero THEN track.span ELSE IF before = <<>> THEN init.scale ELSE NumSubtract(block.pts, before[Len(before)].pts)
            span == IF block.span # Absent THEN block.span ELSE IF key \in DOMAIN acc.next THEN NumSubtract(acc.next[key], block.pts) ELSE last
        IN [next |-> (key :> block.pts) @@ acc.next, list |-> Append(acc.list, [block EXCEPT !.span = span])]
  IN Reverse(WebFold(Step, [next |-> <<>>, list |-> <<>>], [k \in DOMAIN blocks |-> k] \o <<>>).list)

\* MPEG audio and ADTS, whose frames are each a segment, with the first also the initialization segment. Tags and Icecast headers between them are left out.
MseSoundInit ==
  [file |-> [duration |-> PosInf, width |-> 0, height |-> 0, audio |-> <<[ReelTrack EXCEPT !.id = N("1"), !.kind = N("main")]>>, video |-> <<>>, texts |-> <<>>],
   tracks |-> <<[number |-> 1, isSound |-> TRUE]>>, scale |-> OneNum]
MseReadSound(bytes, at, frames, reading) ==
  LET left == Len(bytes) - at + 1
      Holds(text) == left >= Len(text) /\ SubSeq(bytes, at, at + Len(text) - 1) = text
      tagged == 10 + bytes[at + 6] * 2097152 + bytes[at + 7] * 16384 + bytes[at + 8] * 128 + bytes[at + 9]
      ends == {i \in at..(Len(bytes) - 3) : SubSeq(bytes, i, i + 3) = <<13, 10, 13, 10>>}
      size == IF Holds(N("ID3")) THEN tagged ELSE IF Holds(N("TAG")) THEN 128 ELSE IF ends = {} THEN left + 1 ELSE (CHOOSE i \in ends : \A other \in ends : i <= other) + 4 - at
      frame == ReelFrame(bytes, at)
      span == NumDivide(NumFromInt(frame.samples), NumFromInt(frame.rate))
      begun == IF reading.init = Absent THEN MseBegun(bytes, MseSoundInit, reading) ELSE reading
      made == [number |-> 1, pts |-> PosZero, dts |-> PosZero, span |-> span, isKey |-> TRUE, size |-> frame.size]
      Ended == MseHeld(bytes, at, MseFramed(reading, frames))
  IN CASE left < 10 -> Ended
       [] Holds(N("ID3")) \/ Holds(N("TAG")) \/ Holds(N("ICY ")) -> IF left < size THEN Ended ELSE MseReadSound(bytes, at + size, frames, reading)
       [] frame = Absent -> MseBroken(Ended)
       [] frame.size > left -> [Ended EXCEPT !.phase = "media"]
       [] OTHER -> LET list == Append(frames, made) IN IF Len(list) = 0 THEN Ended ELSE MseReadSound(bytes, at + frame.size, list, begun)
