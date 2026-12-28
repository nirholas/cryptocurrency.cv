// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

// Pay for a request with x402: USDC on Arbitrum One (eip155:42161).
//
// Payments are currently switched off on cryptocurrency.cv. /api/v1/* answers without
// payment and /api/premium/* answers 503 PAYMENTS_NOT_CONFIGURED without an API key, so
// today this program pays nothing. When the API asks for payment (HTTP 402), the wrapped
// client signs a USDC authorization and sends the request again. The wallet needs USDC but
// no ETH: the facilitator pays the gas.
//
//	go mod init example && go get github.com/x402-foundation/x402/go
//	WALLET_PRIVATE_KEY=0x... go run x402-client.go
//
// Use a wallet that holds only what you are ready to spend.
package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	x402 "github.com/x402-foundation/x402/go"
	x402http "github.com/x402-foundation/x402/go/http"
	evm "github.com/x402-foundation/x402/go/mechanisms/evm/exact/client"
	evmsigners "github.com/x402-foundation/x402/go/signers/evm"
)

// maxPrice is the most this program pays for one request, in USDC units (6 decimals): $0.10.
const maxPrice = 100_000

// underLimit drops payment options above maxPrice. With none left, the request fails.
func underLimit(options []x402.PaymentRequirementsView) []x402.PaymentRequirementsView {
	var kept []x402.PaymentRequirementsView
	for _, option := range options {
		if amount, err := strconv.ParseInt(option.GetAmount(), 10, 64); err == nil && amount <= maxPrice {
			kept = append(kept, option)
		}
	}
	return kept
}

func main() {
	base := os.Getenv("CRYPTO_NEWS_URL")
	if base == "" {
		base = "https://cryptocurrency.cv"
	}

	signer, err := evmsigners.NewClientSignerFromPrivateKey(os.Getenv("WALLET_PRIVATE_KEY"))
	if err != nil {
		log.Fatal("Set WALLET_PRIVATE_KEY: ", err)
	}

	payer := x402.Newx402Client(x402.WithPolicy(underLimit)).
		Register("eip155:42161", evm.NewExactEvmScheme(signer, nil))
	client := x402http.WrapHTTPClientWithPayment(
		&http.Client{Timeout: 60 * time.Second},
		x402http.Newx402HTTPClient(payer),
	)

	resp, err := client.Get(base + "/api/v1/news?limit=5")
	if err != nil {
		log.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		log.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		log.Fatalf("%d: %s", resp.StatusCode, body)
	}

	if resp.Header.Get("PAYMENT-RESPONSE") != "" {
		fmt.Println("Paid")
	} else {
		fmt.Println("No payment was needed")
	}
	fmt.Println(string(body))
}
