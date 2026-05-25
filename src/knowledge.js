import fs from "fs-extra";

export class DiceKnowledgeBase {
  constructor(path = "./dice-knowledge.json") {
    this.path = path;
    this.data = fs.existsSync(path)
      ? fs.readJsonSync(path)
      : {
          corrections: [],
          angleRules: [],
          falsePositives: [],
          examples: [],
          sessionCount: 0,
          totalAnalyzed: 0,
          totalCorrect: 0,
        };

    // migrate old data without examples field
    if (!this.data.examples) this.data.examples = [];
  }

  // ── Session ────────────────────────────────────────────────────────────
  startSession() {
    this.data.sessionCount++;
    this.save();
  }

  // ── Corrections ────────────────────────────────────────────────────────
  addCorrection({ predicted, actual, angleNote }) {
    this.data.corrections.push({
      timestamp: new Date().toISOString(),
      predicted,
      actual,
      angleNote,
    });

    if (angleNote?.trim()) {
      this.data.angleRules.push({
        rule: angleNote.trim(),
        learnedAt: new Date().toISOString(),
      });
    }

    this.save();
  }

  addFalsePositive(faceValue, reason) {
    this.data.falsePositives.push({
      faceValue,
      reason,
      timestamp: new Date().toISOString(),
    });
    this.save();
  }

  // ── Few-shot examples ──────────────────────────────────────────────────
  addExample(imageB64, analysis) {
    this.data.examples.push({
      imageB64,
      analysis,
      savedAt: new Date().toISOString(),
    });
    // keep the 20 most recent
    if (this.data.examples.length > 20) {
      this.data.examples = this.data.examples.slice(-20);
    }
    this.save();
  }

  // Return up to 2 examples, preferring those with a similar die count
  getRelevantExamples(diceCount) {
    if (this.data.examples.length === 0) return [];

    const sorted = [...this.data.examples].sort((a, b) => {
      const diffA = Math.abs((a.analysis.dice?.length ?? 0) - diceCount);
      const diffB = Math.abs((b.analysis.dice?.length ?? 0) - diceCount);
      return diffA - diffB;
    });

    return sorted.slice(0, 2);
  }

  // Build few-shot messages to prepend before the real user message.
  // Each example: user (image) → assistant (correct JSON).
  buildFewShotMessages() {
    // use a rough default dice count; caller can override via getRelevantExamples directly
    const examples = this.getRelevantExamples(3);
    if (examples.length === 0) return [];

    const messages = [];
    for (const ex of examples) {
      messages.push({
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/jpeg", data: ex.imageB64 },
          },
          { type: "text", text: "Analyze this dice image." },
        ],
      });
      messages.push({
        role: "assistant",
        content: JSON.stringify(ex.analysis),
      });
    }
    return messages;
  }

  // ── System prompt ──────────────────────────────────────────────────────
  // Returns an array for the `system` param — static block marked for caching.
  buildSystemPromptBlocks() {
    const staticRules = `You are a precise dice-reading system for Warhammer tabletop games.

CORE RULES:
1. Only count the face pointing DIRECTLY upward (toward the ceiling / sky)
2. Side faces are NEVER counted — even if they are larger, clearer, or more prominent in the image
3. If a die is tilted, pick the face closest to horizontal (most parallel to the table)
4. If a die is ambiguous, flag it with low confidence

ANGLED OVERHEAD PHOTOS:
Photos are usually taken from above at an angle. Ask yourself: which face of this cube is
parallel to the table (ceiling-facing)? That is the top face — count it.
The face angled toward the camera may look larger or clearer, but it is a SIDE face — ignore it.

STANDARD d6 (pips):
- Report topFace as an integer 1-6
- Count circular pip dots only

CUSTOM WARHAMMER SYMBOL DICE:
- Report topFaceSymbol as a string label: "hit", "crit", "miss", "shield", "skull", "blank"
- Do NOT invent labels — use only what you can clearly see
- If unsure whether a die is pip or symbol, set diceType to "unknown"

MIXED POOLS:
- A throw may contain both pip d6 and custom symbol dice
- Sum only the numeric (pip) dice; list symbol results separately
- Set diceType per die: "pip" | "symbol" | "unknown"

GRID REFERENCE:
The image has a chess-style grid overlay. Columns A–H run left→right, rows 1–6 run top→bottom.
For each die, report the grid cell it sits in as "gridPos" (e.g. "C3"). Use the label visible
nearest the die's center.

RESPONSE FORMAT — valid JSON only, no markdown, no explanation:
{
  "dice": [
    {
      "id": 1,
      "gridPos": "C3",
      "diceType": "pip",
      "topFace": 4,
      "topFaceSymbol": null,
      "confidence": "high",
      "visibleSideFaces": [2, 6],
      "note": ""
    }
  ],
  "sum": 4,
  "warnings": []
}`;

    const blocks = [
      {
        type: "text",
        text: staticRules,
        cache_control: { type: "ephemeral" },
      },
    ];

    // Dynamic block — corrections, angle rules, false positives (not cached)
    const recentCorrections = this.data.corrections.slice(-8);
    const angleRules        = this.data.angleRules.slice(-10);
    const falsePositives    = this.data.falsePositives.slice(-10);

    let dynamic = "";

    if (angleRules.length > 0) {
      dynamic += "\n\nLEARNED RULES FROM PAST CORRECTIONS:";
      angleRules.forEach((r) => { dynamic += `\n- ${r.rule}`; });
    }

    if (falsePositives.length > 0) {
      dynamic += "\n\nFALSE POSITIVES TO AVOID:";
      falsePositives.forEach((fp) => {
        dynamic += `\n- Do not count face "${fp.faceValue}" when: ${fp.reason}`;
      });
    }

    if (recentCorrections.length > 0) {
      dynamic += "\n\nPAST MISTAKES TO LEARN FROM:";
      recentCorrections.forEach((c) => {
        dynamic += `\n- Predicted sum=${c.predicted.sum} [${c.predicted.counts?.join(",")}]`
          + ` → correct was sum=${c.actual.sum} [${c.actual.counts?.join(",")}]`;
        if (c.angleNote) dynamic += ` | Reason: ${c.angleNote}`;
      });
    }

    if (dynamic) {
      blocks.push({ type: "text", text: dynamic.trim() });
    }

    return blocks;
  }

  // Legacy helper — kept so cli.js continues to work unchanged
  buildSystemPrompt() {
    return this.buildSystemPromptBlocks()
      .map((b) => b.text)
      .join("\n\n");
  }

  // ── Stats ──────────────────────────────────────────────────────────────
  getStats() {
    const accuracy =
      this.data.totalAnalyzed > 0
        ? Math.round((this.data.totalCorrect / this.data.totalAnalyzed) * 100)
        : null;

    return {
      totalCorrections:  this.data.corrections.length,
      angleRulesLearned: this.data.angleRules.length,
      falsePositives:    this.data.falsePositives.length,
      examplesSaved:     this.data.examples.length,
      sessions:          this.data.sessionCount,
      totalAnalyzed:     this.data.totalAnalyzed,
      accuracy:          accuracy !== null ? `${accuracy}%` : "n/a",
    };
  }

  reset() {
    this.data = {
      corrections: [], angleRules: [], falsePositives: [], examples: [],
      sessionCount: 0, totalAnalyzed: 0, totalCorrect: 0,
    };
    this.save();
  }

  save() {
    fs.writeJsonSync(this.path, this.data, { spaces: 2 });
  }
}
