import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import fs from "fs-extra";
import { DiceKnowledgeBase } from "./knowledge.js";

export class DiceAgent {
  constructor() {
    this.client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    this.model  = process.env.CLAUDE_MODEL || "claude-sonnet-4-6";
    this.kb     = new DiceKnowledgeBase();
    this.lastAnalysis  = null;
    this.lastImageB64  = null;
  }

  // ── Image loading ──────────────────────────────────────────────────────
  async loadImage(input) {
    if (typeof input !== "string") {
      // Buffer passed directly (from server multer upload)
      return this._processBuffer(input);
    }
    if (input.startsWith("http://") || input.startsWith("https://")) {
      const res = await fetch(input);
      if (!res.ok) throw new Error(`Could not fetch image: ${res.statusText}`);
      return this._processBuffer(Buffer.from(await res.arrayBuffer()));
    }
    if (!fs.existsSync(input)) throw new Error(`File not found: ${input}`);
    return this._processBuffer(await fs.readFile(input));
  }

  async _processBuffer(buf) {
    const processed = await sharp(buf)
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return processed.toString("base64");
  }

  // ── Analyse ────────────────────────────────────────────────────────────
  async analyzeImage(input, options = {}) {
    this.lastImageB64 = await this.loadImage(input);
    return this._doAnalysis(options);
  }

  // Accept a pre-processed base64 string (e.g. grid-annotated image from server)
  async analyzeRawB64(b64, options = {}) {
    this.lastImageB64 = b64;
    return this._doAnalysis(options);
  }

  async _doAnalysis({ debug = false } = {}) {
    const systemBlocks = this.kb.buildSystemPromptBlocks();
    const fewShot      = this.kb.buildFewShotMessages();

    if (debug) {
      console.log(`\n[debug] system blocks: ${systemBlocks.length}, few-shot pairs: ${fewShot.length / 2}`);
      console.log("[debug] system prompt:\n", systemBlocks.map((b) => b.text).join("\n---\n"));
    }

    const response = await this.client.messages.create({
      model:      this.model,
      max_tokens: 8192,
      temperature: 0,
      system:     systemBlocks,
      messages: [
        ...fewShot,
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/jpeg", data: this.lastImageB64 },
            },
            {
              type: "text",
              text: "This crop is centered on a single die. There may be partial views of neighboring dice at the edges — ignore those completely. Identify only the central die's top face: the face pointing straight up toward the ceiling, parallel to the table surface. Side faces visible at the die's edges are NOT the top face. Return raw JSON only — no markdown, no code fences, no explanation.",
            },
          ],
        },
      ],
    });

    const raw = response.content[0].text.trim();
    const truncated = response.stop_reason === "max_tokens";

    // Strip markdown code fences if the model ignored the instruction
    const stripped = raw
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/, "")
      .trim();

    try {
      const jsonMatch = stripped.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error("No JSON found");
      this.lastAnalysis = JSON.parse(jsonMatch[0]);
    } catch {
      this.lastAnalysis = {
        parseError: true,
        reason: truncated ? "Response was truncated (too many dice / tokens)" : "Invalid JSON returned",
        raw,
      };
    }

    this.kb.data.totalAnalyzed++;
    this.kb.save();

    return this.lastAnalysis;
  }

  // ── Learning ───────────────────────────────────────────────────────────
  correctSum(actualSum, actualCounts, angleNote = "") {
    if (!this.lastAnalysis) return;
    this.kb.addCorrection({
      predicted: {
        sum:    this.lastAnalysis.sum,
        counts: this.lastAnalysis.dice?.map((d) => d.topFace),
      },
      actual: { sum: actualSum, counts: actualCounts },
      angleNote,
    });
  }

  markFalsePositive(dieId, wrongFaceValue, reason) {
    this.kb.addFalsePositive(wrongFaceValue, reason);
    return this.lastAnalysis?.dice?.find((d) => d.id === dieId) || null;
  }

  confirmCorrect() {
    this.kb.data.totalCorrect++;
    this.kb.save();
  }

  saveExample() {
    if (!this.lastImageB64 || !this.lastAnalysis) return false;
    this.kb.addExample(this.lastImageB64, this.lastAnalysis);
    return true;
  }

  // ── Follow-up ──────────────────────────────────────────────────────────
  async followUp(question) {
    if (!this.lastImageB64) return "No image loaded.";
    const response = await this.client.messages.create({
      model:      this.model,
      max_tokens: 512,
      system:     this.kb.buildSystemPromptBlocks(),
      messages: [{
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/jpeg", data: this.lastImageB64 },
          },
          { type: "text", text: question },
        ],
      }],
    });
    return response.content[0].text;
  }

  getStats()       { return this.kb.getStats(); }
  resetKnowledge() { this.kb.reset(); }
}
