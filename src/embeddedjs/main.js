import Poco from "commodetto/Poco";
import Battery from "embedded:sensor/Battery";

const render = new Poco(screen);

// Colors (no alpha in basic Poco primitives; blendRectangle only blends rects) 
const WHITE = render.makeColor(255, 255, 255);
const GREEN = render.makeColor(0, 200, 0);
const BLUE  = render.makeColor(0, 102, 255);
const RED   = render.makeColor(255, 0, 0);
const BLACK = render.makeColor(0, 0, 0);

const hourFont = new render.Font("Gothic-Bold", 24);
const minFont  = new render.Font("Gothic-Bold", 18);

let batteryPercent = 100;

// ---- helpers
function isRound() {
  // crude but works for Emery vs Gabbro in most setups
  return screen.width === screen.height;
}

function center() {
  return { cx: (render.width / 2) | 0, cy: (render.height / 2) | 0 };
}

function polar(cx, cy, r, angleRad) {
  return { x: (cx + r * Math.cos(angleRad)) | 0, y: (cy + r * Math.sin(angleRad)) | 0 };
}

// Battery wedge via “fan fill” (radial lines)
function drawBatteryPie(percent) {
  const p = Math.max(0, Math.min(100, percent)) / 100;
  const { cx, cy } = center();
  const r = Math.min(render.width, render.height) / 2;

  // background
  render.fillRectangle(WHITE, 0, 0, render.width, render.height);

  // fill wedge from 12 o’clock clockwise
  const start = -Math.PI / 2;
  const end = start + p * 2 * Math.PI;

  // step controls smoothness vs CPU
  const steps = 120;
  const step = (end - start) / steps;

  for (let a = start; a <= end; a += step) {
    const pt = polar(cx, cy, r, a);
    // thickness 1–2 works well
    render.drawLine(cx, cy, pt.x, pt.y, GREEN, 2); // drawLine supports thickness 
  }
}

// Place a point along a circular orbit
function posOnCircle(fraction, radius) {
  const { cx, cy } = center();
  const a = (fraction * 2 * Math.PI) - (Math.PI / 2);
  return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) };
}

// Place a point on the rectangular perimeter
function posOnPerimeter(fraction, inset) {
  const w = render.width, h = render.height;
  const left = inset, top = inset, right = w - inset, bottom = h - inset;
  const horiz = right - left, vert = bottom - top;
  const perim = 2 * (horiz + vert);
  let d = (fraction % 1) * perim;

  if (d <= horiz) return { x: left + d, y: top };
  d -= horiz;
  if (d <= vert) return { x: right, y: top + d };
  d -= vert;
  if (d <= horiz) return { x: right - d, y: bottom };
  d -= horiz;
  return { x: left, y: bottom - d };
}

function drawTime(date) {
  const hours24 = date.getHours();
  const minutes = date.getMinutes();
  const hour12 = (hours24 % 12) || 12;

  // battery first (background)
  drawBatteryPie(batteryPercent);

  const minDim = Math.min(render.width, render.height);
  const hourSize = (minDim * 0.66) | 0;
  const minSize  = (minDim * 0.33) | 0;

  const hourFrac = ((hours24 % 12) + minutes / 60) / 12;
  const minFrac  = minutes / 60;

  const round = isRound();

  // centers of the moving shapes
  let hourCenter, minCenter;
  if (round) {
    hourCenter = posOnCircle(hourFrac, (minDim / 2) - (hourSize / 2));
    minCenter  = posOnCircle(minFrac,  (minDim / 2) - (minSize / 2));
  } else {
    hourCenter = posOnPerimeter(hourFrac, hourSize / 2);
    minCenter  = posOnPerimeter(minFrac,  minSize / 2);
  }

  // Draw hour shape
  if (round) {
    // Draw circle outline arc 0..360 (works as circle) 
    render.drawCircle(BLUE, hourCenter.x | 0, hourCenter.y | 0, (hourSize / 2) | 0, 0, 360);
  } else {
    render.fillRectangle(BLUE, (hourCenter.x - hourSize / 2) | 0, (hourCenter.y - hourSize / 2) | 0, hourSize, hourSize);
  }

  // Draw minute shape
  if (round) {
    render.drawCircle(RED, minCenter.x | 0, minCenter.y | 0, (minSize / 2) | 0, 0, 360);
  } else {
    render.fillRectangle(RED, (minCenter.x - minSize / 2) | 0, (minCenter.y - minSize / 2) | 0, minSize, minSize);
  }

  // Draw minute text “30m” centered in minute shape
  const minStr = `${minutes}m`;
  const minW = render.getTextWidth(minStr, minFont);
  render.drawText(minStr, minFont, BLACK, (minCenter.x - minW / 2) | 0, (minCenter.y - minFont.height / 2) | 0);

  // Draw hour text near center along the hour vector
  const { cx, cy } = center();
  const vx = hourCenter.x - cx;
  const vy = hourCenter.y - cy;
  const len = Math.sqrt(vx * vx + vy * vy) || 1;
  const ux = vx / len, uy = vy / len;
  const off = Math.max(10, (minDim * 0.06) | 0);

  const hourStr = `${hour12}h`;
  const hourW = render.getTextWidth(hourStr, hourFont);
  const hx = (cx + ux * off - hourW / 2) | 0;
  const hy = (cy + uy * off - hourFont.height / 2) | 0;

  render.drawText(hourStr, hourFont, BLACK, hx, hy);

  render.end();
}

function drawScreen(date) {
  render.begin(0, 0, render.width, render.height);
  drawTime(date);
}

// Battery sensor updates 
const battery = new Battery({
  onSample() {
    batteryPercent = this.sample().percent;
    drawScreen(new Date());
  }
});
batteryPercent = battery.sample().percent;

// Minute ticks 
watch.addEventListener("minutechange", (e) => {
  drawScreen(e.date);
});
