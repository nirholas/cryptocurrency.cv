<?php

namespace CryptoNews\Endpoints;

use CryptoNews\Http\HttpClient;
use CryptoNews\Models\Price;
use CryptoNews\Models\Response;

class Market
{
    private HttpClient $http;

    public function __construct(HttpClient $http)
    {
        $this->http = $http;
    }

    /**
     * Get prices, largest coins first.
     *
     * Symbols are looked up among the 250 largest coins. Two coins can share a symbol.
     *
     * @param string|null $symbols Comma-separated symbols (e.g., "BTC,ETH"); null for the top 20
     * @return Price[]
     */
    public function prices(?string $symbols = null): array
    {
        $wanted = $symbols === null ? null : array_map('trim', explode(',', strtoupper($symbols)));
        $limit = $wanted === null ? 20 : 250;
        $data = $this->http->get('/api/market/coins', ['limit' => $limit]);

        $prices = [];
        foreach ($data['coins'] ?? [] as $coin) {
            $symbol = strtoupper($coin['symbol'] ?? '');
            if ($wanted !== null && !in_array($symbol, $wanted, true)) {
                continue;
            }
            $prices[] = new Price([
                'symbol' => $symbol,
                'price' => $coin['current_price'] ?? 0,
                'change24h' => $coin['price_change_percentage_24h'] ?? null,
                'marketCap' => $coin['market_cap'] ?? null,
                'volume24h' => $coin['total_volume'] ?? null,
            ]);
        }
        return $prices;
    }

    /**
     * Get the Fear & Greed Index. Today's reading is in the `current` field.
     *
     * @return Response
     */
    public function fearGreed(): Response
    {
        return new Response($this->http->get('/api/fear-greed'));
    }

    /**
     * Get the topics mentioned most in recent news.
     *
     * @param int $limit Maximum results
     * @return Response
     */
    public function trending(int $limit = 10): Response
    {
        return new Response($this->http->get('/api/trending', ['limit' => $limit]));
    }
}
