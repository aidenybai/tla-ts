\* Bundles of a key and certificates (crypto_pkcs12.cc, RFC 7292) as OpenSSL reads them.
NodeOidData == DigestHexOctets(N("2a864886f70d010701"))
NodeOidCovered == DigestHexOctets(N("2a864886f70d010706"))
NodeOidMac == DigestHexOctets(N("2a864886f70d01050e"))
NodeSslBundle(number, reason) == NodeSsl(number, N("PKCS12 routines"), N("PKCS12_"), reason)
\* A bundle as [safes, mac], or Empty.
NodeReadBundle(octets) ==
  LET first == NodeDerFirst(octets)
      items == DerItems(first.body)
      holder == DerItems(items[2].body)
      data == DerItems(holder[2].body)
      mac == DerItems(items[3].body)
      sum == DerItems(mac[1].body)
      isHeld == IF ~DerHas(holder, <<6, 160>>) THEN FALSE ELSE IF holder[1].body # NodeOidData \/ ~DerHas(data, <<4>>) THEN FALSE ELSE Len(data) = 1
      isSummed == IF Len(items) = 2 THEN TRUE ELSE IF items[3].tag # 48 \/ ~DerHas(mac, <<48, 4>>) THEN FALSE ELSE DerHas(sum, <<48, 4>>)
  IN IF first = Empty THEN Empty ELSE IF first.tag # 48 \/ ~DerHas(items, <<2, 48>>) THEN Empty ELSE IF Len(items) > 3 \/ ~isHeld \/ ~isSummed THEN Empty
     ELSE [safes |-> data[1].body,
           mac |-> IF Len(items) = 2 THEN Absent ELSE [algorithm |-> DerItems(sum[1].body), sum |-> sum[2].body, salt |-> mac[2].body, rounds |-> IF Len(mac) = 2 THEN 1 ELSE BNToInt(BigFrom(mac[3].body))]]
NodeBundleFits(bundle, passphrase) ==
  LET mac == bundle.mac
      oid == mac.algorithm[1].body
      names == SelectSeq(NodeDigestOids, LAMBDA row : row[3] = oid)
      name == names[1][1]
      parts == DerItems(mac.algorithm[2].body)
      stretch == NodeReadStretch(parts[1])
      stretched == StretchKey(stretch.hash, IF passphrase = Null THEN <<>> ELSE passphrase, stretch.salt, stretch.rounds, stretch.size)
      hash == SelectSeq(NodeStretchOids, LAMBDA pair : pair[1] = DerItems(parts[2].body)[1].body)[1][2]
      key == NodeWideKey(name, 3, passphrase, mac.salt, mac.rounds, NodeDigestSizes[name][2])
  IN IF oid = NodeOidMac THEN MacOf(hash, stretched, bundle.safes) = mac.sum ELSE IF names = <<>> THEN FALSE ELSE MacOf(name, key, bundle.safes) = mac.sum
\* The bags of a list as [key, certificates, error], where the first key counts and an error is "unsupported" or an OpenSSL error.
NodeOpenBags(acc, octets, passphrase) ==
  LET bags == NodeDerList(octets)
      Fail(got, error) == [got EXCEPT !.error = error]
      Step(got, item) ==
        LET parts == DerItems(item.body)
            kind == parts[1].body[Len(parts[1].body)]
            value == DerItems(parts[2].body)[1]
            held == DerItems(value.body)
            body == DerItem(value.tag, value.body)
            shown == NodeUnlockBy(held[1].body, held[2].body, passphrase)
            certificate == NodeReadCertificate(DerItems(held[2].body)[1].body)
            With(key) == IF key = Empty THEN NodeDamaged ELSE [got EXCEPT !.key = key]
        IN IF got.error # Absent THEN got
           ELSE CASE kind = 1 -> (IF got.key # Absent THEN got ELSE With(NodeReadPkcs8(body)))
                  [] kind = 2 -> (IF got.key # Absent THEN got ELSE IF shown = Absent THEN Fail(got, "unsupported") ELSE IF shown = Empty THEN Fail(got, NodeSslFinal) ELSE With(NodeReadPkcs8(shown)))
                  [] kind = 3 -> (IF held[1].body # DigestHexOctets(N("2a864886f70d01091601")) THEN got ELSE IF certificate = Empty THEN NodeDamaged ELSE [got EXCEPT !.certificates = Append(@, certificate)])
                  [] kind = 6 -> NodeOpenBags(got, body, passphrase)
                  [] OTHER -> got
  IN IF bags = Empty THEN Fail(acc, NodeSslBundle(N("11800065"), N("decode error"))) ELSE WebFold(Step, acc, bags)
NodeOpenBundle(bundle, passphrase) ==
  LET safes == NodeDerList(bundle.safes)
      Step(got, safe) ==
        LET parts == DerItems(safe.body)
            inner == DerItems(parts[2].body)[1].body
            covered == DerItems(DerItems(inner)[2].body)
            shown == NodeUnlockBy(covered[2].body, covered[3].body, passphrase)
        IN IF got.error # Absent THEN got ELSE IF parts[1].body = NodeOidData THEN NodeOpenBags(got, inner, passphrase) ELSE IF parts[1].body # NodeOidCovered THEN got
           ELSE IF shown = Absent THEN [got EXCEPT !.error = NodeSslUnsupported] ELSE IF shown = Empty THEN [got EXCEPT !.error = NodeSslFinal] ELSE NodeOpenBags(got, shown, passphrase)
  IN IF safes = Empty THEN NodeDamaged ELSE WebFold(Step, [key |-> Absent, certificates |-> <<>>, error |-> Absent], safes)
\* A bundle of [key, certificates, error] with the place of the key's own certificate, 0 without one, and those of the others.
NodeOpenPairs(octets, given) ==
  LET bundle == NodeReadBundle(octets)
      \* No passphrase and an empty one differ, so OpenSSL tries both.
      tried == IF given # <<>> THEN <<given>> ELSE IF bundle.mac = Absent THEN <<Null>> ELSE <<Null, <<>>>>
      good == IF bundle.mac = Absent THEN tried ELSE SelectSeq(tried, LAMBDA one : NodeBundleFits(bundle, one))
      did == NodeOpenBundle(bundle, good[1])
      Owns(i) == LET key == NodeCertifiedKey(did.certificates[i]) IN IF key = Empty \/ did.key = Absent THEN FALSE ELSE NodeKeyIsSame(key, did.key)
      places == [i \in DOMAIN did.certificates |-> i] @@ <<>>
      found == SelectSeq(places, Owns)
      own == IF found = <<>> THEN 0 ELSE found[1]
      errors == NodeDerErrors(octets, <<2, 48>>)
      Fail(error) == [key |-> Absent, certificates |-> <<>>, error |-> error, own |-> 0, others |-> <<>>]
  IN IF bundle = Empty THEN Fail(IF errors = <<>> THEN NodeDamaged ELSE errors[Len(errors)]) ELSE IF good = <<>> THEN Fail(NodeSslBundle(N("11800071"), N("mac verify failure")))
     ELSE did @@ [own |-> own, others |-> SelectSeq(places, LAMBDA i : i # own)]
Node_crypto_parsePKCS12(s, this, a) ==
  LET octets == NodeOctets(s, a[1], NodeUtf8)
      given == IF Arg(a, 2) = Undefined THEN <<>> ELSE WebSourceBytes(s, a[2])
      did == NodeOpenPairs(octets, given)
      key == IF did.key = Absent THEN [s |-> s, v |-> Null] ELSE NodeKeyHandle(s, [type |-> NodeKeyPrivate, key |-> did.key])
      certificate == IF did.own = 0 THEN Ok(key.s, Null) ELSE NodeNewCertificate(key.s, <<did.certificates[did.own].der>>)
      Make(got, i) == LET fresh == NodeNewCertificate(got.s, <<did.certificates[i].der>>) IN [s |-> fresh.s, list |-> Append(got.list, Val(fresh))]
      made == WebFold(Make, [s |-> certificate.s, list |-> <<>>], did.others)
      list == CreateArrayFromList(made.s, made.list)
      Refused == NodeThrow(s, "Error", N("ERR_CRYPTO_UNSUPPORTED_OPERATION"), N("PKCS#12 bundle uses an unsupported algorithm; it may require the OpenSSL legacy provider"))
  IN IF 0 \in Range(given) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), N("passphrase must not contain null bytes")) ELSE IF NodeReadBundle(octets) = Empty THEN NodeThrowFailed(s, N("Input is not a valid PKCS#12 structure"))
     ELSE IF NodeIsFips(s) \/ did.error = NodeSslUnsupported THEN Refused ELSE IF did.error # Absent THEN NodeThrowSsl(s, did.error, <<>>) ELSE CreateArrayFromList(list.s, <<key.v, Val(certificate), Val(list)>>)
