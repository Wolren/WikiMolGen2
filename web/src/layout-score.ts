/**
 * Score a 2D layout, so the better of two can be kept per molecule.
 *
 * RDKit can lay a molecule out itself or keep deposited coordinates, and neither
 * wins everywhere: PubChem's layout is curated but occasionally crowded, CoordGen
 * is better on rings but knots some cages. The score counts the defects a reader
 * sees: bonds crossing other bonds, atoms drawn on top of each other, and bonds of
 * uneven length.
 */

/** A parsed V2000 record: atom positions and bond endpoints, all 0-based. */
export interface MolGeometry {
  points: [number, number][];
  bonds: [number, number][];
}

export interface LayoutScore {
  /** Pairs of bonds that cross, sharing no atom. */
  crossings: number;
  /** Pairs of atoms drawn closer than half a bond, not bonded to each other. */
  clashes: number;
  /** Bond length standard deviation over its mean. */
  bondSpread: number;
  /** One number to compare layouts with; lower is better. */
  total: number;
}

/** Weights: a crossing or a clash is a defect a reader notices, uneven bonds less so. */
const CROSSING_WEIGHT = 4;
const CLASH_WEIGHT = 4;
const SPREAD_WEIGHT = 10;
/** Two atoms closer than this fraction of the median bond length are a clash. */
const CLASH_FRACTION = 0.5;

/** Read the atom and bond block of a V2000 mol block. */
export function readGeometry(block: string): MolGeometry | null {
  const lines = block.split(/\r?\n/);
  // Line 4 is the counts line: atom count in columns 1-3, bond count in 4-6.
  const counts = lines[3] ?? "";
  const atoms = Number.parseInt(counts.slice(0, 3), 10);
  const bonds = Number.parseInt(counts.slice(3, 6), 10);
  if (!Number.isFinite(atoms) || !Number.isFinite(bonds) || atoms <= 0) return null;

  const points: [number, number][] = [];
  for (let index = 0; index < atoms; index += 1) {
    const line = lines[4 + index] ?? "";
    const x = Number.parseFloat(line.slice(0, 10));
    const y = Number.parseFloat(line.slice(10, 20));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push([x, y]);
  }
  const pairs: [number, number][] = [];
  for (let index = 0; index < bonds; index += 1) {
    const line = lines[4 + atoms + index] ?? "";
    const start = Number.parseInt(line.slice(0, 3), 10) - 1;
    const end = Number.parseInt(line.slice(3, 6), 10) - 1;
    if (start < 0 || end < 0 || start >= atoms || end >= atoms) return null;
    pairs.push([start, end]);
  }
  return { points, bonds: pairs };
}

/** True when the segments ab and cd cross, endpoints excluded. */
export function segmentsCross(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  d: [number, number],
): boolean {
  const orientation = (
    p: [number, number],
    q: [number, number],
    r: [number, number],
  ): number => {
    const value = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    // A tolerance in bond units: coordinates are around 1 per bond.
    return Math.abs(value) < 1e-9 ? 0 : Math.sign(value);
  };
  const first = orientation(a, b, c);
  const second = orientation(a, b, d);
  const third = orientation(c, d, a);
  const fourth = orientation(c, d, b);
  return first * second < 0 && third * fourth < 0;
}

export function scoreLayout(block: string): LayoutScore {
  const geometry = readGeometry(block);
  const empty: LayoutScore = { crossings: 0, clashes: 0, bondSpread: 0, total: 0 };
  if (geometry === null) return empty;
  const { points, bonds } = geometry;

  const lengths = bonds.map(([start, end]) =>
    Math.hypot(points[start][0] - points[end][0], points[start][1] - points[end][1]),
  );
  const sorted = [...lengths].sort((left, right) => left - right);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 1;
  const mean = lengths.reduce((sum, value) => sum + value, 0) / Math.max(1, lengths.length);
  const variance =
    lengths.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, lengths.length);
  const bondSpread = mean > 0 ? Math.sqrt(variance) / mean : 0;

  let crossings = 0;
  for (let first = 0; first < bonds.length; first += 1) {
    for (let second = first + 1; second < bonds.length; second += 1) {
      const [a, b] = bonds[first];
      const [c, d] = bonds[second];
      if (a === c || a === d || b === c || b === d) continue;
      if (segmentsCross(points[a], points[b], points[c], points[d])) crossings += 1;
    }
  }

  let clashes = 0;
  const limit = median * CLASH_FRACTION;
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) {
      const bonded = bonds.some(
        ([a, b]) =>
          (a === first && b === second) || (a === second && b === first),
      );
      if (bonded) continue;
      const distance = Math.hypot(
        points[first][0] - points[second][0],
        points[first][1] - points[second][1],
      );
      if (distance < limit) clashes += 1;
    }
  }

  return {
    crossings,
    clashes,
    bondSpread,
    total: crossings * CROSSING_WEIGHT + clashes * CLASH_WEIGHT + bondSpread * SPREAD_WEIGHT,
  };
}

/** The better laid out of two records of the same molecule; the first wins a tie. */
export function chooseLayout(deposited: string, relaid: string): string {
  return scoreLayout(relaid).total < scoreLayout(deposited).total ? relaid : deposited;
}
