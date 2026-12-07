// Notifications éphémères.
import { el, esc } from "./dom.js";

let host;
function ensure() {
  if (!host) host = document.getElementById("toasts");
  return host;
}

export function toast({ title, sub = "", kind = "", ttl = 5000 }) {
  const node = el(`<div class="toast ${kind}">
    <div class="t-title">${esc(title)}</div>
    ${sub ? `<div class="t-sub">${esc(sub)}</div>` : ""}
  </div>`);
  ensure().appendChild(node);
  const kill = () => { node.style.opacity = "0"; node.style.transform = "translateY(4px)"; setTimeout(() => node.remove(), 180); };
  node.addEventListener("click", kill);
  const t = setTimeout(kill, ttl);
  node.addEventListener("mouseenter", () => clearTimeout(t));
  return node;
}
