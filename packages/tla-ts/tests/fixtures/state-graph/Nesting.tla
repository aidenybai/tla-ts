---- MODULE Nesting ----
EXTENDS Integers, Sequences, TLC

VARIABLES depth, narrow, wide

RECURSIVE Nest(_, _)
Nest(level, leaf) ==
  CASE level = 0 -> leaf
    [] level % 10 = 5 -> [level |-> level, inner |-> Nest(level - 1, leaf)]
    [] level % 10 = 8 -> (0 :> Nest(level - 1, leaf) @@ level :> {level})
    [] level % 10 = 9 -> (<<level, "key">> :> Nest(level - 1, leaf))
    [] level % 2 = 0 -> {Nest(level - 1, leaf)}
    [] OTHER -> <<Nest(level - 1, leaf)>>

Init == depth = 0 /\ narrow = <<>> /\ wide = <<>>

Next ==
  /\ depth < 200
  /\ depth' = CASE depth = 0 -> 7 [] depth = 7 -> 20 [] OTHER -> 200
  /\ narrow' = IF depth' < 200 THEN Nest(depth' - 3, 1) ELSE <<>>
  /\ wide' = Nest(depth', [from |-> 1..3, text |-> "a text that is long enough to wrap on its own line"])
====
