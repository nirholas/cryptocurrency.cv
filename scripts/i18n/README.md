# Interface translations

`messages/en.json` is the source. The other files in `messages/` are machine translations of it, written by `translate.ts` with Google Gemini.

## Translate

Needs [Bun](https://bun.sh) and a Google AI Studio key. Several keys separated by commas are used in turn.

```bash
export GOOGLE_API_KEYS="key1,key2"

npm run i18n:translate                       # the 41 languages in TARGET_LOCALES
npm run i18n:translate -- --locale=es,ja     # only these
npm run i18n:translate -- --dry-run          # write nothing
```

Names such as Bitcoin, USDC and API stay in English; `PRESERVE_TERMS` lists them. Have a speaker of the language read the result.

## Check

```bash
npm run i18n:validate     # missing or extra keys, empty values, broken placeholders
npm run i18n:check        # locales compared with en.json
npm run i18n:freshness    # translations older than their source
```

## Add a language

1. Add its code to `TARGET_LOCALES` and its name to `LOCALE_NAMES` in `translate.ts`.
2. Run `npm run i18n:translate -- --locale=<code>`.
3. Run `npm run i18n:validate`.
