import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CsvInputError, MAX_CSV_BYTES, validateProductCsv } from "./import-validator.js";

const port = Number(process.env.PORT ?? 4173);

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readCsvBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  let tooLarge = false;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_CSV_BYTES) {
      tooLarge = true;
      chunks.length = 0;
    } else if (!tooLarge) {
      chunks.push(buffer);
    }
  }

  if (tooLarge) {
    throw new CsvInputError(`CSV must not exceed ${MAX_CSV_BYTES} bytes`, 413);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createApp() {
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (request.method === "GET" && url.pathname === "/health") {
        return send(response, 200, { status: "ok", service: "eco-retail-import-validator" });
      }
      if (request.method === "GET" && url.pathname === "/schema") {
        return send(response, 200, {
          requiredHeaders: ["sku", "name", "category", "price", "quantity"],
          optionalHeaders: ["description"],
          maxBytes: MAX_CSV_BYTES,
        });
      }
      if (request.method === "POST" && url.pathname === "/imports/validate") {
        const contentType = request.headers["content-type"] ?? "";
        if (!contentType.toLowerCase().startsWith("text/csv")) {
          return send(response, 415, { error: "Content-Type must be text/csv" });
        }
        return send(response, 200, validateProductCsv(await readCsvBody(request)));
      }
      return send(response, 404, { error: "not found" });
    } catch (error) {
      const status = error instanceof CsvInputError ? error.statusCode : 400;
      return send(response, status, {
        error: error instanceof Error ? error.message : "invalid request",
      });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-retail-import-validator listening on http://127.0.0.1:${port}`);
  });
}
