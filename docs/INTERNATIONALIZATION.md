# Internationalization (i18n) Guide

The website has 98 interface languages, and news routes can translate headlines and descriptions.

---

## Interface languages

The list is `locales` in `src/i18n/config.ts`:

| Region | Codes |
|--------|-------|
| Western Europe | `en` `de` `fr` `es` `pt` `pt-BR` `it` `nl` `da` `sv` `no` `fi` `is` |
| Eastern Europe | `ru` `pl` `cs` `sk` `hu` `ro` `bg` `hr` `sl` `sr` `bs` `mk` `uk` `be` `lt` `lv` `et` |
| Middle East | `ar` `fa` `he` `tr` `ku` `ps` |
| South Asia | `hi` `bn` `pa` `gu` `mr` `ta` `te` `kn` `ml` `or` `ne` `si` `ur` |
| East Asia | `zh-CN` `zh-TW` `ja` `ko` `mn` |
| Southeast Asia | `vi` `th` `id` `ms` `tl` `my` `km` `lo` `jv` `su` `ceb` |
| Central Asia | `kk` `uz` `tg` `ky` `tk` `az` |
| Africa | `sw` `am` `ha` `yo` `ig` `zu` `xh` `af` `mg` `rw` `so` |
| Celtic and regional | `ga` `gd` `cy` `eu` `ca` `gl` `lb` `fy` `mt` |
| Other | `eo` `la` `hy` `ka` `sq` `yi` |

Seven of them are written right to left: `ar`, `fa`, `he`, `ku`, `ps`, `ur` and `yi`.

The translations are made by machine and coverage differs by language. Text without a translation appears in English.

---

## Translating your own text

`POST /api/translate` translates text you send. `GET /api/translate` lists the languages it accepts.

### One text

```bash
curl -X POST "https://cryptocurrency.cv/api/translate" \
  -H "Content-Type: application/json" \
  -d '{
    "text": "Bitcoin reaches new all-time high",
    "targetLocale": "ja",
    "context": "cryptocurrency news headline"
  }'
```

```json
{
  "original": "Bitcoin reaches new all-time high",
  "translation": "ビットコインが史上最高値を更新",
  "locale": "ja",
  "language": "日本語"
}
```

### Several texts

```bash
curl -X POST "https://cryptocurrency.cv/api/translate" \
  -H "Content-Type: application/json" \
  -d '{
    "texts": [
      "Bitcoin price surges",
      "Ethereum update released",
      "DeFi protocols gain traction"
    ],
    "targetLocale": "ko",
    "context": "cryptocurrency headlines"
  }'
```

```json
{
  "translations": [
    "비트코인 가격 급등",
    "이더리움 업데이트 출시",
    "DeFi 프로토콜 인기 상승"
  ],
  "locale": "ko",
  "language": "한국어",
  "count": 3
}
```

Each text is a separate AI call, so keep batches small. A text that cannot be translated comes back unchanged. The route answers `503` when no AI provider is configured.

---

## International News Sources

The site also collects news from about 75 sources that write in 18 languages other than English:

| Language | Notable sources |
|----------|-----------------|
| Chinese (`zh`) | 8BTC, Jinse Finance, Odaily, ChainNews, PANews, TechFlow, BlockBeats |
| Korean (`ko`) | Block Media, TokenPost, CoinDesk Korea, Decenter |
| Japanese (`ja`) | CoinPost, CoinDesk Japan, Cointelegraph Japan |
| Spanish (`es`) | Cointelegraph Español, Diario Bitcoin, CriptoNoticias |
| Portuguese (`pt`) | Cointelegraph Brasil, Livecoins, Portal do Bitcoin |
| German (`de`) | BTC-ECHO, Cointelegraph Deutsch, CryptoMonday |
| French (`fr`) | Journal du Coin, Cryptonaute, Cryptoast |
| Italian (`it`) | Cointelegraph Italia, The Cryptonomist |
| Russian (`ru`) | ForkLog, Bits.Media |
| Turkish (`tr`) | Cointelegraph Türkçe, Koin Medya |
| Dutch (`nl`) | Bitcoin Magazine NL, Crypto Insiders |
| Polish (`pl`) | Kryptowaluty.pl, Bitcoin.pl |
| Indonesian (`id`) | Cointelegraph Indonesia, Blockchain Media |
| Vietnamese (`vi`) | Tạp chí Bitcoin, Coin68 |
| Thai (`th`) | Siam Blockchain, Bitcoin Addict Thailand |
| Arabic (`ar`) | Cointelegraph Arabic, ArabiCrypto |
| Hindi (`hi`) | CoinSwitch, CoinDCX, WazirX, ZebPay |
| Persian (`fa`) | Arz Digital, Mihan Blockchain, Nobitex |

The `language` parameter accepts all of these except `hi` and `fa`, whose articles appear when `language` is left out. `region` accepts `asia`, `europe`, `latam`, `sea` and `mena`.

### Using International Sources

```bash
# Get all international news
curl "https://cryptocurrency.cv/api/news/international"

# Get Korean news with English translation
curl "https://cryptocurrency.cv/api/news/international?language=ko&translate=true"

# Get news from Asia
curl "https://cryptocurrency.cv/api/news/international?region=asia&limit=20"

# Get European news
curl "https://cryptocurrency.cv/api/news/international?region=europe"
```

Articles are under `articles`. `translate=true` adds English text when translation is available; `meta.translated` tells whether it happened. `sources=true` lists the sources instead.

---

## URL Structure

English has no prefix; other languages have their code in front:

```
https://cryptocurrency.cv/            English (default)
https://cryptocurrency.cv/es          Spanish home page
https://cryptocurrency.cv/ja/markets  Japanese markets page
https://cryptocurrency.cv/ar/about    Arabic about page (right to left)
```

---

## API Translation

Some news routes translate titles and descriptions when you pass `lang`:

### Basic Usage

```bash
# Get news in Spanish
curl "https://cryptocurrency.cv/api/news?lang=es"

# Get news in Japanese
curl "https://cryptocurrency.cv/api/news?lang=ja"

# Get news in Arabic
curl "https://cryptocurrency.cv/api/news?lang=ar"
```

The answer's `lang` field tells which language you got. When translation fails or takes too long, the articles stay in English and `lang` is `en`.

```json
{
  "articles": [
    {
      "title": "Bitcoin alcanza un nuevo máximo histórico",
      "description": "El precio de Bitcoin superó...",
      "source": "CoinDesk",
      "pubDate": "2026-01-23T12:00:00.000Z"
    }
  ],
  "totalCount": 1,
  "lang": "es"
}
```

An unknown code answers `400`; for `/api/news` the message lists the codes it accepts (more than 60).

Routes that read `lang`: `/api/news`, `/api/breaking`, `/api/bitcoin`, `/api/defi`, `/api/search`, `/api/archive`, `/api/v1/news` and `/api/v1/bitcoin`. Other routes ignore it, and no route translates by the `Accept-Language` header.

If you host your own copy, translation needs at least one AI provider key, for example `GROQ_API_KEY`.

---

## For Developers

### Project Structure

```
messages/                       # UI text, one JSON file per locale (en.json is the base)
src/i18n/
├── config.ts                   # Locale list, names, text direction
├── request.ts                  # next-intl request config
├── navigation.ts               # Locale-aware links and routing
└── translated-locales.generated.ts
src/middleware/intl.ts          # Locale routing for pages
src/lib/
├── translate.ts                # Translation of API answers (lang)
├── source-translator.ts        # Translation of international news
└── international-sources.ts    # International source list
scripts/i18n/                   # translate.ts, validate.ts, watch.ts
```

### Using Translations in Components

#### Client Components

```typescript
'use client';

import { useTranslations } from 'next-intl';

export function NewsCard() {
  const t = useTranslations('news');
  
  return (
    <article>
      <h2>{t('latestNews')}</h2>
      <button>{t('readMore')}</button>
    </article>
  );
}
```

#### Server Components

```typescript
import { getTranslations } from 'next-intl/server';

export default async function NewsPage() {
  const t = await getTranslations('news');
  
  return (
    <main>
      <h1>{t('title')}</h1>
    </main>
  );
}
```

#### Multiple Namespaces

```typescript
import { useTranslations } from 'next-intl';

export function Header() {
  const tCommon = useTranslations('common');
  const tNav = useTranslations('nav');
  
  return (
    <header>
      <span>{tCommon('appName')}</span>
      <nav>
        <a href="/">{tNav('home')}</a>
        <a href="/news">{tNav('news')}</a>
      </nav>
    </header>
  );
}
```

### Interpolation

Translation files support interpolation with `{variable}` syntax:

**messages/en.json:**
```json
{
  "greeting": "Hello, {name}!",
  "articles": "{count} articles found",
  "publishedAt": "Published {time}"
}
```

**Usage:**
```typescript
t('greeting', { name: 'World' })     // "Hello, World!"
t('articles', { count: 42 })         // "42 articles found"
t('publishedAt', { time: '2h ago' }) // "Published 2h ago"
```

### Pluralization

```json
{
  "article": "{count, plural, =0 {No articles} =1 {1 article} other {# articles}}"
}
```

```typescript
t('article', { count: 0 })  // "No articles"
t('article', { count: 1 })  // "1 article"
t('article', { count: 5 })  // "5 articles"
```

### Date/Time Formatting

```typescript
import { useFormatter } from 'next-intl';

function ArticleDate({ date }) {
  const format = useFormatter();
  
  return (
    <time dateTime={date.toISOString()}>
      {format.relativeTime(date)}
    </time>
  );
}
```

### i18n-Aware Navigation

Use the i18n navigation components instead of Next.js defaults:

```typescript
// ❌ Don't use
import Link from 'next/link';
import { useRouter } from 'next/navigation';

// ✅ Use
import { Link, useRouter, usePathname } from '@/i18n/navigation';
```

This ensures links automatically include the current locale prefix.

### Adding RTL Support

The layout sets `dir` from the locale. Use the helper instead of comparing codes:

```typescript
import { getLocaleDirection } from '@/i18n/config';

getLocaleDirection('ar'); // 'rtl'
```

CSS considerations for RTL:

```css
/* Use logical properties */
.card {
  margin-inline-start: 1rem;  /* Instead of margin-left */
  padding-inline-end: 1rem;   /* Instead of padding-right */
}

/* Tailwind CSS RTL utilities */
<div className="ms-4 me-2">  /* margin-start, margin-end */
```

---

## Adding New Translations

### Step 1: Add strings to en.json

```json
{
  "myFeature": {
    "title": "My New Feature",
    "description": "This is a new feature",
    "button": "Click me"
  }
}
```

### Step 2: Add to all other locale files

Add the same keys to the other files, or let the script below translate them. Missing keys show the English text.

### Step 3: Use in components

```typescript
const t = useTranslations('myFeature');
return <h1>{t('title')}</h1>;
```

### Step 4: Run validation

```bash
npm run i18n:validate
```

---

## Translation Scripts

### Validate Translations

Check all translation files for completeness and consistency:

```bash
npm run i18n:validate
```

This checks:
- All locale files exist
- All keys match the English base file
- No extra/missing keys
- Interpolation placeholders preserved
- Valid JSON syntax

### Translate the interface

`i18n:translate` fills missing strings in `messages/` from `en.json`. It uses Google Gemini and reads its keys from `GOOGLE_API_KEYS` (comma-separated):

```bash
# Every locale
GOOGLE_API_KEYS="key1,key2" npm run i18n:translate

# One locale
GOOGLE_API_KEYS="key1" npm run i18n:translate -- --locale=ja

# Show what would be done
GOOGLE_API_KEYS="key1" npm run i18n:translate -- --dry-run
```

`npm run docs:translate` translates files in `docs/`.

---

## Testing

### Unit Tests

```bash
npm run i18n:check      # locale files, key consistency, placeholders, JSON validity
npm run i18n:validate   # schema validation
npm run i18n:freshness  # flag translations that have drifted from the source
```

Tests:
- All locale files exist
- Key consistency across locales
- Interpolation placeholder preservation
- JSON validity

### E2E Tests

```bash
npm run test:e2e -- e2e/i18n.spec.ts
```

Tests:
- Locale routing works
- Language switcher functions
- RTL support for Arabic
- Translated content renders
- SEO attributes correct

---

## Contributing Translations

Corrections from native speakers are welcome:

### 1. Fork the Repository

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv
```

### 2. Edit Translation Files

Edit files in the `messages/` directory. Each file is a JSON object with namespaced translations.

### 3. Translation Guidelines

- **Keep it natural**: Use fluent, natural language for the target locale
- **Preserve placeholders**: Keep `{variable}` syntax unchanged
- **Technical terms**: Keep these in English when appropriate:
  - API, JSON, SDK, HTTP, URL
  - Bitcoin, Ethereum (cryptocurrency names)
  - DeFi, NFT, TVL (crypto acronyms)
  - GitHub, CoinDesk (brand names)
- **Match tone**: Keep the same informal but professional tone as English
- **Test RTL**: For right-to-left languages, check that the layout works

### 4. Validate Your Changes

```bash
npm run i18n:validate
```

### 5. Submit a Pull Request

Create a PR with your translation improvements. Include:
- Which locale(s) you updated
- Summary of changes
- Any context for translation decisions

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `GROQ_API_KEY` or another AI provider key | For API translation | See the AI section of `.env.example` |
| `GOOGLE_API_KEYS` | For `npm run i18n:translate` | Google Gemini keys, comma-separated |

---

## Locale Detection

For pages, the middleware picks the language in this order:

1. **URL path**: `/es/` → Spanish
2. **Cookie**: `NEXT_LOCALE` cookie value
3. **Accept-Language header**: Browser preference
4. **Default**: Falls back to English

---

## FAQ

### How do I change the default language?

Edit `src/i18n/config.ts`:

```typescript
export const defaultLocale = 'es'; // Change from 'en'
```

### How do I add a new language?

1. Add locale code to `src/i18n/config.ts`
2. Create `messages/{locale}.json` with all translations
3. Run validation: `npm run i18n:validate`

### Why isn't translation working on the API?

1. Check that the route reads `lang` (see [API Translation](#api-translation))
2. Check the `lang` value: an unknown one answers `400`
3. On your own copy, check that an AI provider key is set

### How do I handle missing translations?

The system falls back to English if a translation is missing. To find missing keys:

```bash
npm run i18n:validate
```

---

## Resources

- [next-intl Documentation](https://next-intl.dev/)
- [BCP 47 Language Tags](https://www.w3.org/International/articles/language-tags/)
- [RTL Styling Guide](https://rtlstyling.com/)
- [ICU Message Format](https://unicode-org.github.io/icu/userguide/format_parse/messages/)
