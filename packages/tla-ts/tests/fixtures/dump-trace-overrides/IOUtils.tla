---- MODULE IOUtils ----
LOCAL INSTANCE Integers
Serialize(value, dest, options) ==
  CHOOSE r \in [exitValue : Int, stdout : STRING, stderr : STRING] : TRUE
====
