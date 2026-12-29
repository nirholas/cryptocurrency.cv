# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### License
- **All rights reserved, everywhere** - the About, Pricing, Contact and Terms pages, the RSS feed, 98 translations, 40 translated READMEs, the skills and 12 SDKs still said MIT or open source, against the LICENSE file. Notices for other people's code are unchanged, and so is `x402-facilitator`, which has its own license.
- **Self-hosting needs permission** - the README and the deployment guides now say so above the deploy buttons.

### Integrations
- **Plugin for Grok** - `grok plugin marketplace add nirholas/cryptocurrency.cv` installs the six skills with the hosted MCP server. The same folder now carries the manifest that the Grok and Cursor marketplace reads, a README and a logo.
- **Right tool names in the API skill** - it named only the local server's tools, and nine of those have another name on the hosted one.

### Logo
- **The V is a V again** - in the favicon, app icons, splash screens, share image and plugins its two strokes did not meet, and icons with a Bitcoin sign showed the box of a missing glyph. All are now drawn from one outline of the logo (`pnpm run pwa:icons`).
- **Missing files** - `/logo.png`, which the site's structured data points to, and the images of the mobile app now exist. iPhones get a PNG home-screen icon.

### MCP server
- **A server with only free tools** - `https://cryptocurrency.cv/api/mcp/free` leaves out the tools that can cost money, never quotes a price and keeps the archive to the last 30 days. `/api/mcp` is unchanged.
- **600 tool calls an hour** - the hosted server shared the website's limits, 20 an hour for most tools. An address blocked for repeated refusals can still use the server, and refused tool calls no longer count towards that block.
- **The plugin may be installed** - its license now says so. Its skills tell the assistant to skip an endpoint that asks for payment.

### Limits
- **Partner sites are limited per visitor** - 10,000 requests a day for each address, where all visitors of a site shared one allowance.
- **An API key counts once it is found** - a key that cannot be looked up is treated as no key.

### Payments
- **Paid endpoints are what the site works out itself** - AI answers, sentiment, signals, bulk exports, archive searches with dates older than 30 days and `/api/premium/*` cost $0.01 to $0.10 once `X402_PAY_TO` is set. Headlines, prices, market data, feeds and the rest of `/api/v1` are free. Before, setting a wallet would have charged $0.001 for every endpoint outside a short free list, breaking news and search included.
- **Payments are on Base** - the default network was Arbitrum. The default facilitator is now PayAI, which supports Base; the previous one does not.
- **Only answers are charged for** - the payment used to be taken before the endpoint ran, so an error or a fallback answer cost the same as a real one. It is now checked first and taken last.
- **Agents can pay through MCP** - the hosted server follows the x402 MCP transport: the price comes back as structured content, and the same call with `_meta["x402/payment"]` returns the answer and a receipt.
- **Partner sites pay too** - an `Origin` header naming a partner was enough to skip payment, and any client can send one. Signed partner requests are still free.
- **The API document quotes prices only when they are charged** - without a wallet `/openapi.json` listed paid endpoints that never asked for a payment, and x402scan rejected them all.
- **Paid endpoints always answer with their price** - an address blocked for ignoring rate limits got a 403 instead, which also hit directories that read every endpoint at once.
- **`/api/ai/debate` and `/api/ai/oracle` work again** - a redirect for two old pages also caught these endpoints and sent every call to `/api/ask`.
- **Nobody is asked to pay twice** - when a payment was sent but not yet confirmed, the answer was a new price, which a client may pay as well. The facilitator is now asked a second time, and if the payment is still open the buyer gets its transaction hash instead.
- **Failed payments come with a receipt** - `PAYMENT-RESPONSE` gives the reason and the transaction, as the x402 specification requires.
- **Key upgrades can be paid with any x402 client** - `/api/upgrade` and `/api/keys/upgrade` described their price in a format of their own. `months` is a whole number from 1 to 12.
- **The right packages to pay with** - `/.well-known/agents.json` and `llms.txt` named a Python package and a Go module that are not the official ones, and a code sample that no longer works. An unused browser client for the first x402 version is gone.
- **Listed with the methods they accept** - four premium endpoints that take POST were advertised, with a price, as GET.
- **"Create key" is hidden while keys cannot be stored** - the dashboard button always ended in an error.
- **Agents can find the paid endpoints** - the `PAYMENT-REQUIRED` header now carries the input and output schemas in the x402 bazaar format, where x402scan and payment clients read them. `/openapi.json` is cached for 5 minutes instead of an hour, so a deploy does not leave old prices behind.
- **Payments can settle through Coinbase** - set `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET`. Its facilitator is the one whose payments list a route on agentic.market.
- **No offer the site cannot honour** - the 402 also advertised payment over MPP on Tempo, which nothing here could verify. It is gone.

### Sign-in
- **People stay signed in** - sessions ended after 15 minutes because nothing renewed them. They now last 7 days and renew while the dashboard is open.
- **Limits on sign-in emails** - 3 per address in 15 minutes and 10 a day, and 20 a day from one IP address, counted in the database so they hold across replicas.
- **`ACCOUNTS_DATABASE_URL`** turns on accounts without sending news search and health checks to Postgres. Sign-in also needs `JWT_SECRET` and `RESEND_API_KEY`, and says it is unavailable when one is missing instead of sending a link that fails.
- **Every table is created by `db:migrate`** - it only ran the first migration, and five tables had none.
- **Enterprise keys are not self-service** - the dashboard endpoint accepted `tier: "enterprise"` from any signed-in user. Account responses are also marked `private, no-store`.
- **Made-up keys are anonymous** - without key storage, any key starting with `cda_ent_` or `cda_pro_` was taken for a paid one and skipped a payment check.
- **Signed-in pages stay out of the offline cache** - the service worker kept copies of the dashboard in the browser, also after signing out.
- **Clearer emails** - logo, a button that works in Outlook, and the sign-in link as text. "View All News" and "View Alerts" led to pages that do not exist.

### AI providers
- **OpenRouter answers again** - the free models that respond are tried first, a retired one is gone, and Nemotron no longer spends short answers on hidden reasoning, which cut them off or left them empty.
- **Optional paid fallback** - `OPENROUTER_PAID_MODEL` adds one paid model after every free provider, with a daily and a monthly limit for the whole site (`OPENROUTER_PAID_DAILY_USD`, $1 by default, and `OPENROUTER_PAID_MONTHLY_USD`, $10). The cost of a call is reserved before it is sent, so bursts, timeouts and restarts cannot exceed the limit. Off unless set.

### MCP servers, plugin and skills (4.2.0)
- **Arguments that did nothing are gone, and wrong ones work** - every tool argument now reaches a parameter its endpoint reads. The archive's `bullish` and `bearish` filters return articles, and slow tools wait 25 seconds instead of failing at 10.
- **A key can be sent to the hosted endpoint** as `X-API-Key`, for higher limits.
- **The Claude Code plugin ships the five API skills** (briefing, coin research, sentiment, historical trends, rug-pull check), rewritten against the real endpoints. Before, it had one general skill.
- **Documents for agents match the API** - `llms.txt`, `llms-full.txt`, `agent.json`, SKILLS.md, AGENTS.md, the skills and the integration guides named endpoints, methods and parameters that do not exist. They are corrected, and a test now checks each against the route code. `npm run agents:sync` rewrites the generated parts.

### No invented data
- **`/api/predictions/markets` lists real markets** - it served made-up markets, volumes and a leaderboard, and accepted bets on them. It now returns the open crypto markets on Polymarket, read-only.
- **`/api/citations` no longer lists invented papers** - five made-up studies, credited to named universities, were shown as citing this dataset. Adding papers needs admin access.
- **`/api/keys` no longer hands out keys that do not work** - it also showed every key holder's entries to any caller. It points to `/api/register`.
- **`/api/premium/ai/signals?coin=`** uses the coin, `/api/news/international` accepts Hindi and Persian, and the self-hosted WebSocket server streams prices again.

### Newsletter, exports and prices
- **The newsletter form saves signups** - it reported success, wrote the address to the server log and stored nothing. Addresses are stored now, never logged, and the form says so when no confirmation email could be sent. Subscribing again resends a confirmation that never arrived.
- **No prices for endpoints that do not exist** - `/api/v1`, `/api/premium` and the x402 listings offered 35 paths that answer 404, including the hour, day and week passes. A test now checks every price against the routes.
- **Background exports run** - jobs from `POST /api/export` stayed pending forever, and the download addresses of both export APIs did not exist. Jobs are kept for an hour and are no longer listed to everyone.
- **Exported numbers are right** - `high24h` was the all-time high; Parquet downloads are now real Parquet files.
- **`/api/gas/estimate`** - keeps fees below 1 gwei instead of rounding them to 0, and answers 503 instead of made-up prices when no source responds.
- **Smaller fixes** - `/api/portfolio/benchmark` checks its weights, `/api/sse` streams every requested source, `/api/yields` accepts `project`, and `/api/v1`, tag pages and `/api/ws` no longer point to other sites.

### Alerts, watchlists and stored data
- **Alerts no longer show other people's data** - `/api/alerts` listed the rules and notifications of every user, and `?userId=` returned webhook secrets, bot tokens and Discord URLs. Rules are now reachable by their random id only, credentials are never returned, and the stream sends one user's alerts. A `userId` needs 16 characters.
- **Alerts fire** - nothing ever checked them. `/api/cron/alerts` does so once a minute.
- **`/api/alerts` always lists market alerts** - one saved rule used to replace them for every visitor and for the `get_alerts` tool.
- **Price alerts can be created, and invalid rules are refused** - both answered with an error or an empty success.
- **Alerts, watchlists, newsletter and push subscriptions survive restarts** - without KV they were kept in the memory of one replica. `DATABASE_FILE` stores them in a SQLite file.
- **Every caller has their own watchlist** - callers without a key shared one, and so did keys with the same first characters. Lists saved under a key before this version start empty.

### Fear & Greed, whales and digest
- **`/api/fear-greed` and `/api/v1/fear-greed` report real changes** - the free route computed the trend from only the days asked for, and the paid one always reported a 7-day change of 0. Both read 31 days now. A change or average that cannot be known is `null`. The breakdown says that it is this site's estimate.
- **`/api/whales` takes `coin`** (BTC or ETH) and answers `400` for a coin it cannot read. It ignored the parameter before.
- **`/api/digest` answers from the headlines** when no AI provider is available, instead of `503`.
- **The mobile app's market, chart, sentiment and coin screens load** - they called endpoints that do not exist or expected other field names.

### Hosted MCP server (`/api/mcp` 4.1.0)
- **69 tools (was 47) and 3 prompts** - the hosted endpoint has the tools and prompts of the local package, and accepts its tool names, its argument names and camelCase forms.
- **Results are always valid JSON** - long ones were cut mid-document. They are now shortened by whole items and marked `_truncated`, `_originalItems` and `_returnedItems`.
- **Each client has its own rate limit** - tool calls reached the API from the server's own address, so every client shared one anonymous allowance. They now count against the client that made them.
- **Arguments reach the API** - options for ETH returned BTC, the order book ignored `exchange`, the events calendar was empty by default, and NFT news returned market stats.

### MCP server (`@nirholas/free-crypto-news-mcp` 4.0.1, published 2026-12-10)
- **The package carries `mcpName`**, so the MCP Registry can verify `io.github.nirholas/free-crypto-news` against npm. `server.json` lists 4.0.1.
- **`serverInfo.version` and the User-Agent report the installed release** - both said 4.0.0 from a hardcoded constant; they now read `package.json`. The smoke test checks both and the `server.json` versions.

### Security
- **Server-side fetches can no longer be steered to internal addresses by DNS rebinding** - `safeFetch` checked that a URL's hostname resolved to a public address, but the connection then resolved the name again, so a hostname that answered a public address first and `127.0.0.1` second got through. The address is now checked at connect time, on the same lookup the socket uses.
- **Newsletter tokens stay secret and each one does one job** - `POST /api/newsletter` returned the new subscriber's verification and unsubscribe tokens to whoever submitted the address, so anyone could confirm a stranger's email, and either token was accepted for both verifying and unsubscribing. Tokens now reach the subscriber only by email, each works only for its own action, and subscriber stats need admin auth.
- **Digest emails escape feed content** - article titles, descriptions and sources were placed into the email HTML as is, and `frequency` was taken from the request unchecked, so a crafted value could put markup or links into mail sent from this domain. Feed text is escaped, only `http` and `https` article links are kept, and preferences are checked against the allowed values.
- **Dependencies** - patched cross-spawn (critical), ws, glob and terser to versions without the published advisories. `pnpm audit` reports no known vulnerabilities in the app or the x402 facilitator.
- **API key upgrades now require a settled payment** - `/api/keys/upgrade` sits outside the global x402 gate and treated the mere presence of a payment header as proof of payment, so any free-tier key could be upgraded to enterprise with `x-402-payment: x`. The sibling `/api/upgrade` route had the same flaw by another path: it misread the facilitator's answer and fell back to accepting any well-formed header. Both routes now verify the signed payment against the exact price, recipient and network, then settle it on-chain, and only grant the tier once a transaction exists (verification alone moves no money, and settling also stops one payment being reused). An unreachable facilitator returns `503` rather than granting anything. Thanks to [@chenshj73](https://github.com/chenshj73) for the careful report ([#43](https://github.com/nirholas/cryptocurrency.cv/issues/43)).
- **No payment is ever requested to the zero address** - with no `X402_PAYMENT_ADDRESS` set, the `/api/v1` and `/api/premium` routes still issued payment challenges naming the zero address, which burns any USDC sent to it. Data routes are now served under the anonymous rate limits (as the rest of the API already was), and premium routes and key upgrades answer `503 PAYMENTS_NOT_CONFIGURED`. Follow-up to [#36](https://github.com/nirholas/cryptocurrency.cv/issues/36).
- **Paid requests are served after they are paid for** - the x402 gate settled a payment sent as `PAYMENT-SIGNATURE` and then answered `402`, because it only recognised `X-PAYMENT`; premium routes tried to spend the same payment a second time; and the anonymous rate limit could refuse a request that had already been charged. The gate now goes by the settlement receipt, passes it to the caller in `PAYMENT-RESPONSE`, and tells the route the payment is done. Both header names work.
- **`/api/v1/*` is free until payments are switched on** - with no wallet configured these routes are served free under the anonymous rate limits, and `/api/premium/*` answers `503 PAYMENTS_NOT_CONFIGURED`. Setting `X402_PAY_TO` starts charging for both; a value that is not a usable address closes both instead of giving paid data away. `/.well-known/x402` answers `503` with an empty list until then, and `/api/v1`, `/api/v1/x402`, `/api/billing`, `/api/upgrade` and `/api/premium` no longer show the zero address as the payee.

### Fixed
- **Articles are saved for good** - `/api/cron/archive` could only save to Vercel KV and reported success without it, so on any other host every article was lost once its feed dropped it. It now saves everything the feeds list to `ARTICLE_STORE_DIR` every ten minutes and answers `503` when nothing can be saved. The archive and its totals, article pages, search and the news lists read the saved articles, article links keep working after the story leaves the feeds, and the homepage has a Load More button.
- **The warm cron reached nothing when `NEXT_PUBLIC_APP_URL` was a full URL** - the rest of the app reads it as `https://host`, but the warm route added its own `https://`, so with that value it requested `https://https://host/...` and every warm-up silently failed. It now accepts a full URL or a bare host.
- **`/api/sentiment` keeps answering when the AI providers are out** - every request re-ran the full AI prompt, so one client polling a single asset could spend the provider's whole daily budget, after which every call failed with `503`. One analysis is now shared by all callers for five minutes, the last good one keeps serving for an hour, and with no provider left the endpoint answers from a keyword reading of the same headlines, marked `meta.method: "keyword"` and `meta.degraded: true`. The `asset` filter now matches the ticker exactly (a one-letter symbol used to match nearly every article), and an invalid `asset` answers `400`. [Docs](docs/API.md#get-apisentiment).
- **`/api/narratives` serves the last good analysis during AI outages** instead of `503`, and re-runs the model at most every five minutes.
- **AI outage responses no longer leak provider account details** - the `503` body echoed the raw upstream error, including the AI provider's organization id and token budget. It is logged server-side instead, and the response carries `Retry-After`.
- **`/api/whales`** - failed with `500` whenever its internal request to `/api/whale-alerts` was rate limited, and ignored `min_usd`, so every caller got the default threshold. It now reads the alerts in process, honours `min_usd`, serves the last good alerts during an upstream outage, and answers `502` with `Retry-After` only when nothing is cached.
- **`/api/news/stream` ends connections cleanly** - streams ran until the hosting platform cut them at 300 seconds, mid-response. They now close at 270 seconds with an `event: close`, tell `EventSource` to reconnect after three seconds, and resume from `Last-Event-ID` without resending news you already have. [Docs](docs/API.md#get-apinewsstream).
- **Gas prices no longer depend on Blocknative**, whose gas API shut down on 2026-06-19. Gas is now read from recent blocks with the standard `eth_feeHistory` JSON-RPC method over public RPCs, so it needs no key and works on Ethereum, Base, Arbitrum, Optimism and Polygon. Set `ETHEREUM_RPC_URL` (or the matching variable for another network) to use your own node first. Thanks to [@cmdenney](https://github.com/cmdenney) for flagging the shutdown ([#44](https://github.com/nirholas/cryptocurrency.cv/issues/44)).
- **`/api/v1/gas` serves real prices for every network** - Base, Arbitrum and Optimism were hardcoded constants, and Ethereum and Polygon fell back to made-up numbers whenever their source failed. Every network is now live, networks are fetched in parallel, a network whose sources are all down is listed in `meta.unavailable` instead of being guessed, and an unknown `?network=` returns `400` with the supported list. Polygon's gas token is reported as `POL`.
- **`/api/gas` and the [gas tracker](https://cryptocurrency.cv/gas)** - the endpoint answered in two different shapes depending on which source served it, and the page could only read one of them. Every source now returns the same shape, the last-resort fallback is a live `eth_feeHistory` read instead of fixed 20/30/50 gwei figures, and a total outage returns `503` instead of invented prices.
- **Sub-gwei gas prices read as 0** - mainnet gas is routinely below 1 gwei, and several paths parsed or rounded it to whole numbers. Prices keep their precision, and the gas tracker shows three significant digits.
- **x402 visualizer** - a reference to an undefined variable threw on every simulated transaction.
- **Go SDK install command** - the developers page told users to `go get github.com/nirholas/free-crypto-news/sdk/go`, which fails because the module is published as `github.com/nirholas/cryptocurrency.cv/sdk/go`. That and 50 other links, headers and user agents now use the current repository name.
- **`humans.txt`** - said the project was MIT-licensed and hosted on Vercel, with 24,000 archived articles in 42 languages. It is source-available (all rights reserved), runs on Google Cloud Run, and has 662,000+ archived articles in 68 languages.
- **x402scan discovery** - paid endpoints were listed without usable schemas and failed registration probes. Four shapes disagreed with what the discovery parser reads, and every one of them was silent from the outside:
  - `x-payment-info` used the flat `{ pricingMode, price }` form, which only parses through a legacy fallback. It is now the structured `{ price: { mode, currency, amount }, protocols: [{ x402: {} }] }`.
  - 416 of 418 operations advertised no response schema at all, which x402scan rejects outright.
  - `DELETE`, `PATCH` and `PUT` operations advertised no input schema, because query parameters were only attached to `GET`.
  - The runtime `402` put its input schema at `extensions.bazaar.schema` rather than `schema.properties.input.properties.queryParams`, so a probe reported `SCHEMA_INPUT_MISSING` and `SCHEMA_OUTPUT_MISSING` against every endpoint while both schemas sat three keys away. All 408 paid challenges now validate clean.
  - 59 operations across 54 free-tier paths (`/api/news`, `/api/market/*`, `/api/archive/*`, the RSS and Atom feeds, `/api/mcp` and the rest) were advertised at $0.001 a call while the gate served them free. A probe calls those and gets `200` where the spec promised `402`, which fails them at registration. Paid-versus-free is now read from the same patterns the middleware gate uses, and free operations declare `security: []` with no price and no `402`.
- **`/.well-known/x402`** - returned `outputSchema.output: null` for nearly every resource; it now carries the real response schema.
- **Payment challenges named the wrong host** - `resource.url` and the OpenAPI `servers` entry were built from `NEXT_PUBLIC_APP_URL`, which Next.js inlines at build time. An image built once and deployed to a second hostname kept naming the first one in every challenge it issued, so a self-hoster's clients paid for a resource URL that was not the one they called. Both are now derived from the request, and only from hosts the deployment is configured to answer for, so a spoofed `Host` header can never reach a payment document. Found by the conformance auditor above, running against this codebase.
- **`/api/mcp`** - advertised a generic `{ data }` body no MCP client would send. It now declares the JSON-RPC envelope it actually accepts and the `Mcp-Session-Id` header its `GET` and `DELETE` use.

### Changed
- **Dependencies** - landed the ten open Dependabot updates, including inngest 4 (background jobs migrated to the v4 trigger API with typed events), TypeScript 6, redis 6, isomorphic-dompurify 4, jsdom 30, `@vitejs/plugin-react` 6, `@testing-library/jest-dom` 7, `@types/node` 26 and the grouped minor and patch bumps.

### Added
- **Cloudflare Workers deployment** - the whole site (pages, every API route, crons, ISR, OG images) now also runs on Cloudflare Workers through OpenNext: `bun run cf:build && bun run cf:deploy`. Nothing was removed or switched off to fit, and Vercel, Cloud Run, Railway and Docker deploy from the same commit unchanged: the build rewrites a gitignored copy of the repository, never the source. Crons become Cron Triggers, ISR is stored in R2 with Durable Objects for revalidation, and every outbound fetch refuses private addresses at connect time. [Docs](docs/DEPLOY-CLOUDFLARE.md).
- **Live liquidations on Cloudflare Workers** - the exchange liquidation WebSocket that Node hosts keep open in-process is held on Workers by a Durable Object (`cloudflare/liquidation-stream.ts`), created in the EU jurisdiction because the exchange refuses US connections. It saves its buffer to SQLite every 30 seconds, so a restart loses nothing, and routes read it over RPC. The parsing and buffering code is shared by both hosts (`src/lib/liquidations/binance-stream-core.ts`).
- **Community credits** - everyone who has written code, reported a bug or security issue, or helped other users is now credited by name and contribution in the [README](README.md#-contributors), [CONTRIBUTORS.md](CONTRIBUTORS.md), on [/team](https://cryptocurrency.cv/team) and in `humans.txt`. All four are generated from `src/data/contributors.json` (`npm run contributors:generate`), and a test keeps them in sync. The /team page no longer shows a raw GitHub commit list that included bots and empty commits.
- **[x402 conformance auditor](docs/x402-conformance.md)** - a new tool, endpoint and page that catch the class of x402 bug nothing else looks for. A paid API states its price twice, in two different units, written by two different pieces of code: decimal USD in the discovery document an agent reads before calling, and token atomic units in the `402` challenge it gets at the door. Every existing validator checks each side alone and reports both green while they describe different prices, different protection, or different call shapes.
  - **[`@nirholas/x402-conformance`](sdk/x402-conformance)** - the engine, as a dependency-free package with a CLI. `npx @nirholas/x402-conformance <origin>`. Emits a graded report, JSON, or SARIF 2.1.0 for code scanning; `--fail-on` gates a deploy and `--baseline` catches a regression between two deploys. Nothing it does spends money: every probe is an ordinary unpaid request.
  - **Cross-validation** - the two prices are checked without an asset registry, by recovering the token's decimals from the ratio: an honest pair differs by exactly a power of ten, so a pair that does not is a real disagreement rather than an unknown token. Also checks that paid means paid and free means free, that a dynamic quote stays under its own advertised ceiling, that a fixed quote does not move between calls, and that the payment gate runs before argument validation.
  - **Payability** - a challenge whose `payTo` is the zero address validates against every schema in existence and burns the funds of the first agent that honours it. Nothing else checks for it; this does, and it caps the grade when it finds one.
  - **[/x402/conformance](https://cryptocurrency.cv/x402/conformance)** and **`GET /api/x402/conformance`** - the same engine, hosted. Audit any public origin, get the finding and the fix. The page and the npm package share one implementation, so a grade from the browser and a grade from a terminal cannot disagree.
- **Response schemas for 242 endpoints**, derived from each handler's own success bodies by `scripts/generate-endpoint-metadata.js` rather than hand-written, so they cannot drift from the code. Routes that proxy an upstream payload advertise an open object instead of invented properties.
- **`info.contact.email`** in the OpenAPI document (`X402_CONTACT_EMAIL`, defaulting to the published support address), which lets the origin's ownership be verified.
- **[docs/x402scan-discovery.md](docs/x402scan-discovery.md)** - the discovery contract, where each schema comes from, the audit commands, and the pre-registration checklist.
- **Accurate `info.x-guidance`** - the block agents read as context claimed every endpoint required payment, quoted prices for two free endpoints, and named two routes that do not exist. It now describes the free tier, and a test asserts every path it names resolves.
- **Discovery contract tests** (`src/lib/openapi/__tests__/x402scan-discovery.test.ts`) pinning the exact shapes the parser looks up, so a regression fails the test run instead of surfacing as a silent delisting.

## [1.0.3] - 2026-08-27

Maintenance release: reliability fixes for API consumers and a documentation cleanup.

### Fixed
- **curl and AI-agent requests no longer get 403** - the bot filter blocked non-browser user agents from the free API; scripted clients, curl, and MCP/agent traffic are served again (also reported in [#36](https://github.com/nirholas/cryptocurrency.cv/issues/36)).
- **Empty news feed** - the aggregator returned an empty list when the first provider in the chain failed; the fallback chain now degrades through the remaining sources. Thanks to [@bomzj](https://github.com/bomzj) for the report and the response sample ([#40](https://github.com/nirholas/cryptocurrency.cv/issues/40)).
- **No payment demanded to the zero address** - `/api/search` and other endpoints answered `402` with a challenge whose `payTo` was the zero address, so nobody could pay and anyone who tried would burn the funds. With no `X402_PAYMENT_ADDRESS` configured the payment gate now steps aside and the ordinary anonymous rate limits apply; with one configured, the challenge names the real wallet. Thanks to [@volumevigilante](https://github.com/volumevigilante) for the report and the follow-up checks ([#36](https://github.com/nirholas/cryptocurrency.cv/issues/36)).
- **Sitemap** - regenerated with the correct canonical host and the blog routes, so search engines stop indexing dead URLs.

### Added
- **MCP server restored** - the local stdio server in `mcp/` runs again (`cd mcp && npm install && node index.js`) and a hosted Streamable-HTTP transport is served at `https://cryptocurrency.cv/api/mcp` (`claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp`).
- **Blog post pages** - individual post routes with metadata, OpenGraph tags, and sitemap entries.

### Changed
- **README restructure** - shorter root README with a clear path from "call the API" to SDKs, agents, and self-hosting.
- **Docs deduplication** - `docs/CHANGELOG.md`, `docs/CONTRIBUTING.md`, `docs/SCALABILITY.md`, and `docs/data-sources.md` are now pointers to their canonical copies; `docs/examples.md` merged into `docs/EXAMPLES.md` (removing a case-insensitive filename collision); `docs/README.md` is a short GitHub index and `docs/index.md` the MkDocs landing page; a "Which API doc do I read?" block explains `API.md` vs `API-INVENTORY.md` vs `EXTERNAL-API-ROUTES.md` vs `apis/`; dead package names (`@anthropic-ai/mcp-server-crypto-news`, `@cryptonews/*`, `crypto-news-cli`, `@x402/client`, PyPI `free-crypto-news`) replaced with the real install paths; license wording corrected to source-available / all rights reserved (hosted API free to use); repository URLs updated to `nirholas/cryptocurrency.cv`.

## [1.0.2] - 2026-02-21

### Added

#### AI Intelligence Suite (Feb 2, 2026)
- **9 New AI-Powered API Endpoints** for advanced market intelligence:
  - **News Synthesis** (`/api/ai/synthesize`) - Auto-clusters duplicate articles into comprehensive summaries
  - **Trending Explainer** (`/api/ai/explain`) - AI explains why topics are trending with full context
  - **Portfolio News** (`/api/ai/portfolio-news`) - Scores news by relevance to portfolio holdings
  - **News-Price Correlation** (`/api/ai/correlation`) - Detects correlations between news and price movements
  - **Flash Briefing** (`/api/ai/flash-briefing`) - Ultra-short summaries for voice assistants
  - **Narrative Tracker** (`/api/ai/narratives`) - Tracks narratives through lifecycle phases (emerging → peak → declining)
  - **Cross-Lingual Intelligence** (`/api/ai/cross-lingual`) - Regional sentiment divergence & alpha signal detection
  - **Source Quality Scoring** (`/api/ai/source-quality`) - AI-powered source reliability & clickbait detection
  - **Research Agent** (`/api/ai/research`) - Deep-dive research reports with investment thesis
- **5 New AI Library Modules** in `src/lib/`:
  - `ai-intelligence.ts` - Core intelligence engine for synthesis, trending, portfolio, correlation, flash briefing
  - `cross-lingual-intelligence.ts` - Regional sentiment analysis and alpha signal detection
  - `narrative-tracker.ts` - Narrative lifecycle tracking with market cycle detection
  - `source-quality-scorer.ts` - Source quality scoring with clickbait detection
  - `ai-research-agent.ts` - Research report generation with contrarian opportunity finding
- **Comprehensive Documentation** - Updated API.md, AI-FEATURES.md, FEATURES.md with new endpoints

#### i18n Translation (Feb 2, 2026)
- **Automated Translation Script** (`scripts/translate-all.js`) - Universal translation for 100+ locales
- **Rate-Limit Handling** - Chunked processing with automatic retry logic
- **100 Languages Supported** (including English):
  - **Western European**: English, German, French, Spanish, Portuguese (EU/BR), Italian, Dutch, Danish, Swedish, Norwegian, Finnish, Icelandic
  - **Eastern European**: Russian, Polish, Czech, Slovak, Hungarian, Romanian, Bulgarian, Croatian, Slovenian, Serbian, Bosnian, Macedonian, Ukrainian, Belarusian, Lithuanian, Latvian, Estonian
  - **Middle Eastern**: Arabic, Persian, Hebrew, Turkish, Kurdish, Pashto
  - **South Asian**: Hindi, Bengali, Punjabi, Gujarati, Marathi, Tamil, Telugu, Kannada, Malayalam, Odia, Nepali, Sinhala, Urdu
  - **East Asian**: Japanese, Korean, Chinese (Simplified & Traditional), Mongolian
  - **Southeast Asian**: Vietnamese, Thai, Indonesian, Malay, Filipino, Burmese, Khmer, Lao, Javanese, Sundanese, Cebuano
  - **Central Asian**: Kazakh, Uzbek, Tajik, Kyrgyz, Turkmen, Azerbaijani
  - **African**: Swahili, Amharic, Hausa, Yoruba, Igbo, Zulu, Xhosa, Afrikaans, Malagasy, Kinyarwanda, Somali
  - **Celtic & Regional**: Irish, Scottish Gaelic, Welsh, Basque, Catalan, Galician, Luxembourgish, Frisian, Maltese
  - **Other**: Esperanto, Latin, Armenian, Georgian, Albanian, Yiddish
  - **RTL Support**: Arabic, Persian, Hebrew, Kurdish, Pashto, Urdu, Yiddish
- **Language Selector Component** - New UI component with search, grouping by region, and 100+ language support
- **Browser Detection** - Auto-detect user's preferred language

#### AI Agent Templates (Feb 2, 2026)
- **5 Production-Ready AI Agent Templates** in `examples/agents/`:
  - **Trading Bot** (`trading-bot.py`) - AI-powered trading signal generator:
    - Three strategies: aggressive, moderate, conservative
    - LangChain tools for news fetching and sentiment analysis
    - Rich console output with colored signal tables
    - Market scanning with top coin analysis
  - **Research Assistant** (`research-assistant.py`) - Deep crypto research:
    - Interactive mode with follow-up questions
    - Multi-depth research (quick/standard/deep)
    - Report generation with markdown export
    - Source citation tracking
  - **Alert Bot** (`alert-bot.py`) - Real-time news alerts:
    - Keyword-based filtering
    - Multi-channel delivery (Telegram, Discord, Slack, Webhook)
    - Whale movement tracking
    - Configurable cooldowns
  - **Digest Bot** (`digest-bot.py`) - Scheduled AI news digests:
    - Hourly/daily/weekly frequencies
    - HTML email templates with executive summaries
    - APScheduler for cron-based delivery
    - Multi-format output (Markdown, HTML, JSON)
  - **Sentiment Tracker** (`sentiment-tracker.py`) - Live sentiment dashboard:
    - VADER + LLM hybrid sentiment scoring
    - Real-time terminal dashboard with Rich
    - Historical trend visualization with plotext
    - Alert triggers on significant changes

#### UI/UX Improvements (Feb 2, 2026)
- **Page Loading Skeletons** - Comprehensive skeleton loading states for smooth navigation:
  - Homepage skeleton with hero, categories, news grid, and sidebar
  - Search page skeleton with filters and results
  - Article page skeleton with breadcrumbs, header, and content
  - Category page skeleton with filters and pagination
  - Developers page skeleton with hero and tabs
  - Markets page skeleton (already existed)
- **Swipe-to-Close Mobile Navigation** - Touch gesture support for mobile menu:
  - Swipe right to close (80px threshold or 0.3px/ms velocity)
  - Visual swipe indicator bar
  - Smooth transform animation during gesture
- **News Card Action Buttons** - Quick actions on hover/touch:
  - Bookmark button with visual feedback
  - Share button with Web Share API + clipboard fallback
  - "Link copied!" toast confirmation
- **Horizontal Scroll Indicators** - `ScrollIndicator` component:
  - Fade gradients on scroll edges
  - Arrow buttons that appear when content is scrollable
  - Scroll-snap support for smooth scrolling
  - Applied to categories navigation on homepage
- **Standardized Animation System** - Consistent animation timing:
  - CSS custom properties: `--duration-fast` (150ms), `--duration-normal` (200ms), `--duration-slow` (300ms)
  - Utility classes: `.transition-fast`, `.transition-normal`, `.transition-slow`
  - Pre-built transitions: `.transition-colors-fast`, `.transition-all-normal`
  - Entrance/exit animations: `.animate-enter`, `.animate-exit`
  - `prefers-reduced-motion` accessibility support

#### Status Page & Developer Portal (Feb 2, 2026)
- **System Status Page** - Real-time health dashboard at `/status`:
  - Service status indicators (API, Cache, External APIs, x402)
  - System metrics (version, uptime, sources, articles)
  - API endpoints table with status badges
  - Top news sources with activity indicators
- **Redesigned Developer Portal** - Complete rewrite at `/developers`:
  - Interactive API playground with live testing
  - Multi-language code examples (cURL, JavaScript, Python, Go)
  - Filterable endpoints table (All/Free/AI/Market)
  - SDK installation cards with copy buttons
  - API key management with modal
  - Modern dark gradient design with Framer Motion animations

#### SEO & URL Improvements (Jan 24, 2026)
- **SEO-Friendly Article Slugs** - Article URLs now use readable slugs like `/article/bitcoin-hits-new-ath-2026-01-24` instead of hash IDs
- **Backwards Compatibility** - Both legacy hash IDs and new slugs work, enabling gradual migration
- **Tags System** - Comprehensive 50+ tag taxonomy for crypto news with:
  - Tags index page at `/tags` with category navigation
  - Individual tag pages at `/tags/{slug}` for Bitcoin, Ethereum, DeFi, NFTs, etc.
  - Auto-tagging based on article content
  - Tag-based structured data for Google
- **Enhanced Structured Data**:
  - `APIStructuredData` - SoftwareApplication schema for developer pages
  - `CryptoAssetStructuredData` - FinancialProduct schema for coin pages
  - `VideoStructuredData` - VideoObject schema for video embeds
  - Tag page CollectionPage schema
- **hreflang Alternate Links** - `AlternateLinks` component for international SEO with 18 locale support
- **SEO Image Component** - `SEOImage` wrapper with required alt text, fallback handling, and captions
- **SEO Utilities** - `src/lib/seo.ts` with metadata generators for articles, coins, and categories
- **Google Search Console** - Verification endpoint at `/google[token].html`
- **News Sitemap** - Google News-specific sitemap at `/news-sitemap.xml` with hreflang alternates
- **Robots.txt Improvements** - Multiple sitemaps, AI bot rules (GPTBot, ChatGPT-User)
- **Article Bookmarks** - Save articles for later with localStorage persistence
- **View Tracking Integration** - Track article views with `/api/views` endpoint

#### Blog Content System Improvements (Jan 25, 2026)
- **External Markdown Files** - Blog posts now load from `/content/blog/*.md` files for easier content management
- **Blog Admin Dashboard** - `/admin/blog` page with post listing, statistics, and category filtering
- **Blog API Endpoint** - `/api/blog/posts` returns all post metadata for admin and integrations
- **`/blog` Redirect** - Root `/blog` now redirects to `/en/blog` (default locale)
- **10 New Blog Posts**:
  - `what-is-bitcoin.md` - Complete Bitcoin beginner's guide
  - `ethereum-explained.md` - Ethereum and smart contracts guide
  - `defi-explained.md` - DeFi protocols and yield farming
  - `crypto-security-guide.md` - Security best practices
  - `how-to-buy-crypto.md` - Step-by-step buying guide
  - `layer2-scaling-guide.md` - L2 solutions comparison
  - `crypto-trading-strategies.md` - Trading and technical analysis
  - `nfts-explained.md` - NFT use cases and marketplaces
  - `stablecoins-explained.md` - Stablecoin types and safety
  - `crypto-wallet-guide.md` - Hot vs cold storage
- **Content README** - `/content/blog/README.md` with frontmatter template and guidelines

#### Changelog Automation & Documentation (Jan 25, 2026)
- **`generate-changelog.sh`** - Shell script to generate changelog from git history in Keep a Changelog format
- **`analyze-commits.js`** - Node.js tool to compare commits against CHANGELOG.md, find missing entries
- **`commit-stats.js`** - Comprehensive git statistics: contributors, commit types, activity patterns, velocity
- **`CHANGELOG-AUTOMATION.md`** - Full documentation for changelog automation workflows
- **CI Integration Examples** - GitHub Actions workflow and pre-commit hooks for changelog validation

#### Professional API Integrations (Jan 25, 2026)
- **CoinMarketCap API** - `src/lib/apis/coinmarketcap.ts` with rankings, global metrics, trending, Fear & Greed
- **CryptoQuant API** - `src/lib/apis/cryptoquant.ts` with exchange flows, stablecoin flows, miner activity
- **DefiLlama API** - `src/lib/apis/defillama.ts` with TVL, yields, stablecoins, DEX volumes, bridges
- **Glassnode API** - `src/lib/apis/glassnode.ts` with on-chain metrics, MVRV, SOPR, LTH/STH behavior
- **L2Beat API** - `src/lib/apis/l2beat.ts` with Layer 2 TVL, risk assessments, activity metrics
- **LunarCrush API** - `src/lib/apis/lunarcrush.ts` with social sentiment, influencer tracking, trending topics
- **Messari API** - `src/lib/apis/messari.ts` with asset profiles, research-grade metrics, market intelligence, ROI data
- **The Graph API** - `src/lib/apis/thegraph.ts` with Uniswap V3, Aave V3, Curve pools, cross-protocol DeFi analysis
- **NFT Markets API** - `src/lib/apis/nft-markets.ts` with OpenSea + Reservoir aggregation, collections, sales, trending
- **News Feeds API** - `src/lib/apis/news-feeds.ts` with CryptoPanic + NewsAPI, regulatory updates, sentiment analysis

#### Database & Infrastructure (Jan 24, 2026)
- **Unified Database Layer** - `src/lib/database.ts` with multi-backend support (Vercel KV, Upstash, Memory, File)
- **Secure ID Generation** - `src/lib/utils/id.ts` with `crypto.randomUUID()` for all identifiers
- **Real Export Formats** - Parquet columnar format and SQLite SQL dump in `src/lib/exports/service.ts`
- **Deterministic Analytics** - Removed all `Math.random()` from coverage-gap, causal-inference, arbitrage-scanner

#### New API Endpoints (Jan 25, 2026)
- **`/api/keys`** - API key management (create, list, revoke) with tier-based rate limits
- **`/api/news/categories`** - List all news categories with source counts
- **`/api/newsletter/subscribe`** - Newsletter subscription with Buttondown/ConvertKit/Mailchimp integration
- **`/api/views`** - Article view tracking with 24h/7d trending metrics

#### SDK Documentation (Jan 25, 2026)
- **Python SDK docs** - `docs/sdks/python.md` with async support, Telegram bot examples
- **JavaScript SDK docs** - `docs/sdks/javascript.md` with browser/Node.js usage
- **TypeScript SDK docs** - `docs/sdks/typescript.md` with full type definitions
- **React SDK docs** - `docs/sdks/react.md` with hooks and pre-built components
- **Go SDK docs** - `docs/sdks/go.md` with concurrency patterns and context support
- **PHP SDK docs** - `docs/sdks/php.md` with Laravel integration and WordPress plugin
- **MCP Integration docs** - `docs/integrations/mcp.md` for Claude/ChatGPT AI assistant usage

#### Hook & Component Improvements (Jan 25, 2026)
- **`useApiKey.tsx`** - Full API key management hook with context provider, localStorage persistence
- **`ApiKeyProvider`** - React context for API key state across components

### Changed

#### Market Data Reliability (Jan 25, 2026)
- **CoinPaprika Fallback** - Added as secondary source when CoinGecko rate limits hit
- **Rate Limit Increase** - CoinGecko limit raised from 25 to 50 requests/minute
- **Smart Rate Limiting** - Fallback APIs bypass rate limiter for resilient data fetching
- **Coin ID Mapping** - Automatic mapping between CoinGecko and CoinPaprika identifiers

#### TypeScript Fixes (Jan 25, 2026)
- **L2Beat API Types** - Fixed type annotation for L2 project activity data
- **Watchlist Service** - Improved documentation for `getDefaultUserId()` fallback behavior

### Fixed

#### Coin Page "Not Found" Fix (Jan 25, 2026)
- **`getCoinDetails()`** - Now uses CoinPaprika as fallback when CoinGecko fails
- **Multi-API Fallback Chain** - CoinGecko → CoinPaprika → Binance → CryptoCompare
- **Rate Limit Resilience** - Individual coin pages no longer fail during traffic spikes

#### Coverage Gap Analysis (Jan 24, 2026)
- **Coverage Gap Detection** - `/coverage-gap` page to identify under-covered crypto topics
- **Topic Trend Tracking** - Monitor rising/falling coverage trends by topic
- **Source Diversity Analysis** - Analyze news source distribution with entropy-based diversity scoring
- **Gap Severity Ratings** - Critical/high/medium/low severity for coverage gaps
- **Suggested Story Angles** - AI-recommended angles for under-covered topics
- **`/api/coverage-gap`** - New API with actions: report, gaps, trends, topic, sources
- **`CoverageGapDashboard`** - Interactive dashboard with tabs for overview, gaps, trends, sources
- **`coverage-gap.ts`** - Comprehensive coverage analysis library

#### Protocol Health & DeFi Risk Engine (Jan 23, 2026)
- **Protocol Health Monitoring** - Real-time health scoring for DeFi protocols
- **Risk Factor Analysis** - Multi-dimensional risk assessment (smart contract, liquidity, governance, oracle, market)
- **DeFi Correlation Tracker** - Cross-protocol correlation analysis
- **Yield Sustainability Scoring** - Identify unsustainable yield opportunities
- **Liquidation Risk Alerts** - Early warning for cascade liquidation scenarios
- **Regulatory Intelligence** - `/regulatory` page with jurisdiction tracker
- **`/api/regulatory`** - API for regulatory news and compliance updates
- **`regulatory-intelligence.ts`** - Regulatory monitoring library

#### Trading & Premium Features (Jan 22-23, 2026)
- **Options Flow Dashboard** - `/options` page with unusual options activity
- **Order Book Dashboard** - `/orderbook` page with real market depth visualization
- **Whale Alerts Dashboard** - `/whales` page tracking large wallet movements
- **Predictions Dashboard** - `/predictions` for market predictions and forecasting
- **Influencers Tracking** - `/influencers` page with reliability scoring for crypto influencers
- **`OptionsFlowDashboard`** - Component for options flow visualization
- **`OrderBookDashboard`** - Real-time order book component
- **`WhaleAlertsDashboard`** - Whale movement tracking component
- **`PredictionsDashboard`** - Market predictions component
- **`InfluencersDashboard`** - Influencer tracking with call history

#### Enterprise API Features (Jan 22, 2026)
- **Stripe Billing Integration** - `/billing` page with subscription management
- **Multi-Tier API Plans** - Free, Pro, Business, Enterprise tiers with different rate limits
- **API Key Management** - `/settings/api` for key generation and management
- **Usage Analytics Dashboard** - Track API calls, rate limits, and quotas
- **Webhook Delivery System** - Configurable webhooks for real-time notifications
- **x402 Payment Protocol** - Micropayment support for premium endpoints

#### Social & Community Features (Jan 21, 2026)
- **Social Monitoring Dashboard** - Track Twitter/X, Reddit, Telegram sentiment
- **TradingView Chart Integration** - Professional charting with TradingView widgets
- **Tax Report Generation** - Export transaction history for tax purposes
- **Oracle Chat** - AI-powered chat interface for market questions
- **Portfolio Performance Charts** - Visualization of portfolio P&L over time

#### Real-Time Infrastructure (Jan 20, 2026)
- **WebSocket Server** - Real-time updates for prices, news, and alerts
- **Webhook Queue System** - Reliable webhook delivery with retry logic
- **Background Job Processing** - Queue-based job execution for heavy tasks

### Changed

#### Infrastructure Updates (Jan 24, 2026)
- **Next.js 16 Proxy Migration** - Renamed `middleware.ts` to `proxy.ts` for Next.js 16 compatibility
- **Market Data Fallback** - Added CoinPaprika as fallback for CoinGecko rate limits
- **Multi-API Fallbacks** - Binance and CryptoCompare as additional price sources
- **Coverage Gap Fix** - Fixed `getLatestNews()` to properly extract articles from NewsResponse

#### TypeScript & Build Fixes (Jan 23, 2026)
- **Regulatory Route Fix** - Fixed TypeScript errors in `/api/regulatory/route.ts`
- **NewsArticle Type Fixes** - Resolved type mismatches throughout codebase
- **Build Optimization** - Fixed all compilation errors for production builds

#### Admin & Infrastructure (Jan 18-20, 2026)
- **Enhanced Admin Dashboard** - `/admin` with API key analytics and usage monitoring
- **Professional Navigation Redesign** - Search, commands & utilities in header
- **Design System Overhaul** - Accessibility improvements and brand color fixes
- **A11y Improvements** - WCAG AA compliance, better contrast, keyboard navigation
- **SEO Structured Data** - Enhanced meta tags and Open Graph support
- **Dark Mode Fixes** - Proper dark mode toggle for Tailwind v4

#### Accessibility & Design (Jan 16-17, 2026)
- **Accessibility Audit Tools** - Scripts for a11y and contrast auditing
- **Brand Color Contrast Fix** - WCAG AA compliant brand colors
- **Mega Menu Navigation** - Refined professional design, compact dropdowns
- **ErrorFallback Component** - Error boundary with fallback UI

### Fixed
- Coverage gap analysis now correctly extracts `.articles` from `NewsResponse`
- Regulatory API route TypeScript errors with NewsArticle type
- Component import errors in options, orderbook, whales, predictions, influencers pages
- Market data API gracefully falls back when CoinGecko rate limits hit
- Template literal syntax errors in `ArticleCardLarge.tsx`, `Footer.tsx`, `BreakingNewsBanner.tsx`
- Build errors on `/defi`, `/offline`, `/topic` pages
- Dark mode toggle for Tailwind v4
- TypeScript error: use `.price` instead of `.usd`
- Edge Runtime compatibility: removed Node.js fs/path modules from alerts.ts
- Await params in topic page for Next.js 15+ compatibility
- Extract RefreshButton to client component for `/offline` page

---

## [2.5.0] - 2026-01-22

### Added

#### AI Intelligence
- **Event Classification** - `/api/classify` with 13 event types (funding, hack, regulation, partnership, product launch, acquisition, legal, market movement, security, network upgrade, governance, research, opinion)
- **Claim Extraction** - `/api/claims` extracts factual claims with attribution, verifiability analysis, and confidence scores
- **AI Daily Brief** - `/api/ai/brief` generates comprehensive daily crypto news digest with market overview, top stories, sector analysis, and risk alerts
- **AI Bull vs Bear Debate** - `/api/ai/debate` creates balanced bull/bear perspectives for any article or topic
- **AI Counter-Arguments** - `/api/ai/counter` challenges claims with structured counter-arguments including assumption analysis and alternative interpretations

#### Analytics & Intelligence
- **Anomaly Detection** - `/api/analytics/anomalies` detects unusual coverage patterns, volume spikes, and sentiment shifts
- **Source Credibility** - `/api/analytics/credibility` provides credibility scoring for news sources based on accuracy, speed, and bias
- **Headline Tracking** - `/api/analytics/headlines` tracks headline changes and mutations over time

#### International News
- **12 International Sources** - Korean (Block Media, TokenPost, CoinDesk Korea), Chinese (8BTC, Jinse Finance, Odaily), Japanese (CoinPost, CoinDesk Japan, Cointelegraph Japan), Spanish (Cointelegraph Español, Diario Bitcoin, CriptoNoticias)
- **Auto-Translation** - Translate international news to English using Groq AI
- **`GET /api/news/international`** - New endpoint with language/region filtering
- **Translation Caching** - 7-day cache for translated content
- **Source Health Monitoring** - Track availability of international sources
- **`getGlobalNews()`** - Combined English + international news feed

#### Market Data Pages (Jan 22, 2026)
- **Markets Hub** - `/markets` with comprehensive market overview, global stats bar, and coin tables
- **Trending Coins** - `/markets/trending` shows trending cryptocurrencies
- **Top Gainers** - `/markets/gainers` lists top performing coins (24h)
- **Top Losers** - `/markets/losers` lists worst performing coins (24h)
- **New Coins** - `/markets/new` shows recently listed coins
- **Exchanges** - `/markets/exchanges` and `/markets/exchanges/[id]` for exchange data and volume
- **Categories** - `/markets/categories` and `/markets/categories/[id]` for market categories (DeFi, Layer 1, etc.)

#### Market Data API (Jan 22, 2026)
- **`/api/market/coins`** - List all coins with market data
- **`/api/market/categories`** - Market categories
- **`/api/market/exchanges`** - Exchange listings
- **`/api/market/search`** - Search coins
- **`/api/market/compare`** - Compare multiple coins
- **`/api/market/history/[coinId]`** - Historical price data
- **`/api/market/ohlc/[coinId]`** - OHLC candlestick data
- **`/api/market/snapshot/[coinId]`** - Real-time coin snapshot
- **`/api/market/social/[coinId]`** - Social metrics for coin
- **`/api/market/tickers/[coinId]`** - Trading pairs for coin
- **`/api/market/defi`** - DeFi protocol TVL data
- **`/api/market/derivatives`** - Derivatives market data
- **`/api/charts`** - Chart data for visualizations

#### Coin Detail Pages (Jan 22, 2026)
- **Coin Pages** - `/coin/[coinId]` with comprehensive coin information
- **Price Charts** - Interactive price charts with multiple timeframes (24h, 7d, 30d, 1y, all)
- **Market Stats** - Market cap, volume, supply, rankings
- **Developer Stats** - GitHub activity and developer metrics
- **Historical Data** - Historical price tables with CSV export
- **Markets Table** - All trading pairs and exchanges for a coin
- **Coin Converter** - Real-time currency converter
- **Related News** - News feed filtered by coin
- **Price Statistics** - ATH, ATL, price changes across timeframes

#### Portfolio Management (Jan 22, 2026)
- **Portfolio Page** - `/portfolio` with holdings tracking and P&L
- **Add Holdings Modal** - Easy portfolio entry with coin search
- **Portfolio Summary** - Total value, 24h change, allocation breakdown
- **Holdings Table** - Sortable table with quantity, value, cost basis, P&L
- **Portfolio Provider** - React context for portfolio state management

#### Watchlist (Jan 22, 2026)
- **Watchlist Page** - `/watchlist` for tracking favorite coins
- **Watchlist Button** - One-click add/remove from any coin card
- **Watchlist Export** - Export to CSV/JSON
- **Watchlist Mini Widget** - Compact sidebar component
- **Watchlist Provider** - React context for watchlist state

#### Alerts System (Jan 22, 2026)
- **Price Alerts** - Set alerts for price targets (above/below threshold)
- **Alert Rules Engine** - Configurable alert conditions with multiple rule types
- **Alert Modal** - User-friendly alert creation interface
- **Alerts List** - View and manage all alerts with enable/disable
- **Alerts Provider** - React context for alert state management
- **`/api/alerts/[id]`** - Individual alert CRUD operations

#### Additional Features (Jan 22, 2026)
- **Global Search** - Enhanced search with keyboard shortcuts (Cmd/Ctrl+K)
- **Coin Compare** - `/compare` page to compare multiple cryptocurrencies side-by-side
- **Settings Page** - `/settings` for user preferences and notification settings
- **Empty States** - Polished empty state components for all lists
#### Previous Additions
- **Keyboard Shortcuts** - Power user navigation with `j`/`k` for articles, `/` for search, `g+h/t/s/b` for quick access, `d` for dark mode, `?` for help modal
- **Reading Progress Bar** - Visual scroll indicator on article pages with gradient styling
- **Search Autocomplete** - Real-time search suggestions with 300ms debounce and keyboard navigation
- **Reading Time Estimates** - Badge on all article cards showing estimated reading duration
- **Article Detail Pages** - Full article pages at `/article/[id]` with AI-powered summaries
- **User Guide** - Comprehensive documentation at `docs/USER-GUIDE.md`
- **Developer Guide** - Technical documentation at `docs/DEVELOPER-GUIDE.md`
- **JSDoc Comments** - Full documentation on all new components

### Changed
- **Homepage Redesign** - Professional news layout inspired by CoinDesk/CoinTelegraph
- **Hero Section** - Full-width featured article with gradient overlays
- **Editor's Picks** - Horizontal card layout for curated articles
- **Source Sections** - News organized by outlet with distinct branding
- **Trending Sidebar** - Compact trending topics panel
- **Dark Mode** - Enhanced dark mode styling across all components
- **WebSocket Server** - Enhanced with portfolio, watchlist, and alert real-time subscriptions
- **Alerts API** - Extended `/api/alerts` with more condition types and webhook delivery

### Fixed
- Template literal syntax errors in `ArticleCardLarge.tsx`, `Footer.tsx`, `BreakingNewsBanner.tsx`
- Build errors on `/defi`, `/offline`, `/topic` pages

---

## [2.0.0] - 2026-01-15

### Added

#### Core Features
- **Archive V2 System** - JSONL-based article storage with enhanced metadata
- **AI-Powered Endpoints** - `/api/sentiment`, `/api/factcheck`, `/api/clickbait` using Groq
- **MCP Server** - Model Context Protocol integration for Claude Desktop and ChatGPT
- **TypeScript SDK** - Published to npm as `@nirholas/crypto-news`
- **React SDK** - Component library at `@nirholas/react-crypto-news`
- **Trending Topics** - `/api/trending` endpoint with sentiment analysis
- **Market Context** - `/api/market` endpoint with price data

#### Pages & Navigation
- **Trending Page** - `/trending` for trending news and topics
- **DeFi Page** - `/defi` for DeFi-specific news section
- **Digest Page** - `/digest` for AI-generated news digest
- **Sentiment Page** - `/sentiment` for market sentiment analysis
- **Sources Page** - `/sources` listing all news sources
- **Source Page** - `/source/[id]` for individual source news
- **Topics Page** - `/topics` listing all topics
- **Topic Page** - `/topic/[id]` for individual topic news
- **Category Page** - `/category/[id]` for category-based news view
- **Coin Page** - `/coin/[id]` for individual cryptocurrency news
- **Movers Page** - `/movers` for top gainers and losers
- **Search Page** - `/search` for news search functionality
- **Read Page** - `/read/[id]` for article reader view
- **Bookmarks Page** - `/bookmarks` for saved articles
- **About Page** - `/about` for project information and credits
- **Examples Page** - `/examples` for API usage examples
- **Markets Page** - `/markets` for crypto market overview

#### AI Endpoints
- **Summarize API** - `/api/summarize` for AI article summaries
- **Ask API** - `/api/ask` for AI Q&A about crypto news
- **Digest API** - `/api/digest` for AI daily digest generation
- **Sentiment API** - `/api/sentiment` for deep sentiment analysis
- **Entities API** - `/api/entities` to extract people, companies, tickers
- **Narratives API** - `/api/narratives` for market narrative detection
- **Signals API** - `/api/signals` for news-based trading signals
- **Factcheck API** - `/api/factcheck` for claim verification
- **Clickbait API** - `/api/clickbait` for clickbait detection
- **Article API** - `/api/article` for single article fetching
- **Cache API** - `/api/cache` for cache management

#### Libraries
- **Market Data Library** - `market-data.ts` with CoinGecko and DeFiLlama integration
- **Groq Library** - `groq.ts` for Groq AI integration for summaries
- **Categories Library** - `categories.ts` for news categorization logic
- **Cache Library** - `cache.ts` for caching utilities
- **API Utils Library** - `api-utils.ts` for API helper functions
- **Dedupe Library** - `dedupe.ts` for article deduplication

#### Components
- **TrendingTopics** - Trending topics component with sentiment
- **HeaderNew** - New header design component
- **NewsletterSignup** - Email subscription form
- **ReaderContent** - Article reader view component
- **SearchPageContent** - Search results page component
- **ShareButtons** - Social sharing buttons
- **BookmarkButton** - Save article bookmark button
- **BookmarksProvider** - Bookmarks context and storage
- **BookmarksPageContent** - Saved articles page content

### Changed
- Migrated from JSON to JSONL archive format
- Enhanced article enrichment pipeline
- Improved caching strategies
- Updated hero section design
- Updated header navigation design
- Updated footer with more links
- Updated home page layout with featured articles
- Enhanced news API with caching and filtering
- Updated crypto-news library with improved fetching
- Updated translation library with improved i18n support

---

## [1.6.0] - 2026-01-10

### Added
- **i18n Infrastructure** - Full internationalization with 18 locales
- **Alfred Workflow** - macOS Alfred integration for quick crypto news
- **Raycast Extension** - Raycast integration for crypto news
- **CLI Tool** - Command-line interface for news fetching
- **Browser Extension** - Chrome/Firefox extension for news popup
- **ChatGPT Plugin** - OpenAPI specification for ChatGPT integration
- **MkDocs Site** - Documentation site with Material theme

### Changed
- Package renamed from `@nicholasrq` to `@nirholas`
- Enhanced package descriptions across SDKs

---

## [1.5.0] - 2025-11-01

### Added
- **PWA Support** - Installable app with offline capabilities
- **Service Worker** - Intelligent caching for offline access
- **Push Notifications** - Breaking news alerts (opt-in)
- **Bookmarks** - Save articles to read later (localStorage)

### Changed
- Upgraded to Next.js 15
- Improved mobile navigation

---

## [1.4.0] - 2025-09-01

### Added
- **Widget System** - Embeddable ticker and carousel widgets
- **Postman Collection** - API testing collection
- **Go SDK** - Native Go client library
- **PHP SDK** - PHP client library

### Fixed
- RSS parsing edge cases
- Timezone handling in article dates

---

## [1.3.0] - 2025-07-01

### Added
- **DeFi Endpoint** - `/api/defi` for DeFi-specific news
- **Bitcoin Endpoint** - `/api/bitcoin` for Bitcoin news
- **Breaking Endpoint** - `/api/breaking` for news < 2 hours old
- **Source Filtering** - Filter by news outlet

### Changed
- Improved article deduplication
- Better error handling in API routes

---

## [1.2.0] - 2025-05-01

### Added
- **Search Endpoint** - `/api/search` with keyword matching
- **Python SDK** - Zero-dependency Python client
- **JavaScript SDK** - Browser and Node.js client
- **Example Bots** - Discord, Slack, Telegram integrations

---

## [1.1.0] - 2025-03-01

### Added
- **Source Diversity** - Added The Defiant, Blockworks sources
- **Categories** - Topic-based filtering
- **Statistics Endpoint** - `/api/stats` for analytics

### Changed
- Optimized RSS polling intervals
- Improved article title cleaning

---

## [1.0.0] - 2025-01-01

### Added

#### Core Infrastructure
- **Next.js Application** - Full Next.js application source code
- **TypeScript Configuration** - Complete TypeScript setup
- **Tailwind CSS** - Tailwind CSS v4 configuration
- **Package Dependencies** - All required npm packages
- **Core API** - `/api/news` endpoint for latest news

#### News Sources (Initial)
- CoinDesk
- CoinTelegraph
- Decrypt
- The Block
- Bitcoin Magazine

#### SDKs
- **Go SDK** - Native Go client library (`sdk/go`)
- **JavaScript SDK** - Browser and Node.js client (`sdk/javascript`)
- **PHP SDK** - PHP client library (`sdk/php`)
- **Python SDK** - Zero-dependency Python client (`sdk/python`)
- **React SDK** - React component library (`sdk/react`)
- **TypeScript SDK** - TypeScript client library (`sdk/typescript`)

#### Integrations
- **MCP Server** - Model Context Protocol server for AI assistants
- **ChatGPT Plugin** - OpenAPI specification for ChatGPT
- **CLI Tool** - Command-line interface for news fetching
- **Browser Extension** - Chrome/Firefox popup extension
- **Alfred Workflow** - macOS Alfred integration
- **Raycast Extension** - Raycast integration

#### Example Integrations
- Discord Bot - Example Discord bot integration
- Slack Bot - Example Slack bot integration
- Telegram Bot - Example Telegram bot integration
- cURL Examples - Shell script examples
- AI Analysis - Python AI analysis examples
- Real-time Streaming - WebSocket streaming examples
- LangChain Tool - LangChain integration example

#### Widgets
- **Ticker Widget** - Embeddable news ticker
- **Carousel Widget** - Embeddable news carousel

#### Documentation
- **Comprehensive README** - Multi-language README files (AR, DE, ES, FR, IT, JA, KO, NL, PL, PT, RU, TR, ZH-CN, ZH-TW)
- **API Documentation** - Full API documentation
- **Security Policy** - Security disclosure guidelines
- **Contributing Guide** - How to contribute
- **Architecture Documentation** - System architecture overview
- **Deployment Guide** - Deployment instructions

#### API Endpoints
- **`GET /api/news`** - Latest news with pagination
- **`GET /api/health`** - Health check endpoint
- **CORS Support** - Open API for any domain
- **In-Memory Caching** - 5-minute TTL cache

#### DevOps
- **GitHub Workflows** - CI/CD configuration
- **Issue Templates** - Bug report and feature request templates
- **PR Templates** - Pull request checklists
- **Environment Template** - `.env.example` for configuration

---

## Types of Changes

- **Added** - New features
- **Changed** - Changes to existing functionality
- **Deprecated** - Features to be removed in future
- **Removed** - Removed features
- **Fixed** - Bug fixes
- **Security** - Security improvements

