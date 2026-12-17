---- MODULE AtoiOverflow ----
EXTENDS IOUtils, TLC
ASSUME PrintT(atoi("2147483648"))
====
