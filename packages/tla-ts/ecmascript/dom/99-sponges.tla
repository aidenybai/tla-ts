\* The sponge functions of FIPS 202 and SP 800-185, whose lanes are four halves as the digests' words are.
SpongeRounds == DigestWords(DigestHex(N("00000000000000010000000000008082800000000000808a8000000080008000000000000000808b000000008000000180000000800080818000000000008009") \o N("000000000000008a00000000000000880000000080008009000000008000000a000000008000808b800000000000008b80000000000080898000000000008003") \o N("80000000000080028000000000000080000000000000800a800000008000000a8000000080008081800000000000808000000000800000018000000080008008")), 4, 1, 4)
SpongeTurns == <<0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14>>
\* A sequence whose items are worked out once, where a function bound by LET works each out for every read.
WebWhole(items) == items \o <<>>
SpongeRound(state, i) ==
  LET sums == WebWhole([x \in 1..5 |-> DigestXor(DigestXor(DigestXor(state[x], state[x + 5]), DigestXor(state[x + 10], state[x + 15])), state[x + 20])])
      spread == WebWhole([x \in 1..5 |-> DigestXor(sums[((x + 3) % 5) + 1], DigestShift(sums[(x % 5) + 1], 63, TRUE))])
      turned == WebWhole([at \in 1..25 |-> LET x == (at - 1) % 5 IN DigestShift(DigestXor(state[at], spread[x + 1]), (64 - SpongeTurns[at]) % 64, TRUE)])
      moved == WebWhole([at \in 1..25 |-> LET x == (at - 1) % 5
                                     y == (at - 1) \div 5
                                 IN turned[((x + 3 * y) % 5) + 5 * x + 1]])
      mixed == WebWhole([at \in 1..25 |-> LET x == (at - 1) % 5
                                     row == at - 1 - x
                                 IN DigestXor(moved[at], DigestAnd(DigestNot(moved[row + ((x + 1) % 5) + 1]), moved[row + ((x + 2) % 5) + 1]))])
  IN [mixed EXCEPT ![1] = DigestXor(@, SpongeRounds[i])]
SpongeMix(state, rounds) == WebFold(SpongeRound, state, [i \in 1..rounds |-> 24 - rounds + i])
SpongeLane(octets, at) == [j \in 1..4 |-> octets[at + 9 - 2 * j] * 256 + octets[at + 8 - 2 * j]]
SpongeLanes(state, rate) ==
  ConcatMap(SubSeq(state, 1, rate \div 8), LAMBDA lane : <<lane[4] % 256, lane[4] \div 256, lane[3] % 256, lane[3] \div 256, lane[2] % 256, lane[2] \div 256, lane[1] % 256, lane[1] \div 256>>)
SpongeSqueeze(state, rate, rounds, size, acc) ==
  LET next == acc \o SpongeLanes(state, rate) IN IF Len(next) >= size THEN SubSeq(next, 1, size) ELSE SpongeSqueeze(SpongeMix(state, rounds), rate, rounds, size, next)
SpongeRun(octets, rate, suffix, rounds, size) ==
  LET rest == rate - 1 - (Len(octets) % rate)
      padded == octets \o (IF rest = 0 THEN <<suffix + 128>> ELSE <<suffix>> \o Repeat(0, rest - 1) \o <<128>>)
      Step(state, i) ==
        SpongeMix([at \in 1..25 |-> IF 8 * at > rate THEN state[at] ELSE DigestXor(state[at], SpongeLane(padded, (i - 1) * rate + 8 * at - 7))], rounds)
  IN SpongeSqueeze(WebFold(Step, [at \in 1..25 |-> <<0, 0, 0, 0>>], [i \in 1..(Len(padded) \div rate) |-> i]), rate, rounds, size, <<>>)
SpongeOf(name, octets, size) ==
  CASE name = "SHAKE128" -> SpongeRun(octets, 168, 31, 24, size)
    [] name = "SHAKE256" -> SpongeRun(octets, 136, 31, 24, size)
    [] name = "SHA3-256" -> SpongeRun(octets, 136, 6, 24, 32)
    [] name = "SHA3-384" -> SpongeRun(octets, 104, 6, 24, 48)
    [] name = "SHA3-512" -> SpongeRun(octets, 72, 6, 24, 64)
