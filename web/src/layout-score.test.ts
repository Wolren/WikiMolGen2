import { describe, expect, it } from "vitest";
import { chooseLayout, readGeometry, scoreLayout, segmentsCross } from "./layout-score.js";

/** A minimal V2000 block: carbon atoms at the given points, single bonds between them. */
function block(points: [number, number][], bonds: [number, number][]): string {
  return [
    "test",
    "  test          2D",
    "",
    `${String(points.length).padStart(3)}${String(bonds.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`,
    ...points.map(
      ([x, y]) =>
        `${x.toFixed(4).padStart(10)}${y.toFixed(4).padStart(10)}    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0`,
    ),
    ...bonds.map(([a, b]) => `${String(a + 1).padStart(3)}${String(b + 1).padStart(3)}  1  0`),
    "M  END",
  ].join("\n");
}

const CHAIN: [number, number][] = [
  [0, 0],
  [1.5, 0],
  [3, 0],
];
const CHAIN_BONDS: [number, number][] = [
  [0, 1],
  [1, 2],
];

describe("readGeometry", () => {
  it("reads atoms and bonds, and refuses nonsense", () => {
    expect(readGeometry(block(CHAIN, CHAIN_BONDS))).toEqual({
      points: CHAIN,
      bonds: CHAIN_BONDS,
    });
    expect(readGeometry("nonsense")).toBeNull();
  });
});

describe("segmentsCross", () => {
  it("crosses only when the segments really intersect", () => {
    expect(segmentsCross([0, 0], [2, 0], [1, -1], [1, 1])).toBe(true);
    expect(segmentsCross([0, 0], [2, 0], [0, 1], [2, 1])).toBe(false);
    // Touching at an endpoint is not a crossing.
    expect(segmentsCross([0, 0], [2, 0], [2, 0], [2, 2])).toBe(false);
  });
});

describe("scoreLayout", () => {
  it("scores a clean chain at zero", () => {
    const score = scoreLayout(block(CHAIN, CHAIN_BONDS));
    expect(score.crossings).toBe(0);
    expect(score.clashes).toBe(0);
    expect(score.total).toBe(0);
  });

  it("counts a crossing", () => {
    const points: [number, number][] = [
      [0, 0],
      [2, 0],
      [1, -1],
      [1, 1],
    ];
    const score = scoreLayout(
      block(points, [
        [0, 1],
        [2, 3],
      ]),
    );
    expect(score.crossings).toBe(1);
    expect(score.total).toBeGreaterThan(0);
  });

  it("counts atoms drawn on top of each other", () => {
    const points: [number, number][] = [
      [0, 0],
      [1.5, 0],
      [0.1, 0],
    ];
    const score = scoreLayout(block(points, [[0, 1]]));
    expect(score.clashes).toBe(1);
  });

  it("penalises uneven bond lengths", () => {
    const even = scoreLayout(
      block(
        [
          [0, 0],
          [1, 0],
          [2, 0],
        ],
        [
          [0, 1],
          [1, 2],
        ],
      ),
    );
    const uneven = scoreLayout(
      block(
        [
          [0, 0],
          [0.5, 0],
          [2, 0],
        ],
        [
          [0, 1],
          [1, 2],
        ],
      ),
    );
    expect(even.bondSpread).toBe(0);
    expect(uneven.bondSpread).toBeGreaterThan(0);
  });
});

describe("chooseLayout", () => {
  it("keeps the better layout and the first on a tie", () => {
    const clean = block(CHAIN, CHAIN_BONDS);
    const crossed = block(
      [
        [0, 0],
        [2, 0],
        [1, -1],
        [1, 1],
      ],
      [
        [0, 1],
        [2, 3],
      ],
    );
    expect(chooseLayout(crossed, clean)).toBe(clean);
    expect(chooseLayout(clean, crossed)).toBe(clean);
    // Same score: the deposited layout stays.
    expect(
      chooseLayout(
        clean,
        block(
          [
            [0, 0],
            [1, 0],
            [2, 0],
          ],
          [
            [0, 1],
            [1, 2],
          ],
        ),
      ),
    ).toBe(clean);
  });
});
