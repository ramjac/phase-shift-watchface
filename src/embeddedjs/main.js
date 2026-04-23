import Poco from "commodetto/Poco";
import Timer from "timer";
import Battery from "embedded:sensor/Battery";

const render = new Poco(screen);

// ---- Colors ----
const WHITE = render.makeColor(255, 255, 255);
const GREEN = render.makeColor(0, 200, 0);
const BLUE  = render.makeColor(0, 102, 255);
const RED   = render.makeColor(220, 0, 0);
const BLACK = render.makeColor(0, 0, 0);

// ---- Fonts ----
// Bitham-Black 30 for hour: larger, bold, full character set
// Gothic-Bold 28 for minute: largest Gothic-Bold, readable at smaller shape size
// Poco font API: new render.Font(familyName, size)
const hourFont = new render.Font("Bitham-Bold", 42);
const minFont  = new render.Font("Bitham-Bold", 42);

// ---- Battery ----
let batteryPercent = 100;

// ---- Animation state ----
const ANIM_DURATION_MS = 600;
const ANIM_INTERVAL_MS = 16;

let hourFrom  = 0, hourTo  = 0;
let minFrom   = 0, minTo   = 0;
let animTimer = null;
let animStart = 0;

// ---- Geometry helpers ----

function isRound() {
  return screen.width === screen.height;
}

function polar(cx, cy, r, a) {
  return { x: (cx + r * Math.cos(a)) | 0, y: (cy + r * Math.sin(a)) | 0 };
}

function easeOut(t) {
  return 1 - Math.pow(1 - t, 3);
}

function lerpFraction(from, to, t) {
  let delta = to - from;
  if (delta < 0) delta += 1;  // always go clockwise
  return from + delta * t;
}

// ---- Filled circle via fan-lines from center ----
// Filled circle via paired adjacent spokes — same technique as battery pie.
// Drawing adjacent pairs ensures no gaps between spokes at the outer edge.
function fillCircle(color, cx, cy, radius) {
  // Need enough steps so circumference / steps <= 1px
  // i.e. steps >= 2π × radius
  const steps = Math.ceil(2 * Math.PI * radius) + 1;
  const step  = (2 * Math.PI) / steps;

  let prevPt = polar(cx, cy, radius, 0);
  for (let i = 1; i <= steps; i++) {
    const currPt = polar(cx, cy, radius, i * step);
    render.drawLine(cx, cy, prevPt.x, prevPt.y, color, 3);
    render.drawLine(cx, cy, currPt.x, currPt.y, color, 3);
    prevPt = currPt; 
 }
}

// ---- Battery pie: smooth sector, radius past screen corners ----
function drawBatteryPie(percent) {
  const p  = Math.max(0, Math.min(100, percent)) / 100;
  const cx = (render.width / 2) | 0;
  const cy = (render.height / 2) | 0;
  const r  = Math.ceil(
    Math.sqrt(render.width * render.width + render.height * render.height) / 2
  ) + 1;

  render.fillRectangle(WHITE, 0, 0, render.width, render.height);

  if (p <= 0) return;

  const start = -Math.PI / 2;
  const end   = start + p * 2 * Math.PI;
  const steps = 180;
  const step  = (end - start) / steps;

  let prevPt = polar(cx, cy, r, start);
  for (let i = 1; i <= steps; i++) {
    const currPt = polar(cx, cy, r, start + i * step);
    render.drawLine(cx, cy, prevPt.x, prevPt.y, GREEN, 2);
    render.drawLine(cx, cy, currPt.x, currPt.y, GREEN, 2);
    prevPt = currPt;
  }
  render.drawLine(cx, cy, prevPt.x, prevPt.y, GREEN, 2);
}

// ---- Shape orbit positions ----

function posOnCircle(fraction, radius) {
  const cx = (render.width / 2) | 0;
  const cy = (render.height / 2) | 0;
  const a  = (fraction * 2 * Math.PI) - (Math.PI / 2);
  return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) };
}

function posOnPerimeter(fraction, inset) {
  const w = render.width, h = render.height;
  const left = inset, top = inset;
  const right = w - inset, bottom = h - inset;
  const horiz = right - left, vert = bottom - top;
  const perim = 2 * (horiz + vert);
  let d = (fraction % 1) * perim;

  if (d <= horiz) return { x: left + d,  y: top };      d -= horiz;
  if (d <= vert)  return { x: right,      y: top + d };  d -= vert;
  if (d <= horiz) return { x: right - d,  y: bottom };   d -= horiz;
  return                  { x: left,       y: bottom - d };
}

// ---- Core draw ----

function drawFrame(hourFrac, minFrac) {
  const minDim  = Math.min(render.width, render.height);
  const hourRad = ((minDim * 0.66) / 2) | 0;
  const minRad  = ((minDim * 0.33) / 2) | 0;
  const round   = isRound();
  const cx      = (render.width / 2) | 0;
  const cy      = (render.height / 2) | 0;

  let hourCenter, minCenter;
  if (round) {
    hourCenter = posOnCircle(hourFrac, (minDim / 2) - hourRad);
    minCenter  = posOnCircle(minFrac,  (minDim / 2) - minRad);
  } else {
    hourCenter = posOnPerimeter(hourFrac, hourRad);
    minCenter  = posOnPerimeter(minFrac,  minRad);
  }

  render.begin(0, 0, render.width, render.height);

  // 1. Battery pie background
  drawBatteryPie(batteryPercent);

  // 2. Hour shape — fan-fill circle or solid rect
  if (round) {
    fillCircle(BLUE, hourCenter.x | 0, hourCenter.y | 0, hourRad);
  } else {
    render.fillRectangle(BLUE,
      (hourCenter.x - hourRad) | 0, (hourCenter.y - hourRad) | 0,
      hourRad * 2, hourRad * 2);
  }

  // 3. Minute shape
  if (round) {
    fillCircle(RED, minCenter.x | 0, minCenter.y | 0, minRad);
  } else {
    render.fillRectangle(RED,
      (minCenter.x - minRad) | 0, (minCenter.y - minRad) | 0,
      minRad * 2, minRad * 2);
  }

  // 4. Minute label centered in minute shape
  const minutes = Math.round(minFrac * 60) % 60;
  const minStr  = `${minutes}m`;
  const minW    = render.getTextWidth(minStr, minFont);
  render.drawText(minStr, minFont, WHITE,
    (minCenter.x - minW / 2) | 0,
    (minCenter.y - minFont.height / 2) | 0);

  // 5. Hour label — near watch center, offset slightly toward hour shape
  const now     = new Date();
  const hour12  = (now.getHours() % 12) || 12;
  const hourStr = `${hour12}h`;
  const vx      = hourCenter.x - cx;
  const vy      = hourCenter.y - cy;
  const len     = Math.sqrt(vx * vx + vy * vy) || 1;
  const off     = Math.max(10, (minDim * 0.06) | 0);
  const hourW   = render.getTextWidth(hourStr, hourFont);
  render.drawText(hourStr, hourFont, WHITE,
    (cx + (vx / len) * off - hourW / 2) | 0,
    (cy + (vy / len) * off - hourFont.height / 2) | 0);

  render.end();
}

// ---- Animation ----

function animTick() {
  const elapsed = Date.now() - animStart;
  const t       = Math.min(elapsed / ANIM_DURATION_MS, 1);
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

function startAnimation(newHourFrac, newMinFrac) {
  if (animTimer !== null) {
    Timer.clear(animTimer);
    animTimer = null;
  }
  hourTo    = newHourFrac;
  minTo     = newMinFrac;
  animStart = Date.now();
  animTimer = Timer.repeat(animTick, ANIM_INTERVAL_MS);
}

// ---- Time event ----

function onMinuteChange(date) {
  const hours24     = date.getHours();
  const minutes     = date.getMinutes();
  const newHourFrac = ((hours24 % 12) + minutes / 60) / 12;
  const newMinFrac  = minutes / 60;
  startAnimation(newHourFrac, newMinFrac);
}

// ---- Battery sensor ----
const battery = new Battery({
  onSample() {
    batteryPercent = this.sample().percent;
    const elapsed  = animTimer
      ? Math.min((Date.now() - animStart) / ANIM_DURATION_MS, 1) : 1;
    const ease     = easeOut(elapsed);
    drawFrame(
      lerpFraction(hourFrom, hourTo, ease),
      lerpFraction(minFrom, minTo, ease)
    );
  }
});
batteryPercent = battery.sample()?.percent ?? 100;

// ---- Minute tick ----
watch.addEventListener("minutechange", e => {
  onMinuteChange(e.date ?? new Date());
});

// ---- Initial draw ----
const now         = new Date();
const h           = now.getHours();
const m           = now.getMinutes();
hourFrom = hourTo = ((h % 12) + m / 60) / 12;
minFrom  = minTo  = m / 60;
drawFrame(hourTo, minTo);
