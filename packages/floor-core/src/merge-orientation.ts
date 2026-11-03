/**
 * How a united table is drawn. Ported from the Floor Checker's
 * `lib/merge-orientation.ts` at `5958689`.
 *
 * Change from the checker: member positions may be unplaced (ADR 0347 D5).
 * `mergeNodeSize` measures the span over placed members only, so an unplaced
 * member neither stretches the node nor counts towards the two it needs.
 * That is the executor's choice on top of D5, not ruled by it.
 */
import { isPlaced, type MergeOrientation, type PlanPoint } from "./adjacency";

/**
 * Size a spanning (merged / fused) node. When orientation is set, stretch
 * along that axis even if member positions are close in layout coords.
 */
export function mergeNodeSize(
  positions: PlanPoint[],
  orientation?: MergeOrientation | null,
): { minWidth: string; minHeight: string } {
  const placed = positions.filter(isPlaced);
  if (placed.length < 2 && !orientation) {
    return { minWidth: "5.5rem", minHeight: "3.25rem" };
  }
  const xs = placed.map((p) => p.posX);
  const ys = placed.map((p) => p.posY);
  let dx = placed.length ? Math.max(...xs) - Math.min(...xs) : 0;
  let dy = placed.length ? Math.max(...ys) - Math.min(...ys) : 0;

  // Enforce a visible span along the chosen orientation.
  if (orientation === "horizontal") {
    dx = Math.max(dx, 14);
    dy = Math.min(dy, 6);
  } else if (orientation === "vertical") {
    dy = Math.max(dy, 14);
    dx = Math.min(dx, 6);
  } else if (orientation === "diagonal") {
    dx = Math.max(dx, 12);
    dy = Math.max(dy, 12);
  }

  const w = Math.max(88, dx * 4.5 + 56);
  const h = Math.max(52, dy * 4.5 + 40);
  return { minWidth: `${w}px`, minHeight: `${h}px` };
}

/** Heat-tile aspect + column span for a united table. */
export function mergeHeatLayout(
  orientation: MergeOrientation | null | undefined,
): { colSpan: 1 | 2; aspectRatio: string } {
  if (orientation === "vertical") {
    return { colSpan: 1, aspectRatio: "1 / 2" };
  }
  if (orientation === "diagonal") {
    return { colSpan: 2, aspectRatio: "5 / 4" };
  }
  // horizontal (default for merged)
  return { colSpan: 2, aspectRatio: "2 / 1" };
}

/** Non-uniform 3D scale factors for a united table. */
export function mergeThreeScale(
  orientation: MergeOrientation | null | undefined,
): { x: number; y: number; z: number } {
  if (orientation === "vertical") {
    return { x: 1.05, y: 1, z: 1.75 };
  }
  if (orientation === "diagonal") {
    return { x: 1.45, y: 1, z: 1.45 };
  }
  // horizontal / default
  return { x: 1.75, y: 1, z: 1.05 };
}

export function orientationLabel(
  orientation: MergeOrientation | null | undefined,
): string {
  if (orientation === "vertical") return "Vertical";
  if (orientation === "diagonal") return "Diagonal";
  return "Horizontal";
}
