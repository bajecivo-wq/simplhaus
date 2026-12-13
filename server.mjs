import { createReadStream, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleContact } from "./server/contact.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const PREFIX = "/simplhaus-demo";
const MAX_BODY_BYTES = 20_000;
const HIDDEN_FROM_STATIC = new Set(["server.mjs", "package.json", "package-lock.json"]);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("too-large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function publicPath(urlPath) {
  const pathname = decodeURIComponent(urlPath.split("?")[0]);
  let stripped = pathname;
  if (stripped === PREFIX || stripped.startsWith(`${PREFIX}/`)) {
    stripped = stripped.slice(PREFIX.length) || "/";
  }
  if (stripped.includes("\0")) return null;
  const relative = path.posix.normalize(stripped).replace(/^\/+/, "");
  if (relative === ".." || relative.startsWith("../") || path.posix.isAbsolute(relative)) return null;
  const parts = relative.split("/").filter(Boolean);
  if (parts.some((part) => part.startsWith(".") || part === "server" || part === "api" || part === "node_modules")) return null;
  if (parts.length === 1 && HIDDEN_FROM_STATIC.has(parts[0])) return null;
  const absolute = path.resolve(ROOT, relative);
  if (absolute !== ROOT && !absolute.startsWith(`${ROOT}${path.sep}`)) return null;
  return absolute;
}

function sendFile(req, res, filePath) {
  let info;
  try {
    info = statSync(filePath);
  } catch {
    json(res, 404, { success: false, message: "Not found." });
    return;
  }
  if (info.isDirectory()) {
    sendFile(req, res, path.join(filePath, "index.html"));
    return;
  }
  const real = realpathSync(filePath);
  if (real !== ROOT && !real.startsWith(`${ROOT}${path.sep}`)) {
    json(res, 404, { success: false, message: "Not found." });
    return;
  }
  const type = TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": info.size,
    "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
}

async function onContact(req, res) {
  const contentType = String(req.headers["content-type"] || "");
  if (!contentType.toLowerCase().includes("application/json")) {
    json(res, 415, { success: false, message: "The enquiry could not be read." });
    return;
  }
  let raw = "";
  try {
    raw = await readBody(req);
  } catch (error) {
    const status = error.status === 413 ? 413 : 400;
    json(res, status, {
      success: false,
      message: status === 413 ? "The enquiry is too long." : "The enquiry could not be read.",
    });
    return;
  }
  const result = await handleContact({
    method: req.method,
    headers: req.headers,
    body: raw,
  });
  json(res, result.status, result.body);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname === "/api/contact") {
      if (req.method !== "POST") {
        json(res, 405, { success: false, message: "Method not allowed." });
        return;
      }
      await onContact(req, res);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      json(res, 405, { success: false, message: "Method not allowed." });
      return;
    }
    const filePath = publicPath(url.pathname);
    if (!filePath) {
      json(res, 404, { success: false, message: "Not found." });
      return;
    }
    sendFile(req, res, filePath);
  } catch {
    if (!res.headersSent) {
      json(res, 500, { success: false, message: "The message could not be sent." });
    }
  }
});

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "0.0.0.0";
server.listen(port, host, () => {
  console.log(`serving ${ROOT} on http://${host}:${port}/`);
});
