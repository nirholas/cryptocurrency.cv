/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * x402 Configuration - SINGLE SOURCE OF TRUTH
 *
 * All x402 configuration constants must be imported from this file.
 * DO NOT define x402 constants anywhere else in the codebase.
 *
 * @module lib/x402/config
 * @see https://docs.x402.org
 */

// =============================================================================
// ENVIRONMENT DETECTION
// =============================================================================

/**
 * Production environment detection
 * Checks Vercel deployment environment first, then NODE_ENV
 */
export const IS_PRODUCTION =
  process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';

/**
 * Testnet mode detection
 * Explicit testnet flag OR non-production environment
 */
export const IS_TESTNET = process.env.X402_TESTNET === 'true' || !IS_PRODUCTION;

/**
 * Development mode detection
 */
export const IS_DEVELOPMENT = process.env.NODE_ENV === 'development';

/**
 * Build-time detection (Next.js build phase)
 * Used to suppress verbose logging during static generation
 */
export const IS_BUILD_TIME =
  process.env.NEXT_PHASE === 'phase-production-build' ||
  process.env.npm_lifecycle_event === 'build' ||
  process.env.CI === 'true' ||
  (process.env.VERCEL === '1' && process.env.VERCEL_ENV === undefined);

// =============================================================================
// NETWORK CONFIGURATION (CAIP-2 Standard)
// =============================================================================

/**
 * Supported network identifiers following CAIP-2 standard
 * @see https://chainagnostic.org/CAIPs/caip-2
 */
export const NETWORKS = {
  // EVM Networks (eip155:chainId)
  BASE_MAINNET: 'eip155:8453',
  BASE_SEPOLIA: 'eip155:84532',
  ARBITRUM: 'eip155:42161',

  // Solana Networks (solana:genesisHash)
  SOLANA_MAINNET: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  SOLANA_DEVNET: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
} as const;

export type NetworkId = (typeof NETWORKS)[keyof typeof NETWORKS];
export type EvmNetworkId = 'eip155:8453' | 'eip155:84532' | 'eip155:42161';
export type SolanaNetworkId =
  | 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
  | 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';

/**
 * Current active network
 * Priority: X402_NETWORK env > production detection > default to testnet
 */
export const CURRENT_NETWORK: NetworkId = (() => {
  // Explicit network override
  if (process.env.X402_NETWORK) {
    return process.env.X402_NETWORK as NetworkId;
  }
  // Base is where x402 wallets and agents hold their USDC
  if (IS_PRODUCTION && !IS_TESTNET) {
    return NETWORKS.BASE_MAINNET;
  }
  // Default to testnet
  return NETWORKS.BASE_SEPOLIA;
})();

/**
 * List of all supported networks for multi-network support
 */
export const SUPPORTED_NETWORKS: NetworkId[] = [
  NETWORKS.BASE_MAINNET,
  NETWORKS.BASE_SEPOLIA,
  NETWORKS.ARBITRUM,
  NETWORKS.SOLANA_MAINNET,
  NETWORKS.SOLANA_DEVNET,
];

// =============================================================================
// FACILITATOR CONFIGURATION
// =============================================================================

/**
 * Known facilitator endpoints
 * Facilitators handle payment verification and settlement
 */
export const FACILITATORS = {
  /** x402.org - Testnet only, no setup required, free */
  X402_ORG: 'https://x402.org/facilitator',

  /** CDP (Coinbase Developer Platform) - Production ready */
  CDP: 'https://api.cdp.coinbase.com/platform/v2/x402',

  /** Sperax - USDC on Arbitrum only (checked 2026-12) */
  SPERAX: 'https://x402.sperax.io',

  /** PayAI - Multi-chain support (Solana, Base, Polygon, Avalanche) */
  PAYAI: 'https://facilitator.payai.network',

  /** x402.rs - Community Rust implementation */
  X402_RS: 'https://facilitator.x402.rs',
} as const;

export type FacilitatorId = keyof typeof FACILITATORS;

/**
 * Active facilitator URL
 * - Production: Coinbase when its API key is set, which also lists routes on
 *   agentic.market; otherwise PayAI, which needs no account
 * - Development: x402.org public facilitator (free, no setup)
 */
export const FACILITATOR_URL: string = (() => {
  // Explicit override
  if (process.env.X402_FACILITATOR_URL) {
    return process.env.X402_FACILITATOR_URL;
  }
  if (IS_PRODUCTION && !IS_TESTNET) {
    if (process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET) return FACILITATORS.CDP;
    return FACILITATORS.PAYAI;
  }
  // Default to x402.org for testing
  return FACILITATORS.X402_ORG;
})();

// =============================================================================
// PAYMENT ADDRESS CONFIGURATION
// =============================================================================

/** The EVM burn address. USDC sent here is destroyed, so it is never a payee. */
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/** True only for a well-formed EVM address that somebody could actually collect from. */
export function isValidPayToAddress(addr?: string | null): addr is `0x${string}` {
  return !!addr && /^0x[a-fA-F0-9]{40}$/.test(addr) && addr.toLowerCase() !== ZERO_ADDRESS;
}

/**
 * Settings that can name the receiving wallet, highest priority first.
 * X402_PAYMENT_ADDRESS is what existing deployments and .env.example use.
 */
const PAY_TO_ENV_VARS = [
  'X402_PAY_TO',
  'X402_RECEIVE_ADDRESS',
  'X402_PAYMENT_ADDRESS',
  'PAYMENT_ADDRESS',
] as const;

/**
 * The wallet x402 payments go to, or null when there is none. Read from the
 * environment on every call.
 *
 * The first setting with a value decides, even when that value is unusable: a
 * typo in X402_PAY_TO turns payments off instead of quietly sending them to
 * whichever wallet a lower-priority setting still names.
 */
export function getReceiveAddress(): `0x${string}` | null {
  for (const name of PAY_TO_ENV_VARS) {
    const value = process.env[name]?.trim();
    if (value) return isValidPayToAddress(value) ? value : null;
  }
  return null;
}

/**
 * True when the deployment has a real wallet to receive x402 payments. Without
 * one a 402 challenge could only name the zero address, so nothing may ask for
 * a payment: a paid endpoint is either free (see isFreeUntilCharging) or
 * answers 503 PAYMENTS_NOT_CONFIGURED.
 */
export function isPaymentsConfigured(): boolean {
  return isValidPayToAddress(getReceiveAddress());
}

/**
 * Endpoints given away until this deployment starts charging. The rest of
 * /api/premium stays closed: it has never been served free.
 */
const FREE_UNTIL_CHARGING = [/^\/api\/v1\//, /^\/api\/premium\/streams\/prices$/];

/**
 * True when a priced endpoint is served free because payments have not been
 * switched on. Setting a wallet switches them on; nothing else has to change.
 *
 * A wallet that is set but unusable does not count as "not switched on": the
 * operator meant to charge, so a typo must not give paid data away.
 */
export function isFreeUntilCharging(endpoint: string): boolean {
  return (
    PAY_TO_ENV_VARS.every((name) => !process.env[name]?.trim()) &&
    FREE_UNTIL_CHARGING.some((pattern) => pattern.test(endpoint))
  );
}

/** True when an endpoint stays closed to callers without an API key until payments are on. */
export function isClosedWithoutPayments(endpoint: string): boolean {
  return (
    endpoint.startsWith('/api/premium/') &&
    !FREE_UNTIL_CHARGING.some((pattern) => pattern.test(endpoint))
  );
}

/**
 * Cache-Control for the data of a priced endpoint. Paid data must stay out of
 * shared caches, which would hand it to callers who did not pay. Free data
 * belongs in them: a cached answer does not use up the caller's rate limit.
 */
export function pricedCacheControl(endpoint: string, seconds: number): string {
  return isFreeUntilCharging(endpoint)
    ? `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 2}`
    : `private, max-age=${seconds}`;
}

/** Alias of isPaymentsConfigured, kept for existing importers. */
export const isX402Configured = isPaymentsConfigured;

/**
 * True when paid endpoints may be served free for local development:
 * X402_ALLOW_FREE_DEV=true, no wallet configured, and never in production.
 */
export function isFreeDevMode(): boolean {
  return (
    process.env.X402_ALLOW_FREE_DEV === 'true' &&
    process.env.NODE_ENV !== 'production' &&
    process.env.VERCEL_ENV !== 'production' &&
    !isPaymentsConfigured()
  );
}

/**
 * Request header the proxy adds once it has settled a payment, so the route
 * does not try to spend the same payment again. The proxy removes any copy a
 * client sends (middleware/api-response).
 */
export const X402_SETTLED_HEADER = 'x-x402-settled';

/**
 * Receiving wallet as resolved when this module loaded.
 *
 * This is ZERO_ADDRESS when no wallet is configured, so it must never be put
 * in a payment document without checking isPaymentsConfigured() first. Prefer
 * getReceiveAddress(), whose null cannot be mistaken for a payee.
 */
export const RECEIVE_ADDRESS: `0x${string}` = getReceiveAddress() ?? ZERO_ADDRESS;

/**
 * Same wallet as RECEIVE_ADDRESS. The two used to be resolved separately, so
 * setting only X402_RECEIVE_ADDRESS switched payments on while the challenges
 * built from this constant still named the zero address.
 */
export const PAYMENT_ADDRESS: `0x${string}` = RECEIVE_ADDRESS;

/**
 * Solana payment receiving address
 */
export const SOLANA_PAYMENT_ADDRESS: string = process.env.X402_SOLANA_PAYMENT_ADDRESS || '';

// Validate payment address in production at runtime only (not during build)
// We use a function that's called at request time, not module load time
export function validatePaymentConfig(): void {
  if (typeof window === 'undefined' && IS_PRODUCTION) {
    if (!isPaymentsConfigured()) {
      const errorMessage = [
        '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
        '[x402] WARNING: no valid receiving wallet is configured!',
        '[x402] Paid endpoints answer 503 until one is set.',
        '[x402] Set X402_PAY_TO to your wallet address.',
        '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      ].join('\n');
      console.error(errorMessage);
    }
  }
}

// =============================================================================
// TOKEN CONFIGURATION
// =============================================================================

/**
 * USDC token addresses by network
 * USDC implements EIP-3009 (transferWithAuthorization) required for x402
 */
export const USDC_ADDRESSES: Record<EvmNetworkId, `0x${string}`> = {
  'eip155:8453': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // Base Mainnet
  'eip155:84532': '0x036CbD53842c5426634e7929541eC2318f3dCF7e', // Base Sepolia
  'eip155:42161': '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', // Arbitrum
};

/**
 * USDs (Sperax USD) token address on Arbitrum
 * Yield-bearing stablecoin using EIP-2612 (permit)
 */
export const USDS_ADDRESS: `0x${string}` = '0xD74f5255D557944cf7Dd0E45FF521520002D5748';

/**
 * Solana USDC addresses by network
 */
export const SOLANA_USDC_ADDRESSES: Record<SolanaNetworkId, string> = {
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // Mainnet
  'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', // Devnet
};

/**
 * Get USDC address for current network
 */
export const USDC_ADDRESS: `0x${string}` =
  USDC_ADDRESSES[CURRENT_NETWORK as EvmNetworkId] || USDC_ADDRESSES['eip155:84532'];

/**
 * EIP-712 domain of the USDC contract, which a payer signs over. Read from the
 * contracts' own name() and version(); a wrong name makes every signature
 * invalid. Only the Base Sepolia deployment calls itself plain "USDC".
 */
export const USDC_DOMAIN: { name: string; version: string } = {
  name: CURRENT_NETWORK === NETWORKS.BASE_SEPOLIA ? 'USDC' : 'USD Coin',
  version: '2',
};

/**
 * Accepted payment assets configuration
 */
export interface PaymentAsset {
  symbol: string;
  address: string;
  decimals: number;
  network: NetworkId;
}

export const ACCEPTED_ASSETS: PaymentAsset[] = [
  {
    symbol: 'USDC',
    address: USDC_ADDRESSES['eip155:8453'],
    decimals: 6,
    network: NETWORKS.BASE_MAINNET,
  },
  {
    symbol: 'USDC',
    address: USDC_ADDRESSES['eip155:84532'],
    decimals: 6,
    network: NETWORKS.BASE_SEPOLIA,
  },
  {
    symbol: 'USDC',
    address: USDC_ADDRESSES['eip155:42161'],
    decimals: 6,
    network: NETWORKS.ARBITRUM,
  },
  {
    symbol: 'USDs',
    address: USDS_ADDRESS,
    decimals: 18,
    network: NETWORKS.ARBITRUM,
  },
];

// =============================================================================
// OWNERSHIP PROOF CONFIGURATION
// =============================================================================

/**
 * Ownership proof for x402scan discovery registration.
 *
 * Proves you control the payTo address by signing the origin URL
 * with the payTo wallet's private key (EIP-191 personal_sign).
 *
 * Generate with: bun run scripts/generate-ownership-proof.ts
 * Set via: X402_OWNERSHIP_PROOF environment variable
 */
export const OWNERSHIP_PROOF: string | undefined = process.env.X402_OWNERSHIP_PROOF;

/**
 * Get ownershipProofs array for discovery documents.
 * Returns undefined if no proof is configured (field is omitted from response).
 */
export function getOwnershipProofs(): string[] | undefined {
  if (!OWNERSHIP_PROOF) return undefined;
  return [OWNERSHIP_PROOF];
}

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Check if x402 payments are properly configured
 */
export function isX402Enabled(): boolean {
  return isPaymentsConfigured();
}

/**
 * Check if a network ID is an EVM network
 */
export function isEvmNetwork(networkId: string): networkId is EvmNetworkId {
  return networkId.startsWith('eip155:');
}

/**
 * Check if a network ID is a Solana network
 */
export function isSolanaNetwork(networkId: string): networkId is SolanaNetworkId {
  return networkId.startsWith('solana:');
}

/**
 * Get human-readable network display name
 */
export function getNetworkDisplayName(networkId: NetworkId = CURRENT_NETWORK): string {
  const names: Record<NetworkId, string> = {
    'eip155:8453': 'Base Mainnet',
    'eip155:84532': 'Base Sepolia (Testnet)',
    'eip155:42161': 'Arbitrum One',
    'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'Solana Mainnet',
    'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': 'Solana Devnet',
  };
  return names[networkId] || networkId;
}

/**
 * Get accepted assets for a specific network
 */
export function getAcceptedAssets(networkId: NetworkId = CURRENT_NETWORK): PaymentAsset[] {
  return ACCEPTED_ASSETS.filter((asset) => asset.network === networkId);
}

/**
 * Get payment address for a specific network
 */
export function getPaymentAddress(networkId: NetworkId = CURRENT_NETWORK): string {
  if (isSolanaNetwork(networkId)) {
    return SOLANA_PAYMENT_ADDRESS;
  }
  return PAYMENT_ADDRESS;
}

/**
 * Get configuration summary for debugging
 */
export function getConfigSummary(): Record<string, unknown> {
  return {
    environment: IS_PRODUCTION ? 'production' : 'development',
    testnet: IS_TESTNET,
    network: CURRENT_NETWORK,
    networkName: getNetworkDisplayName(),
    facilitator: FACILITATOR_URL,
    paymentAddress: getReceiveAddress(),
    usdcAddress: USDC_ADDRESS,
    x402Enabled: isX402Enabled(),
  };
}
