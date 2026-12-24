// mbedtls_sha256_* on top of the macOS CommonCrypto library.
#pragma once

#include <CommonCrypto/CommonDigest.h>

#include <cstddef>

struct mbedtls_sha256_context {
  CC_SHA256_CTX cc;
};

inline void mbedtls_sha256_init(mbedtls_sha256_context*) {}
inline void mbedtls_sha256_free(mbedtls_sha256_context*) {}
inline int mbedtls_sha256_starts(mbedtls_sha256_context* ctx, int) { return CC_SHA256_Init(&ctx->cc) == 1 ? 0 : -1; }
inline int mbedtls_sha256_update(mbedtls_sha256_context* ctx, const unsigned char* data, size_t length) {
  return CC_SHA256_Update(&ctx->cc, data, static_cast<CC_LONG>(length)) == 1 ? 0 : -1;
}
inline int mbedtls_sha256_finish(mbedtls_sha256_context* ctx, unsigned char out[32]) {
  return CC_SHA256_Final(out, &ctx->cc) == 1 ? 0 : -1;
}
