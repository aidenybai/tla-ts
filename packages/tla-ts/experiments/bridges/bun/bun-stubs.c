// Bun's C++ answers these for ahead-of-time compiled frames, which this library has none of.
#include <stdint.h>
int64_t Bun__AOT__offsetInCode(const void *address) { (void)address; return -1; }
int64_t Bun__AOT__frameAtReturnAddress(const void *address) { (void)address; return -1; }
