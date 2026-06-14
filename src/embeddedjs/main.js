import Poco from "commodetto/Poco";
import Timer from "timer";
import Battery from "embedded:sensor/Battery";

const render = new Poco(screen);

// ---- Colors ----
const WHITE = render.makeColor(255, 255, 255);
const LGRAY = render.makeColor(200, 200, 200);
const GREEN = render.makeColor(0, 200, 0);
const BLUE  = render.makeColor(0, 102, 255);
const RED   = render.makeColor(220, 0, 0);

// ---- Screen geometry ----
// IS_ROUND must be declared before fonts since fonts depend on it.
const CX         = (render.width  / 2) | 0;
const CY         = (render.height / 2) | 0;
const MIN_DIM    = Math.min(render.width, render.height);
const IS_ROUND   = render.width === render.height;
const HOUR_RAD   = ((MIN_DIM * 0.66) / 2) | 0;
const MIN_RAD    = ((MIN_DIM * 0.33) / 2) | 0;
const HOUR_ORBIT = (MIN_DIM / 2) - HOUR_RAD;
const MIN_ORBIT  = (MIN_DIM / 2) - MIN_RAD;
const LABEL_OFF  = Math.max(10, (MIN_DIM * 0.06) | 0);

// ---- Battery ring geometry ----
const RING_MARGIN    = 3;
const RING_THICKNESS = 8;
const RING_OUTER     = (MIN_DIM / 2) - RING_MARGIN;
const RING_INNER     = RING_OUTER - RING_THICKNESS;
const RING_START_DEG = 270;

// ---- Fonts ----
// IS_ROUND is now guaranteed initialized before this point.
// Bitham-Bold 42 on round (more space).
// Bitham-Black 30 on square (tighter layout).
const FONT_FAMILY = IS_ROUND ? "Bitham-Bold" : "Bitham-Black";
const FONT_SIZE   = IS_ROUND ? 42 : 30;
const hourFont    = new render.Font(FONT_FAMILY, FONT_SIZE);
const minFont     = hourFont;

// ---- Animation state ----
const ANIM_DURATION_MS = 600;
const ANIM_INTERVAL_MS = 16;

let hourFrom      = 0, hourTo   = 0;
let minFrom       = 0, minTo    = 0;
let animTimer     = null;
let animStart     = 0;
let appVisible    = true;
let currentHour12 = 12;
let batteryPercent = 100;

// ---- Easing ----

function easeOut(t) {
  const u = 1 - t;
  return 1 - u * u * u;
}

function lerpFraction(from, to, t) {
  let delta = to - from;
  if (delta < 0) delta += 1;  // always travel clockwise
  return from + delta * t;
}

// ---- Filled circle: fan-fill from center ----
// Used for round-watch hour and minute shapes.
// steps = ceil(π × r) gives ~2px arc gap at rim, covered by thickness 3.
function fillCircle(color, cx, cy, radius) {
  const steps  = Math.ceil(Math.PI * radius);
  const TWO_PI = 2 * Math.PI;
  let px = (cx + radius) | 0;
  let py = cy | 0;
  for (let i = 1; i <= steps; i++) {
    const a  = (i / steps) * TWO_PI;
    const nx = (cx + radius * Math.cos(a)) | 0;
    const ny = (cy + radius * Math.sin(a)) | 0;
    render.drawLine(cx, cy, px, py, color, 3);
    render.drawLine(cx, cy, nx, ny, color, 3);
    px = nx;
    py = ny;
  }
}

// ---- Battery: thick border segment helper (rect watches) ----
// Draws a thick line along one edge of the screen border.
// Horizontal segments thicken inward (down from top, up from bottom).
// Vertical segments thicken inward (right from left, left from right).
function drawBorderSegment(color, x1, y1, x2, y2) {
  if (y1 === y2) {
    // Horizontal segment
    const dir = (y1 <= render.height / 2) ? 1 : -1;
    for (let t = 0; t < RING_THICKNESS; t++) {
      render.drawLine(x1, y1 + dir * t, x2, y1 + dir * t, color, 1);
    }
  } else {
    // Vertical segment
    const dir = (x1 <= render.width / 2) ? 1 : -1;
    for (let t = 0; t < RING_THICKNESS; t++) {
      render.drawLine(x1 + dir * t, y1, x1 + dir * t, y2, color, 1);
    }
  }
}

// ---- Battery ring / border ----
// Round watch: concentric drawCircle arcs (clean, no trig, no spikes).
// Rect watch:  perimeter progress border, clockwise from top-center.
function drawBatteryRing(percent) {
  const p = Math.max(0, Math.min(100, percent));

  if (IS_ROUND) {
    // Concentric arcs from RING_INNER to RING_OUTER
    const endFull  = RING_START_DEG + 360;
    const endGreen = RING_START_DEG + (p / 100) * 360;
    for (let r = RING_INNER; r <= RING_OUTER; r++) {
      render.drawCircle(LGRAY, CX, CY, r, RING_START_DEG, endFull);
      if (p > 0) {
        render.drawCircle(GREEN, CX, CY, r, RING_START_DEG, endGreen);
      }
    }
  } else {
    // Perimeter border, clockwise from top-center
    const m = RING_MARGIN;
    const W = render.width;
    const H = render.height;

    // Five segments trace the full perimeter clockwise from top-center:
    //   1. top-center  → top-right corner
    //   2. top-right   → bottom-right corner
    //   3. bottom-right → bottom-left corner
    //   4. bottom-left → top-left corner
    //   5. top-left    → top-center  (closes the loop)
    const path = [
      [CX,  m,   W-m, m  ],
      [W-m, m,   W-m, H-m],
      [W-m, H-m, m,   H-m],
      [m,   H-m, m,   m  ],
      [m,   m,   CX,  m  ],
    ];

    const lens = path.map(([x1, y1, x2, y2]) =>
      Math.abs(x2 - x1) + Math.abs(y2 - y1));
    const totalLen = lens.reduce((a, b) => a + b, 0);
    const greenLen = (p / 100) * totalLen;

    let drawn = 0;
    for (let i = 0; i < path.length; i++) {
      const [x1, y1, x2, y2] = path[i];
      const segLen = lens[i];

      if (drawn >= greenLen) {
        // Entirely gray
        drawBorderSegment(LGRAY, x1, y1, x2, y2);
      } else if (drawn + segLen <= greenLen) {
        // Entirely green
        drawBorderSegment(GREEN, x1, y1, x2, y2);
      } else {
        // Split: green up to the cutpoint, gray the rest
        const frac = (greenLen - drawn) / segLen;
        const mx = (x1 + (x2 - x1) * frac) | 0;
        const my = (y1 + (y2 - y1) * frac) | 0;
        drawBorderSegment(GREEN, x1, y1, mx, my);
        drawBorderSegment(LGRAY, mx, my, x2, y2);
      }
      drawn += segLen;
    }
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
  const W     = render.width, H = render.height;
  const right = W - inset, bottom = H - inset;
  const horiz = right - inset, vert = bottom - inset;
  const perim = 2 * (horiz + vert);
  let d = (fraction % 1) * perim;
  if (d < 0) d += perim;

  if (d <= horiz) return { x: (inset + d) | 0,  y: inset };          d -= horiz;
  if (d <= vert)  return { x: right,              y: (inset + d) | 0 }; d -= vert;
  if (d <= horiz) return { x: (right - d) | 0,    y: bottom };         d -= horiz;
                  return { x: inset,               y: (bottom - d) | 0 };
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

  // 2. Battery ring (round) or border (rect)
  drawBatteryRing(batteryPercent);

  // 3. Hour shape
  //    Round watch → filled circle (fan-fill)
  //    Rect watch  → filled rectangle
  if (IS_ROUND) {
    fillCircle(BLUE, hc.x, hc.y, HOUR_RAD);
  } else {
    render.fillRectangle(BLUE,
      hc.x - HOUR_RAD, hc.y - HOUR_RAD,
      HOUR_RAD * 2, HOUR_RAD * 2);
  }

  // 4. Minute shape
  //    Round watch → filled circle (fan-fill)
  //    Rect watch  → filled rectangle
  if (IS_ROUND) {
    fillCircle(RED, mc.x, mc.y, MIN_RAD);
  } else {
    render.fillRectangle(RED,
      mc.x - MIN_RAD, mc.y - MIN_RAD,
      MIN_RAD * 2, MIN_RAD * 2);
  }

  // 5. Minute label — centered inside minute shape
  const minutes = Math.floor(minFrac * 60) % 60;
  const minStr  = `${minutes}m`;
  const minW    = render.getTextWidth(minStr, minFont);
  render.drawText(minStr, minFont, WHITE,
    (mc.x - (minW        >> 1)) | 0,
    (mc.y - (minFont.height >> 1)) | 0);

  // 6. Hour label — near watch center, offset slightly toward hour shape
  const vx      = hc.x - CX;
  const vy      = hc.y - CY;
  const len     = Math.sqrt(vx * vx + vy * vy) || 1;
  const hourStr = `${currentHour12}h`;
  const hourW   = render.getTextWidth(hourStr, hourFont);
  render.drawText(hourStr, hourFont, WHITE,
    (CX + (vx / len) * LABEL_OFF - (hourW        >> 1)) | 0,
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

// ---- App lifecycle ----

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
    const s = this.sample();
    batteryPercent = (s && typeof s.percent === 'number') ? s.percent : batteryPercent;
    if (!appVisible) return;
    const rawT = animTimer
      ? Math.min((Date.now() - animStart) / ANIM_DURATION_MS, 1) : 1;
    const eased = easeOut(rawT);
    drawFrame(
      lerpFraction(hourFrom, hourTo, eased),
      lerpFraction(minFrom,  minTo,  eased)
    );
  }
});
{
  const s = battery.sample();
  batteryPercent = (s && typeof s.percent === 'number') ? s.percent : 100;
}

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
