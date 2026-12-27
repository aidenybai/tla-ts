---- MODULE CSV ----
LOCAL INSTANCE Integers
CSVWrite(template, val, file) == TRUE
CSVWriteRecord(record, delim, headers, file) == TRUE
CSVRead(columns, delimiter, file) == TRUE
CSVRecords(file) == CHOOSE n : n \in Nat
====
