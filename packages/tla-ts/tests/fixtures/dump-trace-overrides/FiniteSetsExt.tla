---- MODULE FiniteSetsExt ----
LOCAL INSTANCE Folds
FoldSet(op(_,_), base, set) ==
  MapThenFoldSet(op, base, LAMBDA x : x, LAMBDA s : CHOOSE x \in s : TRUE, set)
====
