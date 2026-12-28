---- MODULE te ----
EXTENDS Spec

LOCAL INSTANCE TLC

Trace == 
	<<[x |-> 0], [x |-> 1]>>

_init ==
/\ x = Trace[1].x

_next ==
\E i,j \in DOMAIN Trace:
/\ i = TLCGet("level")
/\ j = i + 1
/\ x = Trace[i].x
/\ x' = Trace[j].x

(* Allow infinite stuttering to prevent deadlock on termination. *)
_terminating ==
	UNCHANGED <<x>>

_spec == 
	_init /\ [][_next \/ _terminating]_<<x>>

====