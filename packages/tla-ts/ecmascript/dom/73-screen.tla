\* The screen and the viewport (CSSOM View §4). The host's screen is as large as the window.
Window_matchMedia(s, this, a) ==
  LET tokens == CssTokensOf(a[1].value)
      queries == CssMediaQueries(tokens)
      doc == WebPage(s).document
      ready == IF AliasNames(tokens) = {} THEN s ELSE CssSheets(s, doc).s
      made == WebAlloc(ready, "MediaQueryList", [queries |-> queries, doc |-> doc, wasMet |-> CssMediaMetIn(queries, CssViewOf(ready, doc))])
  IN Ok(ViewWatch(SetWebState(made.s, [medias |-> Append(WebState(made.s).medias, made.v)])), made.v)
MediaQueryList_get_media(s, this) == Ok(s, Str(CssMediaText(O(s, this).slots.queries)))
MediaQueryList_get_matches(s, this) == Ok(s, Bool(CssMediaMetIn(O(s, this).slots.queries, CssViewOf(s, O(s, this).slots.doc))))
MediaQueryList_addListener(s, this, a) == IF a[1] = Null THEN Ok(s, Undefined) ELSE Ok(WebAddListener(s, this, WebListener(N("change"), a[1], Absent)).s, Undefined)
MediaQueryList_removeListener(s, this, a) == IF a[1] = Null THEN Ok(s, Undefined) ELSE EventTarget_removeEventListener(s, this, <<SV("change"), a[1], Absent>>)
WebViewSide(s, i) == CssViewOf(s, WebPage(s).document)[i]
WebViewNumber(n) == IntV(NumToInt(MathFloor(n)))
Window_get_innerWidth(s, this) == Ok(s, WebViewNumber(WebViewSide(s, 1)))
Window_get_innerHeight(s, this) == Ok(s, WebViewNumber(WebViewSide(s, 2)))
\* Where the top page's window is and how large, as <<left, top, width, height>>.
WebBounds(s) == LET bounds == WebPageAt(s, WebTopPage(s, s.realmId)).bounds IN IF bounds = Absent THEN LET size == TurnSize(s) IN <<0, 0, NumToInt(size[1]), NumToInt(size[2])>> ELSE bounds
Window_get_outerWidth(s, this) == Ok(s, IntV(WebBounds(s)[3]))
Window_get_outerHeight(s, this) == Ok(s, IntV(WebBounds(s)[4]))
Window_get_devicePixelRatio(s, this) == Ok(s, Num(CssDensity(s, WebPage(s).document)))
Window_get_screenX(s, this) == Ok(s, IntV(WebBounds(s)[1]))
Window_get_screenY(s, this) == Ok(s, IntV(WebBounds(s)[2]))
Window_get_screenLeft(s, this) == Ok(s, IntV(WebBounds(s)[1]))
Window_get_screenTop(s, this) == Ok(s, IntV(WebBounds(s)[2]))
Window_get_screen(s, this) == WebSame(s, WebPage(s).document, "screen", "Screen", <<>>)
ScreenSide(s, this, i) == Ok(s, IF WebPageAt(s, WebHomeOf(s, this)).isClosed THEN IntV(0) ELSE WebViewNumber(TurnSize(s)[i]))
Screen_get_width(s, this) == ScreenSide(s, this, 1)
Screen_get_height(s, this) == ScreenSide(s, this, 2)
Screen_get_availWidth(s, this) == Screen_get_width(s, this)
Screen_get_availHeight(s, this) == Screen_get_height(s, this)
Screen_get_colorDepth(s, this) == Ok(s, IntV(24))
Screen_get_pixelDepth(s, this) == Ok(s, IntV(24))
Screen_get_isExtended(s, this) == Ok(s, False)
Screen_get_orientation(s, this) == WebSame(s, this, "orientation", "ScreenOrientation", DeviceTarget @@ [realm |-> WebHomeOf(s, this)])
