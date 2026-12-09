export const MAX_CSV_BYTES = 1_000_000;
export const MAX_DATA_ROWS = 5_000;

const REQUIRED_HEADERS = ["sku", "name", "category", "price", "quantity"] as const;
const OPTIONAL_HEADERS = ["description"] as const;
const ALLOWED_HEADERS = new Set<string>([...REQUIRED_HEADERS, ...OPTIONAL_HEADERS]);

export type ImportedProduct = {
  sku: string;
  name: string;
  category: string;
  price: number;
  quantity: number;
  description?: string;
};

export type ImportIssue = {
  record: number;
  line: number;
  field: string;
  code: string;
  message: string;
};

export type ImportReport = {
  ok: boolean;
  scannedRows: number;
  validRows: number;
  invalidRows: number;
  accepted: ImportedProduct[];
  issues: ImportIssue[];
};

type CsvRow = { fields: string[]; line: number };

export class CsvInputError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
    this.name = "CsvInputError";
  }
}

function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let fields: string[] = [];
  let field = "";
  let line = 1;
  let rowLine = 1;
  let inQuotes = false;
  let quoteClosed = false;

  const finishField = () => {
    fields.push(field);
    field = "";
    quoteClosed = false;
  };
  const finishRow = () => {
    finishField();
    if (fields.some((value) => value.trim() !== "")) {
      rows.push({ fields, line: rowLine });
      if (rows.length > MAX_DATA_ROWS + 1) {
        throw new CsvInputError(`CSV must not exceed ${MAX_DATA_ROWS} data rows`, 413);
      }
    }
    fields = [];
    rowLine = line + 1;
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else if (character === "\r" || character === "\n") {
        if (character === "\r" && text[index + 1] === "\n") index += 1;
        field += "\n";
        line += 1;
      } else {
        field += character;
      }
      continue;
    }

    if (quoteClosed) {
      if (character === " " || character === "\t") continue;
      if (character !== "," && character !== "\r" && character !== "\n") {
        throw new CsvInputError(`unexpected character after closing quote on line ${line}`);
      }
    }

    if (character === ",") {
      finishField();
    } else if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      finishRow();
      line += 1;
      rowLine = line;
    } else if (character === '"') {
      if (field.length !== 0) throw new CsvInputError(`unexpected quote on line ${line}`);
      inQuotes = true;
    } else {
      field += character;
    }
  }

  if (inQuotes) throw new CsvInputError(`unclosed quoted field starting before line ${line}`);
  if (field.length > 0 || fields.length > 0 || quoteClosed) finishRow();
  return rows;
}

function issue(
  record: number,
  line: number,
  field: string,
  code: string,
  message: string,
): ImportIssue {
  return { record, line, field, code, message };
}

export function validateProductCsv(text: string): ImportReport {
  if (typeof text !== "string") throw new CsvInputError("CSV input must be text");
  if (Buffer.byteLength(text, "utf8") > MAX_CSV_BYTES) {
    throw new CsvInputError(`CSV must not exceed ${MAX_CSV_BYTES} bytes`, 413);
  }

  const rows = parseCsv(text);
  const nonEmptyRows = rows.filter((row) => row.fields.some((value) => value.trim() !== ""));
  const header = nonEmptyRows[0];
  if (!header) {
    return {
      ok: false,
      scannedRows: 0,
      validRows: 0,
      invalidRows: 0,
      accepted: [],
      issues: [issue(0, 1, "header", "missing_header", "CSV header row is required")],
    };
  }

  const headers = header.fields.map((value, index) =>
    (index === 0 ? value.replace(/^\uFEFF/, "") : value).trim().toLowerCase(),
  );
  const headerIssues: ImportIssue[] = [];
  const headerPositions = new Map<string, number>();

  headers.forEach((value, index) => {
    if (!value) {
      headerIssues.push(issue(0, header.line, "header", "empty_header", "Column names cannot be empty"));
    } else if (headerPositions.has(value)) {
      headerIssues.push(issue(0, header.line, value, "duplicate_header", `Duplicate column "${value}"`));
    } else if (!ALLOWED_HEADERS.has(value)) {
      headerIssues.push(issue(0, header.line, value, "unknown_header", `Unknown column "${value}"`));
    } else {
      headerPositions.set(value, index);
    }
  });
  for (const required of REQUIRED_HEADERS) {
    if (!headerPositions.has(required)) {
      headerIssues.push(issue(0, header.line, required, "missing_header", `Required column "${required}" is missing`));
    }
  }

  if (headerIssues.length > 0) {
    return {
      ok: false,
      scannedRows: 0,
      validRows: 0,
      invalidRows: 0,
      accepted: [],
      issues: headerIssues,
    };
  }

  const dataRows = nonEmptyRows.slice(1);
  const accepted: ImportedProduct[] = [];
  const issues: ImportIssue[] = [];
  const seenSkus = new Set<string>();

  dataRows.forEach((row, index) => {
    const recordNumber = index + 1;
    const rowIssueStart = issues.length;
    if (row.fields.length !== headers.length) {
      issues.push(issue(
        recordNumber,
        row.line,
        "_row",
        "column_count",
        `Expected ${headers.length} columns but found ${row.fields.length}`,
      ));
      return;
    }

    const value = (name: string) => row.fields[headerPositions.get(name)!].trim();
    const sku = value("sku");
    const name = value("name");
    const category = value("category");
    const rawPrice = value("price");
    const rawQuantity = value("quantity");
    const description = headerPositions.has("description") ? value("description") : "";

    if (!sku) {
      issues.push(issue(recordNumber, row.line, "sku", "required", "SKU is required"));
    } else if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(sku)) {
      issues.push(issue(recordNumber, row.line, "sku", "format", "SKU must be 1–64 letters, digits, dots, underscores, or hyphens"));
    } else {
      const normalizedSku = sku.toLocaleLowerCase("en-US");
      if (seenSkus.has(normalizedSku)) {
        issues.push(issue(recordNumber, row.line, "sku", "duplicate", `SKU "${sku}" appears more than once`));
      } else {
        seenSkus.add(normalizedSku);
      }
    }

    if (!name) issues.push(issue(recordNumber, row.line, "name", "required", "Product name is required"));
    else if (name.length > 160) issues.push(issue(recordNumber, row.line, "name", "too_long", "Product name must be at most 160 characters"));

    if (!category) issues.push(issue(recordNumber, row.line, "category", "required", "Category is required"));
    else if (category.length > 80) issues.push(issue(recordNumber, row.line, "category", "too_long", "Category must be at most 80 characters"));

    const price = /^\d+(?:\.\d{1,2})?$/.test(rawPrice) ? Number(rawPrice) : Number.NaN;
    if (!Number.isFinite(price)) {
      issues.push(issue(recordNumber, row.line, "price", "format", "Price must be a non-negative number with at most two decimal places"));
    } else if (price > 1_000_000) {
      issues.push(issue(recordNumber, row.line, "price", "range", "Price must not exceed 1000000"));
    }

    const quantity = /^\d+$/.test(rawQuantity) ? Number(rawQuantity) : Number.NaN;
    if (!Number.isSafeInteger(quantity)) {
      issues.push(issue(recordNumber, row.line, "quantity", "format", "Quantity must be a non-negative whole number"));
    } else if (quantity > 100_000) {
      issues.push(issue(recordNumber, row.line, "quantity", "range", "Quantity must not exceed 100000"));
    }

    if (description.length > 500) {
      issues.push(issue(recordNumber, row.line, "description", "too_long", "Description must be at most 500 characters"));
    }

    if (issues.length === rowIssueStart) {
      accepted.push({
        sku,
        name,
        category,
        price,
        quantity,
        ...(headerPositions.has("description") ? { description } : {}),
      });
    }
  });

  const scannedRows = dataRows.length;
  const validRows = accepted.length;
  return {
    ok: issues.length === 0,
    scannedRows,
    validRows,
    invalidRows: scannedRows - validRows,
    accepted,
    issues,
  };
}
