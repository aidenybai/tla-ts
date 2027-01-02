\* The commands that change whole lines (execCommand §7 and §8): formatBlock, the lists, the indentation and the alignment. What a
\* command runs with is [host]. None of them gives a node that it moves the style of what it took the node out of.
BlockInputs ==
  (N("formatblock") :> <<>>) @@ (N("indent") :> N("formatIndent")) @@ (N("outdent") :> N("formatOutdent")) @@ (N("insertorderedlist") :> N("insertOrderedList")) @@ (N("insertunorderedlist") :> N("insertUnorderedList"))
  @@ (N("justifycenter") :> N("formatJustifyCenter")) @@ (N("justifyfull") :> N("formatJustifyFull")) @@ (N("justifyleft") :> N("formatJustifyLeft")) @@ (N("justifyright") :> N("formatJustifyRight"))
BlockAligned == (N("justifycenter") :> N("center")) @@ (N("justifyfull") :> N("justify")) @@ (N("justifyleft") :> N("left")) @@ (N("justifyright") :> N("right"))
BlockLists == (N("insertorderedlist") :> N("ol")) @@ (N("insertunorderedlist") :> N("ul"))
BlockNames == {N("address"), N("dd"), N("div"), N("dt"), N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6"), N("p"), N("pre")}
BlockPlain == (BlockNames \ {N("dd"), N("dt")}) \cup {N("listing"), N("xmp")}
BlockLines == BlockPlain \cup {N("li"), N("dd"), N("dt")}
BlockIsList(s, node) == WebIsHtml(s, node, {N("ol"), N("ul")})

\* A point where a line begins or ends because of a block or a br element beside it.
BlockOpens(s, point) ==
  LET kids == WebChildren(s, point.node) IN
  IF point.offset = 0 THEN O(s, point.node).slots.parent = Null ELSE IF kids = <<>> THEN FALSE
  ELSE (DressIsBlock(s, kids[point.offset]) \/ WebIsHtml(s, kids[point.offset], {N("br")})) /\ DressIsVisible(s, kids[point.offset])
BlockShuts(s, point) ==
  LET kids == WebChildren(s, point.node) IN
  IF point.offset = WebNodeLength(s, point.node) THEN O(s, point.node).slots.parent = Null ELSE IF kids = <<>> THEN FALSE
  ELSE DressIsBlock(s, kids[point.offset + 1]) /\ DressIsVisible(s, kids[point.offset + 1])
\* Whether nothing visible is before a point, or after it, in its line.
BlockIsFirst(s, point) ==
  LET kids == WebChildren(s, point.node)
      kid == kids[point.offset]
  IN IF BlockOpens(s, point) \/ BlockShuts(s, point) THEN TRUE ELSE IF point.offset = 0 \/ kids = <<>> THEN BlockIsFirst(s, WebPoint(O(s, point.node).slots.parent, WebIndex(s, point.node)))
     ELSE IF DressIsVisible(s, kid) THEN FALSE ELSE BlockIsFirst(s, WebPoint(kid, WebNodeLength(s, kid)))
BlockIsLast(s, point) ==
  LET kids == WebChildren(s, point.node)
      kid == kids[point.offset + 1]
  IN IF BlockOpens(s, point) \/ BlockShuts(s, point) THEN TRUE ELSE IF point.offset = WebNodeLength(s, point.node) \/ kids = <<>> THEN BlockIsLast(s, WebPoint(O(s, point.node).slots.parent, WebIndex(s, point.node) + 1))
     ELSE IF DressIsVisible(s, kid) THEN FALSE ELSE BlockIsLast(s, WebPoint(kid, 0))
BlockStarts(s, node) == BlockIsFirst(s, WebPoint(node, 0))
BlockEnds(s, node) == BlockIsLast(s, WebPoint(node, WebNodeLength(s, node)))

\* Takes a br element away that shows nothing, before a node or at its end.
BlockIdle(s, c, node, top) ==
  LET last == WebLink(s, node, "last")
      before == WebLink(s, node, "prev")
      next == IF before = Null THEN O(s, node).slots.parent ELSE before
  IN IF node = top THEN Null ELSE IF DressIsIdleBreak(s, node) THEN IF DressIsEditable(s, c, node) THEN node ELSE Null ELSE IF last # Null THEN BlockIdle(s, c, last, top) ELSE IF DressIsVisible(s, node) THEN Null ELSE BlockIdle(s, c, next, top)
BlockTidyBefore(s, c, node) ==
  LET before == WebLink(s, node, "prev")
      found == BlockIdle(s, c, before, O(s, node).slots.parent)
  IN IF before = Null THEN s ELSE IF found = Null THEN s ELSE WebRemove(s, found)
BlockTidyEnd(s, c, node) == LET last == WebLink(s, node, "last") IN IF last = Null THEN s ELSE LET found == BlockIdle(s, c, last, node) IN IF found = Null THEN s ELSE WebRemove(s, found)
BlockBreak(s, c, parent, next) == LET made == DressMade(s, c, N("br")) IN WebInsert(made.s, made.v, parent, next)
\* Takes siblings that follow each other out of their parent, which is split around them.
BlockSplit(s, c, nodes) ==
  LET parent == O(s, nodes[1]).slots.parent
      outer == O(s, parent).slots.parent
      kids == WebChildren(s, parent)
      first == WebIndexIn(kids, nodes[1])
      end == nodes[Len(nodes)]
      last == WebIndexIn(kids, end)
      tidied == IF first = 1 THEN BlockTidyBefore(s, c, parent) ELSE s
      isAfter == first = 1 /\ BlockStarts(tidied, parent)
      isBefore == last = Len(kids) /\ BlockEnds(tidied, parent)
      Ended(state) == IF isBefore /\ ~BlockEnds(state, end) THEN BlockBreak(state, c, O(state, end).slots.parent, WebLink(state, end, "next")) ELSE state
      moved == Ended(DressMoveEach(tidied, nodes, outer, WebLink(tidied, parent, "next")))
      copy == WebClone(tidied, parent, O(s, parent).slots.doc, FALSE, Null, Absent)
      named == IF WebHasAttr(copy.s, copy.v, N("id")) THEN WebDropAttr(copy.s, copy.v, N("id")).s ELSE copy.s
      begun == IF first = 1 THEN tidied ELSE DressMoveEach(WebInsert(named, copy.v, outer, parent), SubSeq(kids, 1, first - 1), copy.v, Null)
      out == DressMoveEach(begun, nodes, outer, parent)
      led == IF isAfter /\ ~BlockStarts(out, nodes[1]) THEN BlockBreak(out, c, outer, nodes[1]) ELSE out
      rest == WebLink(led, parent, "first")
      isIdle == IF rest = Null THEN FALSE ELSE WebIsHtml(led, rest, {N("br")}) /\ ~DressIsBlock(s, end) /\ ~WebIsHtml(s, end, {N("br")}) /\ DressIsBlock(s, parent)
      plain == IF isIdle THEN WebRemove(led, rest) ELSE led
      done == IF WebLink(plain, parent, "first") = Null THEN Ended(WebRemove(plain, parent)) ELSE BlockTidyBefore(plain, c, parent)
  IN IF outer = Null \/ ~DressIsEditable(s, c, parent) THEN s ELSE IF first > 1 /\ last = Len(kids) THEN BlockTidyEnd(moved, c, parent)
     ELSE IF WebLink(done, end, "next") = Null THEN BlockTidyEnd(done, c, outer) ELSE done
BlockUnwrapped(s, c, node) == IF WebLink(s, node, "first") = Null THEN WebRemove(s, node) ELSE BlockSplit(s, c, WebChildren(s, node))
\* Puts siblings that follow each other into an element beside them that Takes accepts, or into one of Made, as [s, v]. Made(s) is
\* [s, v], where v is Null for no new element.
BlockWrapped(s, c, list, Takes(_, _), Made(_)) ==
  LET end == WebLink(s, list[Len(list)], "next")
      isBroken == IF end = Null \/ DressIsBlock(s, list[Len(list)]) \/ WebIsHtml(s, list[Len(list)], {N("br")}) THEN FALSE ELSE WebIsHtml(s, end, {N("br")})
      begun == IF isBroken THEN Append(list, end) ELSE list
      nodes == Reverse(DressUnseen(s, list[1], "prev")) \o begun \o DressUnseen(s, begun[Len(begun)], "next")
      parent == O(s, list[1]).slots.parent
      before == WebLink(s, nodes[1], "prev")
      after == WebLink(s, nodes[Len(nodes)], "next")
      IsNear(one) == IF one = Null THEN FALSE ELSE DressIsEditable(s, c, one) /\ Takes(s, one)
      made == IF IsNear(before) THEN [s |-> s, v |-> before] ELSE IF IsNear(after) THEN [s |-> s, v |-> after] ELSE Made(s)
      placed == IF O(made.s, made.v).slots.parent = Null THEN WebInsert(made.s, made.v, parent, nodes[1]) ELSE made.s
      into == made.v
      isAfter == ~(into = after)
      Seen(ones) == SelectSeq(ones, LAMBDA one : DressIsVisible(placed, one))
      old == Seen(WebChildren(placed, into))
      new == Seen(nodes)
      Meets(one, other) == ~DressIsBlock(placed, one) /\ ~DressIsBlock(placed, other) /\ DressIsBlock(placed, into)
      needsBreak ==
        IF old = <<>> \/ new = <<>> THEN FALSE ELSE IF isAfter THEN Meets(old[Len(old)], new[1]) /\ ~WebIsHtml(placed, WebLink(placed, into, "last"), {N("br")})
        ELSE Meets(old[1], new[Len(new)]) /\ ~WebIsHtml(placed, nodes[Len(nodes)], {N("br")})
      first == WebLink(placed, into, "first")
      broken == IF ~needsBreak THEN placed ELSE BlockBreak(placed, c, into, IF isAfter THEN Null ELSE first)
      moved == DressMoveEach(broken, nodes, into, IF isAfter THEN Null ELSE WebLink(broken, into, "first"))
      left == IF WebLink(moved, parent, "first") = Null /\ DressIsEditable(s, c, parent) THEN WebRemove(moved, parent) ELSE moved
      \* A list after the one that took the nodes joins it.
      next == IF into = before THEN WebLink(left, into, "next") ELSE Null
      isJoined == IF next = Null THEN FALSE ELSE DressIsEditable(left, c, next) /\ Takes(left, next)
      last == WebLink(left, into, "last")
      start == IF isJoined THEN WebLink(left, next, "first") ELSE Null
      isCramped == last # Null /\ start # Null /\ DressIsBlock(left, into) /\ (IF start = Null \/ last = Null THEN FALSE ELSE ~DressIsBlock(left, last) /\ ~DressIsBlock(left, start) /\ ~WebIsHtml(left, last, {N("br")}))
      spaced == IF isCramped THEN BlockBreak(left, c, into, Null) ELSE left
      joined == DressFresh(IF isJoined THEN WebRemove(DressMoveEach(spaced, WebChildren(spaced, next), into, Null), next) ELSE left, c.host)
      tidy == BlockTidyEnd(DressFresh(BlockTidyBefore(joined, c, into), c.host), c, into)
  IN IF \A node \in Range(list) : ~DressIsVisible(s, node) /\ ~WebIsHtml(s, node, {N("br")}) THEN [s |-> s, v |-> Null] ELSE IF made.v = Null THEN [s |-> made.s, v |-> Null] ELSE [s |-> tidy, v |-> into]

\* The whole lines of the selection, as <<start, end>>, which stay in the host.
BlockItem(s, node) == IF node = Null THEN Null ELSE IF WebIsHtml(s, node, {N("li")}) THEN node ELSE BlockItem(s, WebParentElement(s, node))
BlockFrom(s, c, point) ==
  LET next == IF point.offset = 0 THEN WebPoint(O(s, point.node).slots.parent, WebIndex(s, point.node)) ELSE WebPoint(point.node, point.offset - 1) IN
  IF point.node = c.host /\ point.offset = 0 THEN point ELSE IF BlockOpens(s, next) \/ BlockShuts(s, next) THEN next ELSE BlockFrom(s, c, next)
BlockTo(s, c, point) ==
  LET size == WebNodeLength(s, point.node)
      next == IF point.offset = size THEN WebPoint(O(s, point.node).slots.parent, WebIndex(s, point.node) + 1) ELSE WebPoint(point.node, point.offset + 1)
  IN IF point.node = c.host /\ point.offset = size THEN point ELSE IF BlockOpens(s, next) \/ BlockShuts(s, next) THEN next ELSE BlockTo(s, c, next)
BlockOuterStart(s, c, point) == IF point.offset # 0 \/ point.node = c.host THEN point ELSE BlockOuterStart(s, c, WebPoint(O(s, point.node).slots.parent, WebIndex(s, point.node)))
BlockOuterEnd(s, c, point) == IF point.offset # WebNodeLength(s, point.node) \/ point.node = c.host THEN point ELSE BlockOuterEnd(s, c, WebPoint(O(s, point.node).slots.parent, WebIndex(s, point.node) + 1))
BlockRange(s, c) ==
  LET points == DressPoints(s)
      Item(point) == LET item == BlockItem(s, DressElement(s, point.node)) IN IF item = Null THEN Null ELSE IF DressIsEditable(s, c, item) THEN item ELSE Null
      first == Item(points[1])
      last == Item(points[2])
      start == IF first = Null THEN points[1] ELSE WebPoint(O(s, first).slots.parent, WebIndex(s, first))
      end == IF last = Null THEN points[2] ELSE WebPoint(O(s, last).slots.parent, WebIndex(s, last) + 1)
  IN <<BlockOuterStart(s, c, IF BlockOpens(s, start) THEN start ELSE BlockFrom(s, c, start)), BlockOuterEnd(s, c, IF BlockShuts(s, end) THEN end ELSE BlockTo(s, c, end))>>
\* The outermost nodes in those lines that Takes accepts.
BlockNodes(s, c, Takes(_)) ==
  LET lines == BlockRange(s, c)
      Step(list, node) == IF (IF list = <<>> THEN FALSE ELSE WebIsInclusiveAncestor(s, list[Len(list)], node)) \/ ~WebIsContained(s, node, lines[1], lines[2]) THEN list ELSE IF Takes(node) THEN Append(list, node) ELSE list
  IN WebFold(Step, <<>>, WebDescendants(s, c.host))
\* The first nodes of a list that are siblings in a row, where Goes tells whether a node may follow another.
BlockRun(s, list, Goes(_, _)) ==
  LET stops == {i \in 1..(Len(list) - 1) : ~(WebLink(s, list[i], "next") = list[i + 1] /\ Goes(list[i], list[i + 1]))} IN IF stops = {} THEN Len(list) ELSE CHOOSE i \in stops : \A other \in stops : i <= other
BlockFixedEach(s, c, nodes) == WebFold(LAMBDA state, node : InsertFixed(DressFresh(state, c.host), c, node), s, nodes)

\* Indentation (§7.3). A simple element has nothing but what indents.
BlockIndents(s, node) ==
  LET block == DressBlock(s, node) IN
  WebIsHtml(s, node, {N("blockquote")}) \/ (WebIsHtml(s, node, {N("div")}) /\ \E i \in DOMAIN block : FetchStarts(block[i].name, N("margin")))
BlockIsIndent(s, node) ==
  LET block == DressBlock(s, node) IN
  /\ BlockIndents(s, node) /\ \A attr \in Range(O(s, node).slots.attrs) : attr.local \in {N("style"), N("dir")}
  /\ \A i \in DOMAIN block : \E part \in {N("margin"), N("border"), N("padding")} : FetchStarts(block[i].name, part)
BlockIndented(s, c, nodes) ==
  LET parent == O(s, nodes[1]).slots.parent
      tag == O(s, parent).slots.local
      InList(state, one) == WebIsHtml(state, one, {tag})
      wrapped == IF BlockIsList(s, parent) THEN BlockWrapped(s, c, nodes, InList, LAMBDA state : DressMade(state, c, tag)) ELSE BlockWrapped(s, c, nodes, BlockIsIndent, LAMBDA state : DressMade(state, c, N("blockquote")))
  IN IF nodes = <<>> THEN s ELSE IF BlockIsList(s, parent) \/ wrapped.v = Null THEN wrapped.s ELSE InsertFixed(DressFresh(wrapped.s, c.host), c, wrapped.v)
\* The editable ancestors of a node up to the first that Ends accepts or a list, from the nearest.
BlockAbove(s, c, node, Ends(_, _)) ==
  LET ups == BlockUps(s, c, node)
      ends == {i \in DOMAIN ups : Ends(s, ups[i]) \/ BlockIsList(s, ups[i])}
  IN IF ends = {} THEN ups ELSE SubSeq(ups, 1, CHOOSE i \in ends : \A other \in ends : i <= other)
BlockUps(s, c, node) == IF node = Null THEN <<>> ELSE IF ~DressIsEditable(s, c, node) THEN <<>> ELSE <<node>> \o BlockUps(s, c, WebParentElement(s, node))
BlockOutdented(given, c, node) ==
  LET s == DressFresh(given, c.host)
      parent == WebParentElement(s, node)
      simple == BlockAbove(s, c, parent, BlockIsIndent)
      isSimple == IF simple = <<>> THEN FALSE ELSE BlockIsIndent(s, simple[Len(simple)])
      list == IF isSimple THEN simple ELSE BlockAbove(s, c, parent, BlockIndents)
      top == list[Len(list)]
      hasTop == IF list = <<>> THEN FALSE ELSE BlockIndents(s, top)
      bare == WebFold(LAMBDA state, name : IF WebHasAttr(state, node, name) THEN WebDropAttr(state, node, name).s ELSE state, s, <<N("reversed"), N("start"), N("type")>>)
      plain == WebFold(LAMBDA state, name : DressStyled(state, node, name, <<>>), IF WebHasAttr(s, node, N("dir")) THEN WebDropAttr(s, node, N("dir")).s ELSE s, <<N("margin"), N("padding"), N("border")>>)
      isDiv == O(bare, node).slots.attrs # <<>> /\ ~BlockIsList(s, parent)
      \* What is beside the node, or beside an ancestor of it, keeps its indentation.
      Step(state, i) ==
        LET kids == WebChildren(state, list[i])
            at == WebIndexIn(kids, IF i = 1 THEN node ELSE list[i - 1])
        IN BlockIndented(DressFresh(BlockIndented(state, c, SubSeq(kids, 1, at - 1)), c.host), c, SubSeq(kids, at + 1, Len(kids)))
      spread == WebFold(LAMBDA state, i : DressFresh(Step(state, i), c.host), s, Reverse([i \in DOMAIN list |-> i] \o <<>>))
  IN IF ~DressIsEditable(s, c, node) THEN s ELSE IF BlockIsIndent(s, node) THEN BlockUnwrapped(s, c, node) ELSE IF BlockIndents(s, node) THEN DressRenamed(plain, c, node, N("div")).s
     ELSE IF BlockIsList(s, node) /\ ~hasTop THEN BlockFixedEach(IF isDiv THEN DressRenamed(bare, c, node, N("div")).s ELSE BlockUnwrapped(bare, c, node), c, WebChildren(s, node))
     ELSE IF ~hasTop THEN s ELSE IF BlockIsIndent(spread, top) THEN BlockUnwrapped(spread, c, top) ELSE BlockOutdented(spread, c, top)
\* Takes the lists in an item out of it, after it.
BlockLifted(s, c, item) ==
  LET kids == WebChildren(s, item)
      last == WebLink(s, item, "last")
      next == WebLink(s, item, "next")
      parent == O(s, item).slots.parent
      made == DressMade(s, c, N("li"))
      lists == {i \in DOMAIN kids : BlockIsList(s, kids[i])}
      at == CHOOSE i \in lists : \A k \in lists : k <= i
      tail == SelectSeq(SubSeq(kids, at + 1, Len(kids)), LAMBDA node : ~DressIsBlank(s, node))
      ended == IF tail = <<>> THEN s ELSE DressMoveEach(WebInsert(made.s, made.v, parent, next), tail, made.v, Null)
  IN IF ~WebIsHtml(s, item, {N("li")}) \/ ~DressIsEditable(s, c, item) \/ ~DressIsEditable(s, c, parent) \/ lists = {} THEN s ELSE BlockLifted(DressMove(ended, kids[at], parent, WebLink(ended, item, "next")), c, item)
BlockEven(s, c) ==
  LET points == DressPoints(s)
      items == SelectSeq(WebDescendants(s, c.host), LAMBDA node : WebIsHtml(s, node, {N("li")}) /\ (WebIsIncludingAncestor(s, node, points[1].node) \/ WebIsIncludingAncestor(s, node, points[2].node)))
  IN DressFresh(WebFold(LAMBDA state, item : BlockLifted(state, c, item), s, items), c.host)

\* Lists (§7.5).
BlockListed(s, c) ==
  BlockNodes(s, c, LAMBDA node : DressIsEditable(s, c, node) /\ ~BlockIndents(s, node) /\ (BlockIsList(s, node) \/ BlockIsList(s, O(s, node).slots.parent) \/ InsertFitsIn(s, node, N("li"))))
\* The kind of list that the selection is in: ol, ul, mixed or none.
BlockListState(s, c) ==
  LET nodes == BlockListed(s, c)
      In(node, tag) == LET parent == WebParentElement(s, node) IN WebIsHtml(s, node, {tag}) \/ WebIsHtml(s, parent, {tag}) \/ (WebIsHtml(s, parent, {N("li")}) /\ WebIsHtml(s, WebParentElement(s, parent), {tag}))
      Over(node, tag) == \E one \in Range(WebInclusiveDescendants(s, node)) : WebIsHtml(s, one, {tag})
      All(tag, other) == \A node \in Range(nodes) : In(node, tag) /\ ~Over(node, other)
      Some(tag) == \E node \in Range(nodes) : In(node, tag) \/ Over(node, tag)
  IN IF nodes = <<>> THEN N("none") ELSE IF All(N("ol"), N("ul")) THEN N("ol") ELSE IF All(N("ul"), N("ol")) THEN N("ul")
     ELSE IF Some(N("ol")) THEN IF Some(N("ul")) THEN N("mixed") ELSE N("mixed ol") ELSE IF Some(N("ul")) THEN N("mixed ul") ELSE N("none")
BlockEnlisted(s, c, tag, list) ==
  LET first == list[1]
      isPlain == WebIsHtml(s, first, {N("p"), N("div")})
      isItem == WebIsHtml(s, first, {N("li"), N("ol"), N("ul")})
      count == IF isPlain \/ isItem THEN 1 ELSE BlockRun(s, list, LAMBDA one, other : ~DressIsBlock(s, one) /\ ~DressIsBlock(s, other) /\ ~WebIsHtml(s, one, {N("br")}))
      IsNone(state, one) == FALSE
      got == IF isPlain THEN DressRenamed(s, c, first, N("li")) ELSE IF isItem THEN [s |-> s, v |-> first] ELSE BlockWrapped(s, c, SubSeq(list, 1, count), IsNone, LAMBDA state : DressMade(state, c, N("li")))
      rest == SubSeq(list, count + 1, Len(list))
      isNext == IF rest = <<>> \/ got.v = Null THEN FALSE ELSE WebLink(got.s, got.v, "next") = rest[1]
      next == BlockEnlisted(DressFresh(got.s, c.host), c, tag, rest)
      own == IF got.v = Null THEN <<>> ELSE <<got.v>>
  IN IF isNext THEN [s |-> next.s, nodes |-> own \o next.nodes, rest |-> next.rest] ELSE [s |-> got.s, nodes |-> own, rest |-> rest]
BlockEnlist(s, c, tag, list) ==
  LET run == BlockEnlisted(s, c, tag, list)
      begun == DressFresh(run.s, c.host)
      parent == O(begun, run.nodes[1]).slots.parent
      outer == WebLink(begun, parent, "prev")
      Is(state, one) == WebIsHtml(state, one, {tag})
      isKept == WebIsHtml(begun, parent, {tag}) \/ \A node \in Range(run.nodes) : BlockIsList(begun, node)
      split == IF BlockIsList(begun, parent) THEN DressFresh(BlockSplit(begun, c, run.nodes), c.host) ELSE begun
      \* The lines of an indentation after a list go into a list in that one.
      isBeside == BlockIsIndent(begun, parent) /\ (IF outer = Null THEN FALSE ELSE WebIsHtml(begun, outer, {tag}))
      Made(state) ==
        LET lifted == IF isBeside THEN BlockLifted(state, c, WebLink(state, outer, "last")) ELSE state
            last == WebLink(lifted, outer, "last")
            made == DressMade(lifted, c, tag)
        IN IF ~isBeside THEN made ELSE IF WebIsHtml(lifted, last, {tag}) THEN [s |-> lifted, v |-> last] ELSE [s |-> WebInsert(made.s, made.v, outer, Null), v |-> made.v]
      wrapped == BlockWrapped(split, c, run.nodes, Is, Made)
      fixed == IF wrapped.v = Null THEN wrapped.s ELSE InsertFixed(DressFresh(wrapped.s, c.host), c, wrapped.v)
  IN IF list = <<>> THEN s ELSE BlockEnlist(DressFresh(IF run.nodes = <<>> THEN run.s ELSE IF isKept THEN begun ELSE fixed, c.host), c, tag, run.rest)
BlockDelist(s, c, tag, list) ==
  LET count == BlockRun(s, list, LAMBDA one, other : ~WebIsHtml(s, other, {tag}))
      run == SubSeq(list, 1, count)
      isList == WebIsHtml(s, list[1], {tag})
      next == IF isList THEN BlockOutdented(s, c, list[1]) ELSE BlockFixedEach(BlockSplit(s, c, run), c, run)
  IN IF list = <<>> THEN s ELSE BlockDelist(DressFresh(next, c.host), c, tag, SubSeq(list, IF isList THEN 2 ELSE count + 1, Len(list)))
BlockToggled(s, c, tag) ==
  LET isOff == BlockListState(s, c) = tag
      other == IF tag = N("ol") THEN N("ul") ELSE N("ol")
      even == BlockEven(s, c)
      lines == BlockRange(even, c)
      lists == SelectSeq(WebDescendants(even, c.host), LAMBDA node : WebIsHtml(even, node, {other}) /\ DressIsEditable(even, c, node) /\ WebIsContained(even, node, lines[1], lines[2]))
      Is(state, one) == WebIsHtml(state, one, {tag})
      Turn(state, list) ==
        LET kids == WebChildren(state, list)
            IsNear(one) == IF one = Null THEN FALSE ELSE Is(state, one) /\ DressIsEditable(state, c, one)
        IN DressFresh(IF kids # <<>> /\ (IsNear(WebLink(state, list, "prev")) \/ IsNear(WebLink(state, list, "next"))) THEN BlockWrapped(DressFresh(BlockSplit(state, c, kids), c.host), c, kids, Is, LAMBDA into : [s |-> into, v |-> Null]).s ELSE DressRenamed(state, c, list, tag).s, c.host)
      turned == IF isOff THEN even ELSE WebFold(Turn, even, lists)
      nodes == BlockListed(turned, c)
      kept == SelectSeq(nodes, LAMBDA node : ~BlockIsList(turned, node) \/ BlockIsList(turned, O(turned, node).slots.parent))
  IN IF isOff THEN BlockDelist(turned, c, tag, nodes) ELSE BlockEnlist(turned, c, tag, kept)

BlockEachRun(s, c, list, Act(_, _)) == WebFold(LAMBDA state, run : DressFresh(Act(state, run), c.host), s, BlockSiblings(s, list))
\* A list of nodes as the lists of those that are siblings in a row.
BlockSiblings(s, list) ==
  LET count == BlockRun(s, list, LAMBDA one, other : TRUE) IN IF list = <<>> THEN <<>> ELSE <<SubSeq(list, 1, count)>> \o BlockSiblings(s, SubSeq(list, count + 1, Len(list)))
BlockIndentAll(given, c) ==
  LET s == BlockEven(given, c)
      nodes == BlockNodes(s, c, LAMBDA node : DressIsEditable(s, c, node) /\ (InsertFitsIn(s, node, N("div")) \/ InsertFitsIn(s, node, N("ol"))))
      seen == SelectSeq(nodes, LAMBDA node : DressIsVisible(s, node))
      isItem == IF seen = <<>> THEN FALSE ELSE WebIsHtml(s, seen[1], {N("li")}) /\ BlockIsList(s, O(s, seen[1]).slots.parent)
      unseen == DressUnseen(s, seen[1], "prev")
      sibling == WebLink(s, IF unseen = <<>> THEN seen[1] ELSE unseen[Len(unseen)], "prev")
      lifted == IF ~isItem THEN s ELSE IF sibling = Null THEN s ELSE DressFresh(BlockLifted(s, c, sibling), c.host)
  IN BlockEachRun(lifted, c, nodes, LAMBDA state, run : BlockIndented(state, c, run))
BlockOutdentAll(given, c) ==
  LET s == BlockEven(given, c)
      nodes == BlockNodes(s, c, LAMBDA node : DressIsEditable(s, c, node) /\ (WebLink(s, node, "first") = Null \/ BlockIsList(s, node) \/ (WebIsHtml(s, node, {N("li")}) /\ BlockIsList(s, O(s, node).slots.parent))))
  IN BlockOutdentEach(s, c, nodes)
BlockOutdentEach(s, c, list) ==
  LET isAlone == BlockIsList(s, list[1]) \/ ~BlockIsList(s, O(s, list[1]).slots.parent)
      count == IF isAlone THEN 1 ELSE BlockRun(s, list, LAMBDA one, other : ~BlockIsList(s, other))
      run == SubSeq(list, 1, count)
      next == IF isAlone THEN BlockOutdented(s, c, list[1]) ELSE BlockFixedEach(BlockSplit(s, c, run), c, run)
  IN IF list = <<>> THEN s ELSE BlockOutdentEach(DressFresh(next, c.host), c, SubSeq(list, count + 1, Len(list)))

\* formatBlock (§8.3). Lines become one div or p element each, and share any other.
BlockHolds(s, node) == \E one \in Range(WebDescendants(s, node)) : ~DressFits(s, one)
BlockFreed(s, c, node) ==
  LET ups == SelectSeq(DressUps(s, WebParentElement(s, node)), LAMBDA up : DressIsEditable(s, c, up))
      split == BlockSplit(s, c, <<node>>)
  IN IF split # s /\ \E i \in DOMAIN ups : WebIsHtml(s, ups[i], BlockNames) /\ ~BlockHolds(s, ups[i]) THEN BlockFreed(DressFresh(split, c.host), c, node) ELSE s
BlockFormatted(s, c, local) ==
  LET nodes == BlockNodes(s, c, LAMBDA node : DressIsEditable(s, c, node) /\ (WebIsHtml(s, node, BlockPlain \cup {N("dd"), N("dt")}) \/ InsertFitsIn(s, node, N("p"))) /\ ~BlockHolds(s, node))
  IN BlockFormatEach(WebFold(LAMBDA state, node : BlockFreed(state, c, node), s, nodes), c, local, nodes)
BlockFormatEach(s, c, local, list) ==
  LET isLine == WebIsHtml(s, list[1], BlockLines)
      count == IF isLine THEN 1 ELSE BlockRun(s, list, LAMBDA one, other : ~WebIsHtml(s, other, BlockLines) /\ ~WebIsHtml(s, one, {N("br")}))
      kids == WebChildren(s, list[1])
      bare == IF isLine THEN DressFresh(BlockUnwrapped(s, c, list[1]), c.host) ELSE s
      run == IF isLine THEN kids ELSE SubSeq(list, 1, count)
      Takes(state, one) == local \notin {N("div"), N("p")} /\ WebIsHtml(state, one, {local}) /\ O(state, one).slots.attrs = <<>>
      wrapped == BlockWrapped(bare, c, run, Takes, LAMBDA state : DressMade(state, c, local))
      fixed == IF wrapped.v = Null THEN wrapped.s ELSE InsertFixed(DressFresh(wrapped.s, c.host), c, wrapped.v)
  IN IF list = <<>> THEN s ELSE BlockFormatEach(DressFresh(IF run = <<>> THEN bare ELSE fixed, c.host), c, local, SubSeq(list, count + 1, Len(list)))
\* The names of the blocks of the selected lines, in order.
BlockFormats(s, c) ==
  LET nodes == BlockNodes(s, c, LAMBDA node : DressIsEditable(s, c, node) /\ WebLink(s, node, "first") = Null /\ DressIsVisible(s, node))
      Named(node) ==
        LET ups == SelectSeq(DressUps(s, DressElement(s, node)), LAMBDA up : DressIsEditable(s, c, up) /\ WebIsHtml(s, up, BlockNames))
        IN IF ups = <<>> THEN <<>> ELSE IF BlockHolds(s, ups[1]) THEN <<>> ELSE O(s, ups[1]).slots.local
  IN [i \in DOMAIN nodes |-> Named(nodes[i])] \o <<>>

\* Alignment (§7.6).
BlockAlignment(s, node) ==
  LET element == DressElement(s, node)
      align == DressUsed(s, element, N("text-align"))
      isRight == DressUsed(s, element, N("direction")) = N("rtl")
      word == WebLower(align)
  IN CASE word \in {N("start"), N("-webkit-auto")} -> IF isRight THEN N("right") ELSE N("left") [] word = N("end") -> IF isRight THEN N("left") ELSE N("right") [] word = N("-webkit-center") -> N("center")
       [] word = N("-webkit-left") -> N("left") [] word = N("-webkit-right") -> N("right") [] OTHER -> word
BlockJustified(s, c, align) ==
  LET lines == BlockRange(s, c)
      IsAligned(node) == WebHasAttr(s, node, N("align")) \/ WebStyleFind(DressBlock(s, node), N("text-align")) # Absent \/ WebIsHtml(s, node, {N("center")})
      elements == SelectSeq(WebDescendants(s, c.host), LAMBDA node : WebIs(s, node, "Element") /\ DressIsEditable(s, c, node) /\ WebIsContained(s, node, lines[1], lines[2]) /\ IsAligned(node))
      Clear(state, node) ==
        LET bare == IF WebHasAttr(state, node, N("align")) THEN WebDropAttr(state, node, N("align")).s ELSE state
            plain == IF WebHasAttr(bare, node, N("style")) THEN DressStyled(bare, node, N("text-align"), <<>>) ELSE bare
            isBare == O(plain, node).slots.attrs = <<>>
        IN DressFresh(IF isBare /\ WebIsHtml(s, node, {N("div"), N("span"), N("center")}) THEN BlockUnwrapped(DressFresh(plain, c.host), c, node) ELSE IF WebIsHtml(s, node, {N("center")}) THEN DressRenamed(plain, c, node, N("div")).s ELSE plain, c.host)
      cleared == WebFold(Clear, s, elements)
      nodes == BlockNodes(cleared, c, LAMBDA node : DressIsEditable(cleared, c, node) /\ InsertFitsIn(cleared, node, N("div")) /\ BlockAlignment(cleared, node) # align)
      Takes(state, one) ==
        LET attrs == O(state, one).slots.attrs
            block == DressBlock(state, one)
        IN WebIsHtml(state, one, {N("div")}) /\ Len(attrs) = 1 /\ (IF Len(attrs) # 1 THEN FALSE ELSE IF attrs[1].local = N("align") THEN WebLower(attrs[1].value) = align ELSE attrs[1].local = N("style") /\ Len(block) = 1 /\ block[1].name = N("text-align") /\ block[1].value = align)
      Made(state) == LET made == DressMade(state, c, N("div")) IN [s |-> DressStyled(made.s, made.v, N("text-align"), align), v |-> made.v]
  IN BlockEachRun(cleared, c, nodes, LAMBDA state, run : BlockWrapped(state, c, run, Takes, Made).s)
\* The alignments of the selected lines, in order.
BlockAlignments(s, c) ==
  LET nodes == BlockNodes(s, c, LAMBDA node : DressIsEditable(s, c, node) /\ WebLink(s, node, "first") = Null /\ DressIsVisible(s, node))
  IN [i \in DOMAIN nodes |-> BlockAlignment(s, nodes[i])] \o <<>>

\* Runs a command of whole lines, as [s, v].
BlockRuns(given, c, text) ==
  LET s == DressFresh(given, c.host)
      bare == IF Len(text) > 1 /\ text[1] = 60 /\ text[Len(text)] = 62 THEN SubSeq(text, 2, Len(text) - 1) ELSE text
      local == WebLower(bare)
      done == CASE c.name \in DOMAIN BlockLists -> BlockToggled(s, c, BlockLists[c.name]) [] c.name = N("indent") -> BlockIndentAll(s, c) [] c.name = N("outdent") -> BlockOutdentAll(s, c)
                [] c.name = N("formatblock") -> BlockFormatted(s, c, local) [] OTHER -> BlockJustified(s, c, BlockAligned[c.name])
  IN IF c.name = N("formatblock") /\ local \notin BlockNames THEN [s |-> given, v |-> False] ELSE [s |-> EditFire(done, c.host, N("input"), BlockInputs[c.name], Absent).s, v |-> True]
BlockIsOn(s, c) == IF c.name \in DOMAIN BlockLists THEN BlockListState(s, c) = BlockLists[c.name] ELSE c.name \in DOMAIN BlockAligned /\ LET aligns == BlockAlignments(s, c) IN aligns # <<>> /\ Range(aligns) = {BlockAligned[c.name]}
BlockIsMixed(s, c) ==
  LET aligns == Range(BlockAlignments(s, c)) IN
  CASE c.name \in DOMAIN BlockLists -> BlockListState(s, c) \in {N("mixed"), N("mixed ") \o BlockLists[c.name]} [] c.name = N("formatblock") -> Cardinality(Range(BlockFormats(s, c))) > 1
    [] c.name \in DOMAIN BlockAligned -> Cardinality(aligns) > 1 /\ BlockAligned[c.name] \in aligns [] OTHER -> FALSE
BlockValue(s, c) ==
  LET found == IF c.name = N("formatblock") THEN BlockFormats(s, c) ELSE IF c.name \in DOMAIN BlockAligned THEN BlockAlignments(s, c) ELSE <<>> IN IF found = <<>> THEN <<>> ELSE found[1]
