// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

// A small Go client for the cryptocurrency.cv API. Standard library only.
//
//	go run client.go
//
// CRYPTO_NEWS_API_KEY is optional. Keys raise the limits and are sold at
// https://cryptocurrency.cv/keys
//
// The full list of endpoints is at https://cryptocurrency.cv/llms-full.txt. Any of
// them can be read with Client.Get.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

const defaultBaseURL = "https://cryptocurrency.cv"

// Client calls the API.
type Client struct {
	BaseURL string
	APIKey  string // optional
	HTTP    *http.Client
}

// NewClient returns a client. apiKey may be empty.
func NewClient(apiKey string) *Client {
	return &Client{
		BaseURL: defaultBaseURL,
		APIKey:  apiKey,
		HTTP:    &http.Client{Timeout: 60 * time.Second},
	}
}

// APIError is an answer with an error status.
type APIError struct {
	Status int
	Body   string
}

func (e *APIError) Error() string { return fmt.Sprintf("API answered %d: %s", e.Status, e.Body) }

// Get reads path with the given query and decodes the JSON answer into result.
// Empty query values are left out.
func (c *Client) Get(path string, query map[string]string, result any) error {
	values := url.Values{}
	for name, value := range query {
		if value != "" {
			values.Set(name, value)
		}
	}
	req, err := http.NewRequest(http.MethodGet, c.BaseURL+path+"?"+values.Encode(), nil)
	if err != nil {
		return err
	}
	if c.APIKey != "" {
		req.Header.Set("X-API-Key", c.APIKey)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return &APIError{Status: resp.StatusCode, Body: string(body)}
	}
	return json.NewDecoder(resp.Body).Decode(result)
}

// Article is one news item.
type Article struct {
	Title       string    `json:"title"`
	Link        string    `json:"link"`
	Description string    `json:"description"`
	PubDate     time.Time `json:"pubDate"`
	Source      string    `json:"source"`
	SourceKey   string    `json:"sourceKey"`
	Category    string    `json:"category"`
}

type articlesResponse struct {
	Articles []Article `json:"articles"`
}

// News returns the latest articles, at most 3 without a key. category and source may be empty.
func (c *Client) News(limit int, category, source string) ([]Article, error) {
	var r articlesResponse
	err := c.Get("/api/news", map[string]string{
		"limit": strconv.Itoa(limit), "category": category, "source": source,
	}, &r)
	return r.Articles, err
}

// Search returns recent articles that mention query.
func (c *Client) Search(query string, limit int) ([]Article, error) {
	var r articlesResponse
	err := c.Get("/api/search", map[string]string{"q": query, "limit": strconv.Itoa(limit)}, &r)
	return r.Articles, err
}

// ArchivedArticle is one item of the archive.
type ArchivedArticle struct {
	Title   string   `json:"title"`
	Link    string   `json:"link"`
	PubDate string   `json:"pub_date"`
	Source  string   `json:"source"`
	Tickers []string `json:"tickers"`
}

// Archive returns archived articles between two dates (YYYY-MM-DD) and how many match in all.
// The archive runs from September 2017 to December 2025.
func (c *Client) Archive(start, end, ticker string, limit int) ([]ArchivedArticle, int, error) {
	var r struct {
		Total    int               `json:"total"`
		Articles []ArchivedArticle `json:"articles"`
	}
	err := c.Get("/api/archive", map[string]string{
		"start_date": start, "end_date": end, "ticker": ticker, "limit": strconv.Itoa(limit),
	}, &r)
	return r.Articles, r.Total, err
}

// Topic is a trending topic.
type Topic struct {
	Topic     string `json:"topic"`
	Count     int    `json:"count"`
	Sentiment string `json:"sentiment"`
}

// Trending returns topics by number of mentions.
func (c *Client) Trending(limit int) ([]Topic, error) {
	var r struct {
		Trending []Topic `json:"trending"`
	}
	err := c.Get("/api/trending", map[string]string{"limit": strconv.Itoa(limit)}, &r)
	return r.Trending, err
}

// Price is a price in US dollars.
type Price struct {
	USD       float64 `json:"usd"`
	MarketCap float64 `json:"usd_market_cap"`
	Volume24h float64 `json:"usd_24h_vol"`
	Change24h float64 `json:"usd_24h_change"`
}

// Prices returns prices by CoinGecko id, such as "bitcoin". At most 3 coins without a key.
func (c *Client) Prices(coins ...string) (map[string]Price, error) {
	r := map[string]Price{}
	err := c.Get("/api/prices", map[string]string{"coins": strings.Join(coins, ",")}, &r)
	return r, err
}

// Candle is one interval of a price chart. Timestamp is in milliseconds.
type Candle struct {
	Timestamp int64   `json:"timestamp"`
	Open      float64 `json:"open"`
	High      float64 `json:"high"`
	Low       float64 `json:"low"`
	Close     float64 `json:"close"`
}

// Candles returns candles for a coin id over 1 to 365 days.
func (c *Client) Candles(coin string, days int) ([]Candle, error) {
	var r []Candle
	err := c.Get("/api/market/ohlc/"+url.PathEscape(coin), map[string]string{"days": strconv.Itoa(days)}, &r)
	return r, err
}

// FearGreed is the Fear and Greed Index, from 0 to 100.
type FearGreed struct {
	Value          int    `json:"value"`
	Classification string `json:"valueClassification"`
}

// FearGreed returns today's index.
func (c *Client) FearGreed() (FearGreed, error) {
	var r struct {
		Current FearGreed `json:"current"`
	}
	err := c.Get("/api/fear-greed", map[string]string{"days": "1"}, &r)
	return r.Current, err
}

// Signal is read from news. It is not financial advice.
type Signal struct {
	Ticker     string  `json:"ticker"`
	Signal     string  `json:"signal"`
	Confidence float64 `json:"confidence"`
	Reasoning  string  `json:"reasoning"`
}

// Signals returns signals for one ticker, or for all when ticker is empty.
func (c *Client) Signals(ticker string) ([]Signal, error) {
	var r struct {
		Signals []Signal `json:"signals"`
	}
	err := c.Get("/api/signals", map[string]string{"ticker": ticker}, &r)
	return r.Signals, err
}

func main() {
	client := NewClient(os.Getenv("CRYPTO_NEWS_API_KEY"))
	if base := os.Getenv("CRYPTO_NEWS_URL"); base != "" {
		client.BaseURL = base
	}

	articles, err := client.News(3, "", "")
	if err != nil {
		log.Fatal(err)
	}
	for _, a := range articles {
		fmt.Printf("%s: %s\n  %s\n", a.Source, a.Title, a.Link)
	}

	prices, err := client.Prices("bitcoin", "ethereum")
	if err != nil {
		log.Fatal(err)
	}
	for coin, p := range prices {
		fmt.Printf("%s: $%.2f (%.2f%% in 24h)\n", coin, p.USD, p.Change24h)
	}

	index, err := client.FearGreed()
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Fear and Greed: %d (%s)\n", index.Value, index.Classification)

	_, total, err := client.Archive("2024-01-01", "2024-01-31", "BTC", 1)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("%d archived BTC articles in January 2024\n", total)
}
