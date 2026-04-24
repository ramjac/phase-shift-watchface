import Poco from "commodetto/Poco";
import Timer from "timer";
import Battery from "embedded:sensor/Battery";

const render = new Poco(screen);

// ---- Colors ----
const WHITE  = render.makeColor(255, 255, 255);
const LGRAY  = render.makeColor(220, 220, 220);  // empty ring portion
const GREEN  = render.makeColor(0, 200, 0);
const BLUE   = render.makeColor(0, 102, 255);
const RED    = render.makeColor(220, 0, 0);

// ---- Fonts ----
const hourFont = new render.Font("Bitham-Bold", 42);
const minFont  = new render.Font("Bitham-Bold", 42);

// ---- Screen geometry ----
const CX         = (render.width  / 2) | 0;
const CY         = (render.height / 2) | 0;
const MIN_DIM    = Math.min(render.width, render.height);
const IS_ROUND   = render.width === render.height;
const HOUR_RAD   = ((MIN_DIM * 0.66) / 2) | 0;
const MIN_RAD    = ((MIN_DIM * 0.34) / 2) | 0;
const HOUR_ORBIT = (MIN_DIM / 2) - HOUR_RAD;
const MIN_ORBIT  = (MIN_DIM / 2) - MIN_RAD;
const LABEL_OFF  = Math.max(10, (MIN_DIM * 0.06) | 0);

// ---- Battery ring geometry ----
// Ring hugs the outer edge of the screen.
// outerRadius = half the min dimension minus a small margin
// thickness controls how wide the ring band is
const RING_MARGIN    = 3;
const RING_THICKNESS = 8;
const RING_OUTER     = (MIN_DIM / 2) - RING_MARGIN;
const RING_INNER     = RING_OUTER - RING_THICKNESS;

// drawCircle angles: 0° = 3 o'clock, clockwise.
// We want 12 o'clock start = 270°
const RING_START_DEG = 270;

// ---- Animation state ----
const ANIM_DURATION_MS = 600;
const ANIM_INTERVAL_MS = 16;

let hourFrom = 0, hourTo = 0;
let minFrom  = 0, minTo  = 0;
let animTimer  = null;
let animStart  = 0;
let appVisible = true;
let currentHour12 = 12;
let batteryPercent = 100;

// ---- Easing ----
function easeOut(t) {
  const u = 1 - t;
  return 1 - u * u * u;
}

function lerpFraction(from, to, t) {
  let delta = to - from;
  if (delta < 0) delta += 1;
  return from + delta * t;
}

// ---- Battery ring ----
// Uses drawCircle with start/end angles — no trig, no fan-fill, no spikes.
// Draws concentric arcs from innerRadius to outerRadius to fill ring thickness.
function drawBatteryRing(percent) {
  const p       = Math.max(0, Math.min(100, percent));
  const endFull = RING_START_DEG + 360;           // full ring end
  const endGreen = RING_START_DEG + (p / 100) * 360; // charged arc end

  for (let r = RING_INNER; r <= RING_OUTER; r++) {
    // Empty portion (light gray) — full ring first
    render.drawCircle(LGRAY, CX, CY, r, RING_START_DEG, endFull);
    // Charged portion (green) on top — only if battery > 0
    if (p > 0) {
      render.drawCircle(GREEN, CX, CY, r, RING_START_DEG, endGreen);
    }
  }
}

// ---- Filled circle (shapes) — fan-fill, trig per frame ----
function fillCircle(color, cx, cy, radius) {
  const steps  = Math.ceil(Math.PI * radius);
  const TWO_PI = 2 * Math.PI;
  let px = (cx + radius) | 0;
  let py = cy;
  for (let i = 1; i <= steps; i++) {
    const a  = (i / steps) * TWO_PI;
    const nx = (cx + radius * Math.cos(a)) | 0;
    const ny = (cy + radius * Math.sin(a)) | 0;
    render.drawLine(cx, cy, px, py, color, 3);
    render.drawLine(cx, cy, nx, ny, color, 3);
    px = nx; py = ny;
  }
}

// ---- Position helpers ----
function getCirclePos(fraction, orbit) {
  const a = fraction * 2 * Math.PI - Math.PI / 2;
  return {
    x: (CX + orbit * Math.cos(a)) | 0,
    y: (CY + orbit * Math.sin(a)) | 0
  };
}

function getPerimPos(fraction, inset) {
  const w      = render.width,  h = render.height;
  const right  = w - inset,     bottom = h - inset;
  const horiz  = right - inset, vert   = bottom - inset;
  const perim  = 2 * (horiz + vert);
  let d = (fraction % 1) * perim;
  if (d < 0) d += perim;

  if (d <= horiz) return { x: (inset + d) | 0,   y: inset };       d -= horiz;
  if (d <= vert)  return { x: right,               y: (inset + d) | 0 }; d -= vert;
  if (d <= horiz) return { x: (right - d) | 0,     y: bottom };     d -= horiz;
                  return { x: inset,                y: (bottom - d) | 0 };
}

// ---- Core draw frame ----
function drawFrame(hourFrac, minFrac) {
  const hc = IS_ROUND
    ? getCirclePos(hourFrac, HOUR_ORBIT)
    : getPerimPos(hourFrac, HOUR_RAD);

  const mc = IS_ROUND
    ? getCirclePos(minFrac, MIN_ORBIT)
    : getPerimPos(minFrac, MIN_RAD);

  render.begin(0, 0, render.width, render.height);

  // 1. White background
  render.fillRectangle(WHITE, 0, 0, render.width, render.height);

  // 2. Battery ring (behind shapes)
  drawBatteryRing(batteryPercent);

  // 3. Hour shape
  if (IS_ROUND) {
    fillCircle(BLUE, hc.x, hc.y, HOUR_RAD);
  } else {
    render.fillRectangle(BLUE,
      hc.x - HOUR_RAD, hc.y - HOUR_RAD,
      HOUR_RAD * 2, HOUR_RAD * 2);
  }

  // 4. Minute shape
  if (IS_ROUND) {
    fillCircle(RED, mc.x, mc.y, MIN_RAD);
  } else {
    render.fillRectangle(RED,
      mc.x - MIN_RAD, mc.y - MIN_RAD,
      MIN_RAD * 2, MIN_RAD * 2);
  }

  // 5. Minute label centered in minute shape
  const minutes = (Math.round(minFrac * 60) % 60);
  const minStr  = `${minutes}m`;
  const minW    = render.getTextWidth(minStr, minFont);
  render.drawText(minStr, minFont, WHITE,
    (mc.x - (minW  >> 1)) | 0,
    (mc.y - (minFont.height >> 1)) | 0);

  // 6. Hour label near center, offset toward hour shape
  const vx    = hc.x - CX;
  const vy    = hc.y - CY;
  const len   = Math.sqrt(vx * vx + vy * vy) || 1;
  const hourStr = `${currentHour12}h`;
  const hourW   = render.getTextWidth(hourStr, hourFont);
  render.drawText(hourStr, hourFont, WHITE,
    (CX + (vx / len) * LABEL_OFF - (hourW >> 1)) | 0,
    (CY + (vy / len) * LABEL_OFF - (hourFont.height >> 1)) | 0);

  render.end();
}

// ---- Animation ----
function animTick() {
  const elapsed = Date.now() - animStart;
  const t       = elapsed >= ANIM_DURATION_MS ? 1 : elapsed / ANIM_DURATION_MS;
  const ease    = easeOut(t);
  drawFrame(
    lerpFraction(hourFrom, hourTo, ease),
    lerpFraction(minFrom,  minTo,  ease)
  );
  if (t >= 1) {
    Timer.clear(animTimer);
    animTimer = null;
    hourFrom  = hourTo;
    minFrom   = minTo;
  }
}

function stopAnimation() {
  if (animTimer !== null) {
    Timer.clear(animTimer);
    animTimer = null;
  }
}

function startAnimation(newHourFrac, newMinFrac) {
  stopAnimation();
  hourTo    = newHourFrac;
  minTo     = newMinFrac;
  animStart = Date.now();
  animTimer = Timer.repeat(animTick, ANIM_INTERVAL_MS);
}

// ---- Lifecycle ----
watch.addEventListener("hide", () => {
  appVisible = false;
  stopAnimation();
});

watch.addEventListener("show", () => {
  appVisible = true;
  const now     = new Date();
  const hours24 = now.getHours();
  const minutes = now.getMinutes();
  currentHour12 = (hours24 % 12) || 12;
  hourFrom = hourTo = ((hours24 % 12) + minutes / 60) / 12;
  minFrom  = minTo  = minutes / 60;
  drawFrame(hourTo, minTo);
});

// ---- Minute tick ----
watch.addEventListener("minutechange", e => {
  if (!appVisible) return;
  const date    = e.date ?? new Date();
  const hours24 = date.getHours();
  const minutes = date.getMinutes();
  currentHour12 = (hours24 % 12) || 12;
  startAnimation(
    ((hours24 % 12) + minutes / 60) / 12,
    minutes / 60
  );
});

// ---- Battery sensor ----
const battery = new Battery({
  onSample() {
    batteryPercent = this.sample().percent;
    if (!appVisible) return;
    const t = animTimer
      ? Math.min((Date.now() - animStart) / ANIM_DURATION_MS, 1) : 1;
    drawFrame(
      lerpFraction(hourFrom, hourTo, easeOut(t)),
      lerpFraction(minFrom,  minTo,  easeOut(t))
    );
  }
});
batteryPercent = battery.sample()?.percent ?? 100;

// ---- Initial draw ----
{
  const now     = new Date();
  const hours24 = now.getHours();
  const minutes = now.getMinutes();
  currentHour12 = (hours24 % 12) || 12;
  hourFrom = hourTo = ((hours24 % 12) + minutes / 60) / 12;
  minFrom  = minTo  = minutes / 60;
  drawFrame(hourTo, minTo);
}
