---- MODULE tr ----
LOCAL INSTANCE TLC

CounterExample == 
	[action |-> {<<<<1, [x |-> 0]>>, [name |-> "Next", location |-> [beginLine |-> 4, beginColumn |-> 9, endLine |-> 4, endColumn |-> 23, module |-> "Spec"]], <<2, [x |-> 1]>>>>}, state |-> {<<1, [x |-> 0]>>, <<2, [x |-> 1]>>}]

====