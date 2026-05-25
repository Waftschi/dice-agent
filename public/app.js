// ── DOM refs ───────────────────────────────────────────────────────────────
const imageSelect   = document.getElementById("image-select");
const preview       = document.getElementById("preview");
const imgPlaceholder = document.getElementById("img-placeholder");
const analyzeBtn    = document.getElementById("analyze-btn");
const spinner       = document.getElementById("spinner");
const resultBlock   = document.getElementById("result-block");
const sumValue      = document.getElementById("sum-value");
const diceRows      = document.getElementById("dice-rows");
const warningsBlock = document.getElementById("warnings-block");
const feedback      = document.getElementById("feedback");
const statsBadge    = document.getElementById("stats-badge");
const statsModal    = document.getElementById("stats-modal");
const statsTable    = document.getElementById("stats-table");
const toast         = document.getElementById("toast");

// Feedback buttons
const btnConfirm      = document.getElementById("btn-confirm");
const btnSaveExample  = document.getElementById("btn-save-example");
const btnCorrect      = document.getElementById("btn-correct");
const btnOverride     = document.getElementById("btn-override");
const btnFp           = document.getElementById("btn-fp");
const fixNote         = document.getElementById("fix-note");
const overrideSum     = document.getElementById("override-sum");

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
    analyzeBtn.disabled = true;
    return;
  }
  preview.src = url;
  preview.classList.add("visible");
  imgPlaceholder.style.display = "none";
  analyzeBtn.disabled = false;
  // reset result
  resultBlock.classList.add("hidden");
  feedback.classList.add("hidden");
});

// ── Analyze ────────────────────────────────────────────────────────────────
analyzeBtn.addEventListener("click", async () => {
  const url = imageSelect.value;
  if (!url) return;

  analyzeBtn.disabled = true;
  spinner.classList.remove("hidden");
  resultBlock.classList.add("hidden");
  feedback.classList.add("hidden");

  try {
    const res    = await fetch("/api/analyze", {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({ url }),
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
    analyzeBtn.disabled = false;
  }
});

// ── Render result ──────────────────────────────────────────────────────────
function renderResult(data) {
  // Swap preview to grid-annotated image if available
  if (data.gridImage) {
    preview.src = data.gridImage;
    preview.classList.add("visible");
    imgPlaceholder.style.display = "none";
  }

  if (data.parseError) {
    sumValue.textContent = "?";
    diceRows.innerHTML = `<tr><td colspan="7" style="color:var(--danger)">Parse error: ${data.reason ?? ""}<br><small>${data.raw ?? ""}</small></td></tr>`;
    resultBlock.classList.remove("hidden");
    return;
  }

  sumValue.textContent = data.sum ?? "—";
  diceRows.innerHTML = "";

  (data.dice || []).forEach((d) => {
    const isSymbol = d.diceType === "symbol";
    const face     = isSymbol ? (d.topFaceSymbol ?? "") : (d.topFace ?? "");
    const conf     = d.confidence || "low";
    const sides    = d.visibleSideFaces?.length
      ? `sides: ${d.visibleSideFaces.join(", ")}`
      : "";
    const gridPos  = d.gridPos ?? "";

    const tr = document.createElement("tr");
    tr.dataset.id = d.id;
    tr.dataset.type = d.diceType ?? "pip";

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
      <td>${d.id}</td>
      <td><span class="grid-pos">${escAttr(gridPos)}</span></td>
      <td><select class="type-select">
        <option value="pip"${!isSymbol ? " selected" : ""}>pip</option>
        <option value="symbol"${isSymbol ? " selected" : ""}>symbol</option>
      </select></td>
      ${makeFaceCell(d.diceType ?? "pip", face)}
      <td><span class="badge ${conf}">${conf}</span></td>
      <td><input class="desc-input" type="text" value="${escAttr(d.note ?? sides)}" placeholder="description…" /></td>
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

    diceRows.appendChild(tr);
  });

  // Recalculate sum live as user edits face values
  diceRows.addEventListener("input", recalcSum);

  if (data.warnings?.length) {
    warningsBlock.textContent = data.warnings.join(" · ");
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

// ── Helpers ────────────────────────────────────────────────────────────────
function camelToLabel(str) {
  return str.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
}
