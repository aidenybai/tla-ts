\* A page's URL (HTML §2.4 and §7.2.4), its origin, and base64. The page is the only document in its
\* browsing context, whose navigation to another URL stops.
WebDocumentUrl(s, doc) == WebParseUrl(O(s, doc).slots.url, Empty).url
WebPageUrl(s) == WebDocumentUrl(s, WebPage(s).document)
\* The document base URL. An agent's hasBase is TRUE once a base element has an href.
WebBaseElement(s, doc) ==
  IF ~WebState(s).hasBase THEN <<>>
  ELSE SelectSeq(WebDescendants(s, doc), LAMBDA node : WebIsHtml(s, node, {N("base")}) /\ WebAttrOrAbsent(s, node, N("href")) # Absent)
\* A page's about: document keeps the base URL of what embedded or opened it.
WebFallbackBaseUrl(s, doc) == LET slots == O(s, doc).slots IN IF "aboutBase" \in DOMAIN slots THEN slots.aboutBase ELSE WebDocumentUrl(s, doc)
WebOriginUrl(s) == IF WebPage(s).origin # Absent THEN WebPage(s).origin ELSE IF WebPageUrl(s).scheme = N("about") THEN WebFallbackBaseUrl(s, WebPage(s).document) ELSE WebPageUrl(s)
WebBaseUrl(s, doc) ==
  LET bases == WebBaseElement(s, doc)
      fallback == WebFallbackBaseUrl(s, doc)
      parsed == WebParseUrl(WebAttrOrAbsent(s, bases[1], N("href")), fallback)
  IN IF bases = <<>> THEN fallback ELSE IF WebFlag(s, bases[1], "isRefused") THEN fallback
     ELSE IF ~parsed.ok \/ parsed.url.scheme \in {N("data"), N("javascript")} THEN fallback ELSE parsed.url
\* Parses a URL whose query is in the encoding of a document (HTML §2.4.2).
WebEncodingParse(s, doc, units) ==
  LET charset == WebCharset(s, doc)
      base == WebBaseUrl(s, doc)
      hash == WebFirstOf(units, {35}, 1)
      mark == WebFirstOf(units, {63}, 1)
      Miss(point) == N("%26%23") \o IntUnits(point) \o N("%3B")
      Octet(c) == IF c < 128 THEN <<c>> ELSE <<37, HexDigit(c \div 16), HexDigit(c % 16)>>
      query == ConcatMap(EncodingEncode(charset, WebScalars(SubSeq(units, mark, hash - 1)), Miss), Octet)
      plain == WebParseUrl(units, base)
      isPlain == charset = "UTF-8" \/ mark >= hash \/ (\A i \in DOMAIN units : units[i] < 128)
  IN IF isPlain THEN plain ELSE IF ~plain.ok \/ plain.url.scheme \notin {N("http"), N("https"), N("file"), N("ftp")} THEN plain
     ELSE WebParseUrl(SubSeq(units, 1, mark - 1) \o query \o SubSeq(units, hash, Len(units)), base)
Node_get_baseURI(s, this) ==
  Ok(s, Str(WebWriteUrl(WebBaseUrl(s, O(s, this).slots.doc))))

Window_get_location(s, this) ==
  LET plain == WebSame(s, Intrinsic(s, "GlobalObject"), "location", "Location", <<>>)
      made == IF O(plain.s, Val(plain)).class = "platform" THEN Ok(SetO(plain.s, Val(plain), [O(plain.s, Val(plain)) EXCEPT !.class = "immutableProto"]), Val(plain)) ELSE plain
  IN
  IF WebState(s).hasForeign /\ O(made.s, Val(made)).class # "exotic" THEN Ok(NavLook(made.s), Val(made)) ELSE made
Window_set_location(s, this, v) == WebLocationTo(s, v)
Document_get_location(s, this) == IF WebIsActive(s, this) THEN WebInPage(s, WebPageOf(s, this), LAMBDA t : Window_get_location(t, this)) ELSE Ok(s, Null)
Document_set_location(s, this, v) == IF WebIsActive(s, this) THEN WebInPage(s, WebPageOf(s, this), LAMBDA t : WebLocationTo(t, v)) ELSE Ok(s, Undefined)
Window_get_origin(s, this) == Ok(s, Str(WebWriteOrigin(WebOriginUrl(s))))
Window_get_isSecureContext(s, this) == Ok(s, Bool(WebIsSecure(s)))
WebIsSecure(s) == WebPage(s).isSecure

WebNavigate(s, url) == WebNavigateWith(s, url, FALSE)
WebNavigateWith(s, url, isReplacing) ==
  LET id == s.realmId
      from == WebCallingPage(s)
  IN IF WebPage(s).isClosed THEN Ok(s, Undefined)
     ELSE WebInPage(s, from, LAMBDA t : NavTry(t, id, url, [NavPlain EXCEPT !.isReplacing = isReplacing \/ ~WebPageAt(t, id).isLoaded]))
WebHashChange(s, task) ==
  WebFireWith(s, Intrinsic(s, "GlobalObject"), "HashChangeEvent", N("hashchange"), [oldURL |-> Str(task.old), newURL |-> Str(task.new)]).s
WebLocationTo(s, v) == WebLocationWith(s, v, FALSE)
WebLocationWith(s, v, isReplacing) ==
  LET parsed == WebEncodingParse(s, WebPageAt(s, WebCallingPage(s)).document, v.value) IN
  IF ~parsed.ok THEN WebThrow(s, "SyntaxError") ELSE WebNavigateWith(s, parsed.url, isReplacing)
WebLocationSet(s, part, v) == WebNavigate(s, WebSetUrlPart(WebPageUrl(s), part, v.value))
\* A Location whose document is gone shows about:blank.
WebHereUrl(s) == IF WebPage(s).isClosed THEN WebParseUrl(N("about:blank"), Empty).url ELSE WebPageUrl(s)

Location_get_href(s, this) == Ok(s, Str(WebWriteUrl(WebHereUrl(s))))
Location_get_origin(s, this) == Ok(s, Str(WebWriteOrigin(WebHereUrl(s))))
Location_get_protocol(s, this) == Ok(s, Str(WebHereUrl(s).scheme \o <<58>>))
Location_get_host(s, this) == Ok(s, Str(WebWriteHost(WebHereUrl(s))))
Location_get_hostname(s, this) == Ok(s, Str(WebUrlPart(WebHereUrl(s).host)))
Location_get_port(s, this) == Ok(s, Str(WebUrlPart(WebHereUrl(s).port)))
Location_get_pathname(s, this) == Ok(s, Str(WebWritePath(WebHereUrl(s))))
Location_get_search(s, this) == Ok(s, Str(WebWritePrefixed(63, WebHereUrl(s).query)))
Location_get_hash(s, this) == Ok(s, Str(WebWritePrefixed(35, WebHereUrl(s).fragment)))
Location_set_href(s, this, v) == WebLocationTo(s, v)
Location_assign(s, this, a) == WebLocationTo(s, a[1])
Location_replace(s, this, a) == WebLocationWith(s, a[1], TRUE)
Location_set_protocol(s, this, v) ==
  LET parsed == WebReparseUrl(v.value \o <<58>>, WebPageUrl(s), "scheme") IN
  IF ~parsed.ok THEN WebThrow(s, "SyntaxError")
  ELSE IF parsed.url.scheme \notin {N("http"), N("https")} THEN Ok(s, Undefined) ELSE WebNavigate(s, parsed.url)
Location_set_host(s, this, v) == WebLocationSet(s, "host", v)
Location_set_hostname(s, this, v) == WebLocationSet(s, "hostname", v)
Location_set_port(s, this, v) == WebLocationSet(s, "port", v)
Location_set_pathname(s, this, v) == WebLocationSet(s, "pathname", v)
Location_set_search(s, this, v) == WebLocationSet(s, "search", v)
\* A hash that doesn't change the fragment, where null is the empty string, navigates nowhere.
Location_set_hash(s, this, v) ==
  LET old == WebPageUrl(s)
      url == WebReparseUrl(WebDropPrefix(v.value, 35), [old EXCEPT !.fragment = <<>>], "fragment").url
  IN IF WebUrlPart(old.fragment) = url.fragment THEN Ok(s, Undefined) ELSE WebNavigate(s, url)

\* Hyperlinks (HTML §4.6.3), whose URL is parsed at each use.
WebIsLink(s, node) == WebIsHtml(s, node, {N("a"), N("area")}) \/ ShapeLocal(s, node) = N("a") \/ WebIs(s, node, "MathMLAnchorElement")
\* The address that a link has, which an SVG one may have in another namespace.
WebLinkHref(s, link) ==
  LET i == IF WebIs(s, link, "SVGElement") THEN SvgHref(s, link) ELSE 0 IN IF i = 0 THEN WebAttrOrAbsent(s, link, N("href")) ELSE O(s, link).slots.attrs[i].value
WebLinkUrl(s, this) ==
  LET href == WebLinkHref(s, this) IN IF href = Absent THEN WebUrlFail(WebNoUrl) ELSE WebEncodingParse(s, O(s, this).slots.doc, href)
HTMLHyperlinkElementUtils_get_href(s, this) ==
  LET parsed == WebLinkUrl(s, this)
      href == WebAttrOrAbsent(s, this, N("href"))
  IN Ok(s, Str(IF parsed.ok THEN WebWriteUrl(parsed.url) ELSE IF href = Absent THEN <<>> ELSE href))
MathMLAnchorElement_get_href(s, this) == HTMLHyperlinkElementUtils_get_href(s, this)
WebLinkPart(s, this, Part(_)) ==
  LET parsed == WebLinkUrl(s, this) IN Ok(s, Str(IF parsed.ok THEN Part(parsed.url) ELSE <<>>))
\* A setter that the URL's kind doesn't allow leaves the content attribute as it was.
WebLinkSet(s, this, part, v) ==
  LET parsed == WebLinkUrl(s, this)
      isFixed == IF part \in {"username", "password", "port"} THEN WebHasNoPort(parsed.url) ELSE part \in {"host", "hostname", "pathname"} /\ parsed.url.isOpaque
  IN IF ~parsed.ok \/ isFixed THEN Ok(s, Undefined) ELSE LET text == WebWriteUrl(WebSetUrlPart(parsed.url, part, v.value)) IN
     IF WebIs(s, this, "SVGElement") THEN SvgSetHref(s, this, N("href"), text) ELSE WebSetText(s, this, N("href"), text)
HyperlinkElementUtils_get_protocol(s, this) ==
  LET parsed == WebLinkUrl(s, this) IN Ok(s, Str((IF parsed.ok THEN parsed.url.scheme ELSE <<>>) \o <<58>>))
HyperlinkElementUtils_get_origin(s, this) == WebLinkPart(s, this, LAMBDA url : WebWriteOrigin(url))
HyperlinkElementUtils_get_username(s, this) == WebLinkPart(s, this, LAMBDA url : url.username)
HyperlinkElementUtils_get_password(s, this) == WebLinkPart(s, this, LAMBDA url : url.password)
HyperlinkElementUtils_get_host(s, this) == WebLinkPart(s, this, LAMBDA url : WebWriteHost(url))
HyperlinkElementUtils_get_hostname(s, this) == WebLinkPart(s, this, LAMBDA url : WebUrlPart(url.host))
HyperlinkElementUtils_get_port(s, this) == WebLinkPart(s, this, LAMBDA url : WebUrlPart(url.port))
HyperlinkElementUtils_get_pathname(s, this) == WebLinkPart(s, this, LAMBDA url : WebWritePath(url))
HyperlinkElementUtils_get_search(s, this) == WebLinkPart(s, this, LAMBDA url : WebWritePrefixed(63, url.query))
HyperlinkElementUtils_get_hash(s, this) == WebLinkPart(s, this, LAMBDA url : WebWritePrefixed(35, url.fragment))
HyperlinkElementUtils_set_protocol(s, this, v) == WebLinkSet(s, this, "protocol", v)
HyperlinkElementUtils_set_username(s, this, v) == WebLinkSet(s, this, "username", v)
HyperlinkElementUtils_set_password(s, this, v) == WebLinkSet(s, this, "password", v)
HyperlinkElementUtils_set_host(s, this, v) == WebLinkSet(s, this, "host", v)
HyperlinkElementUtils_set_hostname(s, this, v) == WebLinkSet(s, this, "hostname", v)
HyperlinkElementUtils_set_port(s, this, v) == WebLinkSet(s, this, "port", v)
HyperlinkElementUtils_set_pathname(s, this, v) == WebLinkSet(s, this, "pathname", v)
HyperlinkElementUtils_set_search(s, this, v) == WebLinkSet(s, this, "search", v)
HyperlinkElementUtils_set_hash(s, this, v) == WebLinkSet(s, this, "hash", v)

\* Base64 (HTML §8.3, Infra §7), whose result is Absent where the text isn't base64.
Window_btoa(s, this, a) ==
  IF \E i \in DOMAIN a[1].value : a[1].value[i] > 255 THEN WebThrow(s, "InvalidCharacterError")
  ELSE Ok(s, Str(EncodeBase64(a[1].value, 1, Base64Digits, FALSE)))
Window_atob(s, this, a) ==
  LET bytes == WebBase64Decode(a[1].value) IN IF bytes = Absent THEN WebThrow(s, "InvalidCharacterError") ELSE Ok(s, Str(bytes))
WebBase64Decode(units) ==
  LET text == SelectSeq(units, LAMBDA unit : unit \notin {9, 10, 12, 13, 32})
      count == Len(text)
      padding == IF count % 4 # 0 \/ count = 0 \/ text[count] # 61 THEN 0 ELSE IF text[count - 1] = 61 THEN 2 ELSE 1
      digits == [i \in 1..(count - padding) |-> Base64Value(text[i])]
      size == Len(digits)
      Group(i) == LET At(j) == IF j > size THEN 0 ELSE digits[j]
                      n == ((At(i) * 64 + At(i + 1)) * 64 + At(i + 2)) * 64 + At(i + 3)
                  IN SubSeq(<<n \div 65536, (n \div 256) % 256, n % 256>>, 1, IF i + 3 <= size THEN 3 ELSE size - i)
  IN IF size % 4 = 1 \/ \E i \in DOMAIN digits : digits[i] < 0 THEN Absent
     ELSE FoldLeftSeq([k \in 1..((size + 3) \div 4) |-> Group(4 * k - 3)])
\* No program drives this host's browser (WebDriver §4).
NavigatorAutomationInformation_get_webdriver(s, this) == Ok(s, False)
