// GuangmingQuest server — AI card forge on 0G verifiable inference
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { callJSON } from "./zg.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT ?? 8702;
const FORGE_MODEL = process.env.FORGE_MODEL ?? "glm-5.2";

app.use(express.static(path.join(__dirname, "..", "public")));
app.use(express.json());

// keep a public log of forged sets so the demo can show provenance
const forgeLog = []; // {theme, cards, proofRef, teeVerified, model, ts}

const SYSTEM = `You design cards for "光明地标比拼卡", a holographic trading-card game about Shenzhen's Guangming district. Each card has four stats (0-99): keji 科技力, renqi 人气, shengtai 生态, diyun 底蕴; a rarity rar in {"SSR","SR","R"}; a category cat in {"科创","人文","生态","文旅","枢纽"}; a Chinese name (2-8 chars); and a one-sentence Chinese intro (max 40 chars). Cards must be plausible, balanced (stat total 220-280), and match the user's theme. Reply ONLY with JSON.`;

app.post("/api/forge", async (req, res) => {
  const theme = String(req.body?.theme ?? "").trim().slice(0, 50);
  if (!theme) return res.status(400).json({ error: "theme required" });
  try {
    const r = await callJSON(FORGE_MODEL, [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: `Theme: ${theme}\nGenerate exactly 4 new cards as JSON: {"cards":[{"id":"<ascii-slug>","name":"...","cat":"...","rar":"...","keji":n,"renqi":n,"shengtai":n,"diyun":n,"intro":"..."}]}`,
      },
    ], { temperature: 0.9, maxTokens: 3000 });

    const cards = (r.json?.cards ?? [])
      .filter((c) => c && c.name && c.id)
      .slice(0, 4)
      .map((c, i) => ({
        id: `forge-${Date.now().toString(36)}-${i}-${String(c.id).replace(/[^a-z0-9-]/gi, "").slice(0, 24)}`,
        name: String(c.name).slice(0, 12),
        cat: ["科创", "人文", "生态", "文旅", "枢纽"].includes(c.cat) ? c.cat : "文旅",
        rar: ["SSR", "SR", "R"].includes(c.rar) ? c.rar : "R",
        keji: clamp(c.keji), renqi: clamp(c.renqi), shengtai: clamp(c.shengtai), diyun: clamp(c.diyun),
        intro: String(c.intro ?? "").slice(0, 60),
        forged: true,
      }));

    if (cards.length < 2) throw new Error("model returned unusable card JSON");

    const entry = {
      theme, cards,
      proofRef: r.proofRef, teeVerified: r.teeVerified, model: r.model,
      ts: Date.now(),
    };
    forgeLog.unshift(entry);
    if (forgeLog.length > 100) forgeLog.pop();
    res.json(entry);
  } catch (err) {
    res.status(502).json({ error: String(err?.message ?? err) });
  }
});

function clamp(n) {
  n = Number(n);
  return Number.isFinite(n) ? Math.max(1, Math.min(99, Math.round(n))) : 50;
}

app.get("/api/forge-log", (req, res) => res.json(forgeLog.slice(0, 20)));

app.listen(PORT, () => console.log(`GuangmingQuest listening on :${PORT}`));
