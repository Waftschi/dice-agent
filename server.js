import "dotenv/config";
import express from "express";
import multer from "multer";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs-extra";
import sharp from "sharp";
import { DiceAgent } from "./src/agent.js";
import { detectDice } from "./src/detector.js";
import { GRID_COLS, GRID_ROWS, COL_LABELS } from "./src/grid.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app    = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const agent  = new DiceAgent();

app.use(express.json({ limit: "50mb" }));
app.use(express.static(path.join(__dirname, "public")));

// ── Grid overlay ───────────────────────────────────────────────────────────
function buildGridSvg(w, h, highlights = []) {
  const cw = w / GRID_COLS;
  const ch = h / GRID_ROWS;
  const fs = Math.round(Math.min(cw, ch) * 0.22);
  const sw = Math.max(2, Math.round(fs * 0.18));
  const parts = [];

  // Highlight boxes for detected dice
  const COLORS = ["#f97316","#22c55e","#3b82f6","#a855f7","#ec4899","#14b8a6","#eab308","#ef4444"];
  highlights.forEach(({ bbox, id }, i) => {
    const color = COLORS[i % COLORS.length];
    parts.push(
      `<rect x="${bbox.x}" y="${bbox.y}" width="${bbox.w}" height="${bbox.h}" ` +
      `fill="none" stroke="${color}" stroke-width="3" rx="4"/>`,
      `<rect x="${bbox.x + 2}" y="${bbox.y + 2}" width="${Math.min(fs * 1.4, 28)}" height="${Math.min(fs * 1.4, 28)}" ` +
      `fill="${color}" rx="3"/>`,
      `<text x="${bbox.x + Math.min(fs * 0.7, 14)}" y="${bbox.y + Math.min(fs * 1.1, 20)}" ` +
      `text-anchor="middle" font-family="sans-serif" font-size="${Math.min(fs, 14)}" ` +
      `font-weight="bold" fill="white">${id}</text>`,
    );
  });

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

async function buildGridImage(rawBuffer, highlights = []) {
  const base = await sharp(rawBuffer)
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  const meta = await sharp(base).metadata();

  // Scale highlights from original to 1024px space
  const origMeta = await sharp(rawBuffer).metadata();
  const sx = meta.width  / origMeta.width;
  const sy = meta.height / origMeta.height;
  const scaledHighlights = highlights.map((h) => ({
    ...h,
    bbox: {
      x: Math.round(h.bbox.x * sx),
      y: Math.round(h.bbox.y * sy),
      w: Math.round(h.bbox.w * sx),
      h: Math.round(h.bbox.h * sy),
    },
  }));

  const svg = buildGridSvg(meta.width, meta.height, scaledHighlights);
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

// ── Detect — stage 1, no Claude ───────────────────────────────────────────
app.post("/api/detect", upload.single("image"), async (req, res) => {
  try {
    const rawBuffer = await loadRawBuffer(req);
    if (!rawBuffer) return res.status(400).json({ error: "Provide an image file or url" });

    const dice      = await detectDice(rawBuffer);
    const gridBuf   = await buildGridImage(rawBuffer, dice);
    const gridImage = "data:image/jpeg;base64," + gridBuf.toString("base64");

    res.json({
      gridImage,
      dice: dice.map(({ id, gridPos, bbox, cropB64 }) => ({ id, gridPos, bbox, cropB64 })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ── Analyze — stage 2, one Claude call per crop ────────────────────────────
app.post("/api/analyze", upload.single("image"), async (req, res) => {
  try {
    const debug = req.query.debug === "1";

    // New path: array of pre-cropped dice
    if (Array.isArray(req.body?.crops) && req.body.crops.length > 0) {
      const crops   = req.body.crops;
      const results = [];
      let   totalSum = 0;

      for (const crop of crops) {
        const result = await agent.analyzeRawB64(crop.cropB64, { debug });
        results.push({ ...result, id: crop.id, gridPos: crop.gridPos });
        if (!result.parseError) totalSum += result.sum ?? 0;
      }

      return res.json({ dice: results, sum: totalSum });
    }

    // Legacy path: full image
    const rawBuffer = await loadRawBuffer(req);
    if (!rawBuffer) return res.status(400).json({ error: "Provide an image file or url" });

    const gridBuffer = await buildGridImage(rawBuffer);
    const gridImage  = "data:image/jpeg;base64," + gridBuffer.toString("base64");
    const result     = await agent.analyzeRawB64(gridBuffer.toString("base64"), { debug });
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

app.post("/api/save-crop-example", (req, res) => {
  const { cropB64, analysis } = req.body;
  if (!cropB64 || !analysis) return res.status(400).json({ error: "Provide cropB64 and analysis" });
  agent.kb.addExample(cropB64, analysis);
  res.json({ ok: true });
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
