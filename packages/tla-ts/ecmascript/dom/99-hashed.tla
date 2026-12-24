\* SLH-DSA (FIPS 205), whose keys and signatures are trees of digests. A tree's number is a big natural.
SlhRow(name) ==
  CASE name \in {"SLH-DSA-SHA2-128s", "SLH-DSA-SHAKE-128s"} -> [size |-> 16, height |-> 63, layers |-> 7, depth |-> 12, trees |-> 14, digest |-> 30]
    [] name \in {"SLH-DSA-SHA2-128f", "SLH-DSA-SHAKE-128f"} -> [size |-> 16, height |-> 66, layers |-> 22, depth |-> 6, trees |-> 33, digest |-> 34]
    [] name \in {"SLH-DSA-SHA2-192s", "SLH-DSA-SHAKE-192s"} -> [size |-> 24, height |-> 63, layers |-> 7, depth |-> 14, trees |-> 17, digest |-> 39]
    [] name \in {"SLH-DSA-SHA2-192f", "SLH-DSA-SHAKE-192f"} -> [size |-> 24, height |-> 66, layers |-> 22, depth |-> 8, trees |-> 33, digest |-> 42]
    [] name \in {"SLH-DSA-SHA2-256s", "SLH-DSA-SHAKE-256s"} -> [size |-> 32, height |-> 64, layers |-> 8, depth |-> 14, trees |-> 22, digest |-> 47]
    [] OTHER -> [size |-> 32, height |-> 68, layers |-> 17, depth |-> 9, trees |-> 35, digest |-> 49]
SlhIsSponge(name) == name \in {"SLH-DSA-SHAKE-128s", "SLH-DSA-SHAKE-128f", "SLH-DSA-SHAKE-192s", "SLH-DSA-SHAKE-192f", "SLH-DSA-SHAKE-256s", "SLH-DSA-SHAKE-256f"}
SlhWord(number) == <<number \div 16777216, (number \div 65536) % 256, (number \div 256) % 256, number % 256>>
\* An address (§4.2), whose types are 0 for a chain, 1 for a leaf, 2 for a tree, 3 for a small tree, 4 for its roots, and 5 and 6 for the secrets.
SlhPlace(layer, tree, type, pair, one, two) == <<0, 0, 0, layer, 0, 0, 0, 0>> \o BigTo(tree, 8) \o <<0, 0, 0, type>> \o SlhWord(pair) \o SlhWord(one) \o SlhWord(two)
\* The functions F, H, T and PRF (§11), of which the wide ones take more than one number.
SlhHash(size, isSponge, seed, place, octets) ==
  LET short == <<place[4]>> \o SubSeq(place, 9, 16) \o <<place[20]>> \o SubSeq(place, 21, 32)
      isWide == size > 16 /\ Len(octets) > size
  IN IF isSponge THEN SpongeOf("SHAKE256", seed \o place \o octets, size)
     ELSE SubSeq(DigestOf(IF isWide THEN "SHA-512" ELSE "SHA-256", seed \o Repeat(0, (IF isWide THEN 128 ELSE 64) - size) \o short \o octets), 1, size)
SlhChain(size, isSponge, seed, layer, tree, pair, chain, value, from, count) ==
  IF count = 0 THEN value ELSE SlhChain(size, isSponge, seed, layer, tree, pair, chain, SlhHash(size, isSponge, seed, SlhPlace(layer, tree, 0, pair, chain, from), value), from + 1, count - 1)
SlhSecret(size, isSponge, seed, secret, layer, tree, pair, chain) == SlhHash(size, isSponge, seed, SlhPlace(layer, tree, 5, pair, chain, 0), secret)
SlhLeafOf(size, isSponge, seed, layer, tree, pair, ends) == SlhHash(size, isSponge, seed, SlhPlace(layer, tree, 1, pair, 0, 0), FoldLeftSeq(ends))
\* The public key of a leaf (wots_pkGen).
SlhLeaf(size, isSponge, seed, secret, layer, tree, pair) ==
  SlhLeafOf(size, isSponge, seed, layer, tree, pair, [i \in 1..(2 * size + 3) |-> SlhChain(size, isSponge, seed, layer, tree, pair, i - 1, SlhSecret(size, isSponge, seed, secret, layer, tree, pair, i - 1), 0, 15)])
\* The digits of some octets, 4 bits each, and those of their sum.
SlhDigits(octets) ==
  LET digits == ConcatMap(octets, LAMBDA octet : <<octet \div 16, octet % 16>>)
      sum == WebFold(LAMBDA total, digit : total + 15 - digit, 0, digits)
  IN digits \o <<sum \div 256, (sum \div 16) % 16, sum % 16>>
SlhKit(name, seed, secret) == SlhRow(name) @@ [isSponge |-> SlhIsSponge(name), seed |-> seed, secret |-> secret]
\* A node at a height of a tree of leaves (xmss_node), or of one of the small trees below them (fors_node), whose pair isn't Absent.
SlhNode(kit, layer, tree, i, height) ==
  IF height = 0 THEN SlhLeaf(kit.size, kit.isSponge, kit.seed, kit.secret, layer, tree, i)
  ELSE SlhHash(kit.size, kit.isSponge, kit.seed, SlhPlace(layer, tree, 2, 0, height, i), SlhNode(kit, layer, tree, 2 * i, height - 1) \o SlhNode(kit, layer, tree, 2 * i + 1, height - 1))
SlhTwigSecret(kit, tree, pair, i) == SlhHash(kit.size, kit.isSponge, kit.seed, SlhPlace(0, tree, 6, pair, 0, i), kit.secret)
SlhTwig(kit, tree, pair, i, height) ==
  SlhHash(kit.size, kit.isSponge, kit.seed, SlhPlace(0, tree, 3, pair, height, i),
          IF height = 0 THEN SlhTwigSecret(kit, tree, pair, i) ELSE SlhTwig(kit, tree, pair, 2 * i, height - 1) \o SlhTwig(kit, tree, pair, 2 * i + 1, height - 1))
\* The number of the other node below the same one, at a height above i.
SlhOther(i, height) == LET at == i \div 2 ^ height IN IF at % 2 = 0 THEN at + 1 ELSE at - 1
\* The node above another one, by the octets of the others from its height on.
SlhClimb(kit, layer, tree, type, pair, i, height, node, others) ==
  LET other == SubSeq(others, 1, kit.size)
      both == IF i % 2 = 0 THEN node \o other ELSE other \o node
  IN IF others = <<>> THEN node
     ELSE SlhClimb(kit, layer, tree, type, pair, i \div 2, height + 1, SlhHash(kit.size, kit.isSponge, kit.seed, SlhPlace(layer, tree, type, pair, height + 1, i \div 2), both), SubSeq(others, kit.size + 1, Len(others)))
SlhSlice(octets, size, i) == SubSeq(octets, size * (i - 1) + 1, size * i)
SlhInner(kit) == kit.height \div kit.layers
SlhLayerSize(kit) == (2 * kit.size + 3 + SlhInner(kit)) * kit.size
\* A signature of a number by a leaf (xmss_sign), and the root that one leads to (xmss_pkFromSig).
SlhLeafSign(kit, layer, tree, pair, octets) ==
  LET digits == SlhDigits(octets)
      Part(i) == SlhChain(kit.size, kit.isSponge, kit.seed, layer, tree, pair, i - 1, SlhSecret(kit.size, kit.isSponge, kit.seed, kit.secret, layer, tree, pair, i - 1), 0, digits[i])
  IN FoldLeftSeq([i \in DOMAIN digits |-> Part(i)]) \o FoldLeftSeq([i \in 1..SlhInner(kit) |-> SlhNode(kit, layer, tree, SlhOther(pair, i - 1), i - 1)])
SlhLeafRoot(kit, layer, tree, pair, octets, signature) ==
  LET digits == SlhDigits(octets)
      head == Len(digits) * kit.size
      ends == [i \in DOMAIN digits |-> SlhChain(kit.size, kit.isSponge, kit.seed, layer, tree, pair, i - 1, SlhSlice(signature, kit.size, i), digits[i], 15 - digits[i])]
  IN SlhClimb(kit, layer, tree, 2, 0, pair, 0, SlhLeafOf(kit.size, kit.isSponge, kit.seed, layer, tree, pair, ends), SubSeq(signature, head + 1, Len(signature)))
\* The signatures from a layer up to the last one (ht_sign), and the root that they lead to (ht_verify).
SlhLayers(kit, layer, tree, pair, octets) ==
  LET signature == SlhLeafSign(kit, layer, tree, pair, octets)
      root == SlhLeafRoot(kit, layer, tree, pair, octets, signature)
  IN IF layer = kit.layers - 1 THEN signature ELSE signature \o SlhLayers(kit, layer + 1, BNShiftRight(tree, SlhInner(kit)), BNToInt(BNLowBits(tree, SlhInner(kit))), root)
SlhLayersRoot(kit, layer, tree, pair, octets, signature) ==
  LET size == SlhLayerSize(kit)
      root == SlhLeafRoot(kit, layer, tree, pair, octets, SubSeq(signature, 1, size))
  IN IF layer = kit.layers - 1 THEN root ELSE SlhLayersRoot(kit, layer + 1, BNShiftRight(tree, SlhInner(kit)), BNToInt(BNLowBits(tree, SlhInner(kit))), root, SubSeq(signature, size + 1, Len(signature)))
\* What a signature signs: the numbers of the small trees' leaves, a tree and a leaf (slh_sign_internal).
SlhChoice(kit, digest) ==
  LET first == (kit.trees * kit.depth + 7) \div 8
      high == kit.height - SlhInner(kit)
      second == (high + 7) \div 8
      bits == BigFrom(SubSeq(digest, 1, first))
      leaf == BigFrom(SubSeq(digest, first + second + 1, kit.digest))
  IN [twigs |-> WebWhole([i \in 1..kit.trees |-> BNToInt(BNLowBits(BNShiftRight(bits, 8 * first - i * kit.depth), kit.depth))]), tree |-> BNLowBits(BigFrom(SubSeq(digest, first + 1, first + second)), high), pair |-> BNToInt(BNLowBits(leaf, SlhInner(kit)))]
SlhMessage(kit, random, root, octets) ==
  LET name == IF kit.size = 16 THEN "SHA-256" ELSE "SHA-512"
      head == random \o kit.seed
  IN IF kit.isSponge THEN SpongeOf("SHAKE256", head \o root \o octets, kit.digest) ELSE RsaMask(name, head \o DigestOf(name, head \o root \o octets), kit.digest)
SlhWithContext(context, octets) == <<0, Len(context)>> \o context \o octets
SlhTwigRoots(kit, choice, signature) ==
  LET size == (kit.depth + 1) * kit.size
      Root(i) == LET part == SlhSlice(signature, size, i)
                     at == (i - 1) * 2 ^ kit.depth + choice.twigs[i]
                     node == SlhHash(kit.size, kit.isSponge, kit.seed, SlhPlace(0, choice.tree, 3, choice.pair, 0, at), SubSeq(part, 1, kit.size))
                 IN SlhClimb(kit, 0, choice.tree, 3, choice.pair, at, 0, node, SubSeq(part, kit.size + 1, size))
  IN SlhHash(kit.size, kit.isSponge, kit.seed, SlhPlace(0, choice.tree, 4, choice.pair, 0, 0), FoldLeftSeq([i \in 1..kit.trees |-> Root(i)]))
\* A private key is two secrets, a seed and the root of the last layer.
SlhKey(name, seeds) ==
  LET size == SlhRow(name).size
      kit == SlhKit(name, SubSeq(seeds, 2 * size + 1, 3 * size), SubSeq(seeds, 1, size))
  IN seeds \o SlhNode(kit, kit.layers - 1, <<>>, 0, SlhInner(kit))
SlhSignatureSize(name) == LET kit == SlhKit(name, <<>>, <<>>) IN kit.size * (1 + kit.trees * (kit.depth + 1)) + kit.layers * SlhLayerSize(kit)
SlhSign(name, key, context, octets, random) ==
  LET size == SlhRow(name).size
      kit == SlhKit(name, SubSeq(key, 2 * size + 1, 3 * size), SubSeq(key, 1, size))
      message == SlhWithContext(context, octets)
      other == SubSeq(key, size + 1, 2 * size)
      mark == IF kit.isSponge THEN SpongeOf("SHAKE256", other \o random \o message, size) ELSE SubSeq(MacOf(IF size = 16 THEN "SHA-256" ELSE "SHA-512", other, random \o message), 1, size)
      choice == SlhChoice(kit, SlhMessage(kit, mark, SubSeq(key, 3 * size + 1, 4 * size), message))
      Part(i) == LET at == (i - 1) * 2 ^ kit.depth + choice.twigs[i]
                 IN SlhTwigSecret(kit, choice.tree, choice.pair, at) \o FoldLeftSeq([j \in 1..kit.depth |-> SlhTwig(kit, choice.tree, choice.pair, SlhOther(at, j - 1), j - 1)])
      twigs == FoldLeftSeq([i \in 1..kit.trees |-> Part(i)])
  IN mark \o twigs \o SlhLayers(kit, 0, choice.tree, choice.pair, SlhTwigRoots(kit, choice, twigs))
SlhVerify(name, public, context, octets, signature) ==
  LET size == SlhRow(name).size
      kit == SlhKit(name, SubSeq(public, 1, size), <<>>)
      root == SubSeq(public, size + 1, 2 * size)
      head == size * (1 + kit.trees * (kit.depth + 1))
      choice == SlhChoice(kit, SlhMessage(kit, SubSeq(signature, 1, size), root, SlhWithContext(context, octets)))
      node == SlhTwigRoots(kit, choice, SubSeq(signature, size + 1, head))
  IN IF Len(signature) # SlhSignatureSize(name) THEN FALSE ELSE SlhLayersRoot(kit, 0, choice.tree, choice.pair, node, SubSeq(signature, head + 1, Len(signature))) = root
