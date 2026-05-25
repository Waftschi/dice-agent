import "dotenv/config";
import express from "express";
import multer from "multer";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs-extra";
import sharp from "sharp";
import { DiceAgent } from "./src/agent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app  = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const agent  = new DiceAgent();

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ── Grid overlay ───────────────────────────────────────────────────────────
const GRID_COLS = 8;
const GRID_ROWS = 6;
const COL_LABELS = "ABCDEFGH";

function buildGridSvg(w, h) {
  const cw = w / GRID_COLS;
  const ch = h / GRID_ROWS;
  const fs = Math.round(Math.min(cw, ch) * 0.22);
  const sw = Math.max(2, Math.round(fs * 0.18));
  const parts = [];

  for (let c = 1; c < GRID_COLS; c++) {
    const x = Math.round(c * cw);
    parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="white" stroke-width="1.5" stroke-opacity="0.5"/>`);
  }
  for (let r = 1; r < GRID_ROWS; r++) {
    const y = Math.round(r * ch);
    parts.push(`<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="white" stroke-width="1.5" stroke-opacity="0.5"/>`);
  }
  for (let c = 0; c < GRID_COLS; c++) {
    const x = Math.round((c + 0.5) * cw);
    const y = Math.round(fs * 1.1);
    parts.push(`<text x="${x}" y="${y}" text-anchor="middle" font-family="sans-serif" font-size="${fs}" font-weight="bold" fill="white" stroke="black" stroke-width="${sw}" paint-order="stroke">${COL_LABELS[c]}</text>`);
  }
  for (let r = 0; r < GRID_ROWS; r++) {
    const y = Math.round((r + 0.5) * ch + fs * 0.35);
    const x = Math.round(fs * 0.75);
    parts.push(`<text x="${x}" y="${y}" text-anchor="middle" font-family="sans-serif" font-size="${fs}" font-weight="bold" fill="white" stroke="black" stroke-width="${sw}" paint-order="stroke">${r + 1}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join("")}</svg>`;
}

async function buildGridImage(rawBuffer) {
  const base = await sharp(rawBuffer)
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  const meta = await sharp(base).metadata();
  const svg  = buildGridSvg(meta.width, meta.height);
  return sharp(base)
    .composite([{ input: Buffer.from(svg), blend: "over" }])
    .jpeg({ quality: 88 })
    .toBuffer();
}

async function loadRawBuffer(req) {
  if (req.file) return req.file.buffer;
  if (req.body?.url) {
    const url = req.body.url;
    if (url.startsWith("/test-images/")) {
      return fs.readFile(path.join(IMG_DIR, url.replace("/test-images/", "")));
    }
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Could not fetch image: ${r.statusText}`);
    return Buffer.from(await r.arrayBuffer());
  }
  return null;
}

// Serve project test images
const IMG_DIR = path.join(__dirname, "test-images");
fs.ensureDirSync(IMG_DIR);
app.use("/test-images", express.static(IMG_DIR));

// List available test images
app.get("/api/images", (_req, res) => {
  const files = fs.readdirSync(IMG_DIR).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  res.json(files.map((f) => ({ name: f, url: `/test-images/${f}` })));
});

// Analyze — accepts either a multipart file upload or a JSON { url } body
app.post("/api/analyze", upload.single("image"), async (req, res) => {
  try {
    const debug = req.query.debug === "1";
    const rawBuffer = await loadRawBuffer(req);
    if (!rawBuffer) return res.status(400).json({ error: "Provide an image file or url" });

    const gridBuffer = await buildGridImage(rawBuffer);
    const gridImage  = "data:image/jpeg;base64," + gridBuffer.toString("base64");

    const result = await agent.analyzeRawB64(gridBuffer.toString("base64"), { debug });
    res.json({ ...result, gridImage });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/confirm", (_req, res) => {
  agent.confirmCorrect();
  res.json({ ok: true });
});

app.post("/api/reset", (_req, res) => {
  agent.resetKnowledge();
  res.json({ ok: true });
});

app.post("/api/save-example", (_req, res) => {
  const saved = agent.saveExample();
  res.json({ ok: saved });
});

app.post("/api/correct", (req, res) => {
  const { sum, counts, angleNote } = req.body;
  if (sum == null || !Array.isArray(counts)) {
    return res.status(400).json({ error: "Provide sum (number) and counts (array)" });
  }
  agent.correctSum(Number(sum), counts.map(Number), angleNote || "");
  res.json({ ok: true });
});

app.post("/api/false-positive", (req, res) => {
  const { dieId, faceValue, reason } = req.body;
  agent.markFalsePositive(Number(dieId), Number(faceValue), reason || "");
  res.json({ ok: true });
});

app.get("/api/stats", (_req, res) => {
  res.json(agent.getStats());
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`\n🎲  Dice Agent server running at http://localhost:${PORT}\n`);
  agent.kb.startSession();
});
