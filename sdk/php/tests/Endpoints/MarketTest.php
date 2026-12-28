<?php

namespace CryptoNews\Tests\Endpoints;

use CryptoNews\Endpoints\Market;
use CryptoNews\Models\Price;
use CryptoNews\Models\Response;
use CryptoNews\Tests\TestCase;

class MarketTest extends TestCase
{
    public function testPricesReturnsPriceModels(): void
    {
        $http = $this->mockHttp([
            'coins' => [
                [
                    'symbol' => 'btc',
                    'current_price' => 100000,
                    'price_change_percentage_24h' => 2.5,
                    'market_cap' => 2000000000000,
                    'total_volume' => 50000000000,
                ],
                ['symbol' => 'usdt', 'current_price' => 1],
                ['symbol' => 'eth', 'current_price' => 5000, 'price_change_percentage_24h' => -1.2],
            ],
        ]);
        $market = new Market($http);
        $prices = $market->prices('BTC,ETH');

        $this->assertCount(2, $prices);
        $this->assertInstanceOf(Price::class, $prices[0]);
        $this->assertSame('BTC', $prices[0]->symbol);
        $this->assertSame(100000.0, $prices[0]->price);
        $this->assertSame(2.5, $prices[0]->change24h);
        $this->assertNull($prices[1]->marketCap);
    }

    public function testFearGreedReturnsResponse(): void
    {
        $http = $this->mockHttp(['current' => ['value' => 72, 'valueClassification' => 'Greed']]);
        $market = new Market($http);
        $response = $market->fearGreed();

        $this->assertInstanceOf(Response::class, $response);
        $this->assertSame(72, $response->get('current')['value']);
        $this->assertSame('Greed', $response->get('current')['valueClassification']);
    }

    public function testTrendingReturnsResponse(): void
    {
        $http = $this->mockHttp(['trending' => [['topic' => 'Solana', 'count' => 150]]]);
        $market = new Market($http);
        $response = $market->trending(10);

        $this->assertInstanceOf(Response::class, $response);
        $this->assertSame('Solana', $response->get('trending')[0]['topic']);
    }
}
