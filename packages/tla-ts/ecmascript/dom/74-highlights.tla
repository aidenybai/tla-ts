\* The CSS Custom Highlight API.
CSS_get_highlights(s, this) == WebSame(s, Intrinsic(s, "GlobalObject"), "highlights", "HighlightRegistry", [realm |-> s.realmId])
Highlight_new(s, this, a) ==
  LET made == SetSlots(s, this, [priority |-> IntV(0), type |-> SV("highlight")]) IN Ok(WebFold(LAMBDA t, range : WebLikeCall(t, this, FALSE, "add", <<range>>).s, made, a[1]), this)
WebSlots_Highlight == {"priority", "type"}
\* Whether a range is valid (DOM §5.4) and in a document.
MarkIsValid(s, range, doc) ==
  LET start == Slots(s, range).start
      end == Slots(s, range).end
      IsIn(point) == point.offset <= WebNodeLength(s, point.node)
  IN WebIsConnected(s, start.node) /\ WebRoot(s, start.node) = WebRoot(s, end.node) /\ IsIn(start) /\ IsIn(end) /\ (IF doc = start.node THEN TRUE ELSE Slots(s, start.node).doc = doc) /\ WebPosition(s, start, end) # 1
HighlightRegistry_highlightsFromPoint(s, this, a) ==
  LET x == a[1].value
      y == a[2].value
      doc == WebPageAt(s, WebHomeOf(s, this)).document
      hits == ViewHits(s, doc, x, y)
      root == WebRoot(hits.s, hits.nodes[1])
      isHidden == WebIsShadowRoot(hits.s, root) /\ WebIndexIn(a[3]["shadowRoots"], root) = 0
      Holds(t, range) == \E box \in Range(ViewRange(t, range).boxes) : ~NumLess(x, box[1]) /\ NumLess(x, box[3]) /\ ~NumLess(y, box[2]) /\ NumLess(y, box[4])
      Hit(t, highlight) == SelectSeq(WebLikeItems(t, highlight), LAMBDA range : MarkIsValid(t, range, doc) /\ WebRoot(t, Slots(t, range).start.node) = root /\ Holds(t, range))
      marks == WebLikeItems(hits.s, this)
      Priority(mark) == Slots(hits.s, mark.value).priority.value
      \* The last of those that have the same priority comes first.
      Put(acc, mark) == LET above == Len(SelectSeq(acc, LAMBDA other : NumLess(Priority(mark), Priority(other)))) IN SubSeq(acc, 1, above) \o <<mark>> \o SubSeq(acc, above + 1, Len(acc))
      Step(got, mark) ==
        LET ranges == Hit(got.s, mark.value)
            made == WebOfDictionary(got.s, "HighlightHitResult", [highlight |-> mark.value, ranges |-> ranges])
        IN IF ranges = <<>> THEN got ELSE [s |-> made.s, list |-> Append(got.list, made.v)]
      found == WebFold(Step, [s |-> hits.s, list |-> <<>>], WebFold(Put, <<>>, marks))
  IN IF hits.nodes = <<>> THEN CreateArrayFromList(hits.s, <<>>) ELSE IF isHidden THEN CreateArrayFromList(hits.s, <<>>) ELSE CreateArrayFromList(found.s, found.list)
