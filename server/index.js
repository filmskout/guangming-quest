// GuangmingQuest server — AI card forge on 0G verifiable inference
// forge = 0G text (verify_tee) → apilio style-locked card art → persist into the library ("mint入库")
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { callJSON } from "./zg.js";
import { generateCardArt } from "./art.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data");
const ART_DIR = path.join(DATA_DIR, "forged");
fs.mkdirSync(ART_DIR, { recursive: true });

const app = express();
const PORT = process.env.PORT ?? 8702;
const FORGE_MODEL = process.env.FORGE_MODEL ?? "glm-5.2";
const REVIEW_MODEL = process.env.REVIEW_MODEL ?? "0gm-1.0-35b-a3b"; // 0G's own model — balance审核 (multi-model collaboration)

app.use(express.static(path.join(__dirname, "..", "public")));
app.use("/forged", express.static(ART_DIR));
app.use(express.json());

// forged sets persist to disk — the library ("入库") survives restarts
const LOG_FILE = path.join(DATA_DIR, "forge-log.json");
let forgeLog = [];
try { forgeLog = JSON.parse(fs.readFileSync(LOG_FILE, "utf8")); } catch { /* fresh */ }
const saveLog = () => fs.writeFileSync(LOG_FILE, JSON.stringify(forgeLog, null, 2));

const SYSTEM = `You design cards for "深圳地标比拼卡" (originating from the 光明地标 series), a holographic trading-card game covering landmarks, districts, food, culture and scenes of ALL of Shenzhen — 不限光明区, 南山/福田/罗湖/宝安/龙岗/龙华/盐田/坪山/大鹏/前海 均可. Each card has four stats (0-99): keji 科技力, renqi 人气, shengtai 生态, diyun 底蕴; a rarity rar in {"SSR","SR","R"}; a category cat in {"科创","人文","生态","文旅","枢纽"}; a Chinese name (2-8 chars); and a one-sentence Chinese intro (max 40 chars). Cards must be plausible, balanced (stat total 220-280), and match the user's theme. Reply ONLY with JSON.`;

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
        art: null,        // filled in async by the art worker
        artStatus: "generating",
      }));

    if (cards.length < 2) throw new Error("model returned unusable card JSON");

    // second 0G inference: 0GM (0G's own model) reviews balance — independent proofRef
    let review = null;
    try {
      const rv = await callJSON(REVIEW_MODEL, [
        { role: "system", content: '你是卡牌游戏数值平衡审核员。给定一组新卡(四维数值0-99,总和应在220-280,稀有度SSR>SR>R应大致对应总值高低),审核并微调数值。只回复 JSON:{"cards":[{"id":"...","keji":n,"renqi":n,"shengtai":n,"diyun":n}],"verdict":"<中文审核结论,不超过30字>"}。id 必须原样保留。' },
        { role: "user", content: JSON.stringify({ cards: cards.map(({ id, name, rar, keji, renqi, shengtai, diyun }) => ({ id, name, rar, keji, renqi, shengtai, diyun })) }) },
      ], { temperature: 0.2, maxTokens: 1500 });
      if (Array.isArray(rv.json?.cards)) {
        for (const adj of rv.json.cards) {
          const card = cards.find((c) => c.id === adj.id);
          if (card) {
            for (const k of ["keji", "renqi", "shengtai", "diyun"]) {
              if (Number.isFinite(Number(adj[k]))) card[k] = clamp(adj[k]);
            }
          }
        }
      }
      review = { model: rv.model, proofRef: rv.proofRef, teeVerified: rv.teeVerified, verdict: String(rv.json?.verdict ?? "").slice(0, 60) };
    } catch (err) {
      review = { model: REVIEW_MODEL, error: String(err?.message ?? err).slice(0, 120) };
    }

    const entry = {
      setId: Date.now().toString(36),
      theme, cards, review,
      proofRef: r.proofRef, teeVerified: r.teeVerified, model: r.model,
      ts: Date.now(),
    };
    forgeLog.unshift(entry);
    if (forgeLog.length > 100) forgeLog.pop();
    saveLog();
    res.json(entry);

    // fire-and-forget: style-locked card art via apilio, then persist ("入库")
    for (const card of entry.cards) {
      generateCardArt({
        name: card.name, cat: card.cat, intro: card.intro, theme,
        outFile: path.join(ART_DIR, `${card.id}.png`),
      }).then(() => {
        card.art = `forged/${card.id}.png`;
        card.artStatus = "done";
        saveLog();
      }).catch((err) => {
        card.artStatus = `error: ${String(err?.message ?? err).slice(0, 120)}`;
        saveLog();
      });
    }
  } catch (err) {
    res.status(502).json({ error: String(err?.message ?? err) });
  }
});

function clamp(n) {
  n = Number(n);
  return Number.isFinite(n) ? Math.max(1, Math.min(99, Math.round(n))) : 50;
}

// one forged set (for polling art status)
app.get("/api/forge/:setId", (req, res) => {
  const e = forgeLog.find((x) => x.setId === req.params.setId);
  if (!e) return res.status(404).json({ error: "not found" });
  res.json(e);
});

// retry art for a card whose generation failed
app.post("/api/forge/:setId/retry-art", async (req, res) => {
  const e = forgeLog.find((x) => x.setId === req.params.setId);
  if (!e) return res.status(404).json({ error: "not found" });
  const pending = e.cards.filter((c) => !c.art);
  for (const card of pending) {
    card.artStatus = "generating"; saveLog();
    generateCardArt({
      name: card.name, cat: card.cat, intro: card.intro, theme: e.theme,
      outFile: path.join(ART_DIR, `${card.id}.png`),
    }).then(() => { card.art = `forged/${card.id}.png`; card.artStatus = "done"; saveLog(); })
      .catch((err) => { card.artStatus = `error: ${String(err?.message ?? err).slice(0, 120)}`; saveLog(); });
  }
  res.json({ retrying: pending.length });
});

app.get("/api/forge-log", (req, res) => res.json(forgeLog.slice(0, 20)));

app.listen(PORT, () => console.log(`GuangmingQuest listening on :${PORT}`));
