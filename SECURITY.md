# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 1.x.x   | :white_check_mark: |

## Reporting a Vulnerability

We take security seriously. If you discover a security vulnerability, please report it responsibly.

### How to Report

1. **DO NOT** open a public GitHub issue for security vulnerabilities
2. Email: security@cryptocurrency.cv (or open a private security advisory)
3. Include:
   - Description of the vulnerability
   - Steps to reproduce
   - Potential impact
   - Suggested fix (if any)

### What to Expect

- **Response time**: Within 48 hours
- **Resolution timeline**: Critical issues within 7 days
- **Credit**: We'll credit you in the fix (unless you prefer anonymity)

### Scope

**In scope:**
- API endpoints (`/api/*`)
- Authentication/authorization issues
- Data exposure vulnerabilities
- Injection attacks (SQL, XSS, etc.)
- Rate limiting bypasses
- CORS misconfigurations

**Out of scope:**
- Third-party dependencies (report to them directly)
- Social engineering attacks
- Physical attacks
- DoS attacks on infrastructure

## Security Measures

This project implements:

- ✅ Security headers (CSP, X-Content-Type-Options, etc.)
- ✅ Rate limiting
- ✅ Input validation and sanitization
- ✅ CORS configuration
- ✅ Dependency scanning (Dependabot)
- ✅ Code scanning (CodeQL)
- ✅ No secrets in code

## Best Practices for Users

When using this API:

1. **Don't store sensitive data** - This is a public API
2. **Implement your own rate limiting** - Be a good citizen
3. **Validate responses** - Don't trust any external data
4. **Use HTTPS** - Always use the HTTPS endpoint

## Contact

For security concerns: Open a [GitHub Security Advisory](https://github.com/nirholas/cryptocurrency.cv/security/advisories/new)

<!-- pq-crypto:start -->
## Cryptography and post-quantum readiness

Reviewed 2026-12-10 against NIST FIPS 203 (ML-KEM), FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA), NIST IR 8547 and NSA CNSA 2.0.

| Area | What this repository uses | Quantum status |
|---|---|---|
| Transport (Node.js) | The Next.js app, the WebSocket server and the x402 facilitator run on Node with the TLS stack bundled in Node. `engines.node` is `^22.20.0 \|\| >=24.5.0` and the Docker images use `node:24-alpine`. | Node 22.20+ and 24.5+ bundle OpenSSL 3.5, which offers the hybrid X25519MLKEM768 key exchange (X25519 plus ML-KEM-768, FIPS 203) by default. Node 18 and 20 are end of life and cannot negotiate it. |
| Transport (SDKs) | The Go (`sdk/go`, Go 1.24), Python (`sdk/python`) and Rust (`sdk/rust`) clients use the platform TLS stack. | Go 1.24+ enables X25519MLKEM768 by default. Python needs an OpenSSL 3.5 build (Debian trixie or Alpine 3.22+). Rust with rustls 0.23 and aws-lc-rs offers it by default. |
| API keys | API keys (`cda_`, tiered keys and `acad_`) are 192 to 256 bits from `crypto.getRandomValues`, and the main ones are stored as SHA-256 hashes. Export job, video job, WebSocket client, MPP payment challenge and anonymous chat ids are `crypto.randomUUID()`. | No `Math.random` is used for credentials or for any id that grants access to data. `Math.random` remains only for UI keys, jitter, sampling and simulations. |
| Web Push | RFC 8291 message encryption (ECDH P-256, HKDF-SHA-256, AES-128-GCM) and RFC 8292 VAPID JWTs signed with ES256, in `src/lib/push-notifications.ts`. | These are fixed by the Web Push standards and the other end is the browser push service, so this repository cannot add a post-quantum hybrid on its own. Quantum-vulnerable until browsers and push services adopt a post-quantum Web Push profile. |
| Social posting | OAuth 1.0a HMAC-SHA1 request signing for the X API in `memescope-monday/lib/x-notification.ts`. | HMAC-SHA1 is required by the X API's OAuth 1.0a scheme. The key is a secret shared with X and never leaves the server. Not a signature this repository verifies. |
| Nostr and EVM keys | Nostr events are signed with BIP-340 Schnorr on secp256k1 (`@noble/curves`). The x402 facilitator and the ownership-proof script sign with secp256k1 ECDSA (viem). Keys come from environment variables and are not committed (only the public Anvil test key and an all-zero placeholder appear in tests and `.env.example`). | Quantum-vulnerable, on the same IR 8547 dates as ECDSA. Only a Nostr or Ethereum protocol change can move these keys. |

Dates that apply: NIST IR 8547 (final, October 2026) deprecates quantum-vulnerable signatures and key establishment (RSA, ECDSA, EdDSA, ECDH) after 2030 and disallows them after 2035, and disallows 112-bit symmetric ciphers in 2030. CNSA 2.0 requires quantum-resistant algorithms in new US National Security System acquisitions from 2027-01-01. AES-256 and SHA-256 or stronger keep their security margin against quantum search.

Report a weakness in this section the same way as any other vulnerability. To re-run the scan: `node scripts/pq-scan.mjs <path-to-this-repo>` from [nirholas/three.ws](https://github.com/nirholas/three.ws).
<!-- pq-crypto:end -->
