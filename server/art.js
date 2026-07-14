// Card art generation via apilio (OpenAI-compatible images API, gpt-image-2).
// Style-locked to match the existing 光明地标比拼卡 card set.
import fs from "node:fs";
import path from "node:path";

const APILIO_BASE = (process.env.APILIO_BASE_URL || "https://api.apilio.ai").replace(/\/$/, "");
const ART_MODEL = process.env.ART_MODEL || "gpt-image-2";

// Style lock — must match public/assets/cards/*.webp (cel-shaded night-blue holo set)
const STYLE_LOCK =
  "Clean cel-shaded anime illustration, trading-card key art. Deep night-blue starry sky with faint constellation lines, " +
  "luminous white-and-blue futuristic architecture with cyan and violet accent lighting, soft glowing highlights, " +
  "subtle green landscaping, wide establishing shot, no people in close-up, no text, no watermark, no border. " +
  "Consistent with a premium holographic Shenzhen landmark card series.";

export async function generateCardArt(opts) {
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try { return await generateOnce(opts); }
    catch (err) { lastErr = err; await new Promise((r) => setTimeout(r, 3000 * (i + 1))); }
  }
  throw lastErr;
}

async function generateOnce({ name, cat, intro, theme, outFile }) {
  const key = process.env.APILIO_API_KEY?.trim();
  if (!key) throw new Error("APILIO_API_KEY not configured");
  const prompt =
    `${STYLE_LOCK}\nSubject: "${name}" — a Shenzhen landmark/scene (category: ${cat}). ${intro}. Theme context: ${theme}.`;
  const r = await fetch(`${APILIO_BASE}/v1/images/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: ART_MODEL, prompt, size: "1536x1024", n: 1 }),
    signal: AbortSignal.timeout(240_000),
  });
  if (!r.ok) throw new Error(`apilio ${r.status}: ${(await r.text()).slice(0, 160)}`);
  const data = await r.json();
  const item = data.data?.[0];
  let buf;
  if (item?.b64_json) buf = Buffer.from(item.b64_json, "base64");
  else if (item?.url) {
    const dl = await fetch(item.url, { signal: AbortSignal.timeout(120_000) });
    if (!dl.ok) throw new Error(`art download ${dl.status}`);
    buf = Buffer.from(await dl.arrayBuffer());
  } else throw new Error("apilio returned no image");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, buf);
  return outFile;
}
