#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Pay for a request with x402: USDC on Arbitrum One (eip155:42161).

Payments are currently switched off on cryptocurrency.cv. /api/v1/* answers without payment
and /api/premium/* answers 503 PAYMENTS_NOT_CONFIGURED without an API key, so today this
script pays nothing. When the API asks for payment (HTTP 402), the session signs a USDC
authorization and sends the request again. The wallet needs USDC but no ETH: the facilitator
pays the gas.

Install: pip install "x402[evm,requests]"
Run:     WALLET_PRIVATE_KEY=0x... python x402-client.py

Use a wallet that holds only what you are ready to spend.
"""

import os

from eth_account import Account
from x402 import max_amount, x402ClientSync
from x402.http.clients.requests import x402_requests
from x402.mechanisms.evm import EthAccountSigner
from x402.mechanisms.evm.exact import register_exact_evm_client

API_BASE = os.environ.get("CRYPTO_NEWS_URL", "https://cryptocurrency.cv")
NETWORK = "eip155:42161"


def main():
    key = os.environ.get("WALLET_PRIVATE_KEY")
    if not key:
        raise SystemExit("Set WALLET_PRIVATE_KEY")

    client = x402ClientSync()
    register_exact_evm_client(client, EthAccountSigner(Account.from_key(key)), networks=NETWORK)
    # Refuse to sign for more than 10 cents per request. USDC has 6 decimals.
    client.register_policy(max_amount(100_000))

    with x402_requests(client) as session:
        response = session.get(f"{API_BASE}/api/v1/news", params={"limit": 5}, timeout=60)
        response.raise_for_status()
        print("Paid" if "PAYMENT-RESPONSE" in response.headers else "No payment was needed")
        print(response.json())


if __name__ == "__main__":
    main()
