// Graphes sans dépendance lourde : barres HTML et série temporelle (uPlot si présent).
import { esc, num } from "./dom.js";

export function bars(host, items, { color = "var(--acc)", emptyText = "Aucune donnée" } = {}) {
  const valid = (items || []).filter((i) => i && i.value != null);
  if (!valid.length) { host.innerHTML = `<div class="empty">${esc(emptyText)}</div>`; return; }
  const max = Math.max(...valid.map((i) => i.value), 1);
  host.innerHTML = `<div class="bars">${valid.map((i) => `
    <div class="bar-row">
      <span class="lbl" title="${esc(i.label)}">${esc(i.label)}</span>
      <div class="track"><div class="fill" style="width:${Math.max(2, (i.value / max) * 100)}%;background:${i.color || color}"></div></div>
      <span class="val">${num(i.value)}</span>
    </div>`).join("")}</div>`;
}

let active = new Map();

export function timeSeries(host, points, { color = "#3b82f6", height = 200, label = "" } = {}) {
  kill(host);
  // Nettoyage des instances dont le support a été retiré du DOM (drawer fermé, vue démontée).
  for (const [h, a] of active) {
    if (!h.isConnected) { a.ro.disconnect(); a.u.destroy(); active.delete(h); }
  }
  if (!points || !points.length) {
    host.innerHTML = `<div class="empty">${esc(label || "Aucune donnée")}</div>`;
    return;
  }
  if (points.length === 1) {
    points = [{ t: points[0].t - 86400, v: 0 }, points[0]];
  }
  if (typeof window.uPlot === "undefined") {
    // Repli : mini SVG.
    const W = host.clientWidth || 600, H = height, P = 24;
    const ts = points.map((p) => p.t), vs = points.map((p) => p.v);
    const x0 = Math.min(...ts), x1 = Math.max(...ts), v1 = Math.max(...vs, 1);
    const x = (t) => P + ((t - x0) / Math.max(1, x1 - x0)) * (W - 2 * P);
    const y = (v) => H - P - (v / v1) * (H - 2 * P);
    const d = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="${esc(label)}">
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2"/></svg>`;
    return;
  }
  const data = [points.map((p) => p.t), points.map((p) => p.v)];
  const width = Math.max(280, host.clientWidth || 600);
  const opts = {
    width, height,
    padding: [12, 12, 4, 4],
    cursor: { drag: { x: true, y: false } },
    legend: { show: false },
    scales: { x: { time: true } },
    series: [{}, { stroke: color, width: 2, fill: /^#[0-9a-f]{6}$/i.test(color) ? color + "22" : "rgba(59,130,246,.12)" }],
    axes: [
      { stroke: "var(--dim)", grid: { stroke: "var(--line-soft)" }, ticks: { stroke: "var(--line)" } },
      { stroke: "var(--dim)", grid: { stroke: "var(--line-soft)" }, ticks: { stroke: "var(--line)" }, size: 44 },
    ],
  };
  const u = new window.uPlot(opts, data, host);
  const ro = new ResizeObserver(() => u.setSize({ width: Math.max(280, host.clientWidth || 600), height }));
  ro.observe(host);
  active.set(host, { u, ro });
}

export function kill(host) {
  const a = active.get(host);
  if (a) { a.ro.disconnect(); a.u.destroy(); active.delete(host); }
}
