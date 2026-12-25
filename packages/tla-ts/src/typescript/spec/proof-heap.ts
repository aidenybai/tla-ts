/** The JS.tla operators that the heap lemmas are about, which a proof slice keeps. */
export const HEAP_DEFINITIONS = [
  "HeapGet",
  "HeapSet",
  "HeapAppend",
  "HeapTruncate",
  "HeapPageSize",
];

export const HEAP_SEQUENCE_PREDICATE = String.raw`JsSeq(s, n) == n \in Nat /\ s = [i \in 1..n |-> s[i]]`;

export const HEAP_SEQUENCE_MODULE = String.raw`---- MODULE JsHeapSeq ----
EXTENDS Integers, Sequences, SequenceTheorems, TLAPS
${HEAP_SEQUENCE_PREDICATE}
LEMMA JsIsSeq == \A s, n : JsSeq(s, n) => s \in Seq({s[i] : i \in 1..n}) /\ Len(s) = n
  <1> SUFFICES ASSUME NEW s, NEW n, JsSeq(s, n) PROVE s \in Seq({s[i] : i \in 1..n}) /\ Len(s) = n
    OBVIOUS
  <1> DEFINE e(i) == s[i]
  <1>1. [i \in 1..n |-> e(i)] \in Seq({s[i] : i \in 1..n})
    <2>1. \A i \in 1..n : e(i) \in {s[k] : k \in 1..n} OBVIOUS
    <2> QED BY <2>1, IsASeq DEF JsSeq
  <1>2. s \in Seq({s[i] : i \in 1..n}) BY <1>1 DEF JsSeq
  <1> QED BY <1>2, LenProperties DEF JsSeq

LEMMA JsAppend == \A s, e, n : JsSeq(s, n) =>
                    /\ JsSeq(Append(s, e), n + 1)
                    /\ \A i \in 1..n : Append(s, e)[i] = s[i]
                    /\ Append(s, e)[n + 1] = e
  <1> SUFFICES ASSUME NEW s, NEW e, NEW n, JsSeq(s, n)
               PROVE /\ JsSeq(Append(s, e), n + 1)
                     /\ \A i \in 1..n : Append(s, e)[i] = s[i]
                     /\ Append(s, e)[n + 1] = e
    OBVIOUS
  <1> DEFINE S == {s[i] : i \in 1..n} \cup {e}
  <1>1. s \in Seq(S) /\ Len(s) = n
    <2>1. s \in Seq({s[i] : i \in 1..n}) /\ Len(s) = n BY JsIsSeq
    <2> QED BY <2>1, SeqMonotonic
  <1>2. Append(s, e) \in Seq(S) /\ Len(Append(s, e)) = n + 1
        /\ \A i \in 1..n : Append(s, e)[i] = s[i]
        /\ Append(s, e)[n + 1] = e
    BY <1>1, AppendProperties
  <1>3. Append(s, e) = [i \in 1..(n + 1) |-> Append(s, e)[i]]
    BY <1>2, LenProperties
  <1> QED BY <1>2, <1>3 DEF JsSeq

LEMMA JsSubSeq == \A s, m, n : m \in Int /\ n \in Int /\ m <= n + 1 =>
                    /\ JsSeq(SubSeq(s, m, n), 1 + n - m)
                    /\ \A i \in 1..(1 + n - m) : SubSeq(s, m, n)[i] = s[i + m - 1]
  <1> SUFFICES ASSUME NEW s, NEW m \in Int, NEW n \in Int, m <= n + 1
               PROVE /\ JsSeq(SubSeq(s, m, n), 1 + n - m)
                     /\ \A i \in 1..(1 + n - m) : SubSeq(s, m, n)[i] = s[i + m - 1]
    OBVIOUS
  <1> DEFINE S == {s[i] : i \in m..n}
  <1>1. \A i \in m..n : s[i] \in S OBVIOUS
  <1>0. /\ SubSeq(s,m,n) \in Seq(S)
        /\ Len(SubSeq(s,m,n)) = IF m<=n THEN n-m+1 ELSE 0
        /\ \A i \in 1 .. n-m+1 : SubSeq(s,m,n)[i] = s[m+i-1]
    BY <1>1, SubSeqProperties
  <1>4. Len(SubSeq(s, m, n)) = 1 + n - m
    BY <1>0
  <1>5. SubSeq(s, m, n) = [i \in 1..(1 + n - m) |-> SubSeq(s, m, n)[i]]
    BY <1>0, <1>4, LenProperties
  <1>6. \A i \in 1..(1 + n - m) : SubSeq(s, m, n)[i] = s[i + m - 1]
    BY <1>0
  <1> QED BY <1>4, <1>5, <1>6 DEF JsSeq

====
`;

export const HEAP_PREDICATES = String.raw`JsPages(n) == (n + 255) \div 256
JsPageLen(n, p) == IF p * 256 <= n THEN 256 ELSE n - (p - 1) * 256
JsHeap(h) ==
  /\ h = [size |-> h.size, pages |-> h.pages]
  /\ h.size \in Nat
  /\ JsSeq(h.pages, JsPages(h.size))
  /\ \A p \in 1..JsPages(h.size) : JsSeq(h.pages[p], JsPageLen(h.size, p))
JsPageOf(i) == (i - 1) \div 256 + 1
JsSlotOf(i) == ((i - 1) % 256) + 1
JsRejected(object) == object.class = "promise" /\ object.slots.state = "rejected" /\ ~object.slots.isHandled`;

export const HEAP_LEMMAS = String.raw`LEMMA JsSlots == \A n \in Nat, j \in Int : j \in 1..n =>
                   /\ JsPageOf(j) \in 1..JsPages(n)
                   /\ JsSlotOf(j) \in 1..JsPageLen(n, JsPageOf(j))
  BY JsSMT DEF JsPageOf, JsSlotOf, JsPages, JsPageLen

LEMMA JsSameSlot == \A i, j \in Nat \ {0} : i = j <=> (JsPageOf(i) = JsPageOf(j) /\ JsSlotOf(i) = JsSlotOf(j))
  <1> TAKE i, j \in Nat \ {0}
  <1>1. i - 1 = 256 * ((i - 1) \div 256) + ((i - 1) % 256) BY JsSMT
  <1>2. j - 1 = 256 * ((j - 1) \div 256) + ((j - 1) % 256) BY JsSMT
  <1> QED BY JsSMT, <1>1, <1>2 DEF JsPageOf, JsSlotOf

LEMMA JsHeapGet == \A h, j : HeapGet(h, j) = h.pages[JsPageOf(j)][JsSlotOf(j)]
  BY DEF HeapGet, HeapPageSize, JsPageOf, JsSlotOf

LEMMA JsHeapSet == \A h, i, j, x : JsHeap(h) /\ i \in 1..h.size /\ j \in 1..h.size =>
                     /\ JsHeap(HeapSet(h, i, x))
                     /\ HeapSet(h, i, x).size = h.size
                     /\ HeapGet(HeapSet(h, i, x), j) = IF i = j THEN x ELSE HeapGet(h, j)
  <1> SUFFICES ASSUME NEW h, NEW i, NEW j, NEW x, JsHeap(h), i \in 1..h.size, j \in 1..h.size
               PROVE /\ JsHeap(HeapSet(h, i, x))
                     /\ HeapSet(h, i, x).size = h.size
                     /\ HeapGet(HeapSet(h, i, x), j) = IF i = j THEN x ELSE HeapGet(h, j)
    OBVIOUS
  <1>1. JsPageOf(i) \in 1..JsPages(h.size) /\ JsSlotOf(i) \in 1..JsPageLen(h.size, JsPageOf(i))
    BY JsSlots DEF JsHeap
  <1>2. JsPageOf(j) \in 1..JsPages(h.size) /\ JsSlotOf(j) \in 1..JsPageLen(h.size, JsPageOf(j))
    BY JsSlots DEF JsHeap
  <1>3. i = j <=> (JsPageOf(i) = JsPageOf(j) /\ JsSlotOf(i) = JsSlotOf(j))
    BY JsSameSlot
  <1>4. HeapSet(h, i, x) = [h EXCEPT !.pages[JsPageOf(i)][JsSlotOf(i)] = x]
    BY DEF HeapSet, HeapPageSize, JsPageOf, JsSlotOf
  <1>5. HeapSet(h, i, x).size = h.size
        /\ HeapSet(h, i, x).pages[JsPageOf(j)][JsSlotOf(j)] = IF i = j THEN x ELSE h.pages[JsPageOf(j)][JsSlotOf(j)]
    BY JsSMT, <1>1, <1>2, <1>3, <1>4 DEF JsHeap, JsSeq
  <1>6. JsHeap(HeapSet(h, i, x))
    BY JsSMT, <1>1, <1>4 DEF JsHeap, JsSeq
  <1> QED BY <1>5, <1>6, JsHeapGet

LEMMA A0 == \A n \in Nat : n = 256 * (n \div 256) + (n % 256) /\ n % 256 \in 0..255
  BY JsSMT
LEMMA D0 == \A m, q \in Int, t \in 0..255 : m = 256 * q + t => m \div 256 = q
  BY JsSMT
LEMMA A1 == \A n \in Nat : n % 256 = 0 => JsPages(n) = n \div 256
  <1> SUFFICES ASSUME NEW n \in Nat, n % 256 = 0 PROVE JsPages(n) = n \div 256 OBVIOUS
  <1>1. n = 256 * (n \div 256) BY A0
  <1> QED BY <1>1, JsSMT DEF JsPages
LEMMA A2 == \A n \in Nat : n % 256 = 0 => JsPageOf(n + 1) = n \div 256 + 1 /\ JsSlotOf(n + 1) = 1 /\ JsPages(n + 1) = n \div 256 + 1
  <1> SUFFICES ASSUME NEW n \in Nat, n % 256 = 0 PROVE JsPageOf(n + 1) = n \div 256 + 1 /\ JsSlotOf(n + 1) = 1 /\ JsPages(n + 1) = n \div 256 + 1 OBVIOUS
  <1> DEFINE k == n \div 256
  <1>1. n = 256 * k /\ k \in Nat BY A0
  <1>2. JsPageOf(n + 1) = k + 1 BY <1>1, JsSMT DEF JsPageOf
  <1>3. JsSlotOf(n + 1) = 1 BY <1>1, JsSMT DEF JsSlotOf
  <1>4. JsPages(n + 1) = k + 1 BY <1>1, JsSMT DEF JsPages
  <1> QED BY <1>2, <1>3, <1>4
LEMMA A3 == \A n \in Nat : n % 256 # 0 => JsPages(n) = n \div 256 + 1 /\ JsPageOf(n + 1) = n \div 256 + 1 /\ JsSlotOf(n + 1) = (n % 256) + 1 /\ JsPages(n + 1) = JsPages(n)
  <1> SUFFICES ASSUME NEW n \in Nat, n % 256 # 0 PROVE JsPages(n) = n \div 256 + 1 /\ JsPageOf(n + 1) = n \div 256 + 1 /\ JsSlotOf(n + 1) = (n % 256) + 1 /\ JsPages(n + 1) = JsPages(n) OBVIOUS
  <1> DEFINE k == n \div 256
             r == n % 256
  <1>1. n = 256 * k + r /\ r \in 1..255 /\ k \in Nat BY A0
  <1>2. JsPages(n) = k + 1
    <2>1. n + 255 = 256 * (k + 1) + (r - 1) /\ r - 1 \in 0..255 BY <1>1, JsSMT
    <2> QED BY <2>1, D0 DEF JsPages
  <1>3. JsPageOf(n + 1) = k + 1 BY <1>1, JsSMT DEF JsPageOf
  <1>4. JsSlotOf(n + 1) = r + 1 BY <1>1, JsSMT DEF JsSlotOf
  <1>5. JsPages(n + 1) = k + 1 BY <1>1, JsSMT DEF JsPages
  <1> QED BY <1>2, <1>3, <1>4, <1>5
LEMMA A4 == \A n \in Nat : n % 256 # 0 => JsPageLen(n, JsPages(n)) = n % 256 /\ JsPageLen(n + 1, JsPages(n)) = (n % 256) + 1 /\ \A p \in 1..(JsPages(n) - 1) : JsPageLen(n + 1, p) = 256 /\ JsPageLen(n, p) = 256
  <1> SUFFICES ASSUME NEW n \in Nat, n % 256 # 0 PROVE JsPageLen(n, JsPages(n)) = n % 256 /\ JsPageLen(n + 1, JsPages(n)) = (n % 256) + 1 /\ \A p \in 1..(JsPages(n) - 1) : JsPageLen(n + 1, p) = 256 /\ JsPageLen(n, p) = 256 OBVIOUS
  <1>1. n = 256 * (n \div 256) + (n % 256) /\ n % 256 \in 1..255 BY A0
  <1>2. JsPages(n) = n \div 256 + 1 BY A3
  <1> QED BY <1>1, <1>2, JsSMT DEF JsPageLen
LEMMA A5 == \A n \in Nat : n % 256 = 0 => JsPageLen(n + 1, n \div 256 + 1) = 1 /\ \A p \in 1..(n \div 256) : JsPageLen(n + 1, p) = 256 /\ JsPageLen(n, p) = 256
  <1> SUFFICES ASSUME NEW n \in Nat, n % 256 = 0 PROVE JsPageLen(n + 1, n \div 256 + 1) = 1 /\ \A p \in 1..(n \div 256) : JsPageLen(n + 1, p) = 256 /\ JsPageLen(n, p) = 256 OBVIOUS
  <1>1. n = 256 * (n \div 256) BY A0
  <1> QED BY <1>1, JsSMT DEF JsPageLen

LEMMA JsHeapSetShape == \A h, i, x : JsHeap(h) /\ i \in 1..h.size => JsHeap(HeapSet(h, i, x)) /\ HeapSet(h, i, x).size = h.size
  <1> SUFFICES ASSUME NEW h, NEW i, NEW x, JsHeap(h), i \in 1..h.size
               PROVE JsHeap(HeapSet(h, i, x)) /\ HeapSet(h, i, x).size = h.size
    OBVIOUS
  <1>1. HeapGet(HeapSet(h, i, x), i) = x
    BY JsHeapSet
  <1> QED BY <1>1, JsHeapSet

LEMMA JsHeapAppend == \A h, x : JsHeap(h) =>
                        /\ JsHeap(HeapAppend(h, x))
                        /\ HeapAppend(h, x).size = h.size + 1
                        /\ \A j \in 1..(h.size + 1) : HeapGet(HeapAppend(h, x), j) = IF j = h.size + 1 THEN x ELSE HeapGet(h, j)
  <1> SUFFICES ASSUME NEW h, NEW x, JsHeap(h)
               PROVE /\ JsHeap(HeapAppend(h, x))
                     /\ HeapAppend(h, x).size = h.size + 1
                     /\ \A j \in 1..(h.size + 1) : HeapGet(HeapAppend(h, x), j) = IF j = h.size + 1 THEN x ELSE HeapGet(h, j)
    OBVIOUS
  <1> DEFINE n == h.size
             P == JsPages(n)
             g == HeapAppend(h, x)
  <1>0. n \in Nat /\ JsSeq(h.pages, P) /\ Len(h.pages) = P /\ \A p \in 1..P : JsSeq(h.pages[p], JsPageLen(n, p))
    BY JsIsSeq DEF JsHeap
  <1>1. g.size = n + 1 /\ g = [size |-> g.size, pages |-> g.pages] BY DEF HeapAppend
  <1>2. CASE n % 256 = 0
    <2>0. P = n \div 256 /\ JsPages(n + 1) = P + 1 /\ JsPageOf(n + 1) = P + 1 /\ JsSlotOf(n + 1) = 1
          /\ JsPageLen(n + 1, P + 1) = 1 /\ \A p \in 1..P : JsPageLen(n + 1, p) = JsPageLen(n, p)
      BY <1>0, <1>2, A1, A2, A5
    <2>1. g.pages = Append(h.pages, <<x>>) BY <1>2 DEF HeapAppend, HeapPageSize
    <2>2. JsSeq(g.pages, P + 1) /\ (\A p \in 1..P : g.pages[p] = h.pages[p]) /\ g.pages[P + 1] = <<x>>
      BY <1>0, <2>1, JsAppend
    <2>3. JsSeq(<<x>>, 1) BY DEF JsSeq
    <2>4. \A p \in 1..(P + 1) : JsSeq(g.pages[p], JsPageLen(n + 1, p))
      BY <1>0, <2>0, <2>2, <2>3
    <2>5. JsHeap(g) BY <1>0, <1>1, <2>0, <2>2, <2>4 DEF JsHeap
    <2>6. \A j \in 1..(n + 1) : HeapGet(g, j) = IF j = n + 1 THEN x ELSE HeapGet(h, j)
      <3> SUFFICES ASSUME NEW j \in 1..(n + 1) PROVE HeapGet(g, j) = IF j = n + 1 THEN x ELSE HeapGet(h, j)
        OBVIOUS
      <3>1. CASE j = n + 1 BY <3>1, <2>0, <2>2, JsHeapGet
      <3>2. CASE j # n + 1
        <4>1. JsPageOf(j) \in 1..P BY <1>0, <3>2, JsSlots
        <4> QED BY <4>1, <2>2, <3>2, JsHeapGet
      <3> QED BY <3>1, <3>2
    <2> QED BY <1>1, <2>5, <2>6
  <1>3. CASE n % 256 # 0
    <2>0. P = n \div 256 + 1 /\ JsPages(n + 1) = P /\ JsPageOf(n + 1) = P /\ JsSlotOf(n + 1) = (n % 256) + 1
          /\ JsPageLen(n, P) = n % 256 /\ JsPageLen(n + 1, P) = (n % 256) + 1
          /\ \A p \in 1..(P - 1) : JsPageLen(n + 1, p) = JsPageLen(n, p)
      BY <1>0, <1>3, A3, A4
    <2>1. g.pages = [h.pages EXCEPT ![P] = Append(h.pages[P], x)] BY <1>0, <1>3 DEF HeapAppend, HeapPageSize
    <2>2. JsSeq(h.pages[P], n % 256) BY <1>0, <2>0
    <2>3. /\ JsSeq(Append(h.pages[P], x), (n % 256) + 1)
          /\ \A k \in 1..(n % 256) : Append(h.pages[P], x)[k] = h.pages[P][k]
          /\ Append(h.pages[P], x)[(n % 256) + 1] = x
      BY <2>2, JsAppend, Isa
    <2>4. JsSeq(g.pages, P) /\ g.pages[P] = Append(h.pages[P], x) /\ \A p \in 1..(P - 1) : g.pages[p] = h.pages[p]
      BY <1>0, <2>0, <2>1 DEF JsSeq
    <2>5. \A p \in 1..P : JsSeq(g.pages[p], JsPageLen(n + 1, p))
      BY <1>0, <2>0, <2>3, <2>4
    <2>6. JsHeap(g) BY <1>0, <1>1, <2>0, <2>4, <2>5 DEF JsHeap
    <2>7. \A j \in 1..(n + 1) : HeapGet(g, j) = IF j = n + 1 THEN x ELSE HeapGet(h, j)
      <3> SUFFICES ASSUME NEW j \in 1..(n + 1) PROVE HeapGet(g, j) = IF j = n + 1 THEN x ELSE HeapGet(h, j)
        OBVIOUS
      <3>0. HeapGet(g, j) = g.pages[JsPageOf(j)][JsSlotOf(j)] /\ HeapGet(h, j) = h.pages[JsPageOf(j)][JsSlotOf(j)]
        BY JsHeapGet
      <3>1. CASE j = n + 1
        <4>1. JsPageOf(j) = P /\ JsSlotOf(j) = (n % 256) + 1 BY <3>1, <2>0
        <4>2. g.pages[P][(n % 256) + 1] = x
          <5>1. Append(h.pages[P], x)[(n % 256) + 1] = x BY <2>3
          <5>2. g.pages[P] = Append(h.pages[P], x) BY <2>4
          <5> QED BY <5>1, <5>2
        <4> QED BY <3>0, <3>1, <4>1, <4>2
      <3>2. CASE j # n + 1
        <4>1. JsPageOf(j) \in 1..P /\ JsSlotOf(j) \in 1..JsPageLen(n, JsPageOf(j)) BY <1>0, <3>2, JsSlots
        <4>2. CASE JsPageOf(j) = P
          <5>1. JsSlotOf(j) \in 1..(n % 256) BY <4>1, <4>2, <2>0
          <5>2. g.pages[P][JsSlotOf(j)] = h.pages[P][JsSlotOf(j)] BY <5>1, <2>3, <2>4
          <5> QED BY <3>0, <3>2, <4>2, <5>2
        <4>3. CASE JsPageOf(j) # P
          <5>1. JsPageOf(j) \in 1..(P - 1) BY <1>0, <2>0, <4>1, <4>3
          <5>2. g.pages[JsPageOf(j)] = h.pages[JsPageOf(j)] BY <5>1, <2>4
          <5> QED BY <3>0, <3>2, <5>2
        <4> QED BY <4>2, <4>3
      <3> QED BY <3>1, <3>2
    <2> QED BY <1>1, <2>6, <2>7
  <1> QED BY <1>2, <1>3

LEMMA T1 == \A n, N \in Nat : n <= N => JsPages(n) <= JsPages(N) /\ JsPages(n) \in Nat
  BY JsSMT DEF JsPages
LEMMA T2 == \A n, N \in Nat : n <= N /\ n % 256 = 0 => \A p \in 1..JsPages(n) : JsPageLen(n, p) = 256 /\ JsPageLen(N, p) = 256
  <1> SUFFICES ASSUME NEW n \in Nat, NEW N \in Nat, n <= N, n % 256 = 0, NEW p \in 1..JsPages(n)
               PROVE JsPageLen(n, p) = 256 /\ JsPageLen(N, p) = 256 OBVIOUS
  <1>1. n = 256 * (n \div 256) /\ JsPages(n) = n \div 256 BY A0, A1
  <1> QED BY <1>1, JsSMT DEF JsPageLen
LEMMA T3 == \A n, N \in Nat : n <= N /\ n % 256 # 0 =>
              /\ JsPageLen(n, JsPages(n)) = n % 256
              /\ JsPageLen(N, JsPages(n)) >= n % 256
              /\ \A p \in 1..(JsPages(n) - 1) : JsPageLen(n, p) = 256 /\ JsPageLen(N, p) = 256
  <1> SUFFICES ASSUME NEW n \in Nat, NEW N \in Nat, n <= N, n % 256 # 0
               PROVE /\ JsPageLen(n, JsPages(n)) = n % 256
                     /\ JsPageLen(N, JsPages(n)) >= n % 256
                     /\ \A p \in 1..(JsPages(n) - 1) : JsPageLen(n, p) = 256 /\ JsPageLen(N, p) = 256 OBVIOUS
  <1> DEFINE k == n \div 256
             r == n % 256
  <1>1. n = 256 * k + r /\ r \in 1..255 /\ k \in Nat /\ JsPages(n) = k + 1 BY A0, A3
  <1>2. JsPageLen(n, k + 1) = r BY <1>1, JsSMT DEF JsPageLen
  <1>3. JsPageLen(N, k + 1) >= r BY <1>1, JsSMT DEF JsPageLen
  <1>4. \A p \in 1..k : JsPageLen(n, p) = 256 /\ JsPageLen(N, p) = 256 BY <1>1, JsSMT DEF JsPageLen
  <1> QED BY <1>1, <1>2, <1>3, <1>4

LEMMA JsHeapTruncate == \A h, n : JsHeap(h) /\ n \in 0..h.size =>
                          /\ JsHeap(HeapTruncate(h, n))
                          /\ HeapTruncate(h, n).size = n
                          /\ \A j \in 1..n : HeapGet(HeapTruncate(h, n), j) = HeapGet(h, j)
  <1> SUFFICES ASSUME NEW h, NEW n, JsHeap(h), n \in 0..h.size
               PROVE /\ JsHeap(HeapTruncate(h, n))
                     /\ HeapTruncate(h, n).size = n
                     /\ \A j \in 1..n : HeapGet(HeapTruncate(h, n), j) = HeapGet(h, j)
    OBVIOUS
  <1> DEFINE N == h.size
             c == JsPages(n)
             pages == SubSeq(h.pages, 1, c)
             t == HeapTruncate(h, n)
  <1>0. N \in Nat /\ n \in Nat /\ JsSeq(h.pages, JsPages(N)) /\ \A p \in 1..JsPages(N) : JsSeq(h.pages[p], JsPageLen(N, p))
    BY DEF JsHeap
  <1>8. JsPages(N) \in Nat BY <1>0, JsSMT DEF JsPages
  <1>1. c \in Nat /\ c <= JsPages(N) /\ JsPages(N) \in Nat BY <1>0, <1>8, T1
  <1>2. /\ JsSeq(pages, c)
        /\ \A p \in 1..c : pages[p] = h.pages[p]
    <2>1. /\ JsSeq(SubSeq(h.pages, 1, c), 1 + c - 1)
          /\ \A i \in 1..(1 + c - 1) : SubSeq(h.pages, 1, c)[i] = h.pages[i + 1 - 1]
      BY <1>1, JsSubSeq
    <2> QED BY <2>1, <1>1
  <1>3. t.size = n /\ t = [size |-> t.size, pages |-> t.pages] BY DEF HeapTruncate
  <1>4. t.pages = IF n % 256 = 0 THEN pages ELSE [pages EXCEPT ![c] = SubSeq(pages[c], 1, n % 256)]
    BY DEF HeapTruncate, HeapPageSize, JsPages
  <1>5. \A j \in 1..n : JsPageOf(j) \in 1..c /\ JsSlotOf(j) \in 1..JsPageLen(n, JsPageOf(j))
    BY <1>0, JsSlots
  <1>6. CASE n % 256 = 0
    <2>1. t.pages = pages BY <1>4, <1>6
    <2>2. \A p \in 1..c : JsPageLen(n, p) = 256 /\ JsPageLen(N, p) = 256 BY <1>0, <1>6, T2
    <2>3. \A p \in 1..c : JsSeq(t.pages[p], JsPageLen(n, p))
      <3> SUFFICES ASSUME NEW p \in 1..c PROVE JsSeq(t.pages[p], JsPageLen(n, p)) OBVIOUS
      <3>1. p \in 1..JsPages(N) BY <1>1
      <3>2. JsSeq(h.pages[p], JsPageLen(N, p)) BY <1>0, <3>1
      <3>3. t.pages[p] = h.pages[p] BY <1>2, <2>1
      <3>4. JsPageLen(n, p) = JsPageLen(N, p) BY <2>2
      <3> QED BY <3>2, <3>3, <3>4
    <2>4. JsHeap(t) BY <1>0, <1>2, <1>3, <2>1, <2>3 DEF JsHeap
    <2>5. \A j \in 1..n : HeapGet(t, j) = HeapGet(h, j)
      <3> SUFFICES ASSUME NEW j \in 1..n PROVE HeapGet(t, j) = HeapGet(h, j) OBVIOUS
      <3>1. HeapGet(t, j) = t.pages[JsPageOf(j)][JsSlotOf(j)] /\ HeapGet(h, j) = h.pages[JsPageOf(j)][JsSlotOf(j)]
        BY JsHeapGet
      <3>2. t.pages[JsPageOf(j)] = h.pages[JsPageOf(j)] BY <1>2, <1>5, <2>1
      <3> QED BY <3>1, <3>2
    <2> QED BY <1>3, <2>4, <2>5
  <1>7. CASE n % 256 # 0
    <2>0. /\ JsPageLen(n, c) = n % 256
          /\ JsPageLen(N, c) >= n % 256
          /\ \A p \in 1..(c - 1) : JsPageLen(n, p) = 256 /\ JsPageLen(N, p) = 256
          /\ c \in Nat \ {0}
      BY <1>0, <1>7, T3, A3
    <2>1. t.pages = [pages EXCEPT ![c] = SubSeq(pages[c], 1, n % 256)] BY <1>4, <1>7
    <2>2. pages[c] = h.pages[c] /\ JsSeq(h.pages[c], JsPageLen(N, c)) BY <1>0, <1>1, <1>2, <2>0
    <2>3. /\ JsSeq(SubSeq(pages[c], 1, n % 256), n % 256)
          /\ \A k \in 1..(n % 256) : SubSeq(pages[c], 1, n % 256)[k] = h.pages[c][k]
      <3>1. n % 256 \in Nat BY <1>0
      <3>2. /\ JsSeq(SubSeq(pages[c], 1, n % 256), 1 + (n % 256) - 1)
            /\ \A i \in 1..(1 + (n % 256) - 1) : SubSeq(pages[c], 1, n % 256)[i] = pages[c][i + 1 - 1]
        BY <3>1, JsSubSeq
      <3> QED BY <3>2, <2>2
    <2>4. /\ JsSeq(t.pages, c)
          /\ t.pages[c] = SubSeq(pages[c], 1, n % 256)
          /\ \A p \in 1..(c - 1) : t.pages[p] = h.pages[p]
      BY <1>2, <2>0, <2>1 DEF JsSeq
    <2>5. \A p \in 1..c : JsSeq(t.pages[p], JsPageLen(n, p))
      <3> SUFFICES ASSUME NEW p \in 1..c PROVE JsSeq(t.pages[p], JsPageLen(n, p)) OBVIOUS
      <3>1. CASE p = c BY <3>1, <2>0, <2>3, <2>4
      <3>2. CASE p # c
        <4>1. p \in 1..(c - 1) /\ p \in 1..JsPages(N) BY <3>2, <1>1, <2>0
        <4>2. JsSeq(h.pages[p], JsPageLen(N, p)) BY <1>0, <4>1
        <4>3. t.pages[p] = h.pages[p] /\ JsPageLen(n, p) = JsPageLen(N, p) BY <4>1, <2>0, <2>4
        <4> QED BY <4>2, <4>3
      <3> QED BY <3>1, <3>2
    <2>6. JsHeap(t) BY <1>0, <1>3, <2>4, <2>5 DEF JsHeap
    <2>7. \A j \in 1..n : HeapGet(t, j) = HeapGet(h, j)
      <3> SUFFICES ASSUME NEW j \in 1..n PROVE HeapGet(t, j) = HeapGet(h, j) OBVIOUS
      <3>1. HeapGet(t, j) = t.pages[JsPageOf(j)][JsSlotOf(j)] /\ HeapGet(h, j) = h.pages[JsPageOf(j)][JsSlotOf(j)]
        BY JsHeapGet
      <3>2. CASE JsPageOf(j) = c
        <4>1. JsSlotOf(j) \in 1..(n % 256) BY <1>5, <2>0, <3>2
        <4> QED BY <3>1, <3>2, <4>1, <2>3, <2>4
      <3>3. CASE JsPageOf(j) # c
        <4>1. JsPageOf(j) \in 1..(c - 1) BY <1>5, <2>0, <3>3
        <4> QED BY <3>1, <4>1, <2>4
      <3> QED BY <3>2, <3>3
    <2> QED BY <1>3, <2>6, <2>7
  <1> QED BY <1>6, <1>7`;

/** A step that keeps every object of the realm leaves ChangedRealmObjects empty, whatever the pages it copied. */
export const EMPTY_FUNCTION_LEMMAS = String.raw`LEMMA JsEmptyBody == \A f : [i \in {} |-> f[i]] = <<>>
  BY Isa
LEMMA JsEmptyFunction == \A f : f = [i \in DOMAIN f |-> f[i]] /\ DOMAIN f = {} => f = <<>>
  BY JsSMT, JsEmptyBody
LEMMA JsEmptySubSeq == \A s, m, n : m \in Int /\ n \in Int /\ m = n + 1 => SubSeq(s, m, n) = <<>>
  <1> SUFFICES ASSUME NEW s, NEW m \in Int, NEW n \in Int, m = n + 1 PROVE SubSeq(s, m, n) = <<>> OBVIOUS
  <1>1. JsSeq(<<>>, 0) BY JsSMT DEF JsSeq
  <1>2. JsSeq(SubSeq(s, m, n), 0) BY JsSMT, JsSubSeq
  <1> QED BY JsSMT, <1>1, <1>2 DEF JsSeq
LEMMA JsEmptyTail == \A s : SubSeq(s, 2, 1) = <<>>
  <1>1. 2 \in Int /\ 1 \in Int /\ 2 = 1 + 1 BY JsSMT
  <1> QED BY Zenon, JsEmptySubSeq, <1>1`;

export const SAME_HEAP_LEMMA = String.raw`LEMMA JsHeapSlot == \A n \in Nat : \A p \in 1..JsPages(n) : \A q \in 1..JsPageLen(n, p) :
    (p - 1) * 256 + q \in 1..n /\ JsPageOf((p - 1) * 256 + q) = p /\ JsSlotOf((p - 1) * 256 + q) = q
  <1> SUFFICES ASSUME NEW n \in Nat, NEW p \in 1..JsPages(n), NEW q \in 1..JsPageLen(n, p)
               PROVE (p - 1) * 256 + q \in 1..n /\ JsPageOf((p - 1) * 256 + q) = p /\ JsSlotOf((p - 1) * 256 + q) = q
    OBVIOUS
  <1> DEFINE i == (p - 1) * 256 + q
  <1>1. q \in 1..256 /\ i \in 1..n BY DEF JsPages, JsPageLen
  <1>2. i - 1 = 256 * (p - 1) + (q - 1) /\ q - 1 \in 0..255 BY <1>1
  <1>3. JsPageOf(i) = p /\ JsSlotOf(i) = q
    <2> HIDE DEF i
    <2>1. i - 1 \in Nat /\ p - 1 \in Int BY <1>1, <1>2
    <2>2. (i - 1) \div 256 = p - 1 BY <1>2, <2>1, D0
    <2>3. i - 1 = 256 * ((i - 1) \div 256) + ((i - 1) % 256) /\ (i - 1) % 256 \in 0..255 BY <2>1, A0
    <2>4. (i - 1) % 256 = q - 1 BY <1>1, <1>2, <2>2, <2>3
    <2> QED BY <1>1, <2>2, <2>4 DEF JsPageOf, JsSlotOf
  <1> QED BY <1>1, <1>3
LEMMA JsHeapSame == \A g, h :
    JsHeap(g) /\ JsHeap(h) /\ g.size = h.size /\ (\A i \in 1..h.size : HeapGet(g, i) = HeapGet(h, i)) => g = h
  <1> SUFFICES ASSUME NEW g, NEW h, JsHeap(g), JsHeap(h), g.size = h.size,
                      \A i \in 1..h.size : HeapGet(g, i) = HeapGet(h, i)
               PROVE g = h
    OBVIOUS
  <1>1. h.size \in Nat BY DEF JsHeap
  <1>2. ASSUME NEW p \in 1..JsPages(h.size), NEW q \in 1..JsPageLen(h.size, p)
        PROVE g.pages[p][q] = h.pages[p][q]
    BY <1>1, JsHeapSlot, JsHeapGet
  <1>3. \A p \in 1..JsPages(h.size) : g.pages[p] = h.pages[p]
    BY <1>2 DEF JsHeap, JsSeq
  <1>4. g.pages = h.pages BY <1>3 DEF JsHeap, JsSeq
  <1> QED BY <1>4 DEF JsHeap
LEMMA JsHeapKept == \A g, h :
    JsHeap(g) /\ JsHeap(h) /\ h.size <= g.size /\ (\A i \in 1..h.size : HeapGet(g, i) = HeapGet(h, i)) =>
    \A p \in DOMAIN h.pages : IF Len(g.pages[p]) = Len(h.pages[p])
                              THEN g.pages[p] = h.pages[p]
                              ELSE SubSeq(g.pages[p], 1, Len(h.pages[p])) = h.pages[p]
  <1> SUFFICES ASSUME NEW g, NEW h, JsHeap(g), JsHeap(h), h.size <= g.size,
                      \A i \in 1..h.size : HeapGet(g, i) = HeapGet(h, i),
                      NEW p \in DOMAIN h.pages
               PROVE IF Len(g.pages[p]) = Len(h.pages[p])
                     THEN g.pages[p] = h.pages[p]
                     ELSE SubSeq(g.pages[p], 1, Len(h.pages[p])) = h.pages[p]
    OBVIOUS
  <1> DEFINE m == JsPageLen(h.size, p)
             n == JsPageLen(g.size, p)
  <1>1. h.size \in Nat /\ g.size \in Nat BY DEF JsHeap
  <1>2. p \in 1..JsPages(h.size) BY <1>1 DEF JsHeap, JsSeq
  <1>3. p \in 1..JsPages(g.size) /\ m \in Nat /\ n \in Nat /\ m <= n BY <1>1, <1>2 DEF JsPages, JsPageLen
  <1>4. JsSeq(h.pages[p], m) /\ JsSeq(g.pages[p], n) BY <1>2, <1>3 DEF JsHeap
  <1>5. Len(h.pages[p]) = m /\ Len(g.pages[p]) = n BY <1>4, JsIsSeq
  <1>6. \A q \in 1..m : g.pages[p][q] = h.pages[p][q]
    BY <1>1, <1>2, JsHeapSlot, JsHeapGet
  <1> HIDE DEF m, n
  <1>7. CASE m = n BY <1>4, <1>5, <1>6, <1>7 DEF JsSeq
  <1>8. CASE m # n
    <2>1. 1 \in Int /\ m \in Int /\ 1 <= m + 1 /\ 1 + m - 1 = m BY <1>3
    <2>2. JsSeq(SubSeq(g.pages[p], 1, m), m) /\ \A q \in 1..m : SubSeq(g.pages[p], 1, m)[q] = g.pages[p][q]
      <3>1. /\ JsSeq(SubSeq(g.pages[p], 1, m), 1 + m - 1)
            /\ \A q \in 1..(1 + m - 1) : SubSeq(g.pages[p], 1, m)[q] = g.pages[p][q + 1 - 1]
        BY <2>1, JsSubSeq
      <3> QED BY <2>1, <3>1
    <2> QED BY <1>4, <1>5, <1>6, <1>8, <2>2 DEF JsSeq
  <1> QED BY <1>3, <1>7, <1>8`;

export const REALM_LEMMA = String.raw`LEMMA JsRealmKept == \A s, initial, count :
    /\ JsHeap(initial.objs) /\ initial.objs.size = count
    /\ FoldLeftSeq([i \in 1..JsPages(count) |-> <<>>]) = <<>>
    /\ \A i \in 1..count : HeapGet(s.objs, i) = HeapGet(initial.objs, i)
    => ChangedRealmObjects(s, initial) = <<>>
  <1> SUFFICES ASSUME NEW s, NEW initial, NEW count,
                      JsHeap(initial.objs), initial.objs.size = count,
                      FoldLeftSeq([i \in 1..JsPages(count) |-> <<>>]) = <<>>,
                      \A i \in 1..count : HeapGet(s.objs, i) = HeapGet(initial.objs, i)
               PROVE ChangedRealmObjects(s, initial) = <<>>
    OBVIOUS
  <1> DEFINE JsHigh(p) == IF p * HeapPageSize < count THEN p * HeapPageSize ELSE count
             JsLow(p) == (p - 1) * HeapPageSize
             JsIds(p) == [i \in 1..(JsHigh(p) - JsLow(p)) |-> JsLow(p) + i]
             JsDiffers(i) == HeapGet(s.objs, i) # HeapGet(initial.objs, i)
             JsChanged(p) == IF s.objs.pages[p] = initial.objs.pages[p] THEN <<>> ELSE SelectSeq(JsIds(p), JsDiffers)
             JsAll == [p \in 1..JsPages(count) |-> p]
  <1>1. count \in Nat /\ Len(initial.objs.pages) = JsPages(count) BY JsIsSeq DEF JsHeap
  <1>2. ASSUME NEW p \in 1..JsPages(count) PROVE JsChanged(p) = <<>>
    <2>1. JsLow(p) \in Nat /\ JsHigh(p) \in Nat /\ JsLow(p) <= JsHigh(p) /\ JsHigh(p) <= count
      BY <1>1 DEF HeapPageSize, JsPages
    <2> DEFINE JsSame == {i \in 1..count : ~JsDiffers(i)}
               JsKept == SelectSeq(JsIds(p), JsDiffers)
    <2>2. JsIds(p) \in Seq(JsSame) BY <1>1, <2>1, IsASeq
    <2>3. JsKept \in Seq(JsSame) /\ \A i \in DOMAIN JsKept : JsDiffers(JsKept[i])
      <3> HIDE DEF JsIds, JsDiffers, JsSame
      <3> QED BY JsSMT, <2>2
    <2>4. JsKept = <<>>
      <3>1. SUFFICES ASSUME JsKept # <<>> PROVE FALSE OBVIOUS
      <3> HIDE DEF JsKept
      <3>2. 1 \in DOMAIN JsKept /\ JsKept[1] \in JsSame BY <2>3, <3>1
      <3> QED BY <2>3, <3>2
    <2> QED BY <2>4
  <1>3. ChangedRealmObjects(s, initial) = FoldLeftSeq([i \in DOMAIN JsAll |-> JsChanged(JsAll[i])])
    BY <1>1 DEF ChangedRealmObjects, ConcatMap
  <1>4. [i \in DOMAIN JsAll |-> JsChanged(JsAll[i])] = [i \in 1..JsPages(count) |-> <<>>]
    <2> HIDE DEF JsChanged
    <2> QED BY <1>2
  <1> QED BY <1>3, <1>4`;

export const CHANGED_REALM_LEMMAS = String.raw`JsDiffering(g, h, q) == SelectSeq(q, LAMBDA i : HeapGet(g, i) # HeapGet(h, i))
LEMMA JsDifferingSame == \A g, k, h, count : (\A i \in 1..count : HeapGet(g, i) = HeapGet(k, i)) =>
    \A q \in Seq(1..count) : JsDiffering(g, h, q) = JsDiffering(k, h, q)
  <1> SUFFICES ASSUME NEW g, NEW k, NEW h, NEW count, \A i \in 1..count : HeapGet(g, i) = HeapGet(k, i),
                      NEW q \in Seq(1..count)
               PROVE JsDiffering(g, h, q) = JsDiffering(k, h, q)
    OBVIOUS
  <1> DEFINE P(n) == n <= Len(q) => JsDiffering(g, h, SubSeq(q, 1, n)) = JsDiffering(k, h, SubSeq(q, 1, n))
  <1>1. P(0)
    <2>1. SubSeq(q, 1, 0) = <<>> OBVIOUS
    <2> QED BY <2>1 DEF JsDiffering
  <1>2. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME n + 1 <= Len(q)
                 PROVE JsDiffering(g, h, SubSeq(q, 1, n + 1)) = JsDiffering(k, h, SubSeq(q, 1, n + 1))
      OBVIOUS
    <2>1. SubSeq(q, 1, n + 1) = Append(SubSeq(q, 1, n), q[n + 1]) OBVIOUS
    <2>2. q[n + 1] \in 1..count /\ n <= Len(q) /\ SubSeq(q, 1, n) \in Seq(1..count) OBVIOUS
    <2>3. \A f : JsDiffering(f, h, Append(SubSeq(q, 1, n), q[n + 1])) =
                 IF HeapGet(f, q[n + 1]) # HeapGet(h, q[n + 1])
                 THEN Append(JsDiffering(f, h, SubSeq(q, 1, n)), q[n + 1])
                 ELSE JsDiffering(f, h, SubSeq(q, 1, n))
      BY <2>2 DEF JsDiffering
    <2> QED BY <1>2, <2>1, <2>2, <2>3
  <1> HIDE DEF P
  <1>3. \A n \in Nat : P(n) BY <1>1, <1>2, NatInduction, Isa
  <1>4. Len(q) \in Nat /\ SubSeq(q, 1, Len(q)) = q OBVIOUS
  <1> QED BY <1>3, <1>4 DEF P
LEMMA JsDifferingNone == \A g, h, S : \A q \in Seq(S) : (\A i \in S : HeapGet(g, i) = HeapGet(h, i)) => JsDiffering(g, h, q) = <<>>
  <1> SUFFICES ASSUME NEW g, NEW h, NEW S, NEW q \in Seq(S), \A i \in S : HeapGet(g, i) = HeapGet(h, i)
               PROVE JsDiffering(g, h, q) = <<>>
    OBVIOUS
  <1>1. JsDiffering(g, h, q) \in Seq(S) /\ \A i \in DOMAIN JsDiffering(g, h, q) :
          HeapGet(g, JsDiffering(g, h, q)[i]) # HeapGet(h, JsDiffering(g, h, q)[i])
    BY JsSMT DEF JsDiffering
  <1>2. SUFFICES ASSUME JsDiffering(g, h, q) # <<>> PROVE FALSE OBVIOUS
  <1>3. 1 \in DOMAIN JsDiffering(g, h, q) /\ JsDiffering(g, h, q)[1] \in S BY <1>1, <1>2
  <1> QED BY <1>1, <1>3
LEMMA JsRealmSame == \A s, t, initial, count :
    /\ JsHeap(initial.objs) /\ initial.objs.size = count
    /\ \A i \in 1..count : HeapGet(s.objs, i) = HeapGet(t.objs, i)
    => ChangedRealmObjects(s, initial) = ChangedRealmObjects(t, initial)
  <1> SUFFICES ASSUME NEW s, NEW t, NEW initial, NEW count,
                      JsHeap(initial.objs), initial.objs.size = count,
                      \A i \in 1..count : HeapGet(s.objs, i) = HeapGet(t.objs, i)
               PROVE ChangedRealmObjects(s, initial) = ChangedRealmObjects(t, initial)
    OBVIOUS
  <1> DEFINE JsHigh(p) == IF p * HeapPageSize < count THEN p * HeapPageSize ELSE count
             JsLow(p) == (p - 1) * HeapPageSize
             JsIds(p) == [i \in 1..(JsHigh(p) - JsLow(p)) |-> JsLow(p) + i]
             JsPageIds(p) == {i \in 1..count : JsPageOf(i) = p}
             JsChanged(f, p) == IF f.objs.pages[p] = initial.objs.pages[p] THEN <<>>
                                ELSE SelectSeq(JsIds(p), LAMBDA i : HeapGet(f.objs, i) # HeapGet(initial.objs, i))
             JsAll == [p \in 1..JsPages(count) |-> p]
  <1>1. count \in Nat /\ Len(initial.objs.pages) = JsPages(count) BY JsIsSeq DEF JsHeap
  <1>2. ASSUME NEW p \in 1..JsPages(count) PROVE JsIds(p) \in Seq(JsPageIds(p)) /\ JsIds(p) \in Seq(1..count)
    <2>1. JsLow(p) \in Nat /\ JsHigh(p) \in Nat /\ JsLow(p) <= JsHigh(p) /\ JsHigh(p) <= count
      BY <1>1 DEF HeapPageSize, JsPages
    <2>2. \A i \in 1..(JsHigh(p) - JsLow(p)) : JsLow(p) + i \in 1..count /\ JsPageOf(JsLow(p) + i) = p
      <3> SUFFICES ASSUME NEW i \in 1..(JsHigh(p) - JsLow(p)) PROVE JsLow(p) + i \in 1..count /\ JsPageOf(JsLow(p) + i) = p
        OBVIOUS
      <3>1. p \in Nat /\ i \in Nat /\ 1 <= i /\ i <= 256 /\ JsLow(p) = (p - 1) * 256 /\ JsLow(p) + i <= count
        BY <1>1, <2>1 DEF HeapPageSize, JsPages
      <3>2. ((p - 1) * 256 + i - 1) \div 256 = p - 1 BY <3>1
      <3> QED BY <2>1, <3>1, <3>2 DEF JsPageOf
    <2> QED BY <2>1, <2>2, IsASeq
  <1>3. ASSUME NEW f, NEW p \in 1..JsPages(count)
        PROVE JsChanged(f, p) = JsDiffering(f.objs, initial.objs, JsIds(p))
    <2>1. CASE f.objs.pages[p] = initial.objs.pages[p]
      <3>1. \A i \in JsPageIds(p) : HeapGet(f.objs, i) = HeapGet(initial.objs, i) BY <2>1, JsHeapGet
      <3>2. JsDiffering(f.objs, initial.objs, JsIds(p)) = <<>>
        <4> HIDE DEF JsIds, JsPageIds
        <4> QED BY <1>2, <3>1, JsDifferingNone
      <3> QED BY <2>1, <3>2
    <2>2. CASE f.objs.pages[p] # initial.objs.pages[p] BY <2>2 DEF JsDiffering
    <2> QED BY <2>1, <2>2
  <1>4. ASSUME NEW p \in 1..JsPages(count) PROVE JsChanged(s, p) = JsChanged(t, p)
    <2> HIDE DEF JsIds, JsPageIds, JsChanged
    <2> QED BY <1>2, <1>3, JsDifferingSame
  <1>5. \A f : ChangedRealmObjects(f, initial) = FoldLeftSeq([i \in DOMAIN JsAll |-> JsChanged(f, JsAll[i])])
    BY <1>1 DEF ChangedRealmObjects, ConcatMap
  <1>6. [i \in DOMAIN JsAll |-> JsChanged(s, JsAll[i])] = [i \in DOMAIN JsAll |-> JsChanged(t, JsAll[i])]
    <2> HIDE DEF JsChanged
    <2> QED BY <1>4
  <1> HIDE DEF JsChanged, JsAll
  <1> QED BY Zenon, <1>5, <1>6`;

export const REJECTION_LEMMA = String.raw`LEMMA JsUnrejected == \A s :
    (\A jsEntry \in 1..s.objs.size : ~JsRejected(HeapGet(s.objs, jsEntry))) =>
    UnhandledRejection(s) = [c |-> [target |-> Empty, type |-> "normal", value |-> Undefined], s |-> s]
  <1> SUFFICES ASSUME NEW s, \A jsEntry \in 1..s.objs.size : ~JsRejected(HeapGet(s.objs, jsEntry))
               PROVE UnhandledRejection(s) = [c |-> [target |-> Empty, type |-> "normal", value |-> Undefined], s |-> s]
    OBVIOUS
  <1>1. {i \in 1..s.objs.size : LET o == HeapGet(s.objs, i) IN o.class = "promise" /\ o.slots.state = "rejected" /\ ~o.slots.isHandled} = {}
    BY DEF JsRejected
  <1>2. UnhandledRejection(s) = Ok(s, Undefined) BY <1>1 DEF UnhandledRejection
  <1> QED BY <1>2 DEF Ok, NormalCompletion, Completion`;
