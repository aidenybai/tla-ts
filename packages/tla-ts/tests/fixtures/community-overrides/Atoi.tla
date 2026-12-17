---- MODULE Atoi ----
EXTENDS IOUtils, TLC
ASSUME PrintT(<<atoi("42"), atoi("-17"), atoi("+5"), atoi("-0"), atoi("2147483647"), atoi("-2147483648"), atoi("٣٢")>>)
====
