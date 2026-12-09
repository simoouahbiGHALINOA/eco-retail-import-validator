# Retail catalog import preflight

## Processing pipeline

`POST /imports/validate` accepts a raw `text/csv` request body. The service enforces the byte limit before decoding, parses CSV quoting and embedded line breaks, validates the header schema, then validates each non-empty record. It returns accepted normalized product rows and structured issues; it never writes to a database or filesystem.

The parser recognizes quoted commas and doubled quote escapes, supports LF/CRLF and embedded quoted newlines, and rejects malformed quoting. Issue `record` values are 1-based data-row positions; `line` is the physical source line, so multiline quoted cells can advance the latter.

## Product schema

Required headers are `sku`, `name`, `category`, `price`, and `quantity`. Header names are trimmed and case-insensitive. `description` is optional; unknown, duplicate, empty, or missing required headers fail the schema check.

- SKU: 1–64 ASCII letters, digits, dots, underscores, or hyphens; unique ignoring case within the file.
- Name: required, at most 160 characters.
- Category: required, at most 80 characters.
- Price: non-negative decimal with at most two fractional digits, maximum 1,000,000.
- Quantity: integer from 0 to 100,000.
- Description: optional, at most 500 characters.

## API behavior and bounds

- `GET /health` returns service status.
- `GET /schema` returns required/optional columns and byte limit.
- `POST /imports/validate` requires `Content-Type: text/csv`.
- Maximum CSV size is 1,000,000 UTF-8 bytes; maximum row count is 5,000 data rows.
- Unsupported media type returns HTTP 415. Malformed CSV or limits return HTTP 400/413. A parseable CSV with row or schema issues returns a report with HTTP 200 and `ok: false`.

Rows are independent: valid rows may be included in `accepted` even if other rows fail. Consumers should only commit an import when their own policy permits the report's `ok` status.

## Deliberate limits

This service validates one fixed retail product schema. It does not infer vendor-specific columns, check cross-file catalog state, persist results, or import records. The row-level report is a preflight result rather than a transaction.
