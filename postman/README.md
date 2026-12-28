# Postman Collection

`Free_Crypto_News_API.postman_collection.json` holds ready-made requests for the cryptocurrency.cv API, in eight folders: News, Markets, DeFi, Blockchain, Social, Trading, Tools and Feeds.

## Import

In Postman, click **Import** and drop the file in, or paste this URL:

```
https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/main/postman/Free_Crypto_News_API.postman_collection.json
```

## Variables

| Variable | Default | Use |
|----------|---------|-----|
| `baseUrl` | `https://cryptocurrency.cv` | Change it to test your own deployment |
| `apiKey` | empty | Sent with every request as the `X-API-Key` header |

Most requests work without a key. The limits are 120 requests per hour per IP on the free-tier routes and 20 on the others, and `/api/news` returns at most 3 articles.

Tests, Newman and troubleshooting are covered in [docs/integrations/postman.md](../docs/integrations/postman.md).
