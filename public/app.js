// ── DOM refs ───────────────────────────────────────────────────────────────
const imageSelect    = document.getElementById("image-select");
const preview        = document.getElementById("preview");
const imgPlaceholder = document.getElementById("img-placeholder");
const detectBtn      = document.getElementById("detect-btn");
const analyzeBtn     = document.getElementById("analyze-btn");
const spinner        = document.getElementById("spinner");
const detectionBlock = document.getElementById("detection-block");
const detectionRows  = document.getElementById("detection-rows");
const detectCount    = document.getElementById("detect-count");
const resultBlock    = document.getElementById("result-block");
const sumValue       = document.getElementById("sum-value");
const diceRows       = document.getElementById("dice-rows");
const warningsBlock  = document.getElementById("warnings-block");
const feedback       = document.getElementById("feedback");
const statsBadge     = document.getElementById("stats-badge");
const statsModal     = document.getElementById("stats-modal");
const statsTable     = document.getElementById("stats-table");
const toast          = document.getElementById("toast");

const btnConfirm     = document.getElementById("btn-confirm");
const btnSaveExample = document.getElementById("btn-save-example");
const btnCorrect     = document.getElementById("btn-correct");
const btnOverride    = document.getElementById("btn-override");
const btnFp          = document.getElementById("btn-fp");
const fixNote        = document.getElementById("fix-note");
const overrideSum    = document.getElementById("override-sum");

// ── Init ───────────────────────────────────────────────────────────────────
loadImageList();
loadStats();

// ── Image selection ────────────────────────────────────────────────────────
async function loadImageList() {
  const res  = await fetch("/api/images");
  const list = await res.json();
  list.forEach(({ name, url }) => {
    const opt = document.createElement("option");
    opt.value = url;
    opt.textContent = name;
    imageSelect.appendChild(opt);
  });
}

imageSelect.addEventListener("change", () => {
  const url = imageSelect.value;
  if (!url) {
    preview.classList.remove("visible");
    imgPlaceholder.style.display = "";
    detectBtn.disabled = true;
    return;
  }
  preview.src = url;
  preview.classList.add("visible");
  imgPlaceholder.style.display = "none";
  detectBtn.disabled = false;
  // reset everything downstream
  detectionBlock.classList.add("hidden");
  resultBlock.classList.add("hidden");
  feedback.classList.add("hidden");
});

// ── Stage 1: Detect ────────────────────────────────────────────────────────
detectBtn.addEventListener("click", async () => {
  const url = imageSelect.value;
  if (!url) return;

  detectBtn.disabled = true;
  spinner.classList.remove("hidden");
  detectionBlock.classList.add("hidden");
  resultBlock.classList.add("hidden");
  feedback.classList.add("hidden");

  try {
    const res  = await fetch("/api/detect", {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({ url }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);

    // Swap preview to grid-annotated image with bounding boxes
    preview.src = data.gridImage;
    preview.classList.add("visible");
    imgPlaceholder.style.display = "none";

    renderDetection(data.dice);
  } catch (e) {
    showToast(e.message, true);
  } finally {
    spinner.classList.remove("hidden");
    spinner.classList.add("hidden");
    detectBtn.disabled = false;
  }
});

function renderDetection(dice) {
  detectionRows.innerHTML = "";
  detectCount.textContent = dice.length;

  const COLORS = ["#f97316","#22c55e","#3b82f6","#a855f7","#ec4899","#14b8a6","#eab308","#ef4444"];

  dice.forEach((d, i) => {
    const color = COLORS[i % COLORS.length];
    const tr = document.createElement("tr");
    tr.dataset.id      = d.id;
    tr.dataset.gridPos = d.gridPos;
    tr.dataset.cropB64 = d.cropB64;

    tr.innerHTML = `
      <td><span class="die-num" style="background:${color}">${d.id}</span></td>
      <td><span class="grid-pos">${escAttr(d.gridPos)}</span></td>
      <td><img class="crop-thumb" src="data:image/jpeg;base64,${d.cropB64}" alt="die ${d.id}" /></td>
      <td><button class="btn-exclude" title="Exclude from analysis">✗</button></td>
    `;

    tr.querySelector(".btn-exclude").addEventListener("click", () => {
      tr.classList.toggle("excluded");
    });

    detectionRows.appendChild(tr);
  });

  detectionBlock.classList.remove("hidden");

  if (dice.length === 0) {
    showToast("No dice detected — try a higher-contrast image", true);
  }
}

// ── Stage 2: Analyze per crop ──────────────────────────────────────────────
analyzeBtn.addEventListener("click", async () => {
  const rows = Array.from(detectionRows.querySelectorAll("tr:not(.excluded)"));
  const crops = rows.map((tr) => ({
    id:      Number(tr.dataset.id),
    gridPos: tr.dataset.gridPos,
    cropB64: tr.dataset.cropB64,
  }));

  if (crops.length === 0) {
    showToast("All dice excluded — nothing to analyze", true);
    return;
  }

  analyzeBtn.disabled = true;
  spinner.classList.remove("hidden");
  resultBlock.classList.add("hidden");
  feedback.classList.add("hidden");
  spinner.textContent = `Analyzing ${crops.length} die${crops.length > 1 ? "s" : ""}…`;

  try {
    const res  = await fetch("/api/analyze", {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({ crops }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);

    renderResult(data);
    feedback.classList.remove("hidden");
    loadStats();
  } catch (e) {
    showToast(e.message, true);
  } finally {
    spinner.classList.add("hidden");
    spinner.textContent = "Analyzing…";
    analyzeBtn.disabled = false;
  }
});

// ── Render analysis result ─────────────────────────────────────────────────
function renderResult(data) {
  sumValue.textContent = data.sum ?? "—";
  diceRows.innerHTML   = "";

  const allDice = Array.isArray(data.dice) ? data.dice : [];

  allDice.forEach((d) => {
    // Per-crop response: each entry may itself have a dice array (one die)
    const die = d.dice?.[0] ?? d;
    const gridPos  = d.gridPos ?? die.gridPos ?? "";
    const isSymbol = die.diceType === "symbol";
    const face     = isSymbol ? (die.topFaceSymbol ?? "") : (die.topFace ?? "");
    const conf     = die.confidence || "low";
    const sides    = die.visibleSideFaces?.length
      ? `sides: ${die.visibleSideFaces.join(", ")}`
      : "";

    const tr = document.createElement("tr");
    tr.dataset.id      = d.id ?? die.id;
    tr.dataset.type    = die.diceType ?? "pip";
    tr.dataset.gridPos = gridPos;
    // look up the crop from the detection table row
    const detRow = detectionRows.querySelector(`tr[data-id="${d.id ?? die.id}"]`);
    tr.dataset.cropB64 = detRow?.dataset.cropB64 ?? "";

    const SYMBOLS = ["hit", "crit", "miss", "shield", "skull", "blank"];

    function makeFaceCell(type, value) {
      if (type === "symbol") {
        const val = typeof value === "string" ? value : "blank";
        return `<td><select class="symbol-input">${SYMBOLS.map((s) =>
          `<option value="${s}"${s === val ? " selected" : ""}>${s}</option>`
        ).join("")}</select></td>`;
      }
      const num = Number.isFinite(+value) ? +value : "";
      return `<td><input class="face-input" type="number" min="1" max="6" value="${num}" /></td>`;
    }

    tr.innerHTML = `
      <td>${d.id ?? die.id}</td>
      <td><span class="grid-pos">${escAttr(gridPos)}</span></td>
      <td><select class="type-select">
        <option value="pip"${!isSymbol ? " selected" : ""}>pip</option>
        <option value="symbol"${isSymbol ? " selected" : ""}>symbol</option>
      </select></td>
      ${makeFaceCell(die.diceType ?? "pip", face)}
      <td><span class="badge ${conf}">${conf}</span></td>
      <td><input class="desc-input" type="text" value="${escAttr(die.note ?? sides)}" placeholder="description…" /></td>
      <td><button class="btn-save-crop" title="Save this crop as example">★</button></td>
      <td><button class="btn-exclude" title="Mark as not existing">✗</button></td>
    `;

    tr.querySelector(".type-select").addEventListener("change", (e) => {
      const newType = e.target.value;
      tr.dataset.type = newType;
      const oldFaceTd = tr.querySelector(".face-input, .symbol-input").closest("td");
      oldFaceTd.outerHTML = makeFaceCell(newType, "");
      recalcSum();
    });

    tr.querySelector(".btn-exclude").addEventListener("click", () => {
      tr.classList.toggle("not-existing");
      const excluded = tr.classList.contains("not-existing");
      const fi = tr.querySelector(".face-input");
      if (fi) fi.disabled = excluded;
      recalcSum();
    });

    tr.querySelector(".btn-save-crop").addEventListener("click", async () => {
      const type    = tr.dataset.type;
      const gp      = tr.dataset.gridPos;
      const cropB64 = tr.dataset.cropB64;
      if (!cropB64) { showToast("No crop available", true); return; }

      const faceEl   = tr.querySelector(".face-input");
      const symbolEl = tr.querySelector(".symbol-input");
      const topFace       = type !== "symbol" ? (parseInt(faceEl?.value) || null) : null;
      const topFaceSymbol = type === "symbol"  ? (symbolEl?.value || null) : null;

      const analysis = {
        dice: [{
          id: 1, gridPos: gp, diceType: type,
          topFace, topFaceSymbol,
          confidence: "high",
          visibleSideFaces: [],
          note: tr.querySelector(".desc-input")?.value || "",
        }],
        sum: topFace ?? 0,
        warnings: [],
      };

      await fetch("/api/save-crop-example", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cropB64, analysis }),
      });
      showToast(`Die ${tr.dataset.id} saved as example ★`);
      loadStats();
    });

    diceRows.appendChild(tr);
  });

  diceRows.addEventListener("input", recalcSum);

  const warnings = allDice.flatMap((d) => d.warnings ?? []);
  if (warnings.length) {
    warningsBlock.textContent = warnings.join(" · ");
    warningsBlock.classList.remove("hidden");
  } else {
    warningsBlock.classList.add("hidden");
  }

  resultBlock.classList.remove("hidden");
}

function recalcSum() {
  const inputs = diceRows.querySelectorAll("tr:not(.not-existing) .face-input");
  const total  = Array.from(inputs).reduce((s, el) => s + (parseInt(el.value) || 0), 0);
  sumValue.textContent = total || "—";
}

function escAttr(str) {
  return String(str).replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

// ── Feedback ───────────────────────────────────────────────────────────────
btnConfirm.addEventListener("click", async () => {
  await fetch("/api/confirm", { method: "POST" });
  showToast("Marked as correct ✓");
  loadStats();
});

btnSaveExample.addEventListener("click", async () => {
  const res  = await fetch("/api/save-example", { method: "POST" });
  const data = await res.json();
  showToast(data.ok ? "Saved as example ★" : "Nothing to save");
  loadStats();
});

btnCorrect.addEventListener("click", async () => {
  const faceInputs   = diceRows.querySelectorAll("tr:not(.not-existing) .face-input");
  const symbolInputs = diceRows.querySelectorAll("tr:not(.not-existing) .symbol-input");
  const counts       = Array.from(faceInputs).map((el) => parseInt(el.value)).filter((n) => !isNaN(n));

  if (counts.length === 0 && symbolInputs.length === 0) {
    showToast("No dice values to submit", true);
    return;
  }

  const sum     = counts.reduce((a, b) => a + b, 0);
  const symbols = Array.from(symbolInputs).map((el) => {
    const row = el.closest("tr");
    return `die#${row.dataset.id}=${el.value}`;
  });
  const noteParts = [fixNote.value.trim(), symbols.length ? `symbols: ${symbols.join(", ")}` : ""].filter(Boolean);

  await fetch("/api/correct", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ sum, counts, angleNote: noteParts.join(" | ") }),
  });
  showToast("Correction saved — next prompt updated");
  loadStats();
});

btnOverride.addEventListener("click", async () => {
  const sum = parseInt(overrideSum.value);
  if (isNaN(sum)) { showToast("Enter the real sum", true); return; }
  const note = fixNote.value.trim() || "completely wrong — full override";
  await fetch("/api/correct", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ sum, counts: [], angleNote: note }),
  });
  overrideSum.value = "";
  showToast("Override saved — next prompt updated");
  loadStats();
});

btnFp.addEventListener("click", async () => {
  const dieId     = parseInt(document.getElementById("fp-die").value);
  const faceValue = parseInt(document.getElementById("fp-face").value);
  const reason    = document.getElementById("fp-reason").value;

  if (isNaN(dieId) || isNaN(faceValue)) {
    showToast("Fill in die # and face value", true);
    return;
  }

  await fetch("/api/false-positive", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ dieId, faceValue, reason }),
  });
  showToast("False positive logged");
  loadStats();
});

// ── Stats ──────────────────────────────────────────────────────────────────
async function loadStats() {
  const res  = await fetch("/api/stats");
  const data = await res.json();

  const acc = data.accuracy ?? "n/a";
  statsBadge.textContent = `${data.totalAnalyzed} analyzed · ${acc} accuracy · ${data.examplesSaved} examples`;

  statsTable.innerHTML = Object.entries(data)
    .map(([k, v]) => `<tr><td>${camelToLabel(k)}</td><td>${v}</td></tr>`)
    .join("");
}

statsBadge.addEventListener("click", () => statsModal.classList.remove("hidden"));
document.getElementById("close-stats").addEventListener("click", () => statsModal.classList.add("hidden"));
statsModal.addEventListener("click", (e) => { if (e.target === statsModal) statsModal.classList.add("hidden"); });

// ── Toast ──────────────────────────────────────────────────────────────────
let toastTimer;
function showToast(msg, isError = false) {
  toast.textContent = msg;
  toast.classList.remove("hidden", "error");
  if (isError) toast.classList.add("error");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 3000);
}

function camelToLabel(str) {
  return str.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
}
