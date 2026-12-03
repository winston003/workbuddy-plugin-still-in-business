// Layer 3a (UI Skeleton): FW modal queue & floating window registry.
// =====================================================================
// MODALS
// =====================================================================
function modal(title, html, buttons) { modalQ.push({ title, html, buttons }); if (modalQ.length === 1) showModal(); }
function showModal() {
  const m = modalQ[0], el = document.getElementById('modal');
  if (!m) { el.hidden = true; return; }
  document.getElementById('mt').innerHTML = m.title; document.getElementById('mb').innerHTML = m.html;
  const bx = document.getElementById('mbtns'); bx.innerHTML = '';
  m.buttons.forEach(b => {
    const btn = document.createElement('button'); btn.className = 'btn' + (b.sec ? ' sec' : ''); btn.textContent = b.t;
    if (b.cost && S.cash < b.cost) btn.disabled = true;
    btn.onclick = () => { b.f && b.f(); modalQ.shift(); dirty = true; save(); showModal(); };
    bx.appendChild(btn);
  });
  if (el.hidden) sfx('pop');
  el.hidden = false;
}
function gameOver() {
  sfx('bad');
  // [已删: FW TRIALS 挑战失败结算 finishTrial(false, true) 与本地排行榜文案] 停用。
  modal('💸 Bankrupt', `<p>${esc(S.name)} ran out of cash. That's startups: most real companies die from running out of money, not out of ideas.</p><p class="note">You reached day ${S.day} with ${S.customers} customers.</p>`, [{ t: 'Back to menu', f: showHome }]);
}

// =====================================================================
// WINDOWS (draggable, collapsible, with fold-out sections)
// =====================================================================
const UI_KEY = 'founder-tycoon-ui';
const WIN = {
  product: { ic: '🛠️', t: 'Product', w: 330, r: () => rProduct() },
  market:  { ic: '📣', t: 'Marketing & sales', w: 340, r: () => rMarket() },
  finance: { ic: '💰', t: 'Finance', w: 340, r: () => rFinance() },
  team:    { ic: '👥', t: 'Team', w: 330, r: () => rTeam() },
  hire:    { ic: '🧑‍💼', t: 'Hiring', w: 340, r: () => rHire() },
  build:   { ic: '🏢', t: 'Office', w: 360, r: () => rOffice() },
  validate: { ic: '🔬', t: 'Validate', w: 380, r: () => rValidate() },
  pitch:   { ic: '📄', t: 'Idea & memo', w: 400, r: () => rPitch() },
  log:     { ic: '📜', t: 'Logbook', w: 360, r: () => rLog() },
  person:  { ic: '🧍', t: 'Person', w: 300, r: () => rPerson() },
};
const ui = Object.assign({ pos: {}, min: {}, open: [], closed: { 'team:roles': true }, names: true, view: 'normal', fold: {} }, store.get(UI_KEY) || {});
ui.fold ||= {};
const wins = {};
let zTop = 1;
const winLayer = document.getElementById('wins');
const saveUI = () => { ui.open = Object.keys(wins).filter(k => k !== 'person'); store.set(UI_KEY, ui); };
