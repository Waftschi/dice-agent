import sharp from "sharp";
import { GRID_COLS, GRID_ROWS, cellToLabel } from "./grid.js";

const WORK_SIZE    = 512;
const DEV_THRESH   = 55;   // brightness deviation threshold (high-contrast images)
const EXPAND_CELLS = 1.0;  // cells to add on each side when cropping
                            // (ensures the die face above its shadow is always included)

export async function detectDice(rawBuffer) {
  // ── 1. Resize + grayscale → raw luma pixels ────────────────────────────
  const { data, info } = await sharp(rawBuffer)
    .resize(WORK_SIZE, WORK_SIZE, { fit: "inside", withoutEnlargement: false })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const W = info.width;
  const H = info.height;
  const cellW = W / GRID_COLS;
  const cellH = H / GRID_ROWS;

  // ── 2. Per-cell mean brightness AND pixel variance ─────────────────────
  const means     = [];
  const variances = [];

  for (let row = 0; row < GRID_ROWS; row++) {
    const mRow = [], vRow = [];
    for (let col = 0; col < GRID_COLS; col++) {
      const x0 = Math.round(col * cellW), y0 = Math.round(row * cellH);
      const x1 = Math.round((col + 1) * cellW), y1 = Math.round((row + 1) * cellH);
      let sum = 0, sumSq = 0, count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const v = data[y * W + x];
          sum += v; sumSq += v * v; count++;
        }
      }
      const mean = sum / count;
      mRow.push(mean);
      vRow.push(sumSq / count - mean * mean);
    }
    means.push(mRow);
    variances.push(vRow);
  }

  // ── 3. Background brightness from border cells ─────────────────────────
  const borderMeans = [], borderVars = [];
  for (let c = 0; c < GRID_COLS; c++) {
    borderMeans.push(means[0][c], means[GRID_ROWS - 1][c]);
    borderVars.push(variances[0][c], variances[GRID_ROWS - 1][c]);
  }
  for (let r = 1; r < GRID_ROWS - 1; r++) {
    borderMeans.push(means[r][0], means[r][GRID_COLS - 1]);
    borderVars.push(variances[r][0], variances[r][GRID_COLS - 1]);
  }
  borderMeans.sort((a, b) => a - b);
  borderVars.sort((a, b) => a - b);
  const bgBrightness = borderMeans[Math.floor(borderMeans.length / 2)];
  const bgVar75      = borderVars[Math.floor(borderVars.length * 0.75)]; // 75th pct border variance

  // ── 4. Choose detection mode ───────────────────────────────────────────
  // Priority order:
  //   1. Pip-variance mode  — white pips on dark face → extremely high cell
  //      variance. Shadows between dice have near-zero variance, so this mode
  //      naturally separates touching dice that brightness-mode would merge.
  //   2. Brightness-deviation mode — dice much lighter/darker than table.
  //   3. General-variance fallback — low-contrast scenes (Warhammer symbols).
  const maxDev = Math.max(...means.flat().map(v => Math.abs(v - bgBrightness)));

  // Pip threshold: well above felt texture variance (bgVar75) but below pip contrast.
  const varPipThresh = Math.max(800, bgVar75 * 7);
  let pipSeedCount = 0;
  for (let r = 0; r < GRID_ROWS; r++)
    for (let c = 0; c < GRID_COLS; c++)
      if (variances[r][c] >= varPipThresh) pipSeedCount++;

  let isSeed;
  if (pipSeedCount >= 2) {
    // Pip mode: only cells containing pip/symbol patterns are seeds.
    // Shadows (uniform dark) and bare die-body cells won't qualify, which
    // prevents shadow-bridging between adjacent dice.
    isSeed = (r, c) => variances[r][c] >= varPipThresh;
  } else if (maxDev >= DEV_THRESH) {
    // High-contrast brightness mode
    isSeed = (r, c) => Math.abs(means[r][c] - bgBrightness) >= DEV_THRESH;
  } else {
    // Low-contrast general-variance fallback
    const varThresh = Math.max(600, bgVar75 * 5);
    isSeed = (r, c) => variances[r][c] >= varThresh;
  }

  // ── 5. BFS flood-fill on seed cells ────────────────────────────────────
  const visited = Array.from({ length: GRID_ROWS }, () => new Array(GRID_COLS).fill(false));
  const groups  = [];

  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      if (isSeed(r, c) && !visited[r][c]) {
        const group = [];
        const queue = [[r, c]];
        visited[r][c] = true;
        while (queue.length) {
          const [cr, cc] = queue.shift();
          group.push([cr, cc]);
          for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
            const nr = cr + dr, nc = cc + dc;
            if (nr >= 0 && nr < GRID_ROWS && nc >= 0 && nc < GRID_COLS
                && isSeed(nr, nc) && !visited[nr][nc]) {
              visited[nr][nc] = true;
              queue.push([nr, nc]);
            }
          }
        }
        groups.push(group);
      }
    }
  }

  // ── 6. Map groups → bounding boxes + crops ────────────────────────────
  const origMeta = await sharp(rawBuffer).metadata();
  const origW = origMeta.width;
  const origH = origMeta.height;
  const scaleX = origW / W;
  const scaleY = origH / H;

  const expW = Math.round(EXPAND_CELLS * cellW * scaleX);
  const expH = Math.round(EXPAND_CELLS * cellH * scaleY);

  // First pass: collect every die's core bbox in original-image coordinates.
  const cores = groups.map((group) => {
    let minR = GRID_ROWS, maxR = -1, minC = GRID_COLS, maxC = -1;
    for (const [r, c] of group) {
      if (r < minR) minR = r; if (r > maxR) maxR = r;
      if (c < minC) minC = c; if (c > maxC) maxC = c;
    }
    return {
      minR, maxR, minC, maxC,
      x0: Math.round(Math.round(minC * cellW) * scaleX),
      y0: Math.round(Math.round(minR * cellH) * scaleY),
      x1: Math.round(Math.round((maxC + 1) * cellW) * scaleX),
      y1: Math.round(Math.round((maxR + 1) * cellH) * scaleY),
    };
  });

  // Second pass: expand each crop, clipping expansions at the midpoint toward
  // any neighboring die's core bbox so crops never overlap each other.
  const dice = [];
  for (let i = 0; i < groups.length; i++) {
    const cb = cores[i];
    const gridPos = cellToLabel(cb.minC, cb.minR);

    let bx0 = cb.x0 - expW;
    let by0 = cb.y0 - expH;
    let bx1 = cb.x1 + expW;
    let by1 = cb.y1 + expH;

    for (let j = 0; j < groups.length; j++) {
      if (i === j) continue;
      const nb = cores[j];
      // Use <= / >= so that touching-edge cores (adjacent dice) also trigger clipping.
      const xCoreOverlap = cb.x0 <= nb.x1 && cb.x1 >= nb.x0;
      const yCoreOverlap = cb.y0 <= nb.y1 && cb.y1 >= nb.y0;

      if (xCoreOverlap) {
        if (nb.y0 >= cb.y1) by1 = Math.min(by1, Math.round((cb.y1 + nb.y0) / 2));
        else if (nb.y1 <= cb.y0) by0 = Math.max(by0, Math.round((nb.y1 + cb.y0) / 2));
      }
      if (yCoreOverlap) {
        if (nb.x0 >= cb.x1) bx1 = Math.min(bx1, Math.round((cb.x1 + nb.x0) / 2));
        else if (nb.x1 <= cb.x0) bx0 = Math.max(bx0, Math.round((nb.x1 + cb.x0) / 2));
      }
    }

    const bx = Math.max(0, bx0);
    const by = Math.max(0, by0);
    const bw = Math.min(origW - bx, bx1 - bx);
    const bh = Math.min(origH - by, by1 - by);

    const cropBuf = await sharp(rawBuffer)
      .extract({ left: bx, top: by, width: bw, height: bh })
      .resize(256, 256, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();

    dice.push({
      id:        i + 1,
      gridPos,
      bbox:      { x: bx, y: by, w: bw, h: bh },
      cellGroup: groups[i],
      cropB64:   cropBuf.toString("base64"),
    });
  }

  return dice;
}
