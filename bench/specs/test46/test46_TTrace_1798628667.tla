---- MODULE test46_TTrace_1798628667 ----
EXTENDS Sequences, TLCExt, test46, Toolbox, test46_TEConstants, Naturals, TLC

_expression ==
    LET test46_TEExpression == INSTANCE test46_TEExpression
    IN test46_TEExpression!expression
----

_trace ==
    LET test46_TETrace == INSTANCE test46_TETrace
    IN test46_TETrace!trace
----

_inv ==
    ~(
        TLCGet("level") = Len(_TETrace)
        /\
        reqQ = ((p1 :> <<[reg |-> r1]>> @@ p2 :> <<[reg |-> r1]>>))
        /\
        reqOrder = ({})
    )
----

_init ==
    /\ reqOrder = _TETrace[1].reqOrder
    /\ reqQ = _TETrace[1].reqQ
----

_next ==
    /\ \E i,j \in DOMAIN _TETrace:
        /\ \/ /\ j = i + 1
              /\ i = TLCGet("level")
        /\ reqOrder  = _TETrace[i].reqOrder
        /\ reqOrder' = _TETrace[j].reqOrder
        /\ reqQ  = _TETrace[i].reqQ
        /\ reqQ' = _TETrace[j].reqQ

\* Uncomment the ASSUME below to write the states of the error trace
\* to the given file in Json format. Note that you can pass any tuple
\* to `JsonSerialize`. For example, a sub-sequence of _TETrace.
    \* ASSUME
    \*     LET J == INSTANCE Json
    \*         IN J!JsonSerialize("test46_TTrace_1798628667.json", _TETrace)

=============================================================================

 Note that you can extract this module `test46_TEExpression`
  to a dedicated file to reuse `expression` (the module in the 
  dedicated `test46_TEExpression.tla` file takes precedence 
  over the module `test46_TEExpression` below).

---- MODULE test46_TEExpression ----
EXTENDS Sequences, TLCExt, test46, Toolbox, test46_TEConstants, Naturals, TLC

expression == 
    [
        \* To hide variables of the `test46` spec from the error trace,
        \* remove the variables below.  The trace will be written in the order
        \* of the fields of this record.
        reqOrder |-> reqOrder
        ,reqQ |-> reqQ
        
        \* Put additional constant-, state-, and action-level expressions here:
        \* ,_stateNumber |-> _TEPosition
        \* ,_reqOrderUnchanged |-> reqOrder = reqOrder'
        
        \* Format the `reqOrder` variable as Json value.
        \* ,_reqOrderJson |->
        \*     LET J == INSTANCE Json
        \*     IN J!ToJson(reqOrder)
        
        \* Lastly, you may build expressions over arbitrary sets of states by
        \* leveraging the _TETrace operator.  For example, this is how to
        \* count the number of times a spec variable changed up to the current
        \* state in the trace.
        \* ,_reqOrderModCount |->
        \*     LET F[s \in DOMAIN _TETrace] ==
        \*         IF s = 1 THEN 0
        \*         ELSE IF _TETrace[s].reqOrder # _TETrace[s-1].reqOrder
        \*             THEN 1 + F[s-1] ELSE F[s-1]
        \*     IN F[_TEPosition - 1]
    ]

=============================================================================



Parsing and semantic processing can take forever if the trace below is long.
 In this case, it is advised to uncomment the module below to deserialize the
 trace from a generated binary file.

\*
\*---- MODULE test46_TETrace ----
\*EXTENDS IOUtils, test46, test46_TEConstants, TLC
\*
\*trace == IODeserialize("test46_TTrace_1798628667.bin", TRUE)
\*
\*=============================================================================
\*

---- MODULE test46_TETrace ----
EXTENDS test46, test46_TEConstants, TLC

trace == 
    <<
    ([reqQ |-> (p1 :> <<>> @@ p2 :> <<>>),reqOrder |-> {}]),
    ([reqQ |-> (p1 :> <<>> @@ p2 :> <<[reg |-> r1]>>),reqOrder |-> {}]),
    ([reqQ |-> (p1 :> <<[reg |-> r1]>> @@ p2 :> <<[reg |-> r1]>>),reqOrder |-> {}])
    >>
----


=============================================================================

---- MODULE test46_TEConstants ----
EXTENDS test46

CONSTANTS r1, a1, v1, v2, p1, p2

=============================================================================

---- CONFIG test46_TTrace_1798628667 ----
CONSTANTS
    Reg = { r1 }
    Adr = { a1 }
    Val = { v1 , v2 }
    Proc = { p1 , p2 }
    v1 = v1
    v2 = v2
    r1 = r1
    p1 = p1
    a1 = a1
    p2 = p2

INVARIANT
    _inv

CHECK_DEADLOCK
    \* CHECK_DEADLOCK off because of PROPERTY or INVARIANT above.
    FALSE

INIT
    _init

NEXT
    _next

CONSTANT
    _TETrace <- _trace

ALIAS
    _expression
=============================================================================
\* Generated on Wed Dec 30 03:04:30 PST 2026