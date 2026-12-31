---- MODULE JoinedLabels ----
EXTENDS Naturals, Sequences
VARIABLES jobs, label
Kinds == {"build", "test"}
Label(kind, state) == state \o "-" \o kind
Init == jobs = [kind \in Kinds |-> "new"] /\ label = ""
Next ==
  \E kind \in Kinds :
    \/ /\ jobs[kind] = "new"
       /\ jobs' = [jobs EXCEPT ![kind] = "done"]
       /\ label' = Label(kind, "done")
    \/ /\ Len(label) > Len("done-test")
       /\ jobs' = [jobs EXCEPT ![kind] = "new"]
       /\ label' = label \o "!"
IsLabeled == label \in {"", "done-build", "done-test", "done-build!", "done-build!!"} \cup {"done-build!!!"}
====
