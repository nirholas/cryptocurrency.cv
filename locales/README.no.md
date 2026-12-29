🌐 **Språk:** [English](../README.md) | [Español](README.es.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Português](README.pt.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [한국어](README.ko.md) | [Dansk](README.da.md) | [Svenska](README.sv.md) | [Norsk](README.no.md) | [Suomi](README.fi.md)

---

# 🆓 Gratis Crypto Nyheter API

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-nirholas-cryptocurrency-cv-6bbf3216/badge.svg)](https://www.tensorblock.co/mcp/servers/github-nirholas-cryptocurrency-cv-6bbf3216)

<p align="center">
  <a href="https://github.com/nirholas/cryptocurrency.cv/stargazers"><img src="https://img.shields.io/github/stars/nirholas/cryptocurrency.cv?style=for-the-badge&logo=github&color=yellow" alt="GitHub Stjerner"></a>
  <a href="https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE"><img src="https://img.shields.io/github/license/nirholas/cryptocurrency.cv?style=for-the-badge&color=blue" alt="Lisens"></a>
</p>

<p align="center">
  <img src="../.github/demo.svg" alt="Free Crypto News API Demo" width="700">
</p>

> ⭐ **Hvis dette er nyttig, gi gjerne repoet en stjerne!** Det hjelper andre å oppdage dette prosjektet.

---

Få sanntids crypto nyheter fra **200+ kilder** med ett API-kall.

```bash
curl https://cryptocurrency.cv/api/news
```

---

|                   | Free Crypto News                | CryptoPanic  | Andre    |
| ----------------- | ------------------------------- | ------------ | -------- |
| **Pris**          | 🆓 Gratis for alltid            | $29-299/md   | Betalt   |
| **API Nøkkel**    | ❌ Ikke nødvendig               | Påkrevd      | Påkrevd  |
| **Rate Limit**    | Ubegrenset*                     | 100-1000/dag | Begrenset|
| **Kilder**        | 130+ Engelsk + 75 Internasjonale| 1            | Varierer |
| **Internasjonal** | 🌏 KO, ZH, JA, ES + oversettelse| Nei          | Nei      |
| **Self-host**     | ✅ Ett klikk                    | Nei          | Nei      |
| **PWA**           | ✅ Installerbar                 | Nei          | Nei      |
| **MCP**           | ✅ Claude + ChatGPT             | Nei          | Nei      |

---

## 🌍 Internasjonale Nyhetskilder

Få crypto nyheter fra **75 internasjonale kilder** på 18 språk — med automatisk engelsk oversettelse!

| Språk          | Antall | Eksempel Kilder                                 |
| -------------- | ------ | ----------------------------------------------- |
| 🇨🇳 Kinesisk   | 10     | 8BTC, Jinse Finance, Odaily, ChainNews          |
| 🇰🇷 Koreansk   | 9      | Block Media, TokenPost, CoinDesk Korea          |
| 🇯🇵 Japansk    | 6      | CoinPost, CoinDesk Japan, Cointelegraph Japan   |
| 🇧🇷 Portugisisk| 5      | Cointelegraph Brasil, Livecoins                 |
| 🇪🇸 Spansk     | 5      | Cointelegraph Español, Diario Bitcoin           |

### Raske Eksempler

```bash
# Hent siste nyheter
curl "https://cryptocurrency.cv/api/news?limit=10"

# Hent Bitcoin sentiment
curl "https://cryptocurrency.cv/api/ai/sentiment?asset=BTC"

# Søk artikler
curl "https://cryptocurrency.cv/api/search?q=ethereum%20upgrade"
```

---

## 📱 Progressiv Web App (PWA)

Free Crypto News er en **fullt installerbar PWA** som fungerer offline!

| Funksjon                | Beskrivelse                             |
| ----------------------- | --------------------------------------- |
| 📲 **Installerbar**     | Legg til på hjemskjerm på enhver enhet  |
| 📴 **Offline Modus**    | Les cached nyheter uten internett       |
| 🔔 **Push Varsler**     | Få breaking news alarmer                |
| ⚡ **Lynrask**          | Aggressive caching strategier           |

---

## 🔌 API Endepunkter

| Endepunkt                       | Beskrivelse                            |
| ------------------------------- | -------------------------------------- |
| `/api/news`                     | Siste fra alle kilder                  |
| `/api/search?q=bitcoin`         | Søk etter nøkkelord                    |
| `/api/bitcoin`                  | Bitcoin-spesifikke nyheter             |
| `/api/breaking`                 | Kun siste 2 timer                      |
| `/api/trending`                 | Trending emner med sentiment           |
| `/api/ai/sentiment?asset=BTC`   | AI sentiment analyse                   |
| `/api/ai/digest`                | AI-generert digest                     |
| `/api/market/fear-greed`        | Frykt & Grådighet Indeks               |
| `/api/whales`                   | Hval alarmer                           |
| `/api/trading/signals`          | Handelssignaler                        |

---

## 🤖 AI Funksjoner

Alle AI funksjoner er **GRATIS** via Groq:

| Endepunkt            | Beskrivelse                            |
| -------------------- | -------------------------------------- |
| `/api/ai/sentiment`  | Dyp sentiment analyse                  |
| `/api/ai/summarize`  | AI sammendrag                          |
| `/api/ai/ask`        | Still spørsmål om crypto               |
| `/api/ai/digest`     | Daglig digest                          |
| `/api/ai/narratives` | Markeds narrativ sporing               |
| `/api/ai/factcheck`  | Faktasjekk                             |

---

## 📦 SDKer & Eksempler

| Språk      | Pakke                           |
| ---------- | ------------------------------- |
| Python     | `sdk/python/crypto_news.py`        |
| JavaScript | `npm install @nirholas/crypto-news`          |
| TypeScript | `npm install @nirholas/crypto-news`          |
| Go         | `go get github.com/nirholas/cryptocurrency.cv/sdk/go`  |
| Rust       | `sdk/rust/` (path dep)             |

---

## 🚀 Rask Start

### Med Vercel (Anbefalt)

> Running your own copy needs written permission: [contact us](https://cryptocurrency.cv/contact) first. See [LICENSE](../LICENSE).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/nirholas/cryptocurrency.cv)

### Lokalt

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv
npm install
npm run dev
```

---

## 🤝 Bidrag

Bidrag er velkomne! Se [CONTRIBUTING.md](../CONTRIBUTING.md).

---

## 📄 Lisens

© 2026 [nirholas](https://github.com/nirholas). All rights reserved. See [LICENSE](../LICENSE).

