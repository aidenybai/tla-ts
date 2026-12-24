\* What OpenSSL's TLS offers (s3_lib.c, ssl_ciph.c, t1_lib.c): cipher suites, groups and signature algorithms, and the strings that choose among them.
\* The suites, those of TLS 1.3 first and then the others in the order that OpenSSL prefers before any string.
NodeSuites ==
  <<[name |-> N("TLS_AES_128_GCM_SHA256"), std |-> N("TLS_AES_128_GCM_SHA256"), id |-> 4865, kx |-> "ANY", auth |-> "ANY", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 772, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("TLS_AES_256_GCM_SHA384"), std |-> N("TLS_AES_256_GCM_SHA384"), id |-> 4866, kx |-> "ANY", auth |-> "ANY", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 772, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("TLS_CHACHA20_POLY1305_SHA256"), std |-> N("TLS_CHACHA20_POLY1305_SHA256"), id |-> 4867, kx |-> "ANY", auth |-> "ANY", enc |-> "CHACHA20", mac |-> "AEAD", min |-> 772, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("TLS_AES_128_CCM_SHA256"), std |-> N("TLS_AES_128_CCM_SHA256"), id |-> 4868, kx |-> "ANY", auth |-> "ANY", enc |-> "AES128CCM", mac |-> "AEAD", min |-> 772, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("TLS_AES_128_CCM_8_SHA256"), std |-> N("TLS_AES_128_CCM_8_SHA256"), id |-> 4869, kx |-> "ANY", auth |-> "ANY", enc |-> "AES128CCM8", mac |-> "AEAD", min |-> 772, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("TLS_SHA256_SHA256"), std |-> N("TLS_SHA256_SHA256"), id |-> 49332, kx |-> "ANY", auth |-> "ANY", enc |-> "NULL", mac |-> "SHA256", min |-> 772, strength |-> "", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 0],
    [name |-> N("TLS_SHA384_SHA384"), std |-> N("TLS_SHA384_SHA384"), id |-> 49333, kx |-> "ANY", auth |-> "ANY", enc |-> "NULL", mac |-> "SHA384", min |-> 772, strength |-> "", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 0],
    [name |-> N("ECDHE-ECDSA-AES256-GCM-SHA384"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384"), id |-> 49196, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-RSA-AES256-GCM-SHA384"), std |-> N("TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384"), id |-> 49200, kx |-> "ECDHE", auth |-> "RSA", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("DHE-RSA-AES256-GCM-SHA384"), std |-> N("TLS_DHE_RSA_WITH_AES_256_GCM_SHA384"), id |-> 159, kx |-> "DHE", auth |-> "RSA", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("DHE-DSS-AES256-GCM-SHA384"), std |-> N("TLS_DHE_DSS_WITH_AES_256_GCM_SHA384"), id |-> 163, kx |-> "DHE", auth |-> "DSS", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-ECDSA-CHACHA20-POLY1305"), std |-> N("TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256"), id |-> 52393, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "CHACHA20", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("ECDHE-RSA-CHACHA20-POLY1305"), std |-> N("TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256"), id |-> 52392, kx |-> "ECDHE", auth |-> "RSA", enc |-> "CHACHA20", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("DHE-RSA-CHACHA20-POLY1305"), std |-> N("TLS_DHE_RSA_WITH_CHACHA20_POLY1305_SHA256"), id |-> 52394, kx |-> "DHE", auth |-> "RSA", enc |-> "CHACHA20", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("ECDHE-ECDSA-AES256-CCM"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_256_CCM"), id |-> 49325, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES256CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("DHE-RSA-AES256-CCM"), std |-> N("TLS_DHE_RSA_WITH_AES_256_CCM"), id |-> 49311, kx |-> "DHE", auth |-> "RSA", enc |-> "AES256CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("ECDHE-ECDSA-ARIA256-GCM-SHA384"), std |-> N("TLS_ECDHE_ECDSA_WITH_ARIA_256_GCM_SHA384"), id |-> 49245, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "ARIA256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-ARIA256-GCM-SHA384"), std |-> N("TLS_ECDHE_RSA_WITH_ARIA_256_GCM_SHA384"), id |-> 49249, kx |-> "ECDHE", auth |-> "RSA", enc |-> "ARIA256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("DHE-RSA-ARIA256-GCM-SHA384"), std |-> N("TLS_DHE_RSA_WITH_ARIA_256_GCM_SHA384"), id |-> 49235, kx |-> "DHE", auth |-> "RSA", enc |-> "ARIA256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("DHE-DSS-ARIA256-GCM-SHA384"), std |-> N("TLS_DHE_DSS_WITH_ARIA_256_GCM_SHA384"), id |-> 49239, kx |-> "DHE", auth |-> "DSS", enc |-> "ARIA256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ADH-AES256-GCM-SHA384"), std |-> N("TLS_DH_anon_WITH_AES_256_GCM_SHA384"), id |-> 167, kx |-> "DHE", auth |-> "NULL", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-ECDSA-AES128-GCM-SHA256"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256"), id |-> 49195, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ECDHE-RSA-AES128-GCM-SHA256"), std |-> N("TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256"), id |-> 49199, kx |-> "ECDHE", auth |-> "RSA", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-RSA-AES128-GCM-SHA256"), std |-> N("TLS_DHE_RSA_WITH_AES_128_GCM_SHA256"), id |-> 158, kx |-> "DHE", auth |-> "RSA", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-DSS-AES128-GCM-SHA256"), std |-> N("TLS_DHE_DSS_WITH_AES_128_GCM_SHA256"), id |-> 162, kx |-> "DHE", auth |-> "DSS", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ECDHE-ECDSA-AES128-CCM"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_128_CCM"), id |-> 49324, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES128CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-RSA-AES128-CCM"), std |-> N("TLS_DHE_RSA_WITH_AES_128_CCM"), id |-> 49310, kx |-> "DHE", auth |-> "RSA", enc |-> "AES128CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ECDHE-ECDSA-ARIA128-GCM-SHA256"), std |-> N("TLS_ECDHE_ECDSA_WITH_ARIA_128_GCM_SHA256"), id |-> 49244, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "ARIA128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ECDHE-ARIA128-GCM-SHA256"), std |-> N("TLS_ECDHE_RSA_WITH_ARIA_128_GCM_SHA256"), id |-> 49248, kx |-> "ECDHE", auth |-> "RSA", enc |-> "ARIA128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-RSA-ARIA128-GCM-SHA256"), std |-> N("TLS_DHE_RSA_WITH_ARIA_128_GCM_SHA256"), id |-> 49234, kx |-> "DHE", auth |-> "RSA", enc |-> "ARIA128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-DSS-ARIA128-GCM-SHA256"), std |-> N("TLS_DHE_DSS_WITH_ARIA_128_GCM_SHA256"), id |-> 49238, kx |-> "DHE", auth |-> "DSS", enc |-> "ARIA128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ADH-AES128-GCM-SHA256"), std |-> N("TLS_DH_anon_WITH_AES_128_GCM_SHA256"), id |-> 166, kx |-> "DHE", auth |-> "NULL", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ECDHE-ECDSA-AES128-CCM8"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_128_CCM_8"), id |-> 49326, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES128CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("ECDHE-ECDSA-AES256-CCM8"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_256_CCM_8"), id |-> 49327, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES256CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("DHE-RSA-AES128-CCM8"), std |-> N("TLS_DHE_RSA_WITH_AES_128_CCM_8"), id |-> 49314, kx |-> "DHE", auth |-> "RSA", enc |-> "AES128CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("DHE-RSA-AES256-CCM8"), std |-> N("TLS_DHE_RSA_WITH_AES_256_CCM_8"), id |-> 49315, kx |-> "DHE", auth |-> "RSA", enc |-> "AES256CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("ECDHE-ECDSA-AES256-SHA384"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_256_CBC_SHA384"), id |-> 49188, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES256", mac |-> "SHA384", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-RSA-AES256-SHA384"), std |-> N("TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA384"), id |-> 49192, kx |-> "ECDHE", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA384", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("DHE-DSS-AES256-SHA256"), std |-> N("TLS_DHE_DSS_WITH_AES_256_CBC_SHA256"), id |-> 106, kx |-> "DHE", auth |-> "DSS", enc |-> "AES256", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("DHE-RSA-AES256-SHA256"), std |-> N("TLS_DHE_RSA_WITH_AES_256_CBC_SHA256"), id |-> 107, kx |-> "DHE", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("ECDHE-ECDSA-CAMELLIA256-SHA384"), std |-> N("TLS_ECDHE_ECDSA_WITH_CAMELLIA_256_CBC_SHA384"), id |-> 49267, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "CAMELLIA256", mac |-> "SHA384", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-RSA-CAMELLIA256-SHA384"), std |-> N("TLS_ECDHE_RSA_WITH_CAMELLIA_256_CBC_SHA384"), id |-> 49271, kx |-> "ECDHE", auth |-> "RSA", enc |-> "CAMELLIA256", mac |-> "SHA384", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("DHE-DSS-CAMELLIA256-SHA256"), std |-> N("TLS_DHE_DSS_WITH_CAMELLIA_256_CBC_SHA256"), id |-> 195, kx |-> "DHE", auth |-> "DSS", enc |-> "CAMELLIA256", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("DHE-RSA-CAMELLIA256-SHA256"), std |-> N("TLS_DHE_RSA_WITH_CAMELLIA_256_CBC_SHA256"), id |-> 196, kx |-> "DHE", auth |-> "RSA", enc |-> "CAMELLIA256", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("ADH-AES256-SHA256"), std |-> N("TLS_DH_anon_WITH_AES_256_CBC_SHA256"), id |-> 109, kx |-> "DHE", auth |-> "NULL", enc |-> "AES256", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("ADH-CAMELLIA256-SHA256"), std |-> N("TLS_DH_anon_WITH_CAMELLIA_256_CBC_SHA256"), id |-> 197, kx |-> "DHE", auth |-> "NULL", enc |-> "CAMELLIA256", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("ECDHE-ECDSA-AES128-SHA256"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_128_CBC_SHA256"), id |-> 49187, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ECDHE-RSA-AES128-SHA256"), std |-> N("TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA256"), id |-> 49191, kx |-> "ECDHE", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-DSS-AES128-SHA256"), std |-> N("TLS_DHE_DSS_WITH_AES_128_CBC_SHA256"), id |-> 64, kx |-> "DHE", auth |-> "DSS", enc |-> "AES128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("DHE-RSA-AES128-SHA256"), std |-> N("TLS_DHE_RSA_WITH_AES_128_CBC_SHA256"), id |-> 103, kx |-> "DHE", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("ECDHE-ECDSA-CAMELLIA128-SHA256"), std |-> N("TLS_ECDHE_ECDSA_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 49266, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ECDHE-RSA-CAMELLIA128-SHA256"), std |-> N("TLS_ECDHE_RSA_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 49270, kx |-> "ECDHE", auth |-> "RSA", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-DSS-CAMELLIA128-SHA256"), std |-> N("TLS_DHE_DSS_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 189, kx |-> "DHE", auth |-> "DSS", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-RSA-CAMELLIA128-SHA256"), std |-> N("TLS_DHE_RSA_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 190, kx |-> "DHE", auth |-> "RSA", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ADH-AES128-SHA256"), std |-> N("TLS_DH_anon_WITH_AES_128_CBC_SHA256"), id |-> 108, kx |-> "DHE", auth |-> "NULL", enc |-> "AES128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("ADH-CAMELLIA128-SHA256"), std |-> N("TLS_DH_anon_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 191, kx |-> "DHE", auth |-> "NULL", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ECDHE-ECDSA-AES256-SHA"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_256_CBC_SHA"), id |-> 49162, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES256", mac |-> "SHA1", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("ECDHE-RSA-AES256-SHA"), std |-> N("TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA"), id |-> 49172, kx |-> "ECDHE", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA1", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("DHE-DSS-AES256-SHA"), std |-> N("TLS_DHE_DSS_WITH_AES_256_CBC_SHA"), id |-> 56, kx |-> "DHE", auth |-> "DSS", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("DHE-RSA-AES256-SHA"), std |-> N("TLS_DHE_RSA_WITH_AES_256_CBC_SHA"), id |-> 57, kx |-> "DHE", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("DHE-DSS-CAMELLIA256-SHA"), std |-> N("TLS_DHE_DSS_WITH_CAMELLIA_256_CBC_SHA"), id |-> 135, kx |-> "DHE", auth |-> "DSS", enc |-> "CAMELLIA256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 256],
    [name |-> N("DHE-RSA-CAMELLIA256-SHA"), std |-> N("TLS_DHE_RSA_WITH_CAMELLIA_256_CBC_SHA"), id |-> 136, kx |-> "DHE", auth |-> "RSA", enc |-> "CAMELLIA256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 256],
    [name |-> N("AECDH-AES256-SHA"), std |-> N("TLS_ECDH_anon_WITH_AES_256_CBC_SHA"), id |-> 49177, kx |-> "ECDHE", auth |-> "NULL", enc |-> "AES256", mac |-> "SHA1", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("ADH-AES256-SHA"), std |-> N("TLS_DH_anon_WITH_AES_256_CBC_SHA"), id |-> 58, kx |-> "DHE", auth |-> "NULL", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("ADH-CAMELLIA256-SHA"), std |-> N("TLS_DH_anon_WITH_CAMELLIA_256_CBC_SHA"), id |-> 137, kx |-> "DHE", auth |-> "NULL", enc |-> "CAMELLIA256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 256],
    [name |-> N("ECDHE-ECDSA-AES128-SHA"), std |-> N("TLS_ECDHE_ECDSA_WITH_AES_128_CBC_SHA"), id |-> 49161, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "AES128", mac |-> "SHA1", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("ECDHE-RSA-AES128-SHA"), std |-> N("TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA"), id |-> 49171, kx |-> "ECDHE", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA1", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("DHE-DSS-AES128-SHA"), std |-> N("TLS_DHE_DSS_WITH_AES_128_CBC_SHA"), id |-> 50, kx |-> "DHE", auth |-> "DSS", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("DHE-RSA-AES128-SHA"), std |-> N("TLS_DHE_RSA_WITH_AES_128_CBC_SHA"), id |-> 51, kx |-> "DHE", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("DHE-DSS-CAMELLIA128-SHA"), std |-> N("TLS_DHE_DSS_WITH_CAMELLIA_128_CBC_SHA"), id |-> 68, kx |-> "DHE", auth |-> "DSS", enc |-> "CAMELLIA128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("DHE-RSA-CAMELLIA128-SHA"), std |-> N("TLS_DHE_RSA_WITH_CAMELLIA_128_CBC_SHA"), id |-> 69, kx |-> "DHE", auth |-> "RSA", enc |-> "CAMELLIA128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("AECDH-AES128-SHA"), std |-> N("TLS_ECDH_anon_WITH_AES_128_CBC_SHA"), id |-> 49176, kx |-> "ECDHE", auth |-> "NULL", enc |-> "AES128", mac |-> "SHA1", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("ADH-AES128-SHA"), std |-> N("TLS_DH_anon_WITH_AES_128_CBC_SHA"), id |-> 52, kx |-> "DHE", auth |-> "NULL", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("ADH-CAMELLIA128-SHA"), std |-> N("TLS_DH_anon_WITH_CAMELLIA_128_CBC_SHA"), id |-> 70, kx |-> "DHE", auth |-> "NULL", enc |-> "CAMELLIA128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("ECDHE-ECDSA-NULL-SHA"), std |-> N("TLS_ECDHE_ECDSA_WITH_NULL_SHA"), id |-> 49158, kx |-> "ECDHE", auth |-> "ECDSA", enc |-> "NULL", mac |-> "SHA1", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("ECDHE-RSA-NULL-SHA"), std |-> N("TLS_ECDHE_RSA_WITH_NULL_SHA"), id |-> 49168, kx |-> "ECDHE", auth |-> "RSA", enc |-> "NULL", mac |-> "SHA1", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("AECDH-NULL-SHA"), std |-> N("TLS_ECDH_anon_WITH_NULL_SHA"), id |-> 49173, kx |-> "ECDHE", auth |-> "NULL", enc |-> "NULL", mac |-> "SHA1", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("DHE-PSK-AES256-GCM-SHA384"), std |-> N("TLS_DHE_PSK_WITH_AES_256_GCM_SHA384"), id |-> 171, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("RSA-PSK-AES256-GCM-SHA384"), std |-> N("TLS_RSA_PSK_WITH_AES_256_GCM_SHA384"), id |-> 173, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-PSK-CHACHA20-POLY1305"), std |-> N("TLS_ECDHE_PSK_WITH_CHACHA20_POLY1305_SHA256"), id |-> 52396, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "CHACHA20", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("DHE-PSK-CHACHA20-POLY1305"), std |-> N("TLS_DHE_PSK_WITH_CHACHA20_POLY1305_SHA256"), id |-> 52397, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "CHACHA20", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("RSA-PSK-CHACHA20-POLY1305"), std |-> N("TLS_RSA_PSK_WITH_CHACHA20_POLY1305_SHA256"), id |-> 52398, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "CHACHA20", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("DHE-PSK-AES256-CCM"), std |-> N("TLS_DHE_PSK_WITH_AES_256_CCM"), id |-> 49319, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES256CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("DHE-PSK-ARIA256-GCM-SHA384"), std |-> N("TLS_DHE_PSK_WITH_ARIA_256_GCM_SHA384"), id |-> 49261, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "ARIA256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("RSA-PSK-ARIA256-GCM-SHA384"), std |-> N("TLS_RSA_PSK_WITH_ARIA_256_GCM_SHA384"), id |-> 49263, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "ARIA256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("AES256-GCM-SHA384"), std |-> N("TLS_RSA_WITH_AES_256_GCM_SHA384"), id |-> 157, kx |-> "RSA", auth |-> "RSA", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("AES256-CCM"), std |-> N("TLS_RSA_WITH_AES_256_CCM"), id |-> 49309, kx |-> "RSA", auth |-> "RSA", enc |-> "AES256CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("ARIA256-GCM-SHA384"), std |-> N("TLS_RSA_WITH_ARIA_256_GCM_SHA384"), id |-> 49233, kx |-> "RSA", auth |-> "RSA", enc |-> "ARIA256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("PSK-AES256-GCM-SHA384"), std |-> N("TLS_PSK_WITH_AES_256_GCM_SHA384"), id |-> 169, kx |-> "PSK", auth |-> "PSK", enc |-> "AES256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("PSK-CHACHA20-POLY1305"), std |-> N("TLS_PSK_WITH_CHACHA20_POLY1305_SHA256"), id |-> 52395, kx |-> "PSK", auth |-> "PSK", enc |-> "CHACHA20", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("PSK-AES256-CCM"), std |-> N("TLS_PSK_WITH_AES_256_CCM"), id |-> 49317, kx |-> "PSK", auth |-> "PSK", enc |-> "AES256CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("PSK-ARIA256-GCM-SHA384"), std |-> N("TLS_PSK_WITH_ARIA_256_GCM_SHA384"), id |-> 49259, kx |-> "PSK", auth |-> "PSK", enc |-> "ARIA256GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("DHE-PSK-AES128-GCM-SHA256"), std |-> N("TLS_DHE_PSK_WITH_AES_128_GCM_SHA256"), id |-> 170, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("RSA-PSK-AES128-GCM-SHA256"), std |-> N("TLS_RSA_PSK_WITH_AES_128_GCM_SHA256"), id |-> 172, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-PSK-AES128-CCM"), std |-> N("TLS_DHE_PSK_WITH_AES_128_CCM"), id |-> 49318, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES128CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-PSK-ARIA128-GCM-SHA256"), std |-> N("TLS_DHE_PSK_WITH_ARIA_128_GCM_SHA256"), id |-> 49260, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "ARIA128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("RSA-PSK-ARIA128-GCM-SHA256"), std |-> N("TLS_RSA_PSK_WITH_ARIA_128_GCM_SHA256"), id |-> 49262, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "ARIA128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("AES128-GCM-SHA256"), std |-> N("TLS_RSA_WITH_AES_128_GCM_SHA256"), id |-> 156, kx |-> "RSA", auth |-> "RSA", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("AES128-CCM"), std |-> N("TLS_RSA_WITH_AES_128_CCM"), id |-> 49308, kx |-> "RSA", auth |-> "RSA", enc |-> "AES128CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("ARIA128-GCM-SHA256"), std |-> N("TLS_RSA_WITH_ARIA_128_GCM_SHA256"), id |-> 49232, kx |-> "RSA", auth |-> "RSA", enc |-> "ARIA128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("PSK-AES128-GCM-SHA256"), std |-> N("TLS_PSK_WITH_AES_128_GCM_SHA256"), id |-> 168, kx |-> "PSK", auth |-> "PSK", enc |-> "AES128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("PSK-AES128-CCM"), std |-> N("TLS_PSK_WITH_AES_128_CCM"), id |-> 49316, kx |-> "PSK", auth |-> "PSK", enc |-> "AES128CCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("PSK-ARIA128-GCM-SHA256"), std |-> N("TLS_PSK_WITH_ARIA_128_GCM_SHA256"), id |-> 49258, kx |-> "PSK", auth |-> "PSK", enc |-> "ARIA128GCM", mac |-> "AEAD", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("DHE-PSK-AES128-CCM8"), std |-> N("TLS_PSK_DHE_WITH_AES_128_CCM_8"), id |-> 49322, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES128CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("DHE-PSK-AES256-CCM8"), std |-> N("TLS_PSK_DHE_WITH_AES_256_CCM_8"), id |-> 49323, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES256CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("AES128-CCM8"), std |-> N("TLS_RSA_WITH_AES_128_CCM_8"), id |-> 49312, kx |-> "RSA", auth |-> "RSA", enc |-> "AES128CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("AES256-CCM8"), std |-> N("TLS_RSA_WITH_AES_256_CCM_8"), id |-> 49313, kx |-> "RSA", auth |-> "RSA", enc |-> "AES256CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("PSK-AES128-CCM8"), std |-> N("TLS_PSK_WITH_AES_128_CCM_8"), id |-> 49320, kx |-> "PSK", auth |-> "PSK", enc |-> "AES128CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("PSK-AES256-CCM8"), std |-> N("TLS_PSK_WITH_AES_256_CCM_8"), id |-> 49321, kx |-> "PSK", auth |-> "PSK", enc |-> "AES256CCM8", mac |-> "AEAD", min |-> 771, strength |-> "MEDIUM", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 64],
    [name |-> N("AES256-SHA256"), std |-> N("TLS_RSA_WITH_AES_256_CBC_SHA256"), id |-> 61, kx |-> "RSA", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("CAMELLIA256-SHA256"), std |-> N("TLS_RSA_WITH_CAMELLIA_256_CBC_SHA256"), id |-> 192, kx |-> "RSA", auth |-> "RSA", enc |-> "CAMELLIA256", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 256],
    [name |-> N("AES128-SHA256"), std |-> N("TLS_RSA_WITH_AES_128_CBC_SHA256"), id |-> 60, kx |-> "RSA", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("CAMELLIA128-SHA256"), std |-> N("TLS_RSA_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 186, kx |-> "RSA", auth |-> "RSA", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 771, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-256", bits |-> 128],
    [name |-> N("NULL-SHA256"), std |-> N("TLS_RSA_WITH_NULL_SHA256"), id |-> 59, kx |-> "RSA", auth |-> "RSA", enc |-> "NULL", mac |-> "SHA256", min |-> 771, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("DHE-PSK-AES256-CBC-SHA"), std |-> N("TLS_DHE_PSK_WITH_AES_256_CBC_SHA"), id |-> 145, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("RSA-PSK-AES256-CBC-SHA"), std |-> N("TLS_RSA_PSK_WITH_AES_256_CBC_SHA"), id |-> 149, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("DHE-PSK-AES256-CBC-SHA384"), std |-> N("TLS_DHE_PSK_WITH_AES_256_CBC_SHA384"), id |-> 179, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES256", mac |-> "SHA384", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("RSA-PSK-AES256-CBC-SHA384"), std |-> N("TLS_RSA_PSK_WITH_AES_256_CBC_SHA384"), id |-> 183, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA384", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-PSK-AES256-CBC-SHA"), std |-> N("TLS_ECDHE_PSK_WITH_AES_256_CBC_SHA"), id |-> 49206, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "AES256", mac |-> "SHA1", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("ECDHE-PSK-AES256-CBC-SHA384"), std |-> N("TLS_ECDHE_PSK_WITH_AES_256_CBC_SHA384"), id |-> 49208, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "AES256", mac |-> "SHA384", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("SRP-AES-256-CBC-SHA"), std |-> N("TLS_SRP_SHA_WITH_AES_256_CBC_SHA"), id |-> 49184, kx |-> "SRP", auth |-> "SRP", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "", bits |-> 256],
    [name |-> N("SRP-RSA-AES-256-CBC-SHA"), std |-> N("TLS_SRP_SHA_RSA_WITH_AES_256_CBC_SHA"), id |-> 49185, kx |-> "SRP", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "", bits |-> 256],
    [name |-> N("SRP-DSS-AES-256-CBC-SHA"), std |-> N("TLS_SRP_SHA_DSS_WITH_AES_256_CBC_SHA"), id |-> 49186, kx |-> "SRP", auth |-> "DSS", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 256],
    [name |-> N("DHE-PSK-CAMELLIA256-SHA384"), std |-> N("TLS_DHE_PSK_WITH_CAMELLIA_256_CBC_SHA384"), id |-> 49303, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "CAMELLIA256", mac |-> "SHA384", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("RSA-PSK-CAMELLIA256-SHA384"), std |-> N("TLS_RSA_PSK_WITH_CAMELLIA_256_CBC_SHA384"), id |-> 49305, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "CAMELLIA256", mac |-> "SHA384", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("ECDHE-PSK-CAMELLIA256-SHA384"), std |-> N("TLS_ECDHE_PSK_WITH_CAMELLIA_256_CBC_SHA384"), id |-> 49307, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "CAMELLIA256", mac |-> "SHA384", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("AES256-SHA"), std |-> N("TLS_RSA_WITH_AES_256_CBC_SHA"), id |-> 53, kx |-> "RSA", auth |-> "RSA", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("CAMELLIA256-SHA"), std |-> N("TLS_RSA_WITH_CAMELLIA_256_CBC_SHA"), id |-> 132, kx |-> "RSA", auth |-> "RSA", enc |-> "CAMELLIA256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 256],
    [name |-> N("PSK-AES256-CBC-SHA"), std |-> N("TLS_PSK_WITH_AES_256_CBC_SHA"), id |-> 141, kx |-> "PSK", auth |-> "PSK", enc |-> "AES256", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 256],
    [name |-> N("PSK-AES256-CBC-SHA384"), std |-> N("TLS_PSK_WITH_AES_256_CBC_SHA384"), id |-> 175, kx |-> "PSK", auth |-> "PSK", enc |-> "AES256", mac |-> "SHA384", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("PSK-CAMELLIA256-SHA384"), std |-> N("TLS_PSK_WITH_CAMELLIA_256_CBC_SHA384"), id |-> 49301, kx |-> "PSK", auth |-> "PSK", enc |-> "CAMELLIA256", mac |-> "SHA384", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "SHA-384", bits |-> 256],
    [name |-> N("DHE-PSK-AES128-CBC-SHA"), std |-> N("TLS_DHE_PSK_WITH_AES_128_CBC_SHA"), id |-> 144, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("RSA-PSK-AES128-CBC-SHA"), std |-> N("TLS_RSA_PSK_WITH_AES_128_CBC_SHA"), id |-> 148, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("DHE-PSK-AES128-CBC-SHA256"), std |-> N("TLS_DHE_PSK_WITH_AES_128_CBC_SHA256"), id |-> 178, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "AES128", mac |-> "SHA256", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("RSA-PSK-AES128-CBC-SHA256"), std |-> N("TLS_RSA_PSK_WITH_AES_128_CBC_SHA256"), id |-> 182, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA256", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("ECDHE-PSK-AES128-CBC-SHA"), std |-> N("TLS_ECDHE_PSK_WITH_AES_128_CBC_SHA"), id |-> 49205, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "AES128", mac |-> "SHA1", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("ECDHE-PSK-AES128-CBC-SHA256"), std |-> N("TLS_ECDHE_PSK_WITH_AES_128_CBC_SHA256"), id |-> 49207, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "AES128", mac |-> "SHA256", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("SRP-AES-128-CBC-SHA"), std |-> N("TLS_SRP_SHA_WITH_AES_128_CBC_SHA"), id |-> 49181, kx |-> "SRP", auth |-> "SRP", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("SRP-RSA-AES-128-CBC-SHA"), std |-> N("TLS_SRP_SHA_RSA_WITH_AES_128_CBC_SHA"), id |-> 49182, kx |-> "SRP", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("SRP-DSS-AES-128-CBC-SHA"), std |-> N("TLS_SRP_SHA_DSS_WITH_AES_128_CBC_SHA"), id |-> 49183, kx |-> "SRP", auth |-> "DSS", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("DHE-PSK-CAMELLIA128-SHA256"), std |-> N("TLS_DHE_PSK_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 49302, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("RSA-PSK-CAMELLIA128-SHA256"), std |-> N("TLS_RSA_PSK_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 49304, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("ECDHE-PSK-CAMELLIA128-SHA256"), std |-> N("TLS_ECDHE_PSK_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 49306, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("AES128-SHA"), std |-> N("TLS_RSA_WITH_AES_128_CBC_SHA"), id |-> 47, kx |-> "RSA", auth |-> "RSA", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("CAMELLIA128-SHA"), std |-> N("TLS_RSA_WITH_CAMELLIA_128_CBC_SHA"), id |-> 65, kx |-> "RSA", auth |-> "RSA", enc |-> "CAMELLIA128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("PSK-AES128-CBC-SHA"), std |-> N("TLS_PSK_WITH_AES_128_CBC_SHA"), id |-> 140, kx |-> "PSK", auth |-> "PSK", enc |-> "AES128", mac |-> "SHA1", min |-> 768, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("PSK-AES128-CBC-SHA256"), std |-> N("TLS_PSK_WITH_AES_128_CBC_SHA256"), id |-> 174, kx |-> "PSK", auth |-> "PSK", enc |-> "AES128", mac |-> "SHA256", min |-> 769, strength |-> "HIGH", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 128],
    [name |-> N("PSK-CAMELLIA128-SHA256"), std |-> N("TLS_PSK_WITH_CAMELLIA_128_CBC_SHA256"), id |-> 49300, kx |-> "PSK", auth |-> "PSK", enc |-> "CAMELLIA128", mac |-> "SHA256", min |-> 769, strength |-> "HIGH", isDefault |-> FALSE, isFips |-> FALSE, hash |-> "", bits |-> 128],
    [name |-> N("DHE-PSK-NULL-SHA"), std |-> N("TLS_DHE_PSK_WITH_NULL_SHA"), id |-> 45, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA1", min |-> 768, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("RSA-PSK-NULL-SHA"), std |-> N("TLS_RSA_PSK_WITH_NULL_SHA"), id |-> 46, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "NULL", mac |-> "SHA1", min |-> 768, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("DHE-PSK-NULL-SHA256"), std |-> N("TLS_DHE_PSK_WITH_NULL_SHA256"), id |-> 180, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA256", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("DHE-PSK-NULL-SHA384"), std |-> N("TLS_DHE_PSK_WITH_NULL_SHA384"), id |-> 181, kx |-> "DHEPSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA384", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 0],
    [name |-> N("RSA-PSK-NULL-SHA256"), std |-> N("TLS_RSA_PSK_WITH_NULL_SHA256"), id |-> 184, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "NULL", mac |-> "SHA256", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("RSA-PSK-NULL-SHA384"), std |-> N("TLS_RSA_PSK_WITH_NULL_SHA384"), id |-> 185, kx |-> "RSAPSK", auth |-> "RSA", enc |-> "NULL", mac |-> "SHA384", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 0],
    [name |-> N("ECDHE-PSK-NULL-SHA"), std |-> N("TLS_ECDHE_PSK_WITH_NULL_SHA"), id |-> 49209, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA1", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("ECDHE-PSK-NULL-SHA256"), std |-> N("TLS_ECDHE_PSK_WITH_NULL_SHA256"), id |-> 49210, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA256", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("ECDHE-PSK-NULL-SHA384"), std |-> N("TLS_ECDHE_PSK_WITH_NULL_SHA384"), id |-> 49211, kx |-> "ECDHEPSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA384", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 0],
    [name |-> N("NULL-SHA"), std |-> N("TLS_RSA_WITH_NULL_SHA"), id |-> 2, kx |-> "RSA", auth |-> "RSA", enc |-> "NULL", mac |-> "SHA1", min |-> 768, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("NULL-MD5"), std |-> N("TLS_RSA_WITH_NULL_MD5"), id |-> 1, kx |-> "RSA", auth |-> "RSA", enc |-> "NULL", mac |-> "MD5", min |-> 768, strength |-> "", isDefault |-> TRUE, isFips |-> FALSE, hash |-> "", bits |-> 0],
    [name |-> N("PSK-NULL-SHA"), std |-> N("TLS_PSK_WITH_NULL_SHA"), id |-> 44, kx |-> "PSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA1", min |-> 768, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("PSK-NULL-SHA256"), std |-> N("TLS_PSK_WITH_NULL_SHA256"), id |-> 176, kx |-> "PSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA256", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "", bits |-> 0],
    [name |-> N("PSK-NULL-SHA384"), std |-> N("TLS_PSK_WITH_NULL_SHA384"), id |-> 177, kx |-> "PSK", auth |-> "PSK", enc |-> "NULL", mac |-> "SHA384", min |-> 769, strength |-> "", isDefault |-> TRUE, isFips |-> TRUE, hash |-> "SHA-384", bits |-> 0]>>
NodeModernSuites == SelectSeq([i \in DOMAIN NodeSuites |-> i] @@ <<>>, LAMBDA i : NodeSuites[i].min = 772)
NodeOlderSuites == SelectSeq([i \in DOMAIN NodeSuites |-> i] @@ <<>>, LAMBDA i : NodeSuites[i].min # 772)
NodeCipherBlocks128 == {"AES128", "AES128GCM", "AES128CCM", "AES128CCM8"}
NodeCipherBlocks256 == {"AES256", "AES256GCM", "AES256CCM", "AES256CCM8"}
\* A name for several suites as the fields that it asks for.
NodeSuiteAliases ==
  LET Exchange(names, kinds) == ConcatMap(names, LAMBDA name : <<<<name, [kx |-> kinds]>>>>)
      Proof(names, kinds) == ConcatMap(names, LAMBDA name : <<<<name, [auth |-> kinds]>>>>)
      Both(names, kinds, proofs) == ConcatMap(names, LAMBDA name : <<<<name, [kx |-> kinds, auth |-> proofs]>>>>)
      Cover(name, kinds) == <<<<name, [enc |-> kinds]>>>>
      Code(name, kinds) == <<<<name, [mac |-> kinds]>>>>
      ciphers == {NodeSuites[i].enc : i \in DOMAIN NodeSuites}
      proofs == {NodeSuites[i].auth : i \in DOMAIN NodeSuites}
      Long(size) == IF size = 128 THEN {"ARIA128GCM"} ELSE {"ARIA256GCM"}
  IN Cover(N("ALL"), ciphers \ {"NULL"}) \o Cover(N("COMPLEMENTOFALL"), {"NULL"}) \o <<<<N("COMPLEMENTOFDEFAULT"), [isDefault |-> {FALSE}]>>>>
     \o Exchange(<<N("kRSA")>>, {"RSA"}) \o Exchange(<<N("kEDH"), N("kDHE"), N("DH")>>, {"DHE"}) \o Exchange(<<N("kEECDH"), N("kECDHE"), N("ECDH")>>, {"ECDHE"})
     \o Exchange(<<N("kPSK")>>, {"PSK"}) \o Exchange(<<N("kRSAPSK")>>, {"RSAPSK"}) \o Exchange(<<N("kECDHEPSK")>>, {"ECDHEPSK"}) \o Exchange(<<N("kDHEPSK")>>, {"DHEPSK"}) \o Exchange(<<N("kSRP")>>, {"SRP"})
     \o Proof(<<N("aRSA")>>, {"RSA"}) \o Proof(<<N("aDSS"), N("DSS")>>, {"DSS"}) \o Proof(<<N("aNULL")>>, {"NULL"}) \o Proof(<<N("aECDSA"), N("ECDSA")>>, {"ECDSA"}) \o Proof(<<N("aPSK")>>, {"PSK"})
     \o Proof(<<N("aSRP")>>, {"SRP"}) \o Both(<<N("EDH"), N("DHE")>>, {"DHE"}, proofs \ {"NULL"}) \o Both(<<N("EECDH"), N("ECDHE")>>, {"ECDHE"}, proofs \ {"NULL"}) \o Cover(N("NULL"), {"NULL"})
     \o Both(<<N("RSA")>>, {"RSA"}, {"RSA"}) \o Both(<<N("ADH")>>, {"DHE"}, {"NULL"}) \o Both(<<N("AECDH")>>, {"ECDHE"}, {"NULL"}) \o Exchange(<<N("PSK")>>, {"PSK", "RSAPSK", "ECDHEPSK", "DHEPSK"})
     \o Exchange(<<N("SRP")>>, {"SRP"}) \o Cover(N("eNULL"), {"NULL"}) \o Cover(N("AES128"), NodeCipherBlocks128) \o Cover(N("AES256"), NodeCipherBlocks256) \o Cover(N("AES"), NodeCipherBlocks128 \cup NodeCipherBlocks256)
     \o Cover(N("AESGCM"), {"AES128GCM", "AES256GCM"}) \o Cover(N("AESCCM"), {"AES128CCM", "AES256CCM", "AES128CCM8", "AES256CCM8"}) \o Cover(N("AESCCM8"), {"AES128CCM8", "AES256CCM8"})
     \o Cover(N("CAMELLIA128"), {"CAMELLIA128"}) \o Cover(N("CAMELLIA256"), {"CAMELLIA256"}) \o Cover(N("CAMELLIA"), {"CAMELLIA128", "CAMELLIA256"}) \o Cover(N("CHACHA20"), {"CHACHA20"})
     \o Cover(N("ARIA"), Long(128) \cup Long(256)) \o Cover(N("ARIAGCM"), Long(128) \cup Long(256)) \o Cover(N("ARIA128"), Long(128)) \o Cover(N("ARIA256"), Long(256))
     \o Cover(N("CBC"), {"AES128", "AES256", "CAMELLIA128", "CAMELLIA256"}) \o Code(N("MD5"), {"MD5"}) \o Code(N("SHA1"), {"SHA1"}) \o Code(N("SHA"), {"SHA1"}) \o Code(N("SHA256"), {"SHA256"}) \o Code(N("SHA384"), {"SHA384"})
     \o <<<<N("SSLv3"), [min |-> {768}]>>, <<N("TLSv1"), [min |-> {769}]>>, <<N("TLSv1.0"), [min |-> {769}]>>, <<N("TLSv1.2"), [min |-> {771}]>>, <<N("MEDIUM"), [strength |-> {"MEDIUM"}]>>, <<N("HIGH"), [strength |-> {"HIGH"}]>>,
          <<N("FIPS"), [isFips |-> {TRUE}]>>>>
NodeSuiteFits(suite, asked) == \A field \in DOMAIN asked : suite[field] \in asked[field]
\* One rule on a list of [at, isOn]. Suites that a rule takes away come first when another brings them back.
NodeSuiteRule(list, sign, asked) ==
  LET Fits(entry) == NodeSuiteFits(NodeSuites[entry.at], asked)
      Taken(entry) == Fits(entry) /\ (entry.isOn # (sign = 0))
      moved == SelectSeq(list, Taken)
      kept == SelectSeq(list, LAMBDA entry : ~Taken(entry))
      Marked(isOn) == [i \in DOMAIN moved |-> [moved[i] EXCEPT !.isOn = isOn]] @@ <<>>
  IN CASE sign = 0 -> kept \o Marked(TRUE) [] sign = 45 -> Marked(FALSE) \o kept [] sign = 43 -> kept \o moved [] OTHER -> SelectSeq(list, LAMBDA entry : ~Fits(entry))
NodeSuiteDefault == N("ALL:!COMPLEMENTOFDEFAULT:!eNULL")
NodeSslTls(number, reason) == [NodeSsl(number, N("SSL routines"), N("SSL_"), reason) EXCEPT !.code = N("ERR_SSL_") \o SubSeq(@, 14, Len(@))]
NodeSslCommand == NodeSslTls(N("0A000118"), N("invalid command"))
NodeSslNoSuite == NodeSslTls(N("0A0000B9"), N("no cipher match"))
NodeIsRuleUnit(unit) == unit \in 48..57 \/ unit \in 65..90 \/ unit \in 97..122 \/ unit \in {45, 46, 61, 95}
\* The names that a rule joins, as what they ask for together, or Absent where OpenSSL skips the rule.
NodeSuiteAsked(names) ==
  LET Find(name) ==
        LET own == SelectSeq(NodeOlderSuites, LAMBDA i : NodeSuites[i].name = name \/ NodeSuites[i].std = name)
            alias == SelectSeq(NodeSuiteAliases, LAMBDA pair : pair[1] = name)
        IN IF own # <<>> THEN [id |-> {NodeSuites[own[1]].id}] ELSE IF alias = <<>> THEN Absent ELSE alias[1][2]
      Join(got, name) ==
        LET next == Find(name)
            all == DOMAIN got \cup DOMAIN next
            joined == [field \in all |-> IF field \notin DOMAIN got THEN next[field] ELSE IF field \notin DOMAIN next THEN got[field] ELSE got[field] \cap next[field]] @@ <<>>
        IN IF got = Absent THEN Absent ELSE IF next = Absent THEN Absent ELSE IF \E field \in all : joined[field] = {} THEN Absent ELSE joined
      start == Find(names[1])
  IN WebFold(Join, start, Tail(names))
\* A string's rules on [list, level, isBad].
NodeSuiteRules(got, units) ==
  LET size == WebFirstOf(units, {32, 44, 58, 59}, 1) - 1
      sign == IF units[1] \in {33, 43, 45, 64} THEN units[1] ELSE 0
      from == IF sign = 0 THEN 1 ELSE 2
      Ends(i) == ~(NodeIsRuleUnit(units[i]) \/ (sign # 64 /\ units[i] = 43))
      ends == SelectSeq([i \in 1..(size + 1) |-> i] @@ <<>>, LAMBDA i : IF i < from THEN FALSE ELSE IF i > size THEN TRUE ELSE Ends(i))[1]
      text == SubSeq(units, from, ends - 1)
      names == WebSplitOn(text, 43)
      isBad == text = <<>> \/ \E i \in DOMAIN names : names[i] = <<>> /\ (i = 1 \/ NodeSuiteAsked(SubSeq(names, 1, i - 1)) # Absent)
      asked == NodeSuiteAsked(names)
      \* Another sign may follow a rule at once.
      rest == IF size > 0 /\ ~isBad /\ sign # 64 /\ asked # Absent THEN SubSeq(units, ends, Len(units)) ELSE SubSeq(units, size + 2, Len(units))
      isLevel == Len(text) = 10 /\ FetchStarts(text, N("SECLEVEL="))
      next == IF size = 0 THEN got
              ELSE IF isBad \/ (sign = 64 /\ text # N("STRENGTH") /\ ~(isLevel /\ text[10] \in 48..53)) THEN [got EXCEPT !.isBad = TRUE]
              ELSE IF sign = 64 /\ isLevel THEN [got EXCEPT !.level = text[10] - 48]
              ELSE IF sign = 64 THEN [got EXCEPT !.list = WebFold(LAMBDA list, bits : NodeSuiteRule(list, 43, [bits |-> {bits}]), @, <<256, 128, 64, 0>>)]
              ELSE IF asked = Absent THEN got ELSE [got EXCEPT !.list = NodeSuiteRule(@, sign, asked)]
  IN IF units = <<>> \/ got.isBad THEN got ELSE NodeSuiteRules(next, rest)
NodeSuitesFor(units, level) ==
  LET isDefault == FetchStarts(units, N("DEFAULT"))
      start == [list |-> [i \in DOMAIN NodeOlderSuites |-> [at |-> NodeOlderSuites[i], isOn |-> FALSE]] @@ <<>>, level |-> level, isBad |-> FALSE]
      did == NodeSuiteRules(IF isDefault THEN NodeSuiteRules(start, NodeSuiteDefault) ELSE start, IF isDefault THEN SubSeq(units, 8, Len(units)) ELSE units)
      on == SelectSeq(did.list, LAMBDA entry : entry.isOn)
  IN [suites |-> [i \in DOMAIN on |-> on[i].at] @@ <<>>, level |-> did.level, isBad |-> did.isBad]

\* The groups that both sides may make a secret in: a name, its number, its bits of security and the versions of TLS that it is for.
NodeGroups ==
  LET Row(name, id, bits, first, last) == [name |-> name, id |-> id, bits |-> bits, first |-> first, last |-> last] IN
  <<Row(N("X25519MLKEM768"), 4588, 192, 772, 0), Row(N("x25519"), 29, 128, 769, 0), Row(N("x448"), 30, 224, 769, 0), Row(N("secp256r1"), 23, 128, 769, 0), Row(N("P-256"), 23, 128, 769, 0),
    Row(N("secp384r1"), 24, 192, 769, 0), Row(N("P-384"), 24, 192, 769, 0), Row(N("secp521r1"), 25, 256, 769, 0), Row(N("P-521"), 25, 256, 769, 0), Row(N("ffdhe2048"), 256, 112, 772, 0), Row(N("ffdhe3072"), 257, 128, 772, 0),
    Row(N("MLKEM512"), 512, 128, 772, 0), Row(N("MLKEM768"), 513, 192, 772, 0), Row(N("MLKEM1024"), 514, 256, 772, 0), Row(N("brainpoolP256r1"), 26, 128, 769, 771), Row(N("brainpoolP384r1"), 27, 192, 769, 771),
    Row(N("brainpoolP512r1"), 28, 256, 769, 771), Row(N("brainpoolP256r1tls13"), 31, 128, 772, 0), Row(N("brainpoolP384r1tls13"), 32, 192, 772, 0), Row(N("brainpoolP512r1tls13"), 33, 256, 772, 0),
    Row(N("SecP256r1MLKEM768"), 4587, 192, 772, 0), Row(N("SecP384r1MLKEM1024"), 4589, 256, 772, 0), Row(N("ffdhe4096"), 258, 128, 772, 0), Row(N("ffdhe6144"), 259, 128, 772, 0), Row(N("ffdhe8192"), 260, 192, 772, 0),
    Row(N("sect163k1"), 1, 80, 769, 771), Row(N("sect163r1"), 2, 80, 769, 771), Row(N("sect163r2"), 3, 80, 769, 771), Row(N("sect193r1"), 4, 80, 769, 771), Row(N("sect193r2"), 5, 80, 769, 771), Row(N("sect233k1"), 6, 112, 769, 771),
    Row(N("sect233r1"), 7, 112, 769, 771), Row(N("sect239k1"), 8, 112, 769, 771), Row(N("sect283k1"), 9, 128, 769, 771), Row(N("sect283r1"), 10, 128, 769, 771), Row(N("sect409k1"), 11, 192, 769, 771),
    Row(N("sect409r1"), 12, 192, 769, 771), Row(N("sect571k1"), 13, 256, 769, 771), Row(N("sect571r1"), 14, 256, 769, 771), Row(N("secp160k1"), 15, 80, 769, 771), Row(N("secp160r1"), 16, 80, 769, 771),
    Row(N("secp160r2"), 17, 80, 769, 771), Row(N("secp192k1"), 18, 80, 769, 771), Row(N("secp192r1"), 19, 80, 769, 771), Row(N("P-192"), 19, 80, 769, 771), Row(N("secp224k1"), 20, 112, 769, 771),
    Row(N("secp224r1"), 21, 112, 769, 771), Row(N("P-224"), 21, 112, 769, 771), Row(N("secp256k1"), 22, 128, 769, 771)>>
NodeGroupNamed(units) ==
  LET name == IF WebLower(units) = N("prime256v1") THEN N("secp256r1") ELSE IF WebLower(units) = N("prime192v1") THEN N("secp192r1") ELSE WebLower(units)
      found == SelectSeq(NodeGroups, LAMBDA row : WebLower(row.name) = name) IN IF found = <<>> THEN Absent ELSE found[1]
NodeGroupById(id) == SelectSeq(NodeGroups, LAMBDA row : row.id = id)[1]
NodeGroupDefault == N("?*X25519MLKEM768 / ?*X25519:?secp256r1 / ?X448:?secp384r1:?secp521r1 / ?ffdhe2048:?ffdhe3072")
\* A string of groups as [tuples, shares], whose tuples are lists of numbers, or Absent for one that OpenSSL refuses.
NodeGroupTake(got, given, isInner) ==
  LET item == WebStripSpaces(given)
      marks == WebSkip(item, 1, {42, 45, 63}) - 1
      signs == Range(SubSeq(item, 1, marks))
      name == SubSeq(item, marks + 1, Len(item))
      row == NodeGroupNamed(name)
      isKnown == \E tuple \in Range(got.tuples) : row.id \in Range(tuple)
      Less(list) == SelectSeq(list, LAMBDA id : id # row.id)
      last == Len(got.tuples)
      default == NodeGroupsFrom(got, IF 42 \in signs THEN <<42>> \o NodeGroupDefault ELSE NodeGroupDefault, TRUE)
  IN IF got = Absent THEN Absent ELSE IF Len(item) - marks = 0 \/ Cardinality(signs) # marks THEN Absent
     ELSE IF WebLower(name) = N("default") /\ ~isInner THEN (IF signs \subseteq {42} THEN default ELSE Absent)
     ELSE IF row = Absent THEN (IF 63 \in signs THEN got ELSE Absent)
     ELSE IF 45 \in signs THEN [tuples |-> [i \in 1..last |-> Less(got.tuples[i])] @@ <<>>, shares |-> Less(got.shares)]
     ELSE IF isKnown THEN got ELSE [tuples |-> [got.tuples EXCEPT ![last] = Append(@, row.id)], shares |-> IF 42 \in signs THEN Append(got.shares, row.id) ELSE got.shares]
NodeGroupsFrom(got, units, isInner) ==
  LET tuples == WebSplitOn(units, 47)
      Tuple(acc, i) ==
        LET next == IF i = 1 THEN acc ELSE [acc EXCEPT !.tuples = Append(@, <<>>)] IN IF acc = Absent THEN Absent ELSE WebFold(LAMBDA sum, item : NodeGroupTake(sum, item, isInner), next, WebSplitOn(tuples[i], 58))
  IN WebFold(Tuple, got, [i \in DOMAIN tuples |-> i] @@ <<>>)
NodeGroupsFor(units) ==
  LET did == NodeGroupsFrom([tuples |-> <<<<>>>>, shares |-> <<>>], units, FALSE)
      tuples == SelectSeq(did.tuples, LAMBDA tuple : tuple # <<>>)
  IN IF WebStripSpaces(units) = <<>> THEN [tuples |-> <<>>, shares |-> <<>>] ELSE IF did = Absent THEN Absent ELSE IF Len(did.shares) > 4 THEN Absent
     ELSE [tuples |-> tuples, shares |-> IF did.shares = <<>> /\ tuples # <<>> THEN <<tuples[1][1]>> ELSE did.shares]

\* The signature algorithms: names, number, digest, the key's kind, the scheme of its signature, and the curve that TLS 1.3 ties it to.
NodeSchemes ==
  LET Row(name, other, id, hash, key, padding, curve, isOld) == [name |-> name, other |-> other, id |-> id, hash |-> hash, key |-> key, padding |-> padding, curve |-> curve, isOld |-> isOld] IN
  <<Row(N("ecdsa_secp256r1_sha256"), N("ECDSA+SHA256"), 1027, "SHA-256", "EC", 0, N("prime256v1"), FALSE), Row(N("ecdsa_secp384r1_sha384"), N("ECDSA+SHA384"), 1283, "SHA-384", "EC", 0, N("secp384r1"), FALSE),
    Row(N("ecdsa_secp521r1_sha512"), N("ECDSA+SHA512"), 1539, "SHA-512", "EC", 0, N("secp521r1"), FALSE), Row(N("ed25519"), <<>>, 2055, "", "Ed25519", 0, <<>>, FALSE), Row(N("ed448"), <<>>, 2056, "", "Ed448", 0, <<>>, FALSE),
    Row(N("ecdsa_sha224"), N("ECDSA+SHA224"), 771, "SHA-224", "EC", 0, <<>>, TRUE), Row(N("ecdsa_sha1"), N("ECDSA+SHA1"), 515, "SHA-1", "EC", 0, <<>>, TRUE),
    Row(N("ecdsa_brainpoolP256r1tls13_sha256"), N("ecdsa_brainpoolP256r1_sha256"), 2074, "SHA-256", "EC", 0, N("brainpoolP256r1"), FALSE),
    Row(N("ecdsa_brainpoolP384r1tls13_sha384"), N("ecdsa_brainpoolP384r1_sha384"), 2075, "SHA-384", "EC", 0, N("brainpoolP384r1"), FALSE),
    Row(N("ecdsa_brainpoolP512r1tls13_sha512"), N("ecdsa_brainpoolP512r1_sha512"), 2076, "SHA-512", "EC", 0, N("brainpoolP512r1"), FALSE),
    Row(N("rsa_pss_rsae_sha256"), N("PSS+SHA256"), 2052, "SHA-256", "RSA", 6, <<>>, FALSE), Row(N("rsa_pss_rsae_sha384"), N("PSS+SHA384"), 2053, "SHA-384", "RSA", 6, <<>>, FALSE),
    Row(N("rsa_pss_rsae_sha512"), N("PSS+SHA512"), 2054, "SHA-512", "RSA", 6, <<>>, FALSE), Row(N("rsa_pss_pss_sha256"), <<>>, 2057, "SHA-256", "RSA-PSS", 6, <<>>, FALSE),
    Row(N("rsa_pss_pss_sha384"), <<>>, 2058, "SHA-384", "RSA-PSS", 6, <<>>, FALSE), Row(N("rsa_pss_pss_sha512"), <<>>, 2059, "SHA-512", "RSA-PSS", 6, <<>>, FALSE),
    Row(N("rsa_pkcs1_sha256"), N("RSA+SHA256"), 1025, "SHA-256", "RSA", 1, <<>>, FALSE), Row(N("rsa_pkcs1_sha384"), N("RSA+SHA384"), 1281, "SHA-384", "RSA", 1, <<>>, FALSE),
    Row(N("rsa_pkcs1_sha512"), N("RSA+SHA512"), 1537, "SHA-512", "RSA", 1, <<>>, FALSE), Row(N("rsa_pkcs1_sha224"), N("RSA+SHA224"), 769, "SHA-224", "RSA", 1, <<>>, TRUE), Row(N("rsa_pkcs1_sha1"), N("RSA+SHA1"), 513, "SHA-1", "RSA", 1, <<>>, TRUE),
    Row(N("dsa_sha256"), N("DSA+SHA256"), 1026, "SHA-256", "DSA", 0, <<>>, TRUE), Row(N("dsa_sha384"), N("DSA+SHA384"), 1282, "SHA-384", "DSA", 0, <<>>, TRUE), Row(N("dsa_sha512"), N("DSA+SHA512"), 1538, "SHA-512", "DSA", 0, <<>>, TRUE),
    Row(N("dsa_sha224"), N("DSA+SHA224"), 770, "SHA-224", "DSA", 0, <<>>, TRUE), Row(N("dsa_sha1"), N("DSA+SHA1"), 514, "SHA-1", "DSA", 0, <<>>, TRUE),
    Row(N("mldsa44"), <<>>, 2308, "", "ML-DSA-44", 0, <<>>, FALSE), Row(N("mldsa65"), <<>>, 2309, "", "ML-DSA-65", 0, <<>>, FALSE), Row(N("mldsa87"), <<>>, 2310, "", "ML-DSA-87", 0, <<>>, FALSE)>>
NodeSchemeOf(id) == LET found == SelectSeq(NodeSchemes, LAMBDA row : row.id = id) IN IF found = <<>> THEN Absent ELSE found[1]
NodeSchemeDefault == <<2309, 2310, 2308, 1027, 1283, 1539, 2055, 2056, 2074, 2075, 2076, 2057, 2058, 2059, 2052, 2053, 2054, 1025, 1281, 1537, 771, 515, 769, 513, 770, 514, 1026, 1282, 1538>>
\* A string of algorithms as their numbers, <<>> where none is left, or Absent for one that OpenSSL refuses.
NodeSchemesFor(units) ==
  LET Find(name) ==
        LET upper == WebUpper(name)
            parts == WebSplitOn(upper, 43)
            swapped == IF Len(parts) = 2 THEN parts[2] \o <<43>> \o parts[1] ELSE upper
            plain == IF FetchStarts(upper, N("RSA-PSS+")) THEN SubSeq(upper, 5, Len(upper)) ELSE IF Len(swapped) > 8 /\ FetchStarts(swapped, N("RSA-PSS+")) THEN SubSeq(swapped, 5, Len(swapped)) ELSE upper
        IN SelectSeq(NodeSchemes, LAMBDA row : WebUpper(row.name) = upper \/ WebUpper(row.other) \in {upper, plain, swapped})
      Take(got, given) ==
        LET item == WebStripSpaces(given)
            isLoose == IF item = <<>> THEN FALSE ELSE item[1] = 63
            found == Find(IF isLoose THEN Tail(item) ELSE item)
        IN IF got = Absent THEN Absent ELSE IF item = <<>> THEN Absent ELSE IF found = <<>> THEN (IF isLoose THEN got ELSE Absent) ELSE IF found[1].id \in Range(got) THEN got ELSE Append(got, found[1].id)
  IN WebFold(Take, <<>>, WebSplitOn(units, 58))
