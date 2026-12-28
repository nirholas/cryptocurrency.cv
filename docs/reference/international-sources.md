# News Sources (reference)

> International outlets, translation and credibility tiers. The full list by category is in [News Sources](../SOURCES.md).

The catalog holds 300+ sources in 30 categories. About 75 of them write in 18 languages other than English. `GET /api/sources` lists all of them and says which are paused.

## International outlets

| Language | Sources |
| -------- | ------- |
| Chinese (`zh`) | 8BTC, Jinse Finance, Odaily, ChainNews, PANews, TechFlow, BlockBeats, MarsBit, Wu Blockchain, Foresight News |
| Korean (`ko`) | Block Media, TokenPost, CoinDesk Korea, Decenter, Cobak, The B.Chain, Upbit Blog |
| Japanese (`ja`) | CoinPost, CoinDesk Japan, Cointelegraph Japan, btcnews.jp, Crypto Times Japan, CoinJinja |
| Portuguese (`pt`) | Cointelegraph Brasil, Livecoins, Portal do Bitcoin, BeInCrypto Brasil |
| Hindi (`hi`) | CoinSwitch, CoinDCX, WazirX, ZebPay |
| Spanish (`es`) | Cointelegraph Español, Diario Bitcoin, CriptoNoticias, BeInCrypto Español |
| German (`de`) | BTC-ECHO, Cointelegraph Deutsch, Coincierge, CryptoMonday |
| French (`fr`) | Journal du Coin, Cryptonaute, Cointelegraph France, Cryptoast |
| Persian (`fa`) | Arz Digital, Mihan Blockchain, Ramz Arz, Nobitex |
| Turkish (`tr`) | Cointelegraph Türkçe, Koin Medya, Coinsider |
| Russian (`ru`) | ForkLog, Cointelegraph Russia, Bits.Media |
| Italian (`it`) | Cointelegraph Italia, The Cryptonomist, Criptovalute.it |
| Indonesian (`id`) | Cointelegraph Indonesia, Blockchain Media, Pintu Academy |
| Vietnamese (`vi`) | Tạp chí Bitcoin, Coin68 |
| Thai (`th`) | Siam Blockchain, Bitcoin Addict Thailand |
| Polish (`pl`) | Kryptowaluty.pl, Bitcoin.pl |
| Dutch (`nl`) | Bitcoin Magazine NL, Crypto Insiders |
| Arabic (`ar`) | Cointelegraph Arabic, ArabiCrypto |

```bash
# Everything that is not in English
curl "https://cryptocurrency.cv/api/news/international?limit=20"

# Korean news with English translations
curl "https://cryptocurrency.cv/api/news/international?language=ko&translate=true"

# One region: asia, europe, latam, sea or mena
curl "https://cryptocurrency.cv/api/news/international?region=asia"
```

`language` accepts every code above except `hi` and `fa`; those articles appear when it is left out. Translation needs an AI provider on the server, and the original text stays in the answer.

To translate English news into another language, use `lang` on `/api/news`. See [Internationalization](../INTERNATIONALIZATION.md).

## Credibility tiers

`src/lib/source-tiers.ts` gives the known sources a tier, which the feed, the question answering system and the archive use for ranking.

| Tier | Meaning | Examples |
|------|---------|----------|
| `tier1` | General and financial press | Bloomberg, Reuters, CNBC, Forbes |
| `tier2` | Leading crypto outlets | CoinDesk, The Block, Blockworks, Decrypt |
| `tier3` | Other crypto outlets | Cointelegraph, Bitcoin Magazine, Bitcoinist |
| `research` | Research firms and funds | Messari, Delphi Digital, Paradigm, a16z |

```bash
curl "https://cryptocurrency.cv/api/sources?tier=tier1"

# Only the outlets shown on the home page
curl "https://cryptocurrency.cv/api/news?sources=homepage"
```
