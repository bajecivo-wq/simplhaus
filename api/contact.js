import { handleContact } from "../server/contact.mjs";

export default async function handler(req, res) {
  let body = req.body;
  if (Buffer.isBuffer(body)) body = body.toString("utf8");
  const result = await handleContact({
    method: req.method,
    headers: req.headers,
    body,
  });
  res.statusCode = result.status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(result.body));
}
