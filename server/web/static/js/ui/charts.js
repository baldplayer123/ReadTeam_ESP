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

const cssVar = (name, fallback) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
};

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
    const p = points[0];
    points = [{ t: p.t - 3600, v: p.v }, p];
  }
  if (typeof window.uPlot === "undefined") {
    // Repli : mini SVG.
    const W = host.clientWidth || 600, H = height, P = 24;
    const ts = points.map((p) => p.t), vs = points.map((p) => p.v);
    const x0 = Math.min(...ts), x1 = Math.max(...ts);
    const v0 = Math.min(...vs), v1 = Math.max(...vs);
    const x = (t) => P + ((t - x0) / Math.max(1, x1 - x0)) * (W - 2 * P);
    const y = (v) => H - P - ((v - v0) / Math.max(1, v1 - v0)) * (H - 2 * P);
    const d = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="${esc(label)}">
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2"/></svg>`;
    return;
  }
  const data = [points.map((p) => p.t), points.map((p) => p.v)];
  const width = Math.max(280, host.clientWidth || 600);
  const dim = cssVar("--dim", "#8f96a3");
  const line = cssVar("--line", "#26292f");
  const lineSoft = cssVar("--line-soft", "#1c1f24");
  const axis = () => ({ stroke: dim, grid: { stroke: lineSoft }, ticks: { stroke: line } });
  // Étiquettes d'axe en heure locale (JJ/MM HH:MM) : uPlot attend une fonction de valeurs, pas de format CSS.
  const fmtTime = (u, splits) => splits.map((t) => {
    const d = new Date(t * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  });
  const opts = {
    width, height,
    padding: [12, 12, 4, 4],
    cursor: { drag: { x: true, y: false } },
    legend: { show: false },
    scales: { x: { time: true } },
    series: [{}, { stroke: color, width: 2, fill: /^#[0-9a-f]{6}$/i.test(color) ? color + "22" : "rgba(59,130,246,.12)" }],
    axes: [{ ...axis(), values: fmtTime }, { ...axis(), size: 44 }],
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
