---- MODULE PrintShapes ----
EXTENDS Integers, Sequences, FiniteSets, TLC
VARIABLES x, y
vars == <<x, y>>
U == UNCHANGED vars
Init == x \in 0..1 /\ y = 0
Step == x' = (x + 1) % 5 /\ y' = y
Ignore(p) == TRUE
Twice(p) == p + p
Late(p) == x # 3 \/ p = 1
Apply(F(_), i) == F(i)
IgnoreStep(p) == U
StepBy(p) == x' = x + p /\ y' = y + p
HoldsOrTrue ==
  LET T == PrintT(<<"or true", x, y>>)
  IN T \/ TRUE
NextHoldsOrTrue == Step \/ (HoldsOrTrue /\ U)
AlwaysHoldsOrTrue == [][HoldsOrTrue]_vars
HoldsTrueOr ==
  LET T == PrintT(<<"true or", x, y>>)
  IN TRUE \/ T
NextHoldsTrueOr == Step \/ (HoldsTrueOr /\ U)
AlwaysHoldsTrueOr == [][HoldsTrueOr]_vars
HoldsAndFalse ==
  LET T == PrintT(<<"and false", x, y>>)
  IN ~(T /\ FALSE)
NextHoldsAndFalse == Step \/ (HoldsAndFalse /\ U)
AlwaysHoldsAndFalse == [][HoldsAndFalse]_vars
HoldsFalseAnd ==
  LET T == PrintT(<<"false and", x, y>>)
  IN ~(FALSE /\ T)
NextHoldsFalseAnd == Step \/ (HoldsFalseAnd /\ U)
AlwaysHoldsFalseAnd == [][HoldsFalseAnd]_vars
HoldsUnless ==
  LET T == PrintT(<<"unless", x, y>>)
  IN x # 3 \/ T
NextHoldsUnless == Step \/ (HoldsUnless /\ U)
AlwaysHoldsUnless == [][HoldsUnless]_vars
HoldsImplies ==
  LET T == PrintT(<<"implies", x, y>>)
  IN x = 3 => T
NextHoldsImplies == Step \/ (HoldsImplies /\ U)
AlwaysHoldsImplies == [][HoldsImplies]_vars
HoldsAfterAFalseConjunct ==
  LET T == PrintT(<<"after a false conjunct", x, y>>)
  IN ~(T /\ x = 9 /\ T)
NextHoldsAfterAFalseConjunct == Step \/ (HoldsAfterAFalseConjunct /\ U)
AlwaysHoldsAfterAFalseConjunct == [][HoldsAfterAFalseConjunct]_vars
HoldsEqualsTrue ==
  LET T == PrintT(<<"equals true", x, y>>)
  IN T = TRUE
NextHoldsEqualsTrue == Step \/ (HoldsEqualsTrue /\ U)
AlwaysHoldsEqualsTrue == [][HoldsEqualsTrue]_vars
HoldsEquivalent ==
  LET T == PrintT(<<"equivalent", x, y>>)
  IN T <=> TRUE
NextHoldsEquivalent == Step \/ (HoldsEquivalent /\ U)
AlwaysHoldsEquivalent == [][HoldsEquivalent]_vars
HoldsTwice ==
  LET T == PrintT(<<"twice", x, y>>)
  IN T /\ T
NextHoldsTwice == Step \/ (HoldsTwice /\ U)
AlwaysHoldsTwice == [][HoldsTwice]_vars
HoldsNegated ==
  LET T == PrintT(<<"negated", x, y>>)
  IN ~~T
NextHoldsNegated == Step \/ (HoldsNegated /\ U)
AlwaysHoldsNegated == [][HoldsNegated]_vars
HoldsIfCondition ==
  LET T == PrintT(<<"if condition", x, y>>)
  IN IF T THEN TRUE ELSE TRUE
NextHoldsIfCondition == Step \/ (HoldsIfCondition /\ U)
AlwaysHoldsIfCondition == [][HoldsIfCondition]_vars
HoldsIfBranch ==
  LET T == PrintT(<<"if branch", x, y>>)
  IN IF x = 3 THEN T ELSE TRUE
NextHoldsIfBranch == Step \/ (HoldsIfBranch /\ U)
AlwaysHoldsIfBranch == [][HoldsIfBranch]_vars
HoldsCaseArm ==
  LET T == PrintT(<<"case arm", x, y>>)
  IN CASE x = 3 -> T [] OTHER -> TRUE
NextHoldsCaseArm == Step \/ (HoldsCaseArm /\ U)
AlwaysHoldsCaseArm == [][HoldsCaseArm]_vars
HoldsCaseGuard ==
  LET T == PrintT(<<"case guard", x, y>>)
  IN CASE x = 9 -> TRUE [] T -> TRUE
NextHoldsCaseGuard == Step \/ (HoldsCaseGuard /\ U)
AlwaysHoldsCaseGuard == [][HoldsCaseGuard]_vars
HoldsForAll ==
  LET P(v) == PrintT(<<"for all", v, x, y>>)
  IN \A i \in 1..3 : P(i)
NextHoldsForAll == Step \/ (HoldsForAll /\ U)
AlwaysHoldsForAll == [][HoldsForAll]_vars
HoldsForAllStops ==
  LET V(v) == Print(<<"for all stops", v, x, y>>, v)
  IN ~\A i \in 1..3 : V(i) < 2
NextHoldsForAllStops == Step \/ (HoldsForAllStops /\ U)
AlwaysHoldsForAllStops == [][HoldsForAllStops]_vars
HoldsForAllOverNothing ==
  LET T == PrintT(<<"for all over nothing", x, y>>)
  IN \A i \in {} : T
NextHoldsForAllOverNothing == Step \/ (HoldsForAllOverNothing /\ U)
AlwaysHoldsForAllOverNothing == [][HoldsForAllOverNothing]_vars
HoldsForAllUnused ==
  LET T == PrintT(<<"for all unused", x, y>>)
  IN \A i \in 1..3 : T
NextHoldsForAllUnused == Step \/ (HoldsForAllUnused /\ U)
AlwaysHoldsForAllUnused == [][HoldsForAllUnused]_vars
HoldsExistsStops ==
  LET V(v) == Print(<<"exists stops", v, x, y>>, v)
  IN \E i \in 1..3 : V(i) = 2
NextHoldsExistsStops == Step \/ (HoldsExistsStops /\ U)
AlwaysHoldsExistsStops == [][HoldsExistsStops]_vars
HoldsExistsAfterATest ==
  LET P(v) == PrintT(<<"exists after a test", v, x, y>>)
  IN \E i \in 1..3 : i = 3 /\ P(i)
NextHoldsExistsAfterATest == Step \/ (HoldsExistsAfterATest /\ U)
AlwaysHoldsExistsAfterATest == [][HoldsExistsAfterATest]_vars
HoldsExistsBeforeATest ==
  LET P(v) == PrintT(<<"exists before a test", v, x, y>>)
  IN \E i \in 1..3 : P(i) /\ i = 3
NextHoldsExistsBeforeATest == Step \/ (HoldsExistsBeforeATest /\ U)
AlwaysHoldsExistsBeforeATest == [][HoldsExistsBeforeATest]_vars
HoldsExistsNone ==
  LET V(v) == Print(<<"exists none", v, x, y>>, v)
  IN ~\E i \in 1..3 : V(i) = 9
NextHoldsExistsNone == Step \/ (HoldsExistsNone /\ U)
AlwaysHoldsExistsNone == [][HoldsExistsNone]_vars
HoldsTwoBounds ==
  LET P(v) == PrintT(<<"two bounds", v, x, y>>)
  IN \E i, j \in 1..2 : P(i) /\ i = 2 /\ j = 2
NextHoldsTwoBounds == Step \/ (HoldsTwoBounds /\ U)
AlwaysHoldsTwoBounds == [][HoldsTwoBounds]_vars
HoldsChoose ==
  LET V(v) == Print(<<"choose", v, x, y>>, v)
  IN (CHOOSE i \in 1..3 : V(i) = 2) = 2
NextHoldsChoose == Step \/ (HoldsChoose /\ U)
AlwaysHoldsChoose == [][HoldsChoose]_vars
HoldsFilter ==
  LET V(v) == Print(<<"filter", v, x, y>>, v)
  IN {i \in 1..3 : V(i) > 1} # {}
NextHoldsFilter == Step \/ (HoldsFilter /\ U)
AlwaysHoldsFilter == [][HoldsFilter]_vars
HoldsFilterSize ==
  LET V(v) == Print(<<"filter size", v, x, y>>, v)
  IN Cardinality({i \in 1..3 : V(i) > 1}) = 2
NextHoldsFilterSize == Step \/ (HoldsFilterSize /\ U)
AlwaysHoldsFilterSize == [][HoldsFilterSize]_vars
HoldsFilterMember ==
  LET V(v) == Print(<<"filter member", v, x, y>>, v)
  IN 2 \in {i \in 1..3 : V(i) > 1}
NextHoldsFilterMember == Step \/ (HoldsFilterMember /\ U)
AlwaysHoldsFilterMember == [][HoldsFilterMember]_vars
HoldsFilterNonMember ==
  LET V(v) == Print(<<"filter non-member", v, x, y>>, v)
  IN 9 \notin {i \in 1..3 : V(i) > 1}
NextHoldsFilterNonMember == Step \/ (HoldsFilterNonMember /\ U)
AlwaysHoldsFilterNonMember == [][HoldsFilterNonMember]_vars
HoldsFilterUnused ==
  LET V(v) == Print(<<"filter unused", v, x, y>>, v)
  IN {i \in 1..3 : V(i) > 0} \subseteq 1..3
NextHoldsFilterUnused == Step \/ (HoldsFilterUnused /\ U)
AlwaysHoldsFilterUnused == [][HoldsFilterUnused]_vars
HoldsMap ==
  LET V(v) == Print(<<"map", v, x, y>>, v)
  IN {V(i) * 0 : i \in 1..2} = {0}
NextHoldsMap == Step \/ (HoldsMap /\ U)
AlwaysHoldsMap == [][HoldsMap]_vars
HoldsMapMember ==
  LET V(v) == Print(<<"map member", v, x, y>>, v)
  IN 2 \in {V(i) : i \in 1..3}
NextHoldsMapMember == Step \/ (HoldsMapMember /\ U)
AlwaysHoldsMapMember == [][HoldsMapMember]_vars
HoldsMapQuantified ==
  LET V(v) == Print(<<"map quantified", v, x, y>>, v)
  IN \E j \in {V(i) : i \in 1..3} : j = 1
NextHoldsMapQuantified == Step \/ (HoldsMapQuantified /\ U)
AlwaysHoldsMapQuantified == [][HoldsMapQuantified]_vars
HoldsMapEmpty ==
  LET V(v) == Print(<<"map empty", v, x, y>>, v)
  IN {V(i) : i \in 1..3} # {}
NextHoldsMapEmpty == Step \/ (HoldsMapEmpty /\ U)
AlwaysHoldsMapEmpty == [][HoldsMapEmpty]_vars
HoldsFunctionApplied ==
  LET V(v) == Print(<<"function applied", v, x, y>>, v)
  IN [i \in 1..2 |-> V(i)][1] = 1
NextHoldsFunctionApplied == Step \/ (HoldsFunctionApplied /\ U)
AlwaysHoldsFunctionApplied == [][HoldsFunctionApplied]_vars
HoldsFunctionDomain ==
  LET V(v) == Print(<<"function domain", v, x, y>>, v)
  IN DOMAIN [i \in 1..2 |-> V(i)] = 1..2
NextHoldsFunctionDomain == Step \/ (HoldsFunctionDomain /\ U)
AlwaysHoldsFunctionDomain == [][HoldsFunctionDomain]_vars
HoldsFunctionMember ==
  LET V(v) == Print(<<"function member", v, x, y>>, v)
  IN [i \in 1..2 |-> V(i)] \in [1..2 -> 1..2]
NextHoldsFunctionMember == Step \/ (HoldsFunctionMember /\ U)
AlwaysHoldsFunctionMember == [][HoldsFunctionMember]_vars
HoldsFunctionEqual ==
  LET V(v) == Print(<<"function equal", v, x, y>>, v)
  IN [i \in 1..2 |-> V(i)] = <<1, 2>>
NextHoldsFunctionEqual == Step \/ (HoldsFunctionEqual /\ U)
AlwaysHoldsFunctionEqual == [][HoldsFunctionEqual]_vars
HoldsRecordField ==
  LET V(v) == Print(<<"record field", v, x, y>>, v)
  IN [p |-> V(1), q |-> 2].q = 2
NextHoldsRecordField == Step \/ (HoldsRecordField /\ U)
AlwaysHoldsRecordField == [][HoldsRecordField]_vars
HoldsRecordEqual ==
  LET V(v) == Print(<<"record equal", v, x, y>>, v)
  IN [p |-> V(1), q |-> 2] = [p |-> 1, q |-> 2]
NextHoldsRecordEqual == Step \/ (HoldsRecordEqual /\ U)
AlwaysHoldsRecordEqual == [][HoldsRecordEqual]_vars
HoldsTupleItem ==
  LET V(v) == Print(<<"tuple item", v, x, y>>, v)
  IN <<V(1), 2>>[2] = 2
NextHoldsTupleItem == Step \/ (HoldsTupleItem /\ U)
AlwaysHoldsTupleItem == [][HoldsTupleItem]_vars
HoldsTupleLength ==
  LET V(v) == Print(<<"tuple length", v, x, y>>, v)
  IN Len(<<V(1), 2>>) = 2
NextHoldsTupleLength == Step \/ (HoldsTupleLength /\ U)
AlwaysHoldsTupleLength == [][HoldsTupleLength]_vars
HoldsTupleUnequal ==
  LET V(v) == Print(<<"tuple unequal", v, x, y>>, v)
  IN <<1, V(1)>> # <<2, 1>>
NextHoldsTupleUnequal == Step \/ (HoldsTupleUnequal /\ U)
AlwaysHoldsTupleUnequal == [][HoldsTupleUnequal]_vars
HoldsHead ==
  LET V(v) == Print(<<"head", v, x, y>>, v)
  IN Head(<<1, V(2)>>) = 1
NextHoldsHead == Step \/ (HoldsHead /\ U)
AlwaysHoldsHead == [][HoldsHead]_vars
HoldsAppend ==
  LET V(v) == Print(<<"append", v, x, y>>, v)
  IN Len(Append(<<1>>, V(2))) = 2
NextHoldsAppend == Step \/ (HoldsAppend /\ U)
AlwaysHoldsAppend == [][HoldsAppend]_vars
HoldsSelect ==
  LET V(v) == Print(<<"select", v, x, y>>, v)
  IN SelectSeq(<<1, 2>>, LAMBDA i : V(i) = 1) = <<1>>
NextHoldsSelect == Step \/ (HoldsSelect /\ U)
AlwaysHoldsSelect == [][HoldsSelect]_vars
HoldsLetUnused ==
  LET T == PrintT(<<"let unused", x, y>>)
  IN LET u == T IN TRUE
NextHoldsLetUnused == Step \/ (HoldsLetUnused /\ U)
AlwaysHoldsLetUnused == [][HoldsLetUnused]_vars
HoldsLetUsedTwice ==
  LET V(v) == Print(<<"let used twice", v, x, y>>, v)
  IN LET u == V(1) IN u + u = 2
NextHoldsLetUsedTwice == Step \/ (HoldsLetUsedTwice /\ U)
AlwaysHoldsLetUsedTwice == [][HoldsLetUsedTwice]_vars
HoldsLetUsedLate ==
  LET V(v) == Print(<<"let used late", v, x, y>>, v)
  IN LET u == V(1) IN x # 3 \/ u = 1
NextHoldsLetUsedLate == Step \/ (HoldsLetUsedLate /\ U)
AlwaysHoldsLetUsedLate == [][HoldsLetUsedLate]_vars
HoldsLetOperator ==
  LET V(v) == Print(<<"let operator", v, x, y>>, v)
  IN LET u(i) == V(i) IN u(1) + u(1) = 2
NextHoldsLetOperator == Step \/ (HoldsLetOperator /\ U)
AlwaysHoldsLetOperator == [][HoldsLetOperator]_vars
HoldsLetUnusedInASet ==
  LET V(v) == Print(<<"let unused in a set", v, x, y>>, v)
  IN LET u == V(1) IN \A i \in 1..2 : i > 0 \/ u = 1
NextHoldsLetUnusedInASet == Step \/ (HoldsLetUnusedInASet /\ U)
AlwaysHoldsLetUnusedInASet == [][HoldsLetUnusedInASet]_vars
HoldsArgumentUnused ==
  LET T == PrintT(<<"argument unused", x, y>>)
  IN Ignore(T)
NextHoldsArgumentUnused == Step \/ (HoldsArgumentUnused /\ U)
AlwaysHoldsArgumentUnused == [][HoldsArgumentUnused]_vars
HoldsArgumentUsedTwice ==
  LET V(v) == Print(<<"argument used twice", v, x, y>>, v)
  IN Twice(V(1)) = 2
NextHoldsArgumentUsedTwice == Step \/ (HoldsArgumentUsedTwice /\ U)
AlwaysHoldsArgumentUsedTwice == [][HoldsArgumentUsedTwice]_vars
HoldsArgumentWithoutVariables == Twice(Print(<<"argument without variables", 1>>, 1)) + x * 0 = 2
NextHoldsArgumentWithoutVariables == Step \/ (HoldsArgumentWithoutVariables /\ U)
AlwaysHoldsArgumentWithoutVariables == [][HoldsArgumentWithoutVariables]_vars
HoldsArgumentUsedLate ==
  LET V(v) == Print(<<"argument used late", v, x, y>>, v)
  IN Late(V(1))
NextHoldsArgumentUsedLate == Step \/ (HoldsArgumentUsedLate /\ U)
AlwaysHoldsArgumentUsedLate == [][HoldsArgumentUsedLate]_vars
HoldsHigherOrder ==
  LET V(v) == Print(<<"higher order", v, x, y>>, v)
  IN Apply(V, 1) = 1
NextHoldsHigherOrder == Step \/ (HoldsHigherOrder /\ U)
AlwaysHoldsHigherOrder == [][HoldsHigherOrder]_vars
HoldsTimesZero ==
  LET V(v) == Print(<<"times zero", v, x, y>>, v)
  IN V(1) * 0 = 0
NextHoldsTimesZero == Step \/ (HoldsTimesZero /\ U)
AlwaysHoldsTimesZero == [][HoldsTimesZero]_vars
HoldsAlwaysInRange ==
  LET V(v) == Print(<<"always in range", v, x, y>>, v)
  IN V(x) < 100
NextHoldsAlwaysInRange == Step \/ (HoldsAlwaysInRange /\ U)
AlwaysHoldsAlwaysInRange == [][HoldsAlwaysInRange]_vars
HoldsInAnInterval ==
  LET V(v) == Print(<<"in an interval", v, x, y>>, v)
  IN V(x) \in 0..100
NextHoldsInAnInterval == Step \/ (HoldsInAnInterval /\ U)
AlwaysHoldsInAnInterval == [][HoldsInAnInterval]_vars
HoldsIntervalEnd ==
  LET V(v) == Print(<<"interval end", v, x, y>>, v)
  IN x \in 0..V(100)
NextHoldsIntervalEnd == Step \/ (HoldsIntervalEnd /\ U)
AlwaysHoldsIntervalEnd == [][HoldsIntervalEnd]_vars
HoldsSameValue ==
  LET V(v) == Print(<<"same value", v, x, y>>, v)
  IN V(x) = V(x)
NextHoldsSameValue == Step \/ (HoldsSameValue /\ U)
AlwaysHoldsSameValue == [][HoldsSameValue]_vars
HoldsMinusItself ==
  LET V(v) == Print(<<"minus itself", v, x, y>>, v)
  IN V(x) - V(x) = 0
NextHoldsMinusItself == Step \/ (HoldsMinusItself /\ U)
AlwaysHoldsMinusItself == [][HoldsMinusItself]_vars
HoldsString == Print(<<"string", x>>, "a") = "a"
NextHoldsString == Step \/ (HoldsString /\ U)
AlwaysHoldsString == [][HoldsString]_vars
HoldsStringUnequal == Print(<<"string unequal", x>>, "a") # "b"
NextHoldsStringUnequal == Step \/ (HoldsStringUnequal /\ U)
AlwaysHoldsStringUnequal == [][HoldsStringUnequal]_vars
HoldsModelBool ==
  LET V(v) == Print(<<"model bool", v, x, y>>, v)
  IN V(x = 3) \in BOOLEAN
NextHoldsModelBool == Step \/ (HoldsModelBool /\ U)
AlwaysHoldsModelBool == [][HoldsModelBool]_vars
HoldsMember ==
  LET V(v) == Print(<<"member", v, x, y>>, v)
  IN V(1) \in {1, 2}
NextHoldsMember == Step \/ (HoldsMember /\ U)
AlwaysHoldsMember == [][HoldsMember]_vars
HoldsSubset ==
  LET V(v) == Print(<<"subset", v, x, y>>, v)
  IN {V(1)} \subseteq 1..2
NextHoldsSubset == Step \/ (HoldsSubset /\ U)
AlwaysHoldsSubset == [][HoldsSubset]_vars
HoldsEmptySubset ==
  LET V(v) == Print(<<"empty subset", v, x, y>>, v)
  IN {} \subseteq {V(1)}
NextHoldsEmptySubset == Step \/ (HoldsEmptySubset /\ U)
AlwaysHoldsEmptySubset == [][HoldsEmptySubset]_vars
HoldsUnion ==
  LET V(v) == Print(<<"union", v, x, y>>, v)
  IN {V(1)} \union {2} = {1, 2}
NextHoldsUnion == Step \/ (HoldsUnion /\ U)
AlwaysHoldsUnion == [][HoldsUnion]_vars
HoldsIntersect ==
  LET V(v) == Print(<<"intersect", v, x, y>>, v)
  IN {} \intersect {V(1)} = {}
NextHoldsIntersect == Step \/ (HoldsIntersect /\ U)
AlwaysHoldsIntersect == [][HoldsIntersect]_vars
HoldsDifference ==
  LET V(v) == Print(<<"difference", v, x, y>>, v)
  IN {} \ {V(1)} = {}
NextHoldsDifference == Step \/ (HoldsDifference /\ U)
AlwaysHoldsDifference == [][HoldsDifference]_vars
HoldsPowerset ==
  LET V(v) == Print(<<"powerset", v, x, y>>, v)
  IN {1} \in SUBSET {V(1), 2}
NextHoldsPowerset == Step \/ (HoldsPowerset /\ U)
AlwaysHoldsPowerset == [][HoldsPowerset]_vars
HoldsQuantifiedSet ==
  LET V(v) == Print(<<"quantified set", v, x, y>>, v)
  IN \A i \in {V(1), 2} : TRUE
NextHoldsQuantifiedSet == Step \/ (HoldsQuantifiedSet /\ U)
AlwaysHoldsQuantifiedSet == [][HoldsQuantifiedSet]_vars
HoldsQuantifiedSetExists ==
  LET V(v) == Print(<<"quantified set exists", v, x, y>>, v)
  IN \E i \in {2, V(1)} : TRUE
NextHoldsQuantifiedSetExists == Step \/ (HoldsQuantifiedSetExists /\ U)
AlwaysHoldsQuantifiedSetExists == [][HoldsQuantifiedSetExists]_vars
HoldsSize ==
  LET V(v) == Print(<<"size", v, x, y>>, v)
  IN Cardinality({V(1), 2}) = 2
NextHoldsSize == Step \/ (HoldsSize /\ U)
AlwaysHoldsSize == [][HoldsSize]_vars
HoldsBigUnion ==
  LET V(v) == Print(<<"big union", v, x, y>>, v)
  IN UNION {{V(1)}, {2}} = {1, 2}
NextHoldsBigUnion == Step \/ (HoldsBigUnion /\ U)
AlwaysHoldsBigUnion == [][HoldsBigUnion]_vars
HoldsExceptAnotherField ==
  LET V(v) == Print(<<"except another field", v, x, y>>, v)
  IN [[p |-> 1, q |-> 2] EXCEPT !.p = V(3)].q = 2
NextHoldsExceptAnotherField == Step \/ (HoldsExceptAnotherField /\ U)
AlwaysHoldsExceptAnotherField == [][HoldsExceptAnotherField]_vars
HoldsExceptEqual ==
  LET V(v) == Print(<<"except equal", v, x, y>>, v)
  IN [[p |-> 1, q |-> 2] EXCEPT !.p = V(1)] = [p |-> 1, q |-> 2]
NextHoldsExceptEqual == Step \/ (HoldsExceptEqual /\ U)
AlwaysHoldsExceptEqual == [][HoldsExceptEqual]_vars
HoldsExceptOldValue ==
  LET V(v) == Print(<<"except old value", v, x, y>>, v)
  IN [<<1, 2>> EXCEPT ![1] = V(@)] = <<1, 2>>
NextHoldsExceptOldValue == Step \/ (HoldsExceptOldValue /\ U)
AlwaysHoldsExceptOldValue == [][HoldsExceptOldValue]_vars
HoldsAtARepeatedState ==
  LET T == PrintT(<<"at a repeated state", x, y>>)
  IN TLCGet("level") # 5 \/ T
NextHoldsAtARepeatedState == Step \/ (HoldsAtARepeatedState /\ U)
AlwaysHoldsAtARepeatedState == [][HoldsAtARepeatedState]_vars
HoldsAtTheSecondLevel ==
  LET T == PrintT(<<"at the second level", x, y>>)
  IN TLCGet("level") # 2 \/ T
NextHoldsAtTheSecondLevel == Step \/ (HoldsAtTheSecondLevel /\ U)
AlwaysHoldsAtTheSecondLevel == [][HoldsAtTheSecondLevel]_vars
RECURSIVE CountHoldsRecursion(_)
CountHoldsRecursion(n) == IF n = 0 THEN 0 ELSE Print(<<"recursion", n, x, y>>, 1) + CountHoldsRecursion(n - 1)
HoldsRecursion == CountHoldsRecursion(3) = 3
NextHoldsRecursion == Step \/ (HoldsRecursion /\ U)
AlwaysHoldsRecursion == [][HoldsRecursion]_vars
HoldsRecursiveFunction ==
  LET V(v) == Print(<<"recursive function", v, x, y>>, v)
  IN LET f[i \in 0..2] == IF i = 0 THEN 0 ELSE V(i) - i + f[i - 1] IN f[2] = 0
NextHoldsRecursiveFunction == Step \/ (HoldsRecursiveFunction /\ U)
AlwaysHoldsRecursiveFunction == [][HoldsRecursiveFunction]_vars
HoldsEnabled ==
  LET T == PrintT(<<"enabled", x, y>>)
  IN ENABLED (T /\ x' = 1 /\ y' = 1)
NextHoldsEnabled == Step \/ (HoldsEnabled /\ U)
AlwaysHoldsEnabled == [][HoldsEnabled]_vars
StepsBeforeAGuard ==
  LET T == PrintT(<<"before a guard in a step", x, y>>)
  IN T /\ x = 3 /\ U
NextStepsBeforeAGuard == Step \/ StepsBeforeAGuard
StepsAfterAGuard ==
  LET T == PrintT(<<"after a guard in a step", x, y>>)
  IN x = 3 /\ T /\ U
NextStepsAfterAGuard == Step \/ StepsAfterAGuard
StepsAfterTheStep ==
  LET T == PrintT(<<"after the step in a step", x, y>>)
  IN U /\ T
NextStepsAfterTheStep == Step \/ StepsAfterTheStep
StepsBetweenAssignments ==
  LET T == PrintT(<<"between assignments in a step", x, y>>)
  IN x' = x /\ T /\ y' = y
NextStepsBetweenAssignments == Step \/ StepsBetweenAssignments
StepsBeforeAFalseGuard ==
  LET T == PrintT(<<"before a false guard in a step", x, y>>)
  IN T /\ x = 9 /\ U
NextStepsBeforeAFalseGuard == Step \/ StepsBeforeAFalseGuard
StepsAfterAFalseGuard ==
  LET T == PrintT(<<"after a false guard in a step", x, y>>)
  IN x = 9 /\ T /\ U
NextStepsAfterAFalseGuard == Step \/ StepsAfterAFalseGuard
StepsBeforeFalse ==
  LET T == PrintT(<<"before FALSE in a step", x, y>>)
  IN T /\ FALSE
NextStepsBeforeFalse == Step \/ StepsBeforeFalse
StepsStepUndone ==
  LET T == PrintT(<<"step undone in a step", x, y>>)
  IN x' = x /\ T /\ y' = y /\ FALSE
NextStepsStepUndone == Step \/ StepsStepUndone
StepsContradictedStep ==
  LET T == PrintT(<<"contradicted step in a step", x, y>>)
  IN x' = x /\ x' = 9 /\ T /\ y' = y
NextStepsContradictedStep == Step \/ StepsContradictedStep
StepsExistsBeforeAGuard ==
  LET P(v) == PrintT(<<"exists before a guard in a step", v, x, y>>)
  IN \E i \in 1..3 : P(i) /\ i = 3 /\ U
NextStepsExistsBeforeAGuard == Step \/ StepsExistsBeforeAGuard
StepsExistsAfterAGuard ==
  LET P(v) == PrintT(<<"exists after a guard in a step", v, x, y>>)
  IN \E i \in 1..3 : i = 3 /\ P(i) /\ U
NextStepsExistsAfterAGuard == Step \/ StepsExistsAfterAGuard
StepsExistsUnused ==
  LET T == PrintT(<<"exists unused in a step", x, y>>)
  IN \E i \in 1..3 : T /\ U
NextStepsExistsUnused == Step \/ StepsExistsUnused
StepsForAllSteps ==
  LET P(v) == PrintT(<<"for all steps in a step", v, x, y>>)
  IN (\A i \in 1..2 : P(i)) /\ U
NextStepsForAllSteps == Step \/ StepsForAllSteps
StepsNextValue ==
  LET V(v) == Print(<<"next value in a step", v, x, y>>, v)
  IN x' = V(x) /\ y' = y
NextStepsNextValue == Step \/ StepsNextValue
StepsNextSet ==
  LET V(v) == Print(<<"next set in a step", v, x, y>>, v)
  IN x' \in {V(x)} /\ y' = y
NextStepsNextSet == Step \/ StepsNextSet
StepsNextFilter ==
  LET V(v) == Print(<<"next filter in a step", v, x, y>>, v)
  IN x' = x /\ y' \in {j \in 0..2 : V(j) = y}
NextStepsNextFilter == Step \/ StepsNextFilter
StepsPrimed ==
  LET P(v) == PrintT(<<"primed in a step", v, x, y>>)
  IN U /\ P(x')
NextStepsPrimed == Step \/ StepsPrimed
StepsBothBranches ==
  LET T == PrintT(<<"both branches in a step", x, y>>)
  IN U /\ (T \/ T)
NextStepsBothBranches == Step \/ StepsBothBranches
StepsTrueBranch ==
  LET T == PrintT(<<"true branch in a step", x, y>>)
  IN U /\ (TRUE \/ T)
NextStepsTrueBranch == Step \/ StepsTrueBranch
StepsIfCondition ==
  LET T == PrintT(<<"if condition in a step", x, y>>)
  IN (IF T THEN U ELSE FALSE)
NextStepsIfCondition == Step \/ StepsIfCondition
StepsIfBranches ==
  LET T == PrintT(<<"if branches in a step", x, y>>)
  IN (IF x = 3 THEN T /\ U ELSE FALSE)
NextStepsIfBranches == Step \/ StepsIfBranches
StepsLetUnused ==
  LET T == PrintT(<<"let unused in a step", x, y>>)
  IN LET u == T IN U
NextStepsLetUnused == Step \/ StepsLetUnused
StepsLetValue ==
  LET V(v) == Print(<<"let value in a step", v, x, y>>, v)
  IN LET u == V(x) IN x' = u /\ y' = y
NextStepsLetValue == Step \/ StepsLetValue
StepsLetTwice ==
  LET V(v) == Print(<<"let twice in a step", v, x, y>>, v)
  IN LET u == V(0) IN x' = x + u /\ y' = y + u
NextStepsLetTwice == Step \/ StepsLetTwice
StepsArgumentUnused ==
  LET T == PrintT(<<"argument unused in a step", x, y>>)
  IN IgnoreStep(T)
NextStepsArgumentUnused == Step \/ StepsArgumentUnused
StepsArgumentTwice ==
  LET V(v) == Print(<<"argument twice in a step", v, x, y>>, v)
  IN StepBy(V(0))
NextStepsArgumentTwice == Step \/ StepsArgumentTwice
StepsCase ==
  LET T == PrintT(<<"case in a step", x, y>>)
  IN (CASE x = 3 -> T /\ U [] OTHER -> FALSE)
NextStepsCase == Step \/ StepsCase
StepsUnchangedItem ==
  LET V(v) == Print(<<"unchanged item in a step", v, x, y>>, v)
  IN UNCHANGED x /\ y' = V(y)
NextStepsUnchangedItem == Step \/ StepsUnchangedItem
StepsFunctionItem ==
  LET V(v) == Print(<<"function item in a step", v, x, y>>, v)
  IN x' = [i \in 0..4 |-> V(i)][x] /\ y' = y
NextStepsFunctionItem == Step \/ StepsFunctionItem
StepsRecordItem ==
  LET V(v) == Print(<<"record item in a step", v, x, y>>, v)
  IN x' = [p |-> V(9), q |-> x].q /\ y' = y
NextStepsRecordItem == Step \/ StepsRecordItem
StepsGuardedSet ==
  LET V(v) == Print(<<"guarded set in a step", v, x, y>>, v)
  IN \E i \in {j \in 1..3 : V(j) = 2} : U
NextStepsGuardedSet == Step \/ StepsGuardedSet
StepsNestedExists ==
  LET P(v) == PrintT(<<"nested exists in a step", v, x, y>>)
  IN \E i \in 1..2 : P(i) /\ \E j \in 1..2 : j = i /\ P(j) /\ U
NextStepsNestedExists == Step \/ StepsNestedExists
StepsAlwaysInRange ==
  LET V(v) == Print(<<"always in range in a step", v, x, y>>, v)
  IN V(x) < 100 /\ U
NextStepsAlwaysInRange == Step \/ StepsAlwaysInRange
StepsNegatedGuard ==
  LET T == PrintT(<<"negated guard in a step", x, y>>)
  IN ~(T /\ x = 9) /\ U
NextStepsNegatedGuard == Step \/ StepsNegatedGuard
StepsImplied ==
  LET T == PrintT(<<"implied in a step", x, y>>)
  IN (x = 3 => T) /\ U
NextStepsImplied == Step \/ StepsImplied
StepsSameTwice ==
  LET T == PrintT(<<"same twice in a step", x, y>>)
  IN T /\ T /\ U
NextStepsSameTwice == Step \/ StepsSameTwice
====
