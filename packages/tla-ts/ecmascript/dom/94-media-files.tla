\* Media files. This host reads the formats that hold them, and decodes none of their frames. A file is [duration (a Num of seconds), width,
\* height, audio, video, texts], whose tracks are each [id, kind, label, language], and cues for text, or Absent for one that this host can't play.
ReelNum(bytes, at, n) == IF n = 0 THEN PosZero ELSE NumAdd(NumMul(ReelNum(bytes, at, n - 1), NumFromInt(256)), NumFromInt(bytes[at + n - 1]))
ReelTrack == [id |-> <<>>, kind |-> <<>>, label |-> <<>>, language |-> <<>>]
ReelFile(duration, audio, video, width, height) ==
  IF audio = <<>> /\ video = <<>> THEN Absent
  ELSE [duration |-> duration, width |-> IF video = <<>> THEN 0 ELSE width, height |-> IF video = <<>> THEN 0 ELSE height, audio |-> audio, video |-> video, texts |-> <<>>]
ReelMost(times) == WebFold(LAMBDA most, time : MathMax2(most, time), PosZero, times)
ReelRead(bytes) ==
  LET Holds(text, at) == Len(bytes) >= at + Len(text) /\ SubSeq(bytes, at, at + Len(text) - 1) = text
      size == Len(bytes)
      start == IF Holds(N("ID3"), 1) /\ size > 10 THEN 11 + bytes[7] * 2097152 + bytes[8] * 16384 + bytes[9] * 128 + bytes[10] ELSE 1
  IN CASE Holds(<<26, 69, 223, 163>>, 1) -> ReelWebm(bytes)
       [] Holds(N("ftyp"), 5) \/ Holds(N("moov"), 5) -> ReelMp4(bytes)
       [] Holds(N("OggS"), 1) -> ReelOgg(bytes)
       [] Holds(N("RIFF"), 1) /\ Holds(N("WAVE"), 9) -> ReelWave(bytes, 13, Absent)
       [] Holds(N("fLaC"), 1) /\ size > 42 -> ReelFlac(bytes, 9)
       [] OTHER -> ReelFrames(bytes, start)

\* WebM (RFC 8794 and RFC 9559). An element is [id, from, to].
ReelVintSize(first) ==
  CASE first >= 128 -> 1 [] first >= 64 -> 2 [] first >= 32 -> 3 [] first >= 16 -> 4 [] first >= 8 -> 5 [] first >= 4 -> 6 [] first >= 2 -> 7 [] OTHER -> 8
ReelElements(bytes, at, end, acc) ==
  LET named == ReelVintSize(bytes[at])
      sized == at + named
      count == ReelVintSize(bytes[sized])
      first == bytes[sized] % 2 ^ (8 - count)
      from == sized + count
      isUnknown == first = 2 ^ (8 - count) - 1 /\ \A i \in (sized + 1)..(from - 1) : bytes[i] = 255
      size == NumAdd(NumMul(NumFromInt(first), NumExp(NumFromInt(256), NumFromInt(count - 1))), ReelNum(bytes, sized + 1, count - 1))
      to == IF isUnknown \/ ~NumLess(size, NumFromInt(end - from + 1)) THEN end ELSE from + size.i - 1
      id == IF named > 4 THEN 0 ELSE ImageBig(bytes, at, named)
      \* A cluster of an unknown size ends where another starts.
      next == IF isUnknown /\ id = 524531317 THEN from ELSE to + 1
  IN IF at + 1 > end THEN acc ELSE IF sized > end \/ from > end + 1 THEN acc
     ELSE LET list == Append(acc, [id |-> id, from |-> from, to |-> to]) IN IF Len(list) = 0 THEN acc ELSE ReelElements(bytes, next, end, list)
ReelWebmCodecs == {N("V_VP8"), N("V_VP9"), N("V_AV1"), N("A_OPUS"), N("A_VORBIS"), N("A_PCM/INT/LIT"), N("A_PCM/FLOAT/IEEE")}
ReelWebmTexts == (N("D_WEBVTT/SUBTITLES") :> N("subtitles")) @@ (N("D_WEBVTT/CAPTIONS") :> N("captions")) @@ (N("D_WEBVTT/DESCRIPTIONS") :> N("descriptions")) @@ (N("D_WEBVTT/METADATA") :> N("metadata"))
ReelWebm(bytes) ==
  LET Kids(element) == IF element = Absent THEN <<>> ELSE ReelElements(bytes, element.from, element.to, <<>>)
      Find(list, id) == LET found == SelectSeq(list, LAMBDA one : one.id = id) IN IF found = <<>> THEN Absent ELSE found[1]
      Whole(element, default) == IF element = Absent THEN default ELSE ReelNum(bytes, element.from, element.to - element.from + 1).i
      Text(element, default) == IF element = Absent THEN default ELSE SelectSeq(SubSeq(bytes, element.from, element.to), LAMBDA c : c # 0)
      root == ReelElements(bytes, 1, Len(bytes), <<>>)
      segment == Kids(Find(root, 408125543))
      info == Kids(Find(segment, 357149030))
      long == Find(info, 17545)
      scale == IF Find(info, 2807729) = Absent THEN NumFromInt(1000000) ELSE LET one == Find(info, 2807729) IN ReelNum(bytes, one.from, one.to - one.from + 1)
      count == RawBytesToNumeric(IF long.to - long.from = 3 THEN "float32" ELSE "float64", SubSeq(bytes, long.from, long.to), FALSE)
      entries == SelectSeq(Kids(Find(segment, 374648427)), LAMBDA one : one.id = 174)
      tracks == [i \in DOMAIN entries |-> Kids(entries[i])] \o <<>>
      Of(type) == SelectSeq(tracks, LAMBDA track : Whole(Find(track, 131), 0) = type /\ Text(Find(track, 134), <<>>) \in ReelWebmCodecs)
      Told(track) == [id |-> IntUnits(Whole(Find(track, 215), 0)), kind |-> IF Whole(Find(track, 136), 1) = 1 THEN N("main") ELSE <<>>,
                      label |-> WebUtf8Decode(Text(Find(track, 21358), <<>>)), language |-> LET tag == Text(Find(track, 2274716), N("eng")) IN IF tag = N("und") THEN <<>> ELSE tag]
      Each(list) == [i \in DOMAIN list |-> Told(list[i])] \o <<>>
      view == IF Of(1) = <<>> THEN <<>> ELSE Kids(Find(Of(1)[1], 224))
      unit == Whole(Find(view, 21682), 0)
      width == Whole(Find(view, 176), 0)
      height == Whole(Find(view, 186), 0)
      texts == SelectSeq(tracks, LAMBDA track : Whole(Find(track, 131), 0) = 17 /\ Text(Find(track, 134), <<>>) \in DOMAIN ReelWebmTexts)
      Seconds(ticks) == NumDivide(NumMul(ticks, scale), NumFromInt(1000000000))
      \* A cue's block holds its identifier, its settings and its text, each on lines of their own (WebVTT in WebM).
      Cued(group, start) ==
        LET kids == Kids(group)
            block == Find(kids, 161)
            at == block.from + ReelVintSize(bytes[block.from])
            from == NumAdd(start, NumFromInt(bytes[at] * 256 + bytes[at + 1] - (IF bytes[at] > 127 THEN 65536 ELSE 0)))
            to == NumAdd(from, NumFromInt(Whole(Find(kids, 155), 0)))
            lines == WebUtf8Decode(SubSeq(bytes, at + 3, block.to))
            first == WebFirstOf(lines, {10}, 1)
            second == WebFirstOf(lines, {10}, first + 1)
            cue == VttTimed(VttStamp(Seconds(from)) \o N(" --> ") \o VttStamp(Seconds(to)) \o <<32>> \o SubSeq(lines, first + 1, second - 1), <<>>)
        IN [track |-> bytes[block.from] % 128, cue |-> [cue EXCEPT !.id = Str(SubSeq(lines, 1, first - 1)), !.text = Str(WebFrom(lines, second + 1))]]
      Clustered(cluster) ==
        LET kids == Kids(cluster)
            time == Find(kids, 231)
            start == IF time = Absent THEN PosZero ELSE ReelNum(bytes, time.from, time.to - time.from + 1)
            groups == SelectSeq(kids, LAMBDA one : IF one.id # 160 THEN FALSE ELSE Find(Kids(one), 161) # Absent)
        IN SelectSeq([i \in DOMAIN groups |-> Cued(groups[i], start)] \o <<>>, LAMBDA one : \E i \in DOMAIN texts : Whole(Find(texts[i], 215), 0) = one.track)
      cues == IF texts = <<>> THEN <<>> ELSE ConcatMap(SelectSeq(segment, LAMBDA one : one.id = 524531317), Clustered)
      Texted(track) ==
        LET own == SelectSeq(cues, LAMBDA one : one.track = Whole(Find(track, 215), 0))
        IN [Told(track) EXCEPT !.kind = ReelWebmTexts[Text(Find(track, 134), <<>>)]] @@ [cues |-> [i \in DOMAIN own |-> own[i].cue] \o <<>>]
      With(file) == IF file = Absent THEN file ELSE [file EXCEPT !.texts = [i \in DOMAIN texts |-> Texted(texts[i])] \o <<>>]
  IN With(ReelFile(IF long = Absent THEN PosInf ELSE NumDivide(NumMul(count.value, scale), NumFromInt(1000000000)), Each(Of(2)), Each(Of(1)),
              IF unit # 0 THEN width ELSE Whole(Find(view, 21680), width), IF unit # 0 THEN height ELSE Whole(Find(view, 21690), height)))

\* MP4 (ISO/IEC 14496-12). A box is [type, from, to].
ReelBoxes(bytes, at, end, acc) ==
  LET size == ReelNum(bytes, at, 4)
      isLong == size = OneNum
      from == IF isLong THEN at + 16 ELSE at + 8
      long == IF isLong THEN ReelNum(bytes, at + 8, 8) ELSE size
      to == IF long = PosZero \/ ~NumLess(long, NumFromInt(end - at + 1)) THEN end ELSE at + long.i - 1
  IN IF at + 7 > end THEN acc ELSE IF from > end + 1 THEN acc
     ELSE LET list == Append(acc, [type |-> SubSeq(bytes, at + 4, at + 7), from |-> from, to |-> to]) IN
          IF Len(list) = 0 \/ to < from - 1 THEN acc ELSE ReelBoxes(bytes, to + 1, end, list)
ReelIsMp4Codec(name, format) ==
  IF name = N("vide") THEN format \in {N("avc1"), N("avc3"), N("vp08"), N("vp09"), N("av01")} ELSE IF name = N("soun") THEN format \in {N("mp4a"), N("Opus"), N("fLaC")} ELSE FALSE
ReelInner(bytes, box) == IF box = Absent THEN <<>> ELSE ReelBoxes(bytes, box.from, box.to, <<>>)
ReelAll(list, type) == SelectSeq(list, LAMBDA one : one.type = type)
ReelPick(list, type) == LET found == ReelAll(list, type) IN IF found = <<>> THEN Absent ELSE found[1]
\* The time scale and the duration of a movie's or a track's header.
ReelTimed(bytes, box) == IF bytes[box.from] = 1 THEN <<ReelNum(bytes, box.from + 20, 4), ReelNum(bytes, box.from + 24, 8)>> ELSE <<ReelNum(bytes, box.from + 12, 4), ReelNum(bytes, box.from + 16, 4)>>
ReelMp4Track(bytes, box) ==
  LET trak == ReelInner(bytes, box)
      mdia == ReelInner(bytes, ReelPick(trak, N("mdia")))
      tkhd == ReelPick(trak, N("tkhd"))
      mdhd == ReelPick(mdia, N("mdhd"))
      hdlr == ReelPick(mdia, N("hdlr"))
      stsd == ReelPick(ReelInner(bytes, ReelPick(ReelInner(bytes, ReelPick(mdia, N("minf"))), N("stbl"))), N("stsd"))
      wide == IF bytes[tkhd.from] = 1 THEN 12 ELSE 0
      code == LET at == mdhd.from + (IF bytes[mdhd.from] = 1 THEN 32 ELSE 20) IN bytes[at] * 256 + bytes[at + 1]
      tag == <<96 + ((code \div 1024) % 32), 96 + ((code \div 32) % 32), 96 + (code % 32)>>
  IN [type |-> SubSeq(bytes, hdlr.from + 8, hdlr.from + 11), format |-> SubSeq(bytes, stsd.from + 12, stsd.from + 15), scale |-> ReelTimed(bytes, mdhd)[1],
      number |-> ImageBig(bytes, tkhd.from + 12 + (IF wide = 0 THEN 0 ELSE 8), 4), width |-> ImageBig(bytes, tkhd.from + 76 + wide, 2), height |-> ImageBig(bytes, tkhd.from + 80 + wide, 2),
      language |-> IF tag = N("und") \/ code = 0 THEN <<>> ELSE tag]
ReelMp4(bytes) ==
  LET root == ReelBoxes(bytes, 1, Len(bytes), <<>>)
      moov == ReelInner(bytes, ReelPick(root, N("moov")))
      traks == ReelAll(moov, N("trak"))
      told == [i \in DOMAIN traks |-> ReelMp4Track(bytes, traks[i])] \o <<>>
      Of(type) == SelectSeq(told, LAMBDA track : track.type = type /\ ReelIsMp4Codec(type, track.format))
      Each(list, kind) == [i \in DOMAIN list |-> [id |-> IntUnits(list[i].number), kind |-> IF i = 1 THEN N("main") ELSE <<>>, label |-> <<>>, language |-> list[i].language]] \o <<>>
      mvex == ReelInner(bytes, ReelPick(moov, N("mvex")))
      mehd == ReelPick(mvex, N("mehd"))
      header == ReelTimed(bytes, ReelPick(moov, N("mvhd")))
      given == IF mehd = Absent THEN header[2] ELSE IF bytes[mehd.from] = 1 THEN ReelNum(bytes, mehd.from + 4, 8) ELSE ReelNum(bytes, mehd.from + 4, 4)
      Default(number) == LET own == SelectSeq(ReelAll(mvex, N("trex")), LAMBDA box : ImageBig(bytes, box.from + 4, 4) = number) IN IF own = <<>> THEN PosZero ELSE ReelNum(bytes, own[1].from + 12, 4)
      Scale(number) == LET own == SelectSeq(told, LAMBDA track : track.number = number) IN IF own = <<>> THEN OneNum ELSE own[1].scale
      \* When a track's fragment ends, in seconds.
      Ends(box) ==
        LET traf == ReelInner(bytes, box)
            tfhd == ReelPick(traf, N("tfhd"))
            tfdt == ReelPick(traf, N("tfdt"))
            flags == bytes[tfhd.from + 3]
            number == ImageBig(bytes, tfhd.from + 4, 4)
            place == tfhd.from + 8 + (IF flags % 2 = 1 THEN 8 ELSE 0) + (IF (flags \div 2) % 2 = 1 THEN 4 ELSE 0)
            default == IF (flags \div 8) % 2 = 1 THEN ReelNum(bytes, place, 4) ELSE Default(number)
            begun == IF tfdt = Absent THEN PosZero ELSE ReelNum(bytes, tfdt.from + 4, IF bytes[tfdt.from] = 1 THEN 8 ELSE 4)
        IN NumDivide(WebFold(LAMBDA total, run : NumAdd(total, ReelRun(bytes, run, default)), begun, ReelAll(traf, N("trun"))), Scale(number))
      fragments == ConcatMap(ConcatMap(ReelAll(root, N("moof")), LAMBDA box : ReelInner(bytes, box)), LAMBDA box : IF box.type = N("traf") THEN <<Ends(box)>> ELSE <<>>)
      video == Of(N("vide"))
  IN IF moov = <<>> THEN Absent
     ELSE ReelFile(IF given # PosZero THEN NumDivide(given, header[1]) ELSE ReelMost(fragments), Each(Of(N("soun")), "audio"), Each(video, "video"),
                   IF video = <<>> THEN 0 ELSE video[1].width, IF video = <<>> THEN 0 ELSE video[1].height)
\* The length of a run of samples, in its track's time scale.
ReelRun(bytes, run, default) ==
  LET low == bytes[run.from + 3]
      high == bytes[run.from + 2]
      count == ImageBig(bytes, run.from + 4, 4)
      place == run.from + 8 + (IF low % 2 = 1 THEN 4 ELSE 0) + (IF (low \div 4) % 2 = 1 THEN 4 ELSE 0)
      size == 4 * ((high % 2) + ((high \div 2) % 2) + ((high \div 4) % 2) + ((high \div 8) % 2))
  IN IF high % 2 = 0 THEN NumMul(default, NumFromInt(count)) ELSE WebFold(LAMBDA total, i : NumAdd(total, ReelNum(bytes, place + size * (i - 1), 4)), PosZero, [i \in 1..count |-> i])

\* Ogg (RFC 3533), whose page's position counts samples. A stream is [serial, rate, skip, last].
ReelOgg(bytes) ==
  LET streams == ReelPages(bytes, 1, <<>>)
      Lasts(one) == IF one.last = Absent THEN PosZero ELSE NumDivide(MathMax2(PosZero, NumSubtract(one.last, NumFromInt(one.skip))), one.rate)
      known == SelectSeq(streams, LAMBDA one : one.rate # Absent)
  IN IF known = <<>> THEN Absent
     ELSE ReelFile(ReelMost([i \in DOMAIN known |-> Lasts(known[i])]), [i \in DOMAIN known |-> [ReelTrack EXCEPT !.id = IntUnits(i), !.kind = IF i = 1 THEN N("main") ELSE <<>>]] \o <<>>, <<>>, 0, 0)
ReelLittle(bytes, at, n) == ReelNum([i \in 1..n |-> bytes[at + n - i]], 1, n)
ReelPages(bytes, at, streams) ==
  LET count == bytes[at + 26]
      sizes == SubSeq(bytes, at + 27, at + 26 + count)
      body == at + 27 + count
      next == WebFold(LAMBDA total, size : total + size, body, sizes)
      serial == SubSeq(bytes, at + 14, at + 17)
      isEmpty == \A i \in (at + 6)..(at + 13) : bytes[i] = 255
      place == ReelLittle(bytes, at + 6, 8)
      Starts(text) == body + Len(text) - 1 <= Len(bytes) /\ SubSeq(bytes, body, body + Len(text) - 1) = text
      begun == [serial |-> serial, last |-> Absent,
                rate |-> CASE Starts(<<1>> \o N("vorbis")) -> ReelLittle(bytes, body + 12, 4) [] Starts(N("OpusHead")) -> NumFromInt(48000)
                           [] Starts(<<127>> \o N("FLAC")) -> NumFromInt(bytes[body + 27] * 4096 + bytes[body + 28] * 16 + bytes[body + 29] \div 16) [] OTHER -> Absent,
                skip |-> IF Starts(N("OpusHead")) THEN ImageLittle(bytes, body + 10, 2) ELSE 0]
      isFirst == (bytes[at + 5] \div 2) % 2 = 1
      list == IF isFirst THEN Append(streams, begun) ELSE [i \in DOMAIN streams |-> IF streams[i].serial = serial /\ ~isEmpty THEN [streams[i] EXCEPT !.last = place] ELSE streams[i]] \o <<>>
  IN IF at + 27 > Len(bytes) THEN streams ELSE IF SubSeq(bytes, at, at + 3) # N("OggS") \/ next > Len(bytes) + 1 THEN streams
     ELSE IF Len(list) = 0 THEN streams ELSE ReelPages(bytes, next, list)

\* WAVE, whose chunks are each a type, a size and data.
ReelWave(bytes, at, rate) ==
  LET type == SubSeq(bytes, at, at + 3)
      size == ReelLittle(bytes, at + 4, 4)
      length == IF NumLess(size, NumFromInt(Len(bytes) - at - 7)) THEN size.i ELSE Len(bytes) - at - 7
      isPlain == ImageLittle(bytes, at + 8, 2) \in {1, 3, 65534}
  IN CASE at + 7 > Len(bytes) -> Absent
       [] type = N("fmt ") -> IF isPlain THEN ReelWave(bytes, at + 8 + length + (length % 2), ReelLittle(bytes, at + 16, 4)) ELSE Absent
       [] type = N("data") -> IF rate = Absent THEN Absent ELSE ReelFile(NumDivide(NumFromInt(length), rate), <<[ReelTrack EXCEPT !.id = N("1"), !.kind = N("main")]>>, <<>>, 0, 0)
       [] OTHER -> ReelWave(bytes, at + 8 + length + (length % 2), rate)
\* FLAC's STREAMINFO (RFC 9639 §8.2), which starts at a place.
ReelFlac(bytes, at) ==
  LET rate == bytes[at + 10] * 4096 + bytes[at + 11] * 16 + bytes[at + 12] \div 16
      samples == NumAdd(NumMul(NumFromInt(bytes[at + 13] % 16), NumExp(NumFromInt(2), NumFromInt(32))), ReelNum(bytes, at + 14, 4))
  IN IF rate = 0 THEN Absent ELSE ReelFile(IF samples = PosZero THEN PosInf ELSE NumDivide(samples, NumFromInt(rate)), <<[ReelTrack EXCEPT !.id = N("1"), !.kind = N("main")]>>, <<>>, 0, 0)

\* MPEG audio and ADTS (ISO/IEC 11172-3, 13818-3 and 13818-7), whose frames follow each other. A frame is [size, samples, rate, info], whose
\* info is the place of a Xing header, or Absent where no frame is.
ReelRates == [first |-> <<44100, 48000, 32000>>, second |-> <<22050, 24000, 16000>>, other |-> <<11025, 12000, 8000>>]
ReelAdtsRates == <<96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350>>
ReelKilobits ==
  [firstI |-> <<32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448>>, firstII |-> <<32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384>>,
   firstIII |-> <<32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320>>, secondI |-> <<32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256>>,
   second |-> <<8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160>>]
ReelFrame(bytes, at) ==
  LET two == bytes[at + 1]
      three == bytes[at + 2]
      version == (two \div 8) % 4
      layer == (two \div 2) % 4
      isFirst == version = 3
      place == three \div 16
      speed == (three \div 4) % 4
      pad == (three \div 2) % 2
      rate == (IF isFirst THEN ReelRates.first ELSE IF version = 2 THEN ReelRates.second ELSE ReelRates.other)[speed + 1]
      bits == (CASE isFirst /\ layer = 3 -> ReelKilobits.firstI [] isFirst /\ layer = 2 -> ReelKilobits.firstII [] isFirst -> ReelKilobits.firstIII
                 [] layer = 3 -> ReelKilobits.secondI [] OTHER -> ReelKilobits.second)[place] * 1000
      samples == IF layer = 3 THEN 384 ELSE IF layer = 1 /\ ~isFirst THEN 576 ELSE 1152
      isMono == bytes[at + 3] \div 64 = 3
      other == (three \div 4) % 16
      size == (bytes[at + 3] % 4) * 2048 + bytes[at + 4] * 8 + bytes[at + 5] \div 32
  IN IF at + 5 > Len(bytes) THEN Absent ELSE IF bytes[at] # 255 \/ two < 224 THEN Absent
     ELSE IF layer = 0 THEN IF two < 240 \/ other > 12 \/ size < 7 THEN Absent ELSE [size |-> size, samples |-> 1024, rate |-> ReelAdtsRates[other + 1], info |-> at]
     ELSE IF version = 1 \/ place \in {0, 15} \/ speed = 3 THEN Absent
     ELSE [size |-> IF layer = 3 THEN ((12 * bits) \div rate + pad) * 4 ELSE ((samples \div 8) * bits) \div rate + pad, samples |-> samples, rate |-> rate,
           info |-> at + 4 + (IF isFirst THEN IF isMono THEN 17 ELSE 32 ELSE IF isMono THEN 9 ELSE 17)]
ReelFrames(bytes, at) ==
  LET first == ReelFrame(bytes, at)
      next == IF first = Absent THEN Absent ELSE ReelFrame(bytes, at + first.size)
      name == SubSeq(bytes, first.info, first.info + 3)
      isTold == IF first.info + 11 > Len(bytes) THEN FALSE ELSE name \in {N("Xing"), N("Info")} /\ bytes[first.info + 7] % 2 = 1
      count == IF isTold THEN ReelNum(bytes, first.info + 8, 4) ELSE NumFromInt(ReelCount(bytes, at, 0))
      \* What the encoder added before and after the sound.
      fields == bytes[first.info + 7]
      tag == first.info + 12 + (IF (fields \div 2) % 2 = 1 THEN 4 ELSE 0) + (IF (fields \div 4) % 2 = 1 THEN 100 ELSE 0) + (IF (fields \div 8) % 2 = 1 THEN 4 ELSE 0)
      added == IF ~isTold THEN 0 ELSE IF tag + 23 > Len(bytes) THEN 0 ELSE IF SubSeq(bytes, tag, tag + 2) \notin {N("LAM"), N("Lav")} THEN 0
               ELSE bytes[tag + 21] * 16 + bytes[tag + 22] \div 16 + (bytes[tag + 22] % 16) * 256 + bytes[tag + 23]
  IN IF first = Absent THEN Absent ELSE IF next = Absent /\ at + first.size <= Len(bytes) THEN Absent
     ELSE ReelFile(NumDivide(NumSubtract(NumMul(count, NumFromInt(first.samples)), NumFromInt(added)), NumFromInt(first.rate)), <<[ReelTrack EXCEPT !.id = N("1"), !.kind = N("main")]>>, <<>>, 0, 0)
ReelCount(bytes, at, count) == LET frame == ReelFrame(bytes, at) IN IF frame = Absent THEN count ELSE ReelCount(bytes, at + frame.size, count + 1)

\* The types that this host may play (HTML §4.8.11.3), each with a name's end in * for any codec that starts so.
ReelTypes ==
  <<<<{N("video/webm")}, {N("vp8"), N("vp8.0"), N("vp9"), N("vp9.0"), N("vp08*"), N("vp09*"), N("av01*"), N("opus"), N("vorbis")}>>, <<{N("audio/webm")}, {N("opus"), N("vorbis")}>>,
    <<{N("video/mp4"), N("video/x-m4v")}, {N("avc1*"), N("avc3*"), N("vp09*"), N("av01*"), N("mp4a.40.*"), N("mp4a.67"), N("opus"), N("flac")}>>,
    <<{N("audio/mp4"), N("audio/x-m4a")}, {N("mp4a.40.*"), N("mp4a.67"), N("opus"), N("flac")}>>, <<{N("audio/ogg"), N("video/ogg"), N("application/ogg")}, {N("opus"), N("vorbis"), N("flac")}>>,
    <<{N("audio/wav"), N("audio/x-wav")}, {N("1")}>>, <<{N("audio/mpeg"), N("audio/mp3"), N("audio/x-mp3")}, {N("mp3")}>>, <<{N("audio/flac")}, {N("flac")}>>, <<{N("audio/aac")}, {}>>>>
ReelCanPlay(text) ==
  LET mime == MimeParse(text)
      known == IF mime = Absent THEN <<>> ELSE SelectSeq(ReelTypes, LAMBDA one : MimeEssence(mime) \in one[1])
      listed == MimeParameter(mime, N("codecs"))
      codecs == WebSplitOn(listed, 44)
      Named(codec) == WebStripSpaces(codec)
      IsKnown(codec) == \E name \in known[1][2] : IF name[Len(name)] = 42 THEN FetchStarts(Named(codec), SubSeq(name, 1, Len(name) - 1)) /\ (name[Len(name) - 1] # 46 \/ Len(Named(codec)) >= Len(name))
                        ELSE WebLower(Named(codec)) = name
  IN IF known = <<>> THEN <<>> ELSE IF listed = Absent THEN N("maybe") ELSE IF listed = <<>> THEN N("maybe")
     ELSE IF \A i \in DOMAIN codecs : IsKnown(codecs[i]) THEN N("probably") ELSE <<>>
