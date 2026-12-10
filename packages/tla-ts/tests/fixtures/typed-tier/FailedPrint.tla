---- MODULE FailedPrint ----
EXTENDS Integers, TLC
Bad == IF PrintT(1) THEN CHOOSE x \in {} : TRUE ELSE 0
Test == Bad = 0
ASSUME Test
====
