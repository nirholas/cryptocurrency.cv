🌐 **زبانیں:** [English](../README.md) | [Español](README.es.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Português](README.pt.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [한국어](README.ko.md) | [العربية](README.ar.md) | [हिन्दी](README.hi.md) | [اردو](README.ur.md)

---

<div dir="rtl">

# 🆓 مفت کرپٹو نیوز API

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-nirholas-cryptocurrency-cv-6bbf3216/badge.svg)](https://www.tensorblock.co/mcp/servers/github-nirholas-cryptocurrency-cv-6bbf3216)

<p align="center">
  <a href="https://github.com/nirholas/cryptocurrency.cv/stargazers"><img src="https://img.shields.io/github/stars/nirholas/cryptocurrency.cv?style=for-the-badge&logo=github&color=yellow" alt="GitHub ستارے"></a>
  <a href="https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE"><img src="https://img.shields.io/github/license/nirholas/cryptocurrency.cv?style=for-the-badge&color=blue" alt="لائسنس"></a>
</p>

<p align="center">
  <img src="../.github/demo.svg" alt="Free Crypto News API Demo" width="700">
</p>

> ⭐ **اگر یہ مددگار ہے تو براہ کرم repo کو ستارہ دیں!** یہ دوسروں کو اس پروجیکٹ کو دریافت کرنے میں مدد کرتا ہے۔

---

**200+ ذرائع** سے ریئل ٹائم کرپٹو خبریں ایک API کال سے حاصل کریں۔

```bash
curl https://cryptocurrency.cv/api/news
```

---

|                   | Free Crypto News                | CryptoPanic  | دیگر    |
| ----------------- | ------------------------------- | ------------ | ------- |
| **قیمت**          | 🆓 ہمیشہ مفت                    | $29-299/مہینہ| ادائیگی |
| **API Key**       | ❌ ضرورت نہیں                   | ضروری        | ضروری   |
| **Rate Limit**    | لامحدود*                        | 100-1000/دن  | محدود   |
| **ذرائع**         | 130+ انگریزی + 75 بین الاقوامی  | 1            | مختلف   |
| **بین الاقوامی**  | 🌏 KO, ZH, JA, ES + ترجمہ       | نہیں         | نہیں    |
| **Self-host**     | ✅ ایک کلک                      | نہیں         | نہیں    |
| **PWA**           | ✅ انسٹال ہونے والا             | نہیں         | نہیں    |
| **MCP**           | ✅ Claude + ChatGPT             | نہیں         | نہیں    |

---

## 🌍 بین الاقوامی خبروں کے ذرائع

18 زبانوں میں **75 بین الاقوامی ذرائع** سے کرپٹو خبریں حاصل کریں — خودکار انگریزی ترجمے کے ساتھ!

| زبان           | تعداد | مثال ذرائع                                      |
| -------------- | ----- | ----------------------------------------------- |
| 🇨🇳 چینی       | 10    | 8BTC, Jinse Finance, Odaily, ChainNews          |
| 🇰🇷 کوریائی    | 9     | Block Media, TokenPost, CoinDesk Korea          |
| 🇯🇵 جاپانی     | 6     | CoinPost, CoinDesk Japan, Cointelegraph Japan   |
| 🇧🇷 پرتگالی    | 5     | Cointelegraph Brasil, Livecoins                 |
| 🇮🇳 ہندی       | 5     | CoinSwitch, CoinDCX, WazirX, ZebPay             |

### فوری مثالیں

```bash
# تازہ ترین خبریں حاصل کریں
curl "https://cryptocurrency.cv/api/news?limit=10"

# Bitcoin sentiment حاصل کریں
curl "https://cryptocurrency.cv/api/ai/sentiment?asset=BTC"

# مضامین تلاش کریں
curl "https://cryptocurrency.cv/api/search?q=ethereum%20upgrade"
```

---

## 📱 Progressive Web App (PWA)

Free Crypto News ایک **مکمل انسٹال ہونے والا PWA** ہے جو آف لائن کام کرتا ہے!

| فیچر                    | تفصیل                                   |
| ----------------------- | --------------------------------------- |
| 📲 **انسٹال ہونے والا** | کسی بھی ڈیوائس پر ہوم اسکرین میں شامل کریں |
| 📴 **آف لائن موڈ**       | انٹرنیٹ کے بغیر کیشڈ خبریں پڑھیں        |
| 🔔 **Push Notifications** | breaking news الرٹس حاصل کریں           |
| ⚡ **بجلی کی رفتار**     | جارحانہ caching حکمت عملی               |

---

## 🔌 API Endpoints

| Endpoint                        | تفصیل                                  |
| ------------------------------- | -------------------------------------- |
| `/api/news`                     | تمام ذرائع سے تازہ ترین                |
| `/api/search?q=bitcoin`         | کلیدی الفاظ سے تلاش                    |
| `/api/bitcoin`                  | Bitcoin-مخصوص خبریں                    |
| `/api/breaking`                 | صرف آخری 2 گھنٹے                       |
| `/api/trending`                 | sentiment کے ساتھ trending موضوعات     |
| `/api/ai/sentiment?asset=BTC`   | AI sentiment تجزیہ                     |
| `/api/ai/digest`                | AI-تیار کردہ خلاصہ                     |
| `/api/market/fear-greed`        | خوف اور لالچ انڈیکس                    |
| `/api/whales`                   | whale انتباہات                         |
| `/api/trading/signals`          | تجارتی سگنلز                           |

---

## 🤖 AI فیچرز

تمام AI فیچرز Groq کے ذریعے **مفت** ہیں:

| Endpoint             | تفصیل                                  |
| -------------------- | -------------------------------------- |
| `/api/ai/sentiment`  | گہرا sentiment تجزیہ                   |
| `/api/ai/summarize`  | AI خلاصے                               |
| `/api/ai/ask`        | کرپٹو کے بارے میں سوالات پوچھیں        |
| `/api/ai/digest`     | روزانہ خلاصہ                           |
| `/api/ai/narratives` | مارکیٹ بیانیہ ٹریکنگ                   |
| `/api/ai/factcheck`  | حقائق کی جانچ                          |

---

## 📦 SDKs اور مثالیں

| زبان       | Package                         |
| ---------- | ------------------------------- |
| Python     | `sdk/python/crypto_news.py`        |
| JavaScript | `npm install @nirholas/crypto-news`          |
| TypeScript | `npm install @nirholas/crypto-news`          |
| Go         | `go get github.com/nirholas/cryptocurrency.cv/sdk/go`  |
| Rust       | `sdk/rust/` (path dep)             |

---

## 🚀 فوری آغاز

### Vercel کے ساتھ (تجویز کردہ)

> Running your own copy needs written permission: [contact us](https://cryptocurrency.cv/contact) first. See [LICENSE](../LICENSE).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/nirholas/cryptocurrency.cv)

### مقامی طور پر

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv
npm install
npm run dev
```

---

## 🤝 شراکت

شراکتیں خوش آئند ہیں! [CONTRIBUTING.md](../CONTRIBUTING.md) دیکھیں۔

---

## 📄 لائسنس

© 2026 [nirholas](https://github.com/nirholas). All rights reserved. See [LICENSE](../LICENSE).

</div>

