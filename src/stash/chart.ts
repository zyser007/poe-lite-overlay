import { getLang } from "../i18n";
// Tiny dependency-free SVG line chart for net worth over time.

const SVG = "http://www.w3.org/2000/svg";

export interface Point {
  t: number; // epoch ms
  v: number;
  label: string; // tooltip
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** Nice round step for an axis spanning `range`, aiming for ~4 ticks. */
export function niceStep(range: number): number {
  if (range <= 0) return 1;
  const raw = range / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

export function lineChart(points: Point[], unit: string): SVGSVGElement {
  const W = 640;
  const H = 220;
  const pad = { l: 52, r: 12, t: 12, b: 24 };
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img" });
  if (points.length === 0) return svg;

  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const vMax = Math.max(...points.map((p) => p.v));
  const vMin = Math.min(...points.map((p) => p.v));
  const step = niceStep(vMax - Math.min(0, vMin) || vMax || 1);
  const yMax = Math.ceil(vMax / step) * step || step;
  const yMin = Math.min(0, Math.floor(vMin / step) * step);
  const x = (t: number) => pad.l + (t1 === t0 ? (W - pad.l - pad.r) / 2 : ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);

  for (let v = yMin; v <= yMax + 1e-9; v += step) {
    svg.append(el("line", { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: "grid" }));
    const label = el("text", { x: pad.l - 6, y: y(v) + 4, class: "axis", "text-anchor": "end" });
    label.textContent = `${Number(v.toPrecision(3))}`;
    svg.append(label);
  }
  const unitLabel = el("text", { x: 4, y: pad.t + 4, class: "axis" });
  unitLabel.textContent = unit;
  svg.append(unitLabel);

  const fmtDate = (t: number) => new Date(t).toLocaleDateString(getLang() === "th" ? "th-TH" : "en-GB", { day: "numeric", month: "short" });
  for (const t of t1 === t0 ? [t0] : [t0, t1]) {
    const label = el("text", { x: x(t), y: H - 6, class: "axis", "text-anchor": t === t0 && t1 !== t0 ? "start" : "end" });
    label.textContent = fmtDate(t);
    svg.append(label);
  }

  const d = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const area = `${d} L${x(t1).toFixed(1)},${y(yMin)} L${x(t0).toFixed(1)},${y(yMin)} Z`;
  svg.append(el("path", { d: area, class: "area" }));
  svg.append(el("path", { d, class: "line" }));
  for (const p of points) {
    const c = el("circle", { cx: x(p.t), cy: y(p.v), r: 3.5, class: "dot" });
    const title = el("title", {});
    title.textContent = p.label;
    c.append(title);
    svg.append(c);
  }
  return svg;
}
