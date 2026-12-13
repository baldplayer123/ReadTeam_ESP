// Notifications éphémères, compactes et refermables.
import { el, esc } from "./dom.js";

const MAX_VISIBLE = 4;
const CLOSE_ICON = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4 4 12"/></svg>';

let host;
function ensure() {
  if (!host) host = document.getElementById("toasts");
  return host;
}

export function toast({ title, sub = "", kind = "", ttl = 5000 }) {
  const target = ensure();
  if (!target) return null;

  // Pile courte : les plus anciennes disparaissent instantanément.
  while (target.children.length >= MAX_VISIBLE) target.firstElementChild.remove();

  const node = el(`<div class="toast ${kind}" role="status">
    <div class="t-body">
      <div class="t-title">${esc(title)}</div>
      ${sub ? `<div class="t-sub">${esc(sub)}</div>` : ""}
    </div>
    <button type="button" class="t-close" title="Fermer" aria-label="Fermer la notification">${CLOSE_ICON}</button>
  </div>`);
  target.appendChild(node);

  let remaining = ttl;
  let startedAt = 0;
  let timer = null;

  const stop = () => {
    if (timer) { clearTimeout(timer); timer = null; }
  };
  const dismiss = () => {
    stop();
    if (node.classList.contains("out")) return;
    node.classList.add("out");
    setTimeout(() => node.remove(), 170);
  };
  const schedule = () => {
    stop();
    if (remaining <= 0) return;
    startedAt = Date.now();
    timer = setTimeout(dismiss, remaining);
  };
  const pause = () => {
    if (!timer) return;
    stop();
    remaining = Math.max(600, remaining - (Date.now() - startedAt));
  };

  node.querySelector(".t-close").addEventListener("click", dismiss);
  node.addEventListener("mouseenter", pause);
  node.addEventListener("mouseleave", () => { if (!node.classList.contains("out")) schedule(); });
  node.addEventListener("focusin", pause);
  node.addEventListener("focusout", () => { if (!node.classList.contains("out")) schedule(); });

  schedule();
  return node;
}
