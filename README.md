# Nonogram Solver — make.fun `nonogram-solver-01-run-20261202`

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/maknying/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/maknying/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

Entry for the [make.fun nonogram solver bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202)
($150): one program, `main.ts`, that solves a set of 10 nonograms in a single
run of at most 60 seconds.

## How it solves

1. **Exact line solving.** For every row and column, a forward/backward dynamic
   program over block placements computes which cells are forced in *all*
   placements consistent with the known cells. Lines are re-analysed only when
   one of their cells changes (dirty-line queue), to a fixed point.
2. **Root probing.** Each unknown cell is tried both ways with propagation; a
   value that contradicts forces the cell to the other value. Bounded by a
   fixed number of probes.
3. **Search.** Depth-first search branching on the open line with the fewest
   consistent placements (enumerated, capped), or — when every line has too
   many placements — on the unknown cell whose sampled placements disagree
   most evenly (closest to 50/50 filled), trying the majority value first.
   Every branch re-propagates to a fixed point.

The search is bounded by a **fixed count of search nodes**, never by the wall
clock, so two runs write byte-identical outputs. Puzzles are solved smallest
first; if a puzzle's node budget runs out, its best-so-far grid (unknowns as
`.`) is written in valid format so the entry still passes the gate.

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Requires Node 22+ (uses native TypeScript type stripping; no dependencies,
nothing installed). Input: `$MAKEFUN_INPUT_DIR/<id>/puzzle.txt` per instance;
output: `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` — exactly `height` lines of
`width` `#`/`.` characters each.

## Practice results

Practice set score **500,000** (house baseline line-guess 1.0.0: 200,000):

| instance | size | result |
|----------|------|--------|
| i001 | 22×17 | solved |
| i002 | 23×20 | solved |
| i003 | 30×24 | solved |
| i004 | 26×21 | solved |
| i005 | 44×43 | unsolved (node budget) |
| i006 | 49×40 | solved |
| i007 | 61×66 | unsolved (node budget) |
| i008 | 60×67 | unsolved (node budget) |
| i009 | 65×69 | unsolved (node budget) |
| i010 | 65×68 | unsolved (node budget) |

Whole practice set runs in ~12 s locally, well inside the 60 s wall budget.

## License

MIT — see [LICENSE](LICENSE).
