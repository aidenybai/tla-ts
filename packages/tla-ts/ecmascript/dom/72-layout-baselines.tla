\* Baselines (CSS Inline 3 §4), each as how far it's over the line that a font's ascent and descent are measured from.
BaselineAt(v, font, word) ==
  LET face == IF font.faces = <<>> THEN Absent ELSE FontMain(font.faces)
      bases == IF face = Absent THEN <<>> ELSE IF face.font = Absent THEN <<>> ELSE face.font.bases
      \* The middle of upright text is on that line.
      rise == IF font.up = "none" THEN 0 ELSE font.ascent - LayoutFont([v EXCEPT ![N("text-orientation")] = N("sideways")]).ascent
      Of(tag, other) == IF tag \in DOMAIN bases THEN rise + LayoutUnits(NumMul(NumMul(LayoutNum(font.size), face.scale), NumDiv(NumFromInt(bases[tag]), NumFromInt(face.font.units)))) ELSE other
      plain == Of(N("romn"), rise)
      over == Of(N("idtp"), Absent)
      under == Of(N("ideo"), Absent)
      \* What a font lacks is an em away from what it has, and else at the edges of its text (§A.2).
      low == IF under # Absent THEN under ELSE IF over # Absent THEN over - font.size ELSE 0 - font.descent
      high == IF over # Absent THEN over ELSE IF under # Absent THEN under + font.size ELSE font.ascent
      central == CASE over # Absent /\ under # Absent -> (over + under) \div 2 [] over # Absent -> over - font.size \div 2 [] under # Absent -> under + font.size \div 2 [] OTHER -> IF font.up = "none" THEN (font.ascent - font.descent) \div 2 ELSE 0
  IN CASE word \in {N("text-top"), N("text-before-edge")} -> font.ascent
       [] word \in {N("text-bottom"), N("text-after-edge")} -> 0 - font.descent
       [] word = N("ideographic") -> low [] word = N("ideographic-over") -> high
       [] word = N("ideographic-ink") -> Of(N("icfb"), low) [] word = N("ideographic-ink-over") -> Of(N("icft"), high)
       [] word = N("central") \/ (word = N("middle") /\ font.up = "all") -> central
       [] word = N("middle") -> (plain + rise + font.high) \div 2
       \* Where a font doesn't tell, these are where Chromium has them.
       [] word = N("mathematical") -> Of(N("math"), rise + (font.ascent - rise) \div 2)
       [] word = N("hanging") -> Of(N("hang"), rise + ((font.ascent - rise) * 4) \div 5)
       [] OTHER -> plain
\* The baseline that a box aligns its text and boxes by.
BaselineMain(v, font) == IF v[N("dominant-baseline")] # N("auto") THEN v[N("dominant-baseline")] ELSE IF font.up = "none" THEN N("alphabetic") ELSE N("central")
\* A baseline of a box without text (§A.3).
BaselineMade(above, below, word) ==
  CASE word \in {N("text-top"), N("text-before-edge"), N("hanging")} -> above
    [] word \in {N("central"), N("mathematical"), N("middle")} -> (above - below) \div 2
    [] OTHER -> 0 - below
\* How far a baseline-shift moves a box down in one with some font (§4.2.3).
BaselineMoved(font, style) ==
  LET moved == style[N("baseline-shift")]
      length == LayoutLength(N("baseline-shift"), moved, LayoutFont(style).line)
  IN CASE moved = N("sub") -> font.size \div 5 [] moved = N("super") -> 0 - font.size \div 3 [] length # Absent -> 0 - length [] OTHER -> 0
\* How far under a box's line another box in it is. As in CSS 2 §10.8.1, middle, text-top and text-bottom align the box itself.
BaselineShift(up, style, above, below, Level(_)) ==
  LET how == style[N("alignment-baseline")]
      word == IF how = N("baseline") THEN BaselineMain(up.box.v, up.font) ELSE how
      Held(name) == BaselineAt(up.box.v, up.font, name)
  IN up.shift
     + (CASE how = N("-webkit-baseline-middle") -> (above - below) \div 2 [] how = N("middle") -> (above - below) \div 2 - up.font.high \div 2 [] how \in {N("text-top"), N("text-before-edge")} -> above - Held(how) [] how \in {N("text-bottom"), N("text-after-edge")} -> 0 - below - Held(how) [] OTHER -> Level(word) - Held(word))
     + BaselineMoved(up.font, style)
