/** A time-lapse export: the middle sped up to last `targetSec`, with stretches at normal speed at the start and end. */
export interface TimelapseOptions {
  targetSec: number
  headSec: number
  tailSec: number
}

// The same limits as the server's Timelapse class, so what the page promises is what the export does.
const MIN_SPEED = 2
const MAX_SPEED = 1000

/** How much faster the middle plays, the real-time stretches as they will be used, and how long the video runs. */
export function planTimelapse(rangeSec: number, t: TimelapseOptions) {
  const head = Math.min(Math.max(0, t.headSec), rangeSec)
  const tail = Math.min(Math.max(0, t.tailSec), rangeSec - head)
  const middle = rangeSec - head - tail
  const raw = middle / Math.max(1, t.targetSec)
  const speed = raw < MIN_SPEED ? 1 : Math.min(MAX_SPEED, raw)
  return { speed, head, tail, middle, lengthSec: head + middle / speed + tail }
}
