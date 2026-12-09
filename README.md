# eco-retail-import-validator

A TypeScript CSV preflight tool for retail product catalogs. It parses quoted CSV safely, normalizes product fields, and returns row/line-specific validation issues without writing or importing data.

## What it validates

- Required headers: `sku,name,category,price,quantity`; optional `description`.
- Non-empty product names and categories, SKU format and case-insensitive uniqueness.
- Non-negative prices with at most two decimal places (maximum 1,000,000).
- Whole-number quantities from 0 to 100,000.
- CSV quoting, escaped quotes, line endings, row width, and bounded request size.

Valid rows are returned as normalized records; invalid rows include deterministic issue codes and physical CSV line numbers. Nothing is persisted or sent to an external service.

## Run locally

Requires Node.js 22 or later. TypeScript is used at build time; the HTTP runtime uses Node.js built-ins.

```powershell
npm ci
npm run lint
npm run typecheck
npm run build
npm test
npm start
```

The service listens on `http://127.0.0.1:4173` by default; set `PORT` to change it.

### Validate a catalog

Create `products.csv`:

```csv
sku,name,category,price,quantity,description
TEA-001,"Green tea, loose leaf",Pantry,4.50,12,"Loose ""leaf"" tea"
```

Then submit it:

```powershell
curl.exe -H "Content-Type: text/csv" --data-binary "@products.csv" http://127.0.0.1:4173/imports/validate
```

The endpoint responds with `scannedRows`, `validRows`, `invalidRows`, `accepted`, and `issues`. File size is limited to 1,000,000 bytes and imports to 5,000 data rows. Malformed CSV or exceeded request limits return 4xx responses; row-level validation issues are returned as a report with HTTP 200.

## API

- `GET /health` — service status.
- `GET /schema` — required/optional headers and max upload size.
- `POST /imports/validate` — CSV body with `Content-Type: text/csv`.

## Architecture

See [docs/architecture.md](docs/architecture.md) for parsing, validation, limits, and API error behavior. The [project guide](https://simoouahbiGHALINOA.github.io/eco-retail-import-validator/) is published from `docs/`.

## Validate

```powershell
npm run lint
npm run typecheck
npm run build
npm test
```

Tests exercise quoting, normalization, duplicate SKUs, numeric boundaries, malformed CSV, row/byte limits, and the HTTP API.

## Scope

This is a validation/preflight service, not an inventory database or importer. It deliberately does not save accepted rows, resolve vendor-specific column aliases, or apply catalog changes.
