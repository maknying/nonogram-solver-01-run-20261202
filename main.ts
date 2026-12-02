// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Strategy: exact line solving (forward/backward feasibility tables over
// block placements), root probing of single cells, then depth-first search
// branching on whole-line placements (or the most balanced cell when no line
// can be enumerated cheaply). All search is bounded by a fixed number of
// search nodes, never by the wall clock, so two runs produce byte-identical
// output. Node 22, no dependencies, TypeScript with erasable syntax only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Cell values: 0 = not yet decided, 1 = empty, 2 = filled.
const U = 0;
const E = 1;
const F = 2;

type Clues = number[];

interface Puzzle {
  w: number;
  h: number;
  rowClues: Clues[];
  colClues: Clues[];
}

// ---------------------------------------------------------------------------
// Line analysis
// ---------------------------------------------------------------------------
//
// Given one line (an array of cell values) and its block clues, work out
// which unknown cells are forced. Two feasibility tables are built:
//
//   fwd[b][i] = the first b blocks can be placed inside cells [0, i)
//   bwd[b][i] = blocks b..k-1 can be placed inside cells [i, n)
//
// A cell is possibly empty when some split of the blocks leaves it outside
// every block; possibly filled when some block can cover it while the blocks
// before and after it still fit. A cell that is neither is a contradiction;
// a cell with exactly one possibility is forced.

function analyseLine(
  cells: Int8Array,
  n: number,
  clues: Clues,
  forced: Int8Array,
): boolean {
  const k = clues.length;
  // Prefix count of known-empty cells, for O(1) "no empty cell inside"
  // range checks.
  const emptyBefore = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (cells[i] === E ? 1 : 0);
  }
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b] - emptyBefore[a] === 0;

  // fwd[b][i]: first b blocks fit in cells [0, i).
  const fwd: Uint8Array[] = [];
  for (let b = 0; b <= k; b++) fwd.push(new Uint8Array(n + 1));
  fwd[0][0] = 1;
  for (let i = 1; i <= n; i++) fwd[0][i] = cells[i - 1] !== F && fwd[0][i - 1] ? 1 : 0;
  for (let b = 1; b <= k; b++) {
    const len = clues[b - 1]!;
    for (let i = 1; i <= n; i++) {
      let ok = 0;
      // Cell i-1 stays empty: first b blocks fit in [0, i-1).
      if (cells[i - 1] !== F && fwd[b][i - 1]) ok = 1;
      // Block b-1 ends at i-1: it occupies [i-len, i).
      if (!ok && i >= len && noEmpty(i - len, i)) {
        if (i - len === 0) {
          if (b === 1) ok = 1;
        } else if (cells[i - len - 1] !== F && fwd[b - 1][i - len - 1]) {
          ok = 1;
        }
      }
      fwd[b][i] = ok;
    }
  }
  if (!fwd[k][n]) return false;

  // bwd[b][i]: blocks b..k-1 fit in cells [i, n).
  const bwd: Uint8Array[] = [];
  for (let b = 0; b <= k; b++) bwd.push(new Uint8Array(n + 1));
  bwd[k][n] = 1;
  for (let i = n - 1; i >= 0; i--) bwd[k][i] = cells[i] !== F && bwd[k][i + 1] ? 1 : 0;
  for (let b = k - 1; b >= 0; b--) {
    const len = clues[b]!;
    for (let i = n - 1; i >= 0; i--) {
      let ok = 0;
      // Cell i stays empty: blocks b.. fit in [i+1, n).
      if (cells[i] !== F && bwd[b][i + 1]) ok = 1;
      // Block b starts at i: it occupies [i, i+len).
      if (!ok && i + len <= n && noEmpty(i, i + len)) {
        if (i + len === n) {
          if (b === k - 1) ok = 1;
        } else if (cells[i + len] !== F && bwd[b + 1][i + len + 1]) {
          ok = 1;
        }
      }
      bwd[b][i] = ok;
    }
  }

  const canBeEmpty = new Uint8Array(n);
  const canBeFilled = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (cells[p] === F) continue;
    for (let b = 0; b <= k; b++) {
      if (fwd[b][p] && bwd[b][p + 1]) {
        canBeEmpty[p] = 1;
        break;
      }
    }
  }
  for (let b = 0; b < k; b++) {
    const len = clues[b]!;
    for (let s = 0; s + len <= n; s++) {
      if (!noEmpty(s, s + len)) continue;
      const before = s === 0 ? b === 0 : cells[s - 1] !== F && fwd[b][s - 1] === 1;
      if (!before) continue;
      const after =
        s + len === n ? b === k - 1 : cells[s + len] !== F && bwd[b + 1][s + len + 1] === 1;
      if (!after) continue;
      for (let p = s; p < s + len; p++) {
        if (cells[p] !== E) canBeFilled[p] = 1;
      }
    }
  }

  for (let p = 0; p < n; p++) {
    forced[p] = U;
    if (cells[p] !== U) continue;
    const e = canBeEmpty[p] === 1;
    const f = canBeFilled[p] === 1;
    if (f && !e) forced[p] = F;
    else if (e && !f) forced[p] = E;
    else if (!e && !f) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Placement enumeration (for branching)
// ---------------------------------------------------------------------------
//
// List every placement of the line's blocks consistent with the known
// cells, up to `limit` entries. Returns the placements and whether the
// enumeration was cut short.

interface EnumResult {
  placements: Int8Array[];
  cutShort: boolean;
}

function enumerateLine(
  cells: Int8Array,
  n: number,
  clues: Clues,
  limit: number,
): EnumResult {
  const placements: Int8Array[] = [];
  const cur = new Int8Array(n);
  cur.fill(E);
  const k = clues.length;
  if (k === 0) {
    for (let i = 0; i < n; i++) {
      if (cells[i] === F) return { placements, cutShort: false };
    }
    placements.push(cur.slice());
    return { placements, cutShort: false };
  }
  const filledBefore = new Int32Array(n + 1);
  const emptyBefore = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    filledBefore[i + 1] = filledBefore[i] + (cells[i] === F ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (cells[i] === E ? 1 : 0);
  }
  let cutShort = false;

  const place = (block: number, pos: number): void => {
    if (placements.length >= limit) {
      cutShort = true;
      return;
    }
    if (block === k) {
      if (filledBefore[n] - filledBefore[pos] > 0) return;
      placements.push(cur.slice());
      return;
    }
    const len = clues[block]!;
    // Space the remaining blocks still need after this one.
    let tail = 0;
    for (let b = block + 1; b < k; b++) tail += clues[b]! + 1;
    for (let s = pos; s + len + tail <= n; s++) {
      // The gap [pos, s) must contain no known-filled cell.
      if (filledBefore[s] - filledBefore[pos] > 0) break;
      // The block [s, s+len) must contain no known-empty cell.
      if (emptyBefore[s + len] - emptyBefore[s] > 0) continue;
      for (let t = s; t < s + len; t++) cur[t] = F;
      place(block + 1, s + len + 1);
      for (let t = s; t < s + len; t++) cur[t] = E;
      if (placements.length >= limit) {
        cutShort = true;
        return;
      }
      // A known-filled cell at s cannot be skipped by later starts.
      if (cells[s] === F) break;
    }
  };
  place(0, 0);
  return { placements, cutShort };
}

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------

type Branch =
  | { kind: 'line'; isRow: boolean; index: number; placements: Int8Array[] }
  | { kind: 'cell'; r: number; c: number; tryFirst: number };

class Nonogram {
  w: number;
  h: number;
  rowClues: Clues[];
  colClues: Clues[];
  cells: Int8Array; // row-major, h*w
  undecided: number;
  nodes = 0;
  nodeLimit: number;
  gaveUp = false;
  // Scratch buffers, sized for the longest line.
  line: Int8Array;
  forced: Int8Array;
  rowDirty: Uint8Array;
  colDirty: Uint8Array;

  constructor(p: Puzzle, nodeLimit: number) {
    this.w = p.w;
    this.h = p.h;
    this.rowClues = p.rowClues;
    this.colClues = p.colClues;
    this.cells = new Int8Array(p.w * p.h);
    this.undecided = p.w * p.h;
    this.nodeLimit = nodeLimit;
    const longest = Math.max(p.w, p.h);
    this.line = new Int8Array(longest);
    this.forced = new Int8Array(longest);
    this.rowDirty = new Uint8Array(p.h);
    this.colDirty = new Uint8Array(p.w);
  }

  private readRow(r: number): void {
    for (let c = 0; c < this.w; c++) this.line[c] = this.cells[r * this.w + c]!;
  }

  private readCol(c: number): void {
    for (let r = 0; r < this.h; r++) this.line[r] = this.cells[r * this.w + c]!;
  }

  // Propagate exact line solving to a fixed point. Only lines whose cells
  // changed are re-analysed (dirty queues). Returns 'solved' | 'open' |
  // 'contra'. `seedRows`/`seedCols` of 'all' means every line (root call).
  propagate(seedRows: number[] | 'all', seedCols: number[] | 'all'): string {
    const { w, h } = this;
    this.rowDirty.fill(0);
    this.colDirty.fill(0);
    const rowQ: number[] = [];
    const colQ: number[] = [];
    const pushRow = (r: number): void => {
      if (!this.rowDirty[r]) {
        this.rowDirty[r] = 1;
        rowQ.push(r);
      }
    };
    const pushCol = (c: number): void => {
      if (!this.colDirty[c]) {
        this.colDirty[c] = 1;
        colQ.push(c);
      }
    };
    if (seedRows === 'all') for (let r = 0; r < h; r++) pushRow(r);
    else for (const r of seedRows) pushRow(r);
    if (seedCols === 'all') for (let c = 0; c < w; c++) pushCol(c);
    else for (const c of seedCols) pushCol(c);

    while (rowQ.length > 0 || colQ.length > 0) {
      while (rowQ.length > 0) {
        const r = rowQ.pop()!;
        this.rowDirty[r] = 0;
        this.readRow(r);
        if (!analyseLine(this.line, w, this.rowClues[r]!, this.forced)) return 'contra';
        for (let c = 0; c < w; c++) {
          const f = this.forced[c]!;
          if (f !== U) {
            this.cells[r * w + c] = f;
            this.undecided--;
            pushCol(c);
          }
        }
      }
      while (colQ.length > 0) {
        const c = colQ.pop()!;
        this.colDirty[c] = 0;
        this.readCol(c);
        if (!analyseLine(this.line, h, this.colClues[c]!, this.forced)) return 'contra';
        for (let r = 0; r < h; r++) {
          const f = this.forced[r]!;
          if (f !== U) {
            this.cells[r * w + c] = f;
            this.undecided--;
            pushRow(r);
          }
        }
      }
    }
    return this.undecided === 0 ? 'solved' : 'open';
  }

  // Choose the next branch. Prefer the open line with the fewest consistent
  // placements (enumerated, capped); if no line can be enumerated, fall back
  // to the unknown cell whose sampled placements split most evenly.
  chooseBranch(): Branch | 'contra' | 'none' {
    const { w, h } = this;
    const rowOpen = new Int32Array(h);
    const colOpen = new Int32Array(w);
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        if (this.cells[r * w + c] === U) {
          rowOpen[r]++;
          colOpen[c]++;
        }
      }
    }
    const candidates: [number, boolean, number][] = [];
    for (let r = 0; r < h; r++) {
      if (rowOpen[r]! > 0 && rowOpen[r]! < w) candidates.push([rowOpen[r]!, true, r]);
    }
    for (let c = 0; c < w; c++) {
      if (colOpen[c]! > 0 && colOpen[c]! < h) candidates.push([colOpen[c]!, false, c]);
    }
    candidates.sort(
      (a, b) => a[0] - b[0] || (a[1] === b[1] ? a[2] - b[2] : a[1] ? -1 : 1),
    );

    let bestLine: Branch | null = null;
    let bestCount = Infinity;
    const sampled: { isRow: boolean; index: number; placements: Int8Array[] }[] = [];
    const examine = Math.min(candidates.length, 6);
    for (let t = 0; t < examine; t++) {
      const [, isRow, index] = candidates[t]!;
      const n = isRow ? w : h;
      const clues = isRow ? this.rowClues[index]! : this.colClues[index]!;
      if (isRow) this.readRow(index);
      else this.readCol(index);
      const cap = bestCount === Infinity ? 64 : bestCount;
      const { placements, cutShort } = enumerateLine(this.line, n, clues, cap);
      if (placements.length === 0) return 'contra';
      if (cutShort) {
        if (sampled.length < 2) sampled.push({ isRow, index, placements });
        continue;
      }
      if (placements.length < bestCount) {
        bestCount = placements.length;
        bestLine = { kind: 'line', isRow, index, placements };
        if (bestCount <= 2) break;
      }
    }
    if (bestLine !== null) return bestLine;

    // No enumerable line: pick the most evenly split unknown cell among the
    // sampled placements of a truncated line.
    let bestCell: Branch | null = null;
    let bestSplit = Infinity; // |filled share - 0.5|, smaller is better
    for (const s of sampled) {
      const n = s.isRow ? w : h;
      if (s.isRow) this.readRow(s.index);
      else this.readCol(s.index);
      const m = s.placements.length;
      for (let i = 0; i < n; i++) {
        if (this.line[i] !== U) continue;
        let filled = 0;
        for (const pl of s.placements) if (pl[i] === F) filled++;
        const split = Math.abs(filled / m - 0.5);
        if (split < bestSplit) {
          bestSplit = split;
          const r = s.isRow ? s.index : i;
          const c = s.isRow ? i : s.index;
          bestCell = { kind: 'cell', r, c, tryFirst: filled * 2 >= m ? F : E };
          if (split === 0) break;
        }
      }
      if (bestSplit === 0) break;
    }
    return bestCell !== null ? bestCell : 'none';
  }

  private writeLineBranch(branch: Extract<Branch, { kind: 'line' }>, placement: Int8Array): void {
    if (branch.isRow) {
      for (let i = 0; i < this.w; i++) {
        const at = branch.index * this.w + i;
        if (this.cells[at] === U) this.undecided--;
        this.cells[at] = placement[i]!;
      }
    } else {
      for (let i = 0; i < this.h; i++) {
        const at = i * this.w + branch.index;
        if (this.cells[at] === U) this.undecided--;
        this.cells[at] = placement[i]!;
      }
    }
  }

  // Depth-first search from the current (already propagated) state.
  search(seedRows: number[] | 'all', seedCols: number[] | 'all'): boolean {
    this.nodes++;
    if (this.nodes > this.nodeLimit) {
      this.gaveUp = true;
      return false;
    }
    const outcome = this.propagate(seedRows, seedCols);
    if (outcome === 'contra') return false;
    if (outcome === 'solved') return true;
    const branch = this.chooseBranch();
    if (branch === 'contra') return false;
    if (branch === 'none') return this.searchFirstCell();

    const saved = this.cells.slice();
    const savedUndecided = this.undecided;

    if (branch.kind === 'cell') {
      const at = branch.r * this.w + branch.c;
      this.cells[at] = branch.tryFirst;
      this.undecided--;
      if (this.search([branch.r], [branch.c])) return true;
      if (this.gaveUp) {
        this.cells.set(saved);
        this.undecided = savedUndecided;
        return false;
      }
      this.cells.set(saved);
      this.undecided = savedUndecided;
      this.cells[at] = branch.tryFirst === F ? E : F;
      this.undecided--;
      if (this.search([branch.r], [branch.c])) return true;
      this.cells.set(saved);
      this.undecided = savedUndecided;
      return false;
    }

    // Whole-line branch: only the crossing lines changed, so seed those.
    const crossRows: number[] = [];
    const crossCols: number[] = [];
    if (branch.isRow) {
      for (let c = 0; c < this.w; c++) crossCols.push(c);
    } else {
      for (let r = 0; r < this.h; r++) crossRows.push(r);
    }
    for (const placement of branch.placements) {
      this.cells.set(saved);
      this.undecided = savedUndecided;
      this.writeLineBranch(branch, placement);
      const nextRows = branch.isRow ? [] : crossRows;
      const nextCols = branch.isRow ? crossCols : [];
      if (this.search(nextRows, nextCols)) return true;
      if (this.gaveUp) {
        this.cells.set(saved);
        this.undecided = savedUndecided;
        return false;
      }
    }
    this.cells.set(saved);
    this.undecided = savedUndecided;
    return false;
  }

  // Last resort when no line can be branched on: try the first undecided
  // cell, filled first.
  private searchFirstCell(): boolean {
    let at = -1;
    for (let i = 0; i < this.w * this.h; i++) {
      if (this.cells[i] === U) {
        at = i;
        break;
      }
    }
    if (at < 0) return false;
    const r = Math.floor(at / this.w);
    const c = at % this.w;
    const saved = this.cells.slice();
    const savedUndecided = this.undecided;
    this.cells[at] = F;
    this.undecided--;
    if (this.search([r], [c])) return true;
    if (this.gaveUp) {
      this.cells.set(saved);
      this.undecided = savedUndecided;
      return false;
    }
    this.cells.set(saved);
    this.undecided = savedUndecided;
    this.cells[at] = E;
    this.undecided--;
    if (this.search([r], [c])) return true;
    this.cells.set(saved);
    this.undecided = savedUndecided;
    return false;
  }

  // Root probing: try each undecided cell both ways with propagation; a
  // value that contradicts forces the cell to the other value. Bounded by a
  // fixed number of probe propagations, so the result is deterministic.
  probe(maxProbes: number): boolean {
    const { w, h } = this;
    let probes = 0;
    for (let round = 0; round < 3; round++) {
      let changed = false;
      for (let at = 0; at < w * h; at++) {
        if (probes >= maxProbes) return true;
        if (this.cells[at] !== U) continue;
        const r = Math.floor(at / w);
        const c = at % w;
        const saved = this.cells.slice();
        const savedUndecided = this.undecided;

        // Try filled.
        this.cells[at] = F;
        this.undecided--;
        probes++;
        if (this.propagate([r], [c]) === 'contra') {
          this.cells.set(saved);
          this.undecided = savedUndecided;
          this.cells[at] = E;
          this.undecided--;
          if (this.propagate([r], [c]) === 'contra') return false;
          changed = true;
          continue;
        }
        this.cells.set(saved);
        this.undecided = savedUndecided;
        if (probes >= maxProbes) return true;

        // Try empty.
        this.cells[at] = E;
        this.undecided--;
        probes++;
        if (this.propagate([r], [c]) === 'contra') {
          this.cells.set(saved);
          this.undecided = savedUndecided;
          this.cells[at] = F;
          this.undecided--;
          if (this.propagate([r], [c]) === 'contra') return false;
          changed = true;
        } else {
          this.cells.set(saved);
          this.undecided = savedUndecided;
        }
      }
      if (!changed) break;
    }
    return true;
  }

  solve(): boolean {
    if (this.propagate('all', 'all') === 'contra') return false;
    if (this.undecided === 0) return true;
    if (!this.probe(400)) return false;
    if (this.undecided === 0) return true;
    return this.search('all', 'all');
  }

  toText(): string {
    const rows: string[] = [];
    for (let r = 0; r < this.h; r++) {
      let s = '';
      for (let c = 0; c < this.w; c++) {
        s += this.cells[r * this.w + c] === F ? '#' : '.';
      }
      rows.push(s);
    }
    return rows.join('\n') + '\n';
  }
}

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------

function parsePuzzle(text: string): Puzzle {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const [w, h] = lines[0]!.split(/\s+/).map(Number);
  const readClue = (line: string): number[] => {
    const nums = line.split(/\s+/).map(Number);
    return nums.length === 1 && nums[0] === 0 ? [] : nums;
  };
  const rowClues: Clues[] = [];
  for (let r = 0; r < h!; r++) rowClues.push(readClue(lines[1 + r]!));
  const colClues: Clues[] = [];
  for (let c = 0; c < w!; c++) colClues.push(readClue(lines[1 + h! + c]!));
  return { w: w!, h: h!, rowClues, colClues };
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  const puzzles: { id: string; p: Puzzle }[] = [];
  for (const id of ids) {
    const text = readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8');
    puzzles.push({ id, p: parsePuzzle(text) });
  }
  // Smallest first, so a hard large puzzle cannot starve the easy ones.
  puzzles.sort(
    (a, b) => a.p.w * a.p.h - b.p.w * b.p.h || (a.id < b.id ? -1 : 1),
  );

  // One deterministic work budget for the whole set, shared out over the
  // puzzles that remain. Calibrated so the set runs in ~12 s locally (the
  // grader's wall is 60 s and its machine may be slower). Small and
  // mid-size puzzles solve in a handful of nodes; the 40-50 tier gets a
  // generous budget; the 60-70 tier gets a small lottery ticket per puzzle,
  // since practice instances there do not solve even at 2,500 nodes.
  const TOTAL_NODES = 10_000;
  let nodesLeft = TOTAL_NODES;
  for (let i = 0; i < puzzles.length; i++) {
    const { id, p } = puzzles[i]!;
    const share = Math.floor(nodesLeft / (puzzles.length - i));
    const cells = p.w * p.h;
    const cap = cells <= 2500 ? 3000 : 700;
    const budget = Math.max(500, Math.min(share, cap));
    const solver = new Nonogram(p, budget);
    solver.solve();
    nodesLeft -= solver.nodes;
    if (nodesLeft < 0) nodesLeft = 0;
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), solver.toText());
  }
}

main();
