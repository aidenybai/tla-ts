---- MODULE EWD840MC2_TTrace_1798842989 ----
EXTENDS Sequences, EWD840MC2_TEConstants, TLCExt, Toolbox, EWD840MC2, Naturals, TLC

_expression ==
    LET EWD840MC2_TEExpression == INSTANCE EWD840MC2_TEExpression
    IN EWD840MC2_TEExpression!expression
----

_trace ==
    LET EWD840MC2_TETrace == INSTANCE EWD840MC2_TETrace
    IN EWD840MC2_TETrace!trace
----

_prop ==
    ~(([]<>(
            color = ((0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"))
            /\
            tpos = (3)
            /\
            tcolor = ("white")
            /\
            active = ((0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> TRUE))
    ))/\([]<>(
            color = ((0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"))
            /\
            tpos = (3)
            /\
            tcolor = ("white")
            /\
            active = ((0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> TRUE))
    )))
----

_init ==
    /\ tpos = _TETrace[1].tpos
    /\ active = _TETrace[1].active
    /\ tcolor = _TETrace[1].tcolor
    /\ color = _TETrace[1].color
----

_next ==
    /\ \E i,j \in DOMAIN _TETrace:
        /\ \/ /\ j = i + 1
              /\ i = TLCGet("level")
           \/ /\ i = _TTraceLassoEnd
              /\ j = _TTraceLassoStart
        /\ tpos  = _TETrace[i].tpos
        /\ tpos' = _TETrace[j].tpos
        /\ active  = _TETrace[i].active
        /\ active' = _TETrace[j].active
        /\ tcolor  = _TETrace[i].tcolor
        /\ tcolor' = _TETrace[j].tcolor
        /\ color  = _TETrace[i].color
        /\ color' = _TETrace[j].color

\* Uncomment the ASSUME below to write the states of the error trace
\* to the given file in Json format. Note that you can pass any tuple
\* to `JsonSerialize`. For example, a sub-sequence of _TETrace.
    \* ASSUME
    \*     LET J == INSTANCE Json
    \*         IN J!JsonSerialize("EWD840MC2_TTrace_1798842989.json", _TETrace)


_view ==
    <<tpos, active, tcolor, color, IF TLCGet("level") = _TTraceLassoEnd + 1 THEN _TTraceLassoStart ELSE TLCGet("level")>>
=============================================================================

 Note that you can extract this module `EWD840MC2_TEExpression`
  to a dedicated file to reuse `expression` (the module in the 
  dedicated `EWD840MC2_TEExpression.tla` file takes precedence 
  over the module `EWD840MC2_TEExpression` below).

---- MODULE EWD840MC2_TEExpression ----
EXTENDS Sequences, EWD840MC2_TEConstants, TLCExt, Toolbox, EWD840MC2, Naturals, TLC

expression == 
    [
        \* To hide variables of the `EWD840MC2` spec from the error trace,
        \* remove the variables below.  The trace will be written in the order
        \* of the fields of this record.
        tpos |-> tpos
        ,active |-> active
        ,tcolor |-> tcolor
        ,color |-> color
        
        \* Put additional constant-, state-, and action-level expressions here:
        \* ,_stateNumber |-> _TEPosition
        \* ,_tposUnchanged |-> tpos = tpos'
        
        \* Format the `tpos` variable as Json value.
        \* ,_tposJson |->
        \*     LET J == INSTANCE Json
        \*     IN J!ToJson(tpos)
        
        \* Lastly, you may build expressions over arbitrary sets of states by
        \* leveraging the _TETrace operator.  For example, this is how to
        \* count the number of times a spec variable changed up to the current
        \* state in the trace.
        \* ,_tposModCount |->
        \*     LET F[s \in DOMAIN _TETrace] ==
        \*         IF s = 1 THEN 0
        \*         ELSE IF _TETrace[s].tpos # _TETrace[s-1].tpos
        \*             THEN 1 + F[s-1] ELSE F[s-1]
        \*     IN F[_TEPosition - 1]
    ]

=============================================================================



Parsing and semantic processing can take forever if the trace below is long.
 In this case, it is advised to uncomment the module below to deserialize the
 trace from a generated binary file.

\*
\*---- MODULE EWD840MC2_TETrace ----
\*EXTENDS IOUtils, EWD840MC2_TEConstants, EWD840MC2, TLC
\*
\*trace == IODeserialize("EWD840MC2_TTrace_1798842989.bin", TRUE)
\*
\*=============================================================================
\*

---- MODULE EWD840MC2_TETrace ----
EXTENDS EWD840MC2_TEConstants, EWD840MC2, TLC

trace == 
    <<
    ([color |-> (0 :> "white" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 0,tcolor |-> "black",active |-> (0 :> TRUE @@ 1 :> FALSE @@ 2 :> TRUE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "white" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> FALSE @@ 2 :> TRUE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> FALSE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> FALSE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> FALSE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> FALSE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> TRUE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> FALSE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> FALSE @@ 2 :> FALSE @@ 3 :> TRUE)]),
    ([color |-> (0 :> "black" @@ 1 :> "white" @@ 2 :> "white" @@ 3 :> "white"),tpos |-> 3,tcolor |-> "white",active |-> (0 :> TRUE @@ 1 :> TRUE @@ 2 :> FALSE @@ 3 :> TRUE)])
    >>
----


=============================================================================

---- MODULE EWD840MC2_TEConstants ----
EXTENDS EWD840MC2

CONSTANTS _TTraceLassoStart, _TTraceLassoEnd

=============================================================================

---- CONFIG EWD840MC2_TTrace_1798842989 ----
CONSTANTS
    N <- const_123
_TTraceLassoStart = 3
_TTraceLassoEnd = 24

PROPERTY
    _prop

CHECK_DEADLOCK
    \* CHECK_DEADLOCK off because of PROPERTY or INVARIANT above.
    FALSE

INIT
    _init

NEXT
    _next

VIEW
    _view

CONSTANT
    _TETrace <- _trace

ALIAS
    _expression
=============================================================================
\* Generated on Fri Jan 01 14:39:51 PST 2027