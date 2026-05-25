import "dotenv/config";
import readline from "readline";
import fs from "fs-extra";
import path from "path";
import { fileURLToPath } from "url";
import { DiceAgent } from "./agent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_IMAGES_DIR = path.resolve(__dirname, "../test-images");

const agent = new DiceAgent();
const rl    = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask   = (q) => new Promise((res) => rl.question(q, res));

// ── Display helpers ────────────────────────────────────────────────────────
function displayResult(analysis) {
  if (analysis.parseError) {
    console.log("\n⚠️  Could not parse response:");
    console.log(analysis.raw);
    return;
  }

  console.log("\n🎲  Dice Analysis:");
  console.log("  " + "─".repeat(44));

  analysis.dice?.forEach((d) => {
    const conf  = d.confidence !== "high" ? ` ⚠️  ${d.confidence} confidence` : "";
    const sides = d.visibleSideFaces?.length
      ? `   (side faces visible but ignored: ${d.visibleSideFaces.join(", ")})`
      : "";
    console.log(`  Die #${d.id}:  TOP = ${d.topFace}${conf}`);
    if (sides) console.log(`         ${sides}`);
    if (d.note) console.log(`         📝 ${d.note}`);
  });

  console.log("  " + "─".repeat(44));
  console.log(`  SUM = ${analysis.sum}`);

  if (analysis.warnings?.length) {
    console.log(`\n  ⚠️  Warnings:`);
    analysis.warnings.forEach((w) => console.log(`     - ${w}`));
  }
}

function displayStats(stats) {
  console.log(`
  📊 Knowledge Base Stats:
  ─────────────────────────────────
  Images analyzed:       ${stats.totalAnalyzed}
  Accuracy (confirmed):  ${stats.accuracy}
  Corrections stored:    ${stats.totalCorrections}
  Angle rules learned:   ${stats.angleRulesLearned}
  False positives logged:${stats.falsePositives}
  Total sessions:        ${stats.sessions}
  ─────────────────────────────────`);
}

function displayHelp() {
  console.log(`
  Commands:
  ─────────────────────────────────────────────────
  <image path or URL>   analyze a dice image
  <number>              pick from listed test images
  list                  show test images in test-images/
  stats                 show learning stats
  reset                 clear all learned knowledge
  help                  show this help
  exit                  quit

  After each analysis:
  [y] correct → confirm  [s] sum wrong → correct it
  [f] false positive     [q] ask follow-up question
  [n] next image
  ─────────────────────────────────────────────────`);
}

function getTestImages() {
  if (!fs.existsSync(TEST_IMAGES_DIR)) return [];
  const exts = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
  return fs.readdirSync(TEST_IMAGES_DIR)
    .filter((f) => exts.has(path.extname(f).toLowerCase()))
    .sort();
}

function displayTestImages(images) {
  if (images.length === 0) {
    console.log(`\n  (no images found — add files to test-images/)\n`);
    return;
  }
  console.log(`\n  Test images (test-images/):`);
  images.forEach((f, i) => console.log(`  [${i + 1}] ${f}`));
  console.log();
}

function resolveInput(input) {
  // Bare number → pick from test-images list
  const num = Number(input);
  if (Number.isInteger(num) && num > 0) {
    const images = getTestImages();
    if (num <= images.length) return path.join(TEST_IMAGES_DIR, images[num - 1]);
    return null; // out of range
  }
  // Bare filename (no path separator) → try test-images/ first
  if (!input.includes("/") && !input.includes("\\") && !input.startsWith("http")) {
    const candidate = path.join(TEST_IMAGES_DIR, input);
    if (fs.existsSync(candidate)) return candidate;
  }
  return input; // full path or URL, pass through
}

// ── Main loop ──────────────────────────────────────────────────────────────
async function main() {
  console.clear();
  console.log(`
╔══════════════════════════════════════════════╗
║         🎲 Dice Learning Agent               ║
║  Learns to read only the TOP face of dice    ║
╚══════════════════════════════════════════════╝`);

  displayStats(agent.getStats());
  const testImages = getTestImages();
  const hint = testImages.length > 0
    ? `  ${testImages.length} test image(s) ready — type "list" to browse, or a number to pick one.\n`
    : `  Add images to test-images/ to use them, or paste any path/URL.\n`;
  console.log(`\n  Type "help" for commands or paste an image path to start.\n${hint}`);

  while (true) {
    console.log("─".repeat(50));
    const input = (await ask("Image path / URL / command: ")).trim();

    if (!input) continue;
    if (input === "exit")  { break; }
    if (input === "help")  { displayHelp(); continue; }
    if (input === "stats") { displayStats(agent.getStats()); continue; }
    if (input === "list")  { displayTestImages(getTestImages()); continue; }
    if (input === "reset") {
      const confirm = await ask("  Reset all learned knowledge? (yes/no): ");
      if (confirm === "yes") {
        agent.resetKnowledge();
        console.log("  ✅ Knowledge reset.");
      }
      continue;
    }

    // Resolve path (number → test-images, bare filename → test-images, else pass-through)
    const resolved = resolveInput(input);
    if (resolved === null) {
      console.log(`  ❌ No test image at index ${input}. Type "list" to see available images.`);
      continue;
    }

    // Analyze image
    console.log("\n  🔍 Analyzing...");
    try {
      const result = await agent.analyzeImage(resolved);
      displayResult(result);
    } catch (e) {
      console.log(`\n  ❌ Error: ${e.message}`);
      if (e.message.includes("401")) {
        console.log("  → Invalid API key. Run: node setup.js");
      } else if (e.message.includes("credit") || e.message.includes("billing")) {
        console.log("  → No credits. Add at: console.anthropic.com/billing");
      }
      continue;
    }

    // Feedback loop
    let giving_feedback = true;
    while (giving_feedback) {
      console.log(`
  Feedback:
  [y] correct  [s] fix sum  [f] false positive  [q] ask question  [n] next`);

      const action = (await ask("  > ")).trim().toLowerCase();

      if (action === "y") {
        agent.confirmCorrect();
        console.log("  ✅ Marked as correct — accuracy updated.");
        giving_feedback = false;

      } else if (action === "s") {
        const sumStr    = await ask("  Correct sum: ");
        const countsStr = await ask("  Die values (comma-separated, e.g. 2,4,1): ");
        const note      = await ask("  Why was it wrong? (angle/tilt description, or Enter to skip): ");
        agent.correctSum(
          parseInt(sumStr),
          countsStr.split(",").map((n) => parseInt(n.trim())),
          note || ""
        );
        console.log("  📚 Correction saved to knowledge base.");

      } else if (action === "f") {
        const dieId      = await ask("  Which die # was wrong? ");
        const wrongFace  = await ask("  Which face value was wrongly counted as top? ");
        const reason     = await ask("  Why is it wrong? (e.g. 'die tilted 45deg'): ");
        const die = agent.markFalsePositive(parseInt(dieId), parseInt(wrongFace), reason);
        if (die) {
          console.log(`  🚫 False positive logged for die #${dieId}`);
        }

      } else if (action === "q") {
        const question = await ask("  Your question: ");
        console.log("\n  🤖 Thinking...");
        const answer = await agent.followUp(question);
        console.log(`\n  ${answer}\n`);

      } else if (action === "n" || action === "") {
        giving_feedback = false;
      }
    }
  }

  displayStats(agent.getStats());
  rl.close();
  console.log("\n  ✅ Knowledge saved. Goodbye!\n");
}

main().catch((e) => {
  console.error("Fatal error:", e.message);
  process.exit(1);
});
