// One Chromium desktop wheel detent is normally about 100 CSS pixels (three lines).
// Work in detents so precision devices don't emit a full Windows notch for every DOM event.
const PIXELS_PER_TICK = 100, LINES_PER_TICK = 3, MAX_TICKS = 12;
const WHEEL = 0x0200, HWHEEL = 0x0400, ROTATION_MASK = 0x01ff;
export function wheelEncoder() {
  const residual = [0, 0]; // vertical and horizontal, local to this active session
  return (mode: number, x: number, y: number): number[] => {
    const perTick = mode === 0 ? PIXELS_PER_TICK : mode === 1 ? LINES_PER_TICK : mode === 2 ? 1 : 0;
    if (!perTick) return [];
    const result: number[] = [];
    for (const [axis, delta] of [-y, x].entries()) {
      if (!Number.isFinite(delta) || !delta) continue;
      const value = residual[axis] + Math.max(-MAX_TICKS, Math.min(MAX_TICKS, delta / perTick));
      const count = Math.trunc(value + Math.sign(value) * 1e-6);
      residual[axis] = Math.abs(value-count) < 1e-6 ? 0 : value-count;
      const flags = (axis ? HWHEEL : WHEEL) | ((Math.sign(count) * 120) & ROTATION_MASK);
      for (let n = 0; n < Math.abs(count); n++) result.push(flags);
    }
    return result;
  };
}

// Both ordinary pointer events and wheel targeting use the actual painted framebuffer bounds.
export function canvasPoint(c: HTMLCanvasElement, clientX: number, clientY: number): number | null {
  const r = c.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0 || !c.width || !c.height) return null;
  const x = Math.max(0, Math.min(c.width-1, Math.floor((clientX-r.left)*c.width/r.width)));
  const y = Math.max(0, Math.min(c.height-1, Math.floor((clientY-r.top)*c.height/r.height)));
  return (x << 16) | y;
}
