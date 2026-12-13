// Onglet LAN : espace dédié aux inventaires du réseau local. Contrat d'onglet identique.
import { emptyState } from "../../../ui/dom.js";

export const meta = {
  id: "lan",
  label: "LAN",
  order: 60,
  hint: "Hôtes, ports et isolation des réseaux locaux reconnus",
};

export function mount(root, _ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">LAN</span>
      <span class="muted small">Inventaires du réseau local</span>
    </div>
    <div class="card">
      <div class="card-body">
        ${emptyState("Aucune donnée pour l'instant", "Les inventaires LAN s'afficheront ici.")}
      </div>
    </div>`;
}
