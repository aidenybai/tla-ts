\* Signed public keys and challenges (crypto_spkac.cc), as HTML's keygen element made them.
NodeSpkacOctets(units) ==
  LET IsKnown(unit) == unit \in 48..57 \/ unit \in 65..90 \/ unit \in 97..122 \/ unit \in {43, 47, 61}
      inside == {i \in DOMAIN units : units[i] \notin {9, 10, 13, 32, 45}}
      first == CHOOSE i \in {i \in DOMAIN units : units[i] \notin {9, 32}} : \A j \in 1..(i - 1) : units[j] \in {9, 32}
      last == CHOOSE i \in inside : \A j \in inside : j <= i
      text == SubSeq(units, first, last)
      \* OpenSSL reads the padding as zeros, which then follow the key.
      plain == [i \in DOMAIN text |-> IF text[i] = 61 THEN 65 ELSE text[i]] @@ <<>>
  IN IF inside = {} THEN Empty ELSE IF Len(text) % 4 # 0 \/ (\E i \in DOMAIN text : ~IsKnown(text[i])) THEN Empty ELSE FromBase64(plain, "base64", "loose", Len(plain)).bytes
\* The challenge's parts, or Empty.
NodeReadSpkac(units) ==
  LET octets == NodeSpkacOctets(units)
      items == NodeDerList(octets)
      inner == DerItems(items[1].body)
  IN IF octets = Empty THEN Empty ELSE IF ~DerHas(items, <<48, 48, 3>>) THEN Empty ELSE IF Len(items) # 3 \/ ~DerHas(inner, <<48, 22>>) THEN Empty
     ELSE IF Len(inner) # 2 \/ items[3].body = <<>> \/ DerItems(items[2].body) = Empty THEN Empty
     ELSE [info |-> DerItem(48, inner[1].body), challenge |-> inner[2].body, tbs |-> DerItem(48, items[1].body), algorithm |-> items[2].body, inner |-> items[2].body, signature |-> items[3].body]
NodeWithSpkac(s, a, Do(_)) ==
  LET read == NodeReadSpkac(NodeOctets(s, a[1], NodeUtf8)) IN IF read = Empty THEN Ok(s, Str(<<>>)) ELSE Do(read)
Node_crypto_certVerifySpkac(s, this, a) ==
  LET octets == NodeOctets(s, a[1], NodeUtf8)
      read == NodeReadSpkac(octets)
      key == NodeReadSpki(read.info)
  IN IF octets = <<>> THEN Ok(s, Str(<<>>)) ELSE IF read = Empty THEN Ok(s, False) ELSE Ok(s, Bool(IF key = Empty THEN FALSE ELSE NodeIsCertified(read, key)))
Node_crypto_certExportPublicKey(s, this, a) ==
  NodeWithSpkac(s, a, LAMBDA read : LET key == NodeReadSpki(read.info) IN IF key = Empty THEN Ok(s, Str(<<>>)) ELSE LET made == NodeBuffer(s, NodePemWrite(N("PUBLIC KEY"), <<>>, NodeWriteSpki(key))) IN Ok(made.s, made.v))
Node_crypto_certExportChallenge(s, this, a) == NodeWithSpkac(s, a, LAMBDA read : LET made == NodeBuffer(s, NodeBytesOf(read.challenge, NodeUtf8)) IN Ok(made.s, made.v))
