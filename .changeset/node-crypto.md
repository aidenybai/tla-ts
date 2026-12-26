---
"tla": patch
---

Runs Node's hashes, HMACs, secret keys and `timingSafeEqual` from `crypto`, so `jsonwebtoken` can sign and verify with HS256, HS384 and HS512. The digests are MD5, SHA-1, SHA-224, SHA-256, SHA-384 and SHA-512. Other digests, ciphers, signatures and PEM keys still stop. This needs Node 26.11.0 or a later release of Node 26. On another Node, `crypto` stops as before.
