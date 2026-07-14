# GuangmingQuest — AI Card Forge on 0G Private Computer

> AI³ Growth Hackathon 2026 · Track: **Build with 0G Private Computer**
>
> 光明地标比拼卡 × AI 工坊:输入任意主题,0G 可验证推理即刻锻造 4 张覆盖全深圳的新地标卡,自动生成与原版同风格的专属卡面配图并持久入库,直接入局可玩 — 每次生成自带 TEE 存证。

**Live demo**: https://games.bigapple.store:8443/guangming-quest/

## What it is

A playable holographic trading-card game (21 landmark cards, PvE + share cards), extended with an **AI Card Forge**: type any theme (e.g. "深圳夜市美食"), and a 0G model generates 4 balanced new cards (name / rarity / 4 stats / intro) covering **all of Shenzhen** as JSON. Each card then gets its own **style-locked illustration** (image pipeline, matched to the original card-art system) and is **persisted into the library** — forged cards survive restarts, load for every player, and can be drawn in the very next battle. The forge result panel shows the **0G proofRef + tee_verified** for the generation: verifiable AI-generated game content.

**Why it matters (Web3 × GameFi)**: user-generated + AI-generated game content needs provenance. When card stats affect competitive outcomes (and eventually on-chain rewards), players must be able to verify that content came from the stated model under stated rules — not quietly hand-tuned. 0G's verifiable inference makes generated game content auditable.

## 0G Private Computer 模型接入方式 (Track hard requirement)

Every forge is **two independent 0G inferences (multi-model collaboration)**:
1. Card content generation — `glm-5.2` (`verify_tee: true`) → proofRef ①
2. Stat-balance review — **`0gm-1.0-35b-a3b` (0G's own model)** audits and adjusts the four stats → proofRef ②

Both proofs (model / proofRef / tee_verified) are displayed side by side in the forge UI. All calls go through `server/zg.js` calling the **official 0G Compute Router API**:

- Endpoint: `POST https://router-api.0g.ai/v1/chat/completions` (OpenAI-compatible)
- Auth: `Authorization: Bearer $ZG_API_KEY` (key from pc.0g.ai dashboard, wallet-funded)
- Model: `glm-5.2` with **`"verify_tee": true`** on every request
- Response `ZG-Res-Key` header = **proofRef**, shown in the forge UI alongside `tee_verified`

No third-party AI API is used.

## Run locally

```bash
npm install
export ZG_API_KEY="sk-..."   # from https://pc.0g.ai
npm start                     # http://localhost:8702
```

## Architecture

```
public/           # the card game (vanilla JS single page, <10MB first load) + forge modal
server/index.js   # Express: POST /api/forge (theme → 4 cards + proofRef → async card art → persist), GET /api/forge-log
server/art.js     # style-locked card illustrations (apilio gpt-image-2; core game content generation stays on 0G)
data/forged/      # generated card art + forge-log.json (persistent library)
server/zg.js      # shared 0G client: call()/callJSON() → {output, json, proofRef, teeVerified}
```

Server-side validation clamps stats to 1-99 and whitelists rarity/category, so model output can't break game balance.

## Iteration plan

1. Persist forged cards per player; cross-player card trading with proofRef-based authenticity
2. On-chain achievement badges embedding the winning deck's proofRefs
3. AI-generated puzzle levels for the sibling escape game (same forge pattern)
4. Community theme leaderboard: most-played forged sets, verifiable lineage

## License

MIT — game artwork © BigApple, hackathon demo use.
