export const GRID_COLS     = 8;
export const GRID_ROWS     = 6;
export const COL_LABELS    = "ABCDEFGH";

export function cellToLabel(col, row) {
  return `${COL_LABELS[col]}${row + 1}`;
}
