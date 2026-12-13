// Onglet BLE : espace dédié aux alertes Bluetooth. Contrat d'onglet identique.
import { emptyState } from "../../../ui/dom.js";

export const meta = {
  id: "ble",
  label: "BLE",
  order: 70,
  hint: "Alertes et appareils Bluetooth repérés",
};

export function mount(root, _ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">BLE</span>
      <span class="muted small">Alertes Bluetooth</span>
    </div>
    <div class="card">
      <div class="card-body">
        ${emptyState("Aucune donnée pour l'instant", "Les alertes BLE s'afficheront ici.")}
      </div>
    </div>`;
}
