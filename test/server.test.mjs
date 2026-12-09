import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../dist/server.js";
import {
  CsvInputError,
  MAX_CSV_BYTES,
  MAX_DATA_ROWS,
  validateProductCsv,
} from "../dist/import-validator.js";

const header = "sku,name,category,price,quantity,description";

async function withServer(run) {
  const server = createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("valid rows are normalized and quoted CSV fields retain commas and quotes", () => {
  const report = validateProductCsv(
    `${header}\r\nSKU-1,"Tea, green","Pantry",4.50,12,"Loose ""leaf"" tea"\r\n`,
  );

  assert.equal(report.ok, true);
  assert.deepEqual(report.accepted, [{
    sku: "SKU-1",
    name: "Tea, green",
    category: "Pantry",
    price: 4.5,
    quantity: 12,
    description: 'Loose "leaf" tea',
  }]);
  assert.equal(report.validRows, 1);
});

test("multiline quoted fields preserve content and later issue locations", () => {
  const report = validateProductCsv(
    `${header}\nA-1,"First\nitem",Food,2,1,\nA-1,Duplicate,Food,2,1,\n`,
  );

  assert.equal(report.accepted[0].name, "First\nitem");
  assert.deepEqual(report.issues.map(({ line }) => line), [4]);
});

test("duplicate SKUs ignore case and invalid rows include physical CSV line numbers", () => {
  const report = validateProductCsv(
    `${header}\nabc-1,Valid item,Food,1.25,4,\nABC-1,Duplicate item,Food,2,2,\nBAD SKU,Invalid key,Food,1.234,-1,\n`,
  );

  assert.equal(report.scannedRows, 3);
  assert.equal(report.validRows, 1);
  assert.equal(report.invalidRows, 2);
  assert.deepEqual(report.issues.map(({ line, field, code }) => [line, field, code]), [
    [3, "sku", "duplicate"],
    [4, "sku", "format"],
    [4, "price", "format"],
    [4, "quantity", "format"],
  ]);
});

test("schema errors and malformed quoting are reported rather than silently accepted", () => {
  const missingColumn = validateProductCsv("sku,name,price,quantity\nA,Item,2,1\n");
  assert.equal(missingColumn.ok, false);
  assert.equal(missingColumn.issues[0].code, "missing_header");
  assert.throws(
    () => validateProductCsv(`${header}\nA,"unclosed,Food,2,1,\n`),
    (error) => error instanceof CsvInputError && /unclosed quoted field/.test(error.message),
  );
});

test("blank rows are ignored and row-count and byte limits are enforced", () => {
  const report = validateProductCsv(`${header}\n\nA,Item,Food,2,1,\n`);
  assert.equal(report.scannedRows, 1);

  const tooManyRows = `${header}\n${"A,Item,Food,2,1,\n".repeat(MAX_DATA_ROWS + 1)}`;
  assert.throws(() => validateProductCsv(tooManyRows), (error) => error.statusCode === 413);
  assert.throws(
    () => validateProductCsv("x".repeat(MAX_CSV_BYTES + 1)),
    (error) => error.statusCode === 413,
  );
});

test("HTTP endpoint returns row-level issues, enforces content type, and exposes schema", async () => {
  await withServer(async (baseUrl) => {
    const schema = await fetch(`${baseUrl}/schema`);
    assert.deepEqual((await schema.json()).requiredHeaders, ["sku", "name", "category", "price", "quantity"]);

    const response = await fetch(`${baseUrl}/imports/validate`, {
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: `${header}\nA,Item,Food,2.50,3,\nA,Duplicate,Food,1,1,\n`,
    });
    const report = await response.json();
    assert.equal(response.status, 200);
    assert.equal(report.validRows, 1);
    assert.equal(report.issues[0].code, "duplicate");

    const unsupported = await fetch(`${baseUrl}/imports/validate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(unsupported.status, 415);

    const oversized = await fetch(`${baseUrl}/imports/validate`, {
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: "x".repeat(MAX_CSV_BYTES + 1),
    });
    assert.equal(oversized.status, 413);
  });
});
