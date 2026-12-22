# The API's documentation page

Published at <https://getperfwatch.github.io/perfwatch/> by [`docs.yml`](../../.github/workflows/docs.yml) on every push to `main`.

The page is built from three things, so there's nothing to write twice:

- the guide: [`docs/api.md`](../api.md)
- every address, parameter and field: [`src/resources/api/v1.json`](../../src/resources/api/v1.json)
- an example answer for each address: `examples/<operationId>.json`

```bash
cd docs/site
npm ci
npm test
npm run build   # writes dist/
python3 -m http.server 8931 -d dist
```

The build stops if an address has no example, if an example doesn't match the description exactly, or if a link leads nowhere on the page. The page loads nothing from other websites.

The examples come from the made-up demo shop. Use `perfwatch.example.com` for PerfWatch and `*.example` for shops. Never put a real site's figures in them.
