/** A point on the screen, in client pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A box on the screen, in client pixels. */
export interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** Room above and below the box's near edge, so a move aimed at its first
 *  or last row with a little wobble still counts. */
const AIM_SLACK = 6;

/**
 * The pointer, moving from `from` to `to`, heads into `box` beside it: the
 * move goes toward the box's near edge, and its line meets that edge between
 * its two corners (ADR 0088 amendment 2026-12-10). A move up or down the
 * menu does not, so it may open what it is over at once; a move on its way
 * into the open flyout, crossing another row, does.
 */
export function headsInto(from: Point, to: Point, box: Box): boolean {
  const onRight = box.left >= from.x;
  if (!onRight && box.right > from.x) return false;
  const dir = onRight ? 1 : -1;
  const edge = onRight ? box.left : box.right;
  // How far the edge is, and how far the move went toward it.
  const reach = (edge - from.x) * dir;
  const step = (to.x - from.x) * dir;
  if (reach <= 0 || step <= 0) return false;
  // Where the move's line meets the edge.
  const y = from.y + ((to.y - from.y) * reach) / step;
  return y >= box.top - AIM_SLACK && y <= box.bottom + AIM_SLACK;
}
