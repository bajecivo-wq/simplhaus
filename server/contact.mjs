const UPSTREAM_URL = "https://api.web3forms.com/submit";
const MAX_BODY_CHARS = 20_000;

const MODELS = new Set([
  "mini-2",
  "jelka",
  "tandem",
  "kapsula-b",
  "bor",
  "gala",
  "mega",
  "mini-vila",
  "terra",
  "neodloceno",
]);
const SIZES = new Set(["30", "50", "80", "neodloceno"]);
const TIMELINES = new Set(["6", "12", "kasneje", "raziskujem"]);
const PLOT_STATES = new Set([
  "Parcelo že imam, zazidljiva je",
  "Parcelo imam, pogojev še nisem preveril/-a",
  "Parcelo še iščem",
]);

const FIELDS = [
  ["model", { required: true, max: 40, allow: MODELS }],
  ["velikost", { required: true, max: 20, allow: SIZES }],
  ["lokacija", { required: true, min: 2, max: 120 }],
  ["stanje", { required: true, max: 160, allow: PLOT_STATES }],
  ["casovnica", { required: true, max: 20, allow: TIMELINES }],
  ["sporocilo", { required: false, max: 4000, multiline: true }],
  ["ime", { required: true, min: 2, max: 120 }],
  ["email", { required: true, max: 200, email: true }],
  ["telefon", { required: false, max: 40, phone: true }],
  ["soglasje", { required: true, max: 10, consent: true }],
];

function header(headers, name) {
  if (!headers) return "";
  if (typeof headers.get === "function") return headers.get(name) || "";
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) {
      return Array.isArray(value) ? String(value[0] ?? "") : String(value ?? "");
    }
  }
  return "";
}

function sameOrigin(headers) {
  const site = header(headers, "sec-fetch-site").toLowerCase();
  if (site === "same-origin" || site === "none") return true;
  if (site) return false;
  const origin = header(headers, "origin").trim();
  return origin !== "" && origin !== "null";
}

function clean(value, multiline) {
  const withoutControls = multiline
    ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    : value.replace(/[\u0000-\u001F]/g, "");
  return withoutControls.trim();
}

function fail(status, message) {
  return { status, body: { success: false, message } };
}

function parseBody(body) {
  if (body == null) return { error: fail(400, "The enquiry could not be read.") };
  if (typeof body === "string") {
    if (body.length > MAX_BODY_CHARS) return { error: fail(413, "The enquiry is too long.") };
    try {
      return { value: JSON.parse(body) };
    } catch {
      return { error: fail(400, "The enquiry could not be read.") };
    }
  }
  if (typeof body !== "object" || Array.isArray(body)) {
    return { error: fail(400, "The enquiry could not be read.") };
  }
  return { value: body };
}

function validate(input) {
  if (typeof input.botcheck === "string" && input.botcheck.trim() !== "") {
    return { honeypot: true };
  }

  const enquiry = {};
  for (const [name, rule] of FIELDS) {
    const raw = input[name];
    if (raw == null || raw === "") {
      if (rule.required) return { error: fail(400, "Check the form and try again.") };
      continue;
    }
    if (typeof raw !== "string") return { error: fail(400, "Check the form and try again.") };
    const value = clean(raw, rule.multiline);
    if (rule.required && value === "") return { error: fail(400, "Check the form and try again.") };
    if (!rule.required && value === "") continue;
    if ((rule.min && value.length < rule.min) || value.length > rule.max) {
      return { error: fail(400, "Check the form and try again.") };
    }
    if (rule.allow && !rule.allow.has(value)) return { error: fail(400, "Check the form and try again.") };
    if (rule.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
      return { error: fail(400, "Check the form and try again.") };
    }
    if (rule.phone && !/^[+0-9 ()/-]{6,40}$/.test(value)) {
      return { error: fail(400, "Check the form and try again.") };
    }
    if (rule.consent && value !== "on") return { error: fail(400, "Check the form and try again.") };
    enquiry[name] = value;
  }
  return { enquiry };
}

export async function handleContact({
  method,
  headers,
  body,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (method !== "POST") return fail(405, "Method not allowed.");
  if (!sameOrigin(headers)) return fail(403, "The enquiry was refused.");

  const parsed = parseBody(body);
  if (parsed.error) return parsed.error;

  const checked = validate(parsed.value);
  if (checked.error) return checked.error;
  if (checked.honeypot) return { status: 200, body: { success: true } };

  const accessKey = String(env.WEB3FORMS_ACCESS_KEY ?? "").trim();
  if (!accessKey) {
    return fail(503, "The contact form is not configured yet.");
  }

  let upstream;
  try {
    upstream = await fetchImpl(UPSTREAM_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        access_key: accessKey,
        subject: "Novo povpraševanje s spletne strani",
        from_name: "Simplhaus.si",
        ...checked.enquiry,
      }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    return fail(502, "The message could not be sent.");
  }

  let payload = null;
  try {
    payload = await upstream.json();
  } catch {
    payload = null;
  }
  if (!upstream.ok || !payload || payload.success === false) {
    return fail(502, "The message could not be sent.");
  }
  return { status: 200, body: { success: true } };
}
