# x402 server settings

Settings for a deployment that charges for its paid endpoints.

| Name | Value | Description |
|------|-------|-------------|
| `X402_PAY_TO` | your EVM address | Wallet that receives the USDC. Setting it switches charging on; there is no default |
| `X402_NETWORK` | `eip155:8453` | Optional. Base is the default in production |
| `X402_FACILITATOR_URL` | `https://facilitator.payai.network` | Optional. Must support the network |
| `X402_TESTNET` | `false` | Optional. `true` uses Base Sepolia and `https://x402.org/facilitator` |

Use a wallet whose key you hold. Payments cannot be reversed or redirected afterwards.

The facilitator pays the gas and may charge the operator for it. PayAI settles a limited number of
payments free per wallet and then needs an account; when it refuses, buyers get a `503`, nothing is
granted, and the server logs `The facilitator could not settle a verified payment`.

Prices are in `src/lib/x402/pricing.ts` and listed in [X402.md](X402.md#paid-endpoints).

## Discovery

- `/.well-known/x402` — x402 discovery document (auto-generated, no config needed)
- `/api/openapi.json` — OpenAPI spec with x402 pricing metadata

## Testing with agentcash

```bash
# Install agentcash MCP (for Claude Code / Claude Desktop)
npx agentcash install

# Deposit USDC to your agentcash wallet
# Then ask Claude to fetch a paid endpoint — agentcash handles payment automatically
```
