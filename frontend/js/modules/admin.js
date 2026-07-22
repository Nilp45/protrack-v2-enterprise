'use strict';
/**
 * ProTrack Enterprise — Admin Module
 * Master Data CRUD, Shift Slots, Downtime Categories, Audit Log, DB Health, JSON Import
 */

// ═══════════════════════════════════════════════════════
//  MASTER DATA (Fractals, Lines, Products)
// ═══════════════════════════════════════════════════════
const Admin = (() => {
  let _prodDraft = [];   // product bulk-edit draft
  let _auditOffset = 0;

  function $(id) { return document.getElementById(id); }

  // ─── Render admin-box ────────────────────────────
  async function render() {
    const box = $('admin-box');
    if (!box) return;
    box.innerHTML = '<div class="alert">Loading master data…</div>';
    try {
      const [fractals, lines, products] = await Promise.all([
        API.MasterAPI.getFractals(),
        API.MasterAPI.getLines(),
        API.MasterAPI.getProducts(today()),
      ]);
      box.innerHTML = _settingsCard() + _fractalCard(fractals) + _lineCard(lines, fractals) + _productCard(products);
    } catch(e) {
      box.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
    }
  }

  // ── Plant Settings ────────────────────────────────
  function _settingsCard() {
    const name = AppState.plantName || '';
    return `<div class="card">
      <div class="card__title">Plant Settings</div>
      <div class="form-row">
        <div class="field"><label class="field__label">Plant Name</label>
          <input id="set-plant" type="text" class="field__input" value="${esc(name)}">
        </div>
        <div class="field"><label class="field__label" title="Qty adherence band for SAR: actual must be within ± this % of planned qty">SAR Qty Tolerance (±%)</label>
          <input id="set-sar-tol" type="number" min="0" max="100" step="0.5" class="field__input" value="${AppState.sarTolerancePct ?? 10}">
        </div>
        <div class="field"><label class="field__label" title="Production minutes in one standard shift — the basis for Required MP. 420 for a 7-hour shift, 720 for a 12-hour plant. Leave 0 to derive it from the shift blueprint.">Standard Shift (prod. minutes)</label>
          <input id="set-std-shift" type="number" min="0" max="1440" step="10" class="field__input" value="${AppState.standardShiftMinutes ?? 0}" placeholder="0 = auto from blueprint">
        </div>
        <button class="btn btn--primary" style="align-self:flex-end" data-onclick="Admin.saveSettings()">Save Settings</button>
      </div>
    </div>`;
  }

  async function saveSettings() {
    const plantName = $('set-plant')?.value?.trim();
    const sarTol    = $('set-sar-tol')?.value;
    const stdShift  = $('set-std-shift')?.value;
    if (!plantName) { Toast.err('Plant name required.'); return; }
    const body = { plantName };
    if (sarTol !== undefined && sarTol !== '') body.sarTolerancePct = parseFloat(sarTol);
    if (stdShift !== undefined && stdShift !== '') body.standardShiftMinutes = parseFloat(stdShift);
    try {
      await API.MasterAPI.updateSettings(body);
      Toast.ok('Settings saved.');
      await AppState.loadMasters();
      render();
    } catch(e) { Toast.err(e.message); }
  }

  // ── Fractals ──────────────────────────────────────
  function _fractalCard(fractals) {
    return `<div class="card">
      <div class="card__title">Fractals (Production Groups)</div>
      <div class="form-row">
        <div class="field"><label class="field__label">Name</label><input id="frac-name" type="text" class="field__input" placeholder="Fractal name"></div>
        <button class="btn btn--success btn--sm" style="align-self:flex-end" data-onclick="Admin.addFractal()">+ Add</button>
      </div>
      <div class="tbl-wrap"><table>
        <tr><th>ID</th><th>Name</th><th>Status</th><th>Action</th></tr>
        ${fractals.map(f => `<tr>
          <td><code>${esc(f.id)}</code></td>
          <td><input value="${esc(f.name)}" id="frac-name-${f.id}" class="field__input"></td>
          <td><select id="frac-active-${f.id}" class="field__select">
            <option value="true"  ${f.isActive!==false?'selected':''}>Active</option>
            <option value="false" ${f.isActive===false?'selected':''}>Inactive</option>
          </select></td>
          <td>
            <button class="btn btn--primary btn--xs" data-onclick="Admin.updateFractal('${f.id}')">Save</button>
            <button class="btn btn--danger btn--xs" data-onclick="Admin.deleteFractal('${f.id}')">Delete</button>
          </td>
        </tr>`).join('')}
      </table></div>
    </div>`;
  }

  async function addFractal() {
    const name = $('frac-name')?.value?.trim();
    if (!name) { Toast.err('Name required.'); return; }
    try { await API.MasterAPI.createFractal({ name }); Toast.ok('Fractal added.'); await AppState.loadMasters(); render(); }
    catch(e) { Toast.err(e.message); }
  }
  async function updateFractal(id) {
    const name     = $(`frac-name-${id}`)?.value?.trim();
    const isActive = $(`frac-active-${id}`)?.value === 'true';
    try { await API.MasterAPI.updateFractal(id, { name, isActive }); Toast.ok('Fractal saved.'); await AppState.loadMasters(); render(); }
    catch(e) { Toast.err(e.message); }
  }
  async function deleteFractal(id) {
    if (!confirm('Delete this fractal?')) return;
    try { await API.MasterAPI.deleteFractal(id); Toast.ok('Deleted.'); await AppState.loadMasters(); render(); }
    catch(e) { Toast.err(e.message); }
  }

  // ── Lines ─────────────────────────────────────────
  function _lineCard(lines, fractals) {
    const fOpts = fractals.map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');
    return `<div class="card">
      <div class="card__title">Production Lines</div>
      <div class="form-row">
        <div class="field"><label class="field__label">Line ID</label><input id="line-id" type="text" class="field__input" placeholder="Line ID (short code)"></div>
        <div class="field"><label class="field__label">Name</label><input id="line-name" type="text" class="field__input" placeholder="Line name"></div>
        <div class="field"><label class="field__label">Fractal</label><select id="line-fractal" class="field__select"><option value="">None</option>${fOpts}</select></div>
        <button class="btn btn--success btn--sm" style="align-self:flex-end" data-onclick="Admin.addLine()">+ Add</button>
      </div>
<input class="field__input" placeholder="🔍 Filter…" style="max-width:230px;margin-bottom:8px" data-oninput="TableFilter.apply(this)">
      <div class="tbl-wrap"><table>
        <tr><th>ID</th><th>Name</th><th>Fractal</th><th>Status</th><th>Action</th></tr>
        ${lines.map(l => `<tr>
          <td><code>${esc(l.id)}</code></td>
          <td><input value="${esc(l.name)}" id="line-name-${l.id}" class="field__input"></td>
          <td><select id="line-frac-${l.id}" class="field__select">
            <option value="">None</option>
            ${fractals.map(f=>`<option value="${esc(f.id)}" ${f.id===l.fractalId?'selected':''}>${esc(f.name)}</option>`).join('')}
          </select></td>
          <td><select id="line-active-${l.id}" class="field__select">
            <option value="true"  ${l.isActive!==false?'selected':''}>Active</option>
            <option value="false" ${l.isActive===false?'selected':''}>Inactive</option>
          </select></td>
          <td>
            <button class="btn btn--primary btn--xs" data-onclick="Admin.updateLine('${l.id}')">Save</button>
            <button class="btn btn--danger btn--xs" data-onclick="Admin.deleteLine('${l.id}')">Delete</button>
          </td>
        </tr>`).join('')}
      </table></div>
    </div>`;
  }

  async function addLine() {
    const id       = $('line-id')?.value?.trim();
    const name     = $('line-name')?.value?.trim();
    const fractalId= $('line-fractal')?.value;
    if (!id || !name) { Toast.err('ID and Name required.'); return; }
    try { await API.MasterAPI.createLine({ id, name, fractalId }); Toast.ok('Line added.'); await AppState.loadMasters(); render(); }
    catch(e) { Toast.err(e.message); }
  }
  async function updateLine(id) {
    const name     = $(`line-name-${id}`)?.value?.trim();
    const fractalId= $(`line-frac-${id}`)?.value;
    const isActive = $(`line-active-${id}`)?.value === 'true';
    try { await API.MasterAPI.updateLine(id, { name, fractalId, isActive }); Toast.ok('Line saved.'); await AppState.loadMasters(); render(); }
    catch(e) { Toast.err(e.message); }
  }
  async function deleteLine(id) {
    if (!confirm('Delete this line?')) return;
    try { await API.MasterAPI.deleteLine(id); Toast.ok('Deleted.'); await AppState.loadMasters(); render(); }
    catch(e) { Toast.err(e.message); }
  }

  // ── Products ──────────────────────────────────────
  function _productCard(products) {
    const _prodHtml = `<div class="card">
      <div class="card__title">Product Catalog</div>
      <div class="form-row">
        <div class="field"><label class="field__label">Part Number</label><input id="prod-pn" type="text" class="field__input" placeholder="Part number"></div>
        <div class="field"><label class="field__label">Name</label><input id="prod-nm" type="text" class="field__input" placeholder="Product name"></div>
        <div class="field field--sm"><label class="field__label">CT (min)</label><input id="prod-ct" type="number" min="1" value="1" class="field__input"></div>
        <div class="field field--sm"><label class="field__label">Pitch (min)</label><input id="prod-pt" type="number" min="1" value="1" class="field__input"></div>
        <div class="field field--sm"><label class="field__label">Max MP</label><input id="prod-mp" type="number" min="1" value="1" class="field__input"></div>
        <button class="btn btn--success btn--sm" style="align-self:flex-end" data-onclick="Admin.addProduct()">+ Add</button>
      </div>
      <div class="form-row">
        <label class="btn btn--sm" style="cursor:pointer">
          ⬆ CSV Import<input type="file" id="prod-csv" accept=".csv" style="display:none" data-onchange="Admin.importProductCSV(event)">
        </label>
        <button class="btn btn--sm" data-onclick="Admin.exportProductCSVTemplate()">⬇ CSV Template</button>
      </div>
<div class="form-row" style="align-items:flex-end;gap:10px">
        <input id="prod-search" class="field__input" placeholder="🔍 Search part number or name…" style="max-width:280px"
               data-oninput="Admin.prodSearch()">
        <span id="prod-count" style="font-size:12px;color:#5a6b7b"></span>
      </div>
      <div id="prod-table-box"></div>
      <div id="prod-revisions-box"></div>
    </div>`;
    // The caller inserts this HTML; fill the paged table on the next tick.
    setTimeout(_renderProdTable, 0);
    return _prodHtml;
  }

  // ── Product catalogue: paged so a 300-part plant stays usable ──
  const PROD_PAGE_SIZE = 50;
  let _prodPage = 1;
  let _prodQuery = '';

  function _prodMatches() {
    const q = _prodQuery.trim().toLowerCase();
    const all = AppState.products || [];
    if (!q) return all;
    return all.filter(p => `${p.partNumber} ${p.name}`.toLowerCase().includes(q));
  }

  function prodSearch() {
    _prodQuery = document.getElementById('prod-search')?.value || '';
    _prodPage = 1;
    _renderProdTable();
  }

  function prodPage(delta) {
    const total = _prodMatches().length;
    const pages = Math.max(1, Math.ceil(total / PROD_PAGE_SIZE));
    _prodPage = Math.min(pages, Math.max(1, _prodPage + delta));
    _renderProdTable();
  }

  function _prodRow(p) {
    return `<tr id="prod-row-${esc(p.id)}">
      <td><b>${esc(p.partNumber)}</b></td>
      <td><input value="${esc(p.name)}" id="prod-nm-${p.id}" class="field__input" style="min-width:120px"></td>
      <td><input type="number" min="0" step="0.01" value="${p.effectiveCt||p.ct}" id="prod-ct-${p.id}" class="field__input" style="width:70px"></td>
      <td><input type="number" min="0" step="0.01" value="${p.effectivePitch||p.pitchTime}" id="prod-pt-${p.id}" class="field__input" style="width:70px"></td>
      <td><input type="number" min="0" step="1" value="${p.effectiveMaxMp||p.maxManpower}" id="prod-mp-${p.id}" class="field__input" style="width:60px"></td>
      <td><span class="badge badge--info">${esc(p.activeRevision||'R0')}</span></td>
      <td><select id="prod-active-${p.id}" class="field__select">
        <option value="true"  ${p.isActive!==false?'selected':''}>Active</option>
        <option value="false" ${p.isActive===false?'selected':''}>Inactive</option>
      </select></td>
      <td>
        <button class="btn btn--primary btn--xs" data-onclick="Admin.updateProduct('${p.id}')">Save</button>
        <button class="btn btn--sm btn--xs" data-onclick="Admin.viewRevisions('${p.id}')">History</button>
      </td>
    </tr>`;
  }

  function _renderProdTable() {
    const box = document.getElementById('prod-table-box');
    if (!box) return;
    const list  = _prodMatches();
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / PROD_PAGE_SIZE));
    if (_prodPage > pages) _prodPage = pages;
    const start = (_prodPage - 1) * PROD_PAGE_SIZE;
    const page  = list.slice(start, start + PROD_PAGE_SIZE);

    const countEl = document.getElementById('prod-count');
    if (countEl) {
      countEl.textContent = total
        ? `Showing ${start + 1}–${start + page.length} of ${total}${_prodQuery ? ' matching' : ''} part${total === 1 ? '' : 's'}`
        : 'No parts match this search.';
    }

    box.innerHTML = `
      <div class="tbl-wrap tbl-scroll"><table>
        <thead><tr><th>Part No</th><th>Name</th><th>CT</th><th>Pitch</th><th>Max MP</th><th>Rev</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${page.map(_prodRow).join('') || '<tr><td colspan="8" style="color:#64748b">No parts to show.</td></tr>'}</tbody>
      </table></div>
      ${pages > 1 ? `<div class="form-row" style="justify-content:center;align-items:center;gap:10px;margin-top:10px">
        <button class="btn btn--sm" ${_prodPage<=1?'disabled':''} data-onclick="Admin.prodPage(-1)">‹ Prev</button>
        <span style="font-size:12px;font-weight:700">Page ${_prodPage} of ${pages}</span>
        <button class="btn btn--sm" ${_prodPage>=pages?'disabled':''} data-onclick="Admin.prodPage(1)">Next ›</button>
      </div>` : ''}`;
  }

  async function addProduct() {
    const partNumber = $('prod-pn')?.value?.trim();
    const name       = $('prod-nm')?.value?.trim() || partNumber;
    const ct         = num($('prod-ct')?.value, 1);
    const pitchTime  = num($('prod-pt')?.value, 1);
    const maxManpower= num($('prod-mp')?.value, 1);
    if (!partNumber) { Toast.err('Part number required.'); return; }
    try {
      await API.MasterAPI.createProduct({ partNumber, name, ct, pitchTime, maxManpower });
      Toast.ok('Product added.');
      await AppState.loadMasters();
      render();
    } catch(e) { Toast.err(e.message); }
  }

  async function updateProduct(id) {
    const name        = $(`prod-nm-${id}`)?.value?.trim();
    const ct          = num($(`prod-ct-${id}`)?.value, 1);
    const pitchTime   = num($(`prod-pt-${id}`)?.value, 1);
    const maxManpower = num($(`prod-mp-${id}`)?.value, 1);
    const isActive    = $(`prod-active-${id}`)?.value === 'true';
    const reason      = prompt('Reason for change (required if CT/Pitch/MP changed):', 'Admin update');
    if (reason === null) return;
    try {
      const updated = await API.MasterAPI.updateProduct(id, { name, ct, pitchTime, maxManpower, isActive, reason });
      Toast.ok('Product saved. New revision created if values changed.');
      // Refresh only this product in memory and redraw just the table —
      // reloading every master record after each edit made a 300-part
      // catalogue pause on every Save.
      const idx = (AppState.products || []).findIndex(p => p.id === id);
      if (idx >= 0 && updated && updated.id) AppState.products[idx] = { ...AppState.products[idx], ...updated };
      _renderProdTable();
    } catch(e) { Toast.err(e.message); }
  }

  async function viewRevisions(id) {
    const box = $('prod-revisions-box');
    if (!box) return;
    try {
      const prod = await API.MasterAPI.getProduct(id);
      // Newest first: by effective date, then revision number (same-day
      // corrections show R2 above R1, matching the effective badge).
      const rn = r => { const m = String(r.rev||'').match(/\d+/); return m ? +m[0] : 0; };
      const revs = (prod.revisions || []).slice().sort((a,b)=>
        String(b.effectiveFrom).localeCompare(String(a.effectiveFrom)) || (rn(b) - rn(a)));
      box.innerHTML = `<div class="alert alert--info" style="margin-top:8px">
        <b>Revision History: ${esc(prod.partNumber)}</b><br>
        <div class="tbl-wrap" style="margin-top:6px"><table>
          <tr><th>Rev</th><th>Effective From</th><th>CT</th><th>Pitch</th><th>Max MP</th><th>Reason</th><th>Changed At</th></tr>
          ${revs.map(r=>`<tr>
            <td><b>${esc(r.rev)}</b></td>
            <td>${esc(r.effectiveFrom)}</td>
            <td>${r.ct}</td><td>${r.pitchTime}</td><td>${r.maxManpower}</td>
            <td>${esc(r.reason||'')}</td>
            <td style="font-size:11px">${r.changedAt?new Date(r.changedAt).toLocaleString():''}</td>
          </tr>`).join('')}
        </table></div>
      </div>`;
    } catch(e) { Toast.err(e.message); }
  }

  function exportProductCSVTemplate() {
    dl('product_import_template.csv',
      'PartNumber,Name,CT,PitchTime,MaxManpower,EffectiveFrom,Reason\nUW340001,RHD CLIMA,2,1,3,' + today() + ',Initial\n',
      'text/csv');
  }

  async function importProductCSV(e) {
    const f = e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const records = csvParse(reader.result);
        const rows = records.map(o => {
          const h = o.ix, c = o.c;
          const csvV = (aliases) => { const idx = h(aliases); return idx>=0?String(c[idx]||'').trim():''; };
          return {
            partNumber:   csvV(['PartNumber','Part Number','PartNo']),
            name:         csvV(['Name','ProductName']),
            ct:           num(csvV(['CT','CycleTime']), 1),
            pitchTime:    num(csvV(['PitchTime','Pitch']), 1),
            maxManpower:  num(csvV(['MaxManpower','MaxMP','MaxMp']), 1),
            effectiveFrom:csvV(['EffectiveFrom','Effective From','EffFrom']) || today(),
            reason:       csvV(['Reason','Note']) || 'CSV import',
          };
        }).filter(r => r.partNumber);
        if (!rows.length) { Toast.err('No valid rows found.'); return; }
        const result = await API.MasterAPI.importProducts(rows);
        Toast.ok(`Import done: ${result.created} created, ${result.revised} revised, ${result.skipped} skipped.`);
        await AppState.loadMasters();
        render();
      } catch(ex) { Toast.err('CSV import failed: ' + ex.message); }
      e.target.value = '';
    };
    reader.readAsText(f);
  }

  return {
    render, saveSettings,
    addFractal, updateFractal, deleteFractal,
    addLine, updateLine, deleteLine,
    addProduct, updateProduct, viewRevisions, prodSearch, prodPage,
    exportProductCSVTemplate, importProductCSV,
  };
})();

window.Admin = Admin;

// ═══════════════════════════════════════════════════════
//  SHIFT SLOTS
// ═══════════════════════════════════════════════════════
const Slots = (() => {
  let _draft = null;  // { A:[], B:[], C:[] }

  function $(id) { return document.getElementById(id); }

  async function render() {
    const box = $('slot-box');
    if (!box) return;

    if (!_draft) {
      box.innerHTML = '<div class="alert">Loading…</div>';
      try {
        const ivs = await API.MasterAPI.getShiftIntervals();
        // Dynamic shift codes: whatever the plant defines (A, B, C, G, N…)
        _draft = Object.keys(ivs).length ? { ...ivs } : { A: [], B: [], C: [] };
      } catch(e) {
        box.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
        return;
      }
    }

    const shiftSummary = (sh) => {
      const sl = _draft[sh]||[];
      const prod  = sl.filter(s=>s.intervalType==='PROD').reduce((a,s)=>a+slotMinutes(`${s.startTime}-${s.endTime}`),0);
      const brk   = sl.filter(s=>s.intervalType==='BREAK').reduce((a,s)=>a+slotMinutes(`${s.startTime}-${s.endTime}`),0);
      return `<div class="alert">Shift ${sh}: <b>${prod}</b> prod min / <b>${brk}</b> break min</div>`;
    };

    const slotTable = (sh, type) => {
      const rows = (_draft[sh]||[]).filter(s=>s.intervalType===type);
      if (!rows.length) return `<div style="color:#64748b;font-size:12px;margin:6px 0">No ${type} slots. Click + to add.</div>`;
      return `<div class="tbl-wrap"><table>
        <tr><th>Start</th><th>End</th><th>Duration</th><th>Remark</th><th>Action</th></tr>
        ${rows.map((s,i) => `<tr class="${s._deleted?'deleted':''}">
          <td><input type="time" value="${esc(s.startTime)}" class="field__input" data-onchange="Slots._update('${sh}','${s.id}','startTime',this.value)"></td>
          <td><input type="time" value="${esc(s.endTime)}" class="field__input" data-onchange="Slots._update('${sh}','${s.id}','endTime',this.value)"></td>
          <td>${slotMinutes(`${s.startTime}-${s.endTime}`)} min</td>
          <td><input type="text" value="${esc(s.remark||'')}" class="field__input" data-onchange="Slots._update('${sh}','${s.id}','remark',this.value)" placeholder="Remark (optional)"></td>
          <td><button class="btn btn--danger btn--xs" data-onclick="Slots._toggle('${sh}','${s.id}')">${s._deleted?'Undo':'Remove'}</button></td>
        </tr>`).join('')}
      </table></div>`;
    };

    box.innerHTML = `
      <div class="draft-bar">
        <span><b>Draft Mode</b> — changes are temporary until you click Save.</span>
        <div style="display:flex;gap:6px">
          <button class="btn btn--sm" data-onclick="Slots.addShift()">➕ Add Shift</button>
          <button class="btn btn--success" data-onclick="Slots.save()">Save All Slots</button>
          <button class="btn" data-onclick="Slots.cancel()">Cancel</button>
        </div>
      </div>
      ${Object.keys(_draft).sort().map(sh=>`
        <div class="card">
          <div class="page-hdr">
            <h2 style="font-size:16px">Shift ${sh}</h2>
            <div style="display:flex;gap:6px">
              <button class="btn btn--primary btn--sm" data-onclick="Slots.addSlot('${sh}','PROD')">+ Production</button>
              <button class="btn btn--sm" data-onclick="Slots.addSlot('${sh}','BREAK')">+ Break</button>
            </div>
          </div>
          ${shiftSummary(sh)}
          <div class="section-head">Production Slots</div>${slotTable(sh,'PROD')}
          <div class="section-head" style="margin-top:10px">Break Slots</div>${slotTable(sh,'BREAK')}
        </div>`).join('')}`;
  }

  function _update(sh, id, field, val) {
    const slot = (_draft[sh]||[]).find(s=>s.id===id);
    if (slot) { slot[field]=val; render(); }
  }
  function _toggle(sh, id) {
    const slot = (_draft[sh]||[]).find(s=>s.id===id);
    if (slot) { slot._deleted = !slot._deleted; render(); }
  }
  /** Add a new shift code (e.g. G for General — overlapping times with
   *  other shifts are fine: entries are kept separate per shift code and
   *  day-level reports simply sum all shifts). */
  function addShift() {
    let code = prompt('New shift code (e.g. G for General shift):');
    if (!code) return;
    code = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,8}$/.test(code)) { Toast.err('Shift code: 1–8 letters/numbers.'); return; }
    if (_draft[code]) { Toast.err(`Shift ${code} already exists.`); return; }
    _draft[code] = [];
    render();
    Toast.ok(`Shift ${code} added — define its intervals and Save.`);
  }

  function addSlot(sh, type) {
    if (!_draft) return;
    _draft[sh] = _draft[sh]||[];
    _draft[sh].push({ id: uid('s'), startTime:'06:00', endTime:'07:00', intervalType:type, remark:'' });
    render();
  }

  async function save() {
    if (!_draft) return;
    try {
      for (const sh of Object.keys(_draft)) {
        const ivs = (_draft[sh]||[]).filter(s=>!s._deleted);
        await API.MasterAPI.bulkSaveIntervals(sh, ivs.map(s=>({ id:s.id, startTime:s.startTime, endTime:s.endTime, intervalType:s.intervalType, remark:s.remark||'' })));
      }
      Toast.ok('Shift slots saved.');
      _draft = null;
      await AppState.loadMasters();
      render();
    } catch(e) { Toast.err('Save failed: ' + e.message); }
  }

  function cancel() { _draft = null; render(); }

  return { render, save, cancel, addSlot, addShift, _update, _toggle };
})();

window.Slots = Slots;

// ═══════════════════════════════════════════════════════
//  DOWNTIME CATEGORIES
// ═══════════════════════════════════════════════════════
const DTCat = (() => {
  let _draft = null;

  function $(id) { return document.getElementById(id); }

  async function render() {
    const box = $('dt-box');
    if (!box) return;
    if (!_draft) {
      box.innerHTML = '<div class="alert">Loading…</div>';
      try {
        const cats = await API.MasterAPI.getDTCats();
        _draft = cats.map(c => ({ ...c }));
      } catch(e) { box.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`; return; }
    }

    box.innerHTML = `
      <div class="draft-bar">
        <span><b>Draft Mode</b> — changes are temporary until Save.</span>
        <div style="display:flex;gap:6px">
          <button class="btn btn--success" data-onclick="DTCat.save()">Save Categories</button>
          <button class="btn" data-onclick="DTCat.cancel()">Cancel</button>
        </div>
      </div>
      <div class="card">
        <div class="card__title">Downtime Category Master</div>
        <button class="btn btn--primary btn--sm" data-onclick="DTCat.add()">+ Add Category</button>
        <div class="tbl-wrap" style="margin-top:8px"><table>
          <tr><th>#</th><th>Category Name</th><th>Department</th><th title="Planned stoppages (breaks, scheduled maintenance, meetings) do NOT count as OEE availability loss">Type</th><th>Status</th><th>Action</th></tr>
          ${_draft.map((c,i) => `<tr class="${c._deleted?'deleted':''}">
            <td>${i+1}</td>
            <td><input value="${esc(c.name||'')}" class="field__input" data-onchange="DTCat._set(${i},'name',this.value)"></td>
            <td><input value="${esc(c.department||'')}" class="field__input" placeholder="Department" data-onchange="DTCat._set(${i},'department',this.value)"></td>
            <td><select class="field__select" data-onchange="DTCat._set(${i},'isPlanned',this.value==='true')" style="${c.isPlanned?'background:#ecfdf5':''}">
              <option value="false" ${!c.isPlanned?'selected':''}>Unplanned (loss)</option>
              <option value="true"  ${c.isPlanned?'selected':''}>Planned (excluded)</option>
            </select></td>
            <td><select class="field__select" data-onchange="DTCat._set(${i},'isActive',this.value==='true')">
              <option value="true"  ${c.isActive!==false?'selected':''}>Active</option>
              <option value="false" ${c.isActive===false?'selected':''}>Inactive</option>
            </select></td>
            <td><button class="btn btn--danger btn--xs" data-onclick="DTCat._toggle(${i})">${c._deleted?'Undo':'Remove'}</button></td>
          </tr>`).join('')}
        </table></div>
        <div class="alert" style="margin-top:8px">Edit names directly in the table. Remove is draft-only until Save.</div>
      </div>`;
  }

  function _set(i, field, val) { if (_draft) _draft[i][field] = val; }
  function _toggle(i) { if (_draft) { _draft[i]._deleted = !_draft[i]._deleted; render(); } }
  function add() {
    if (!_draft) _draft = [];
    // _isNew flag tells save() to POST (create) not PUT (update)
    _draft.push({ id: uid('dt'), name:'New Category', department:'', isActive:true, isPlanned:false, _isNew:true });
    render();
  }

  async function save() {
    if (!_draft) return;
    try {
      const toSave   = _draft.filter(c => !c._deleted);
      const toDelete = _draft.filter(c => c._deleted && c.id && !c._isNew);
      for (const c of toDelete) await API.MasterAPI.deleteDTCat(c.id);
      for (const c of toSave) {
        if (c._isNew) {
          await API.MasterAPI.createDTCat({ name:c.name, department:c.department, isActive:c.isActive, isPlanned:!!c.isPlanned });
        } else {
          await API.MasterAPI.updateDTCat(c.id, { name:c.name, department:c.department, isActive:c.isActive, isPlanned:!!c.isPlanned });
        }
      }
      Toast.ok('Downtime categories saved.');
      _draft = null;
      await AppState.loadMasters();
      render();
    } catch(e) { Toast.err('Save failed: ' + e.message); }
  }

  function cancel() { _draft = null; render(); }

  return { render, save, cancel, add, _set, _toggle };
})();

window.DTCat = DTCat;

// ═══════════════════════════════════════════════════════
//  AUDIT & DB HEALTH
// ═══════════════════════════════════════════════════════
const DBX = (() => {
  let _auditOffset = 0;

  function $(id) { return document.getElementById(id); }

  async function health() {
    const box = $('db-health-box');
    if (!box) return;
    try {
      const h = await API.AdminAPI.getHealth();
      box.innerHTML = `<div class="card__title">Database Health</div>
        <div class="tbl-wrap"><table class="health-table">
          <tr><td>Adapter</td><td>${esc(h.adapter)}</td></tr>
          <tr><td>DB Path</td><td><code>${esc(h.dbPath||'')}</code></td></tr>
          <tr><td>Fractals</td><td>${h.fractals}</td></tr>
          <tr><td>Lines</td><td>${h.lines}</td></tr>
          <tr><td>Products</td><td>${h.products}</td></tr>
          <tr><td>Plans</td><td>${h.plans}</td></tr>
          <tr><td>Production Slots</td><td>${h.productionSlots}</td></tr>
          <tr><td>Audit Events</td><td>${h.auditEvents}</td></tr>
          <tr><td>Checked At</td><td>${h.checkedAt}</td></tr>
        </table></div>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn btn--danger btn--sm" data-onclick="DBX.clearProductionDialog()">⚠ Clear Production Data</button>
          <button class="btn btn--sm" data-onclick="DBX.health()">↺ Refresh</button>
        </div>`;
    } catch(e) { box.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`; }
  }

  const AUDIT_PAGE = 50;

  async function audit() {
    _auditOffset = 0;
    const box = $('audit-box');
    if (!box) return;
    box.innerHTML = '<div class="alert">Loading audit log…</div>';
    try {
      // 50 rows on first paint keeps the screen instant; "Load more"
      // pulls the next 50 on demand.
      const r = await API.AdminAPI.getAudit({ limit: AUDIT_PAGE, offset: 0 });
      box.innerHTML = `<div class="tbl-wrap tbl-scroll"><table>
        <thead><tr><th>Timestamp</th><th>User</th><th>Action</th><th>Detail</th><th>Role</th></tr></thead>
        <tbody>
        ${(r.rows||[]).map(a=>`<tr>
          <td style="font-size:11px;white-space:nowrap">${esc(a.ts)}</td>
          <td style="font-weight:700">${esc(a.username||'—')}</td>
          <td><b>${esc(a.act)}</b></td>
          <td>${esc(a.detail||'')}</td>
          <td>${esc(a.userRole||'')}</td>
        </tr>`).join('')}
        ${!r.rows?.length?'<tr><td colspan="5" style="color:#64748b">No audit entries.</td></tr>':''}
        </tbody>
      </table></div>`;
      $('audit-load-more-btn').style.display = r.total > AUDIT_PAGE ? 'inline-flex' : 'none';
      _auditOffset = AUDIT_PAGE;
    } catch(e) { box.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`; }
  }

  async function loadMore() {
    const box = $('audit-box');
    if (!box) return;
    try {
      const r = await API.AdminAPI.getAudit({ limit: AUDIT_PAGE, offset: _auditOffset });
      const newRows = (r.rows||[]).map(a=>`<tr>
        <td style="font-size:11px;white-space:nowrap">${esc(a.ts)}</td>
        <td style="font-weight:700">${esc(a.username||'—')}</td>
        <td><b>${esc(a.act)}</b></td>
        <td>${esc(a.detail||'')}</td>
        <td>${esc(a.userRole||'')}</td>
      </tr>`).join('');
      const tbl = box.querySelector('tbody') || box.querySelector('table');
      if (tbl) tbl.insertAdjacentHTML('beforeend', newRows);
      _auditOffset += AUDIT_PAGE;
      if (_auditOffset >= r.total) $('audit-load-more-btn').style.display = 'none';
    } catch(e) { Toast.err(e.message); }
  }

  function clearProductionDialog() {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal">
        <h2 class="modal__title">⚠ Clear Production Data</h2>
        <p class="modal__sub">This permanently deletes all production slots, items, and downtime events. Master data is preserved.</p>
        <div class="field" style="margin-top:10px">
          <label><input type="checkbox" id="clr-plans"> Also clear Plans</label>
        </div>
        <div class="field" style="margin-top:6px">
          <label><input type="checkbox" id="clr-audit"> Also clear Audit Log</label>
        </div>
        <div class="modal__actions">
          <button class="btn" data-onclick="this.closest('.modal-overlay').remove()">Cancel</button>
          <button class="btn btn--danger" data-onclick="DBX._confirmClear(this)">Delete All Production Data</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
  }

  async function _confirmClear(btn) {
    const clearPlans = document.getElementById('clr-plans')?.checked || false;
    const clearAudit = document.getElementById('clr-audit')?.checked || false;
    btn.closest('.modal-overlay').remove();
    try {
      const r = await API.AdminAPI.clearProduction({ confirm: true, clearPlans, clearAudit });
      Toast.ok('Production data cleared: ' + JSON.stringify(r.cleared));
      health();
      audit();
    } catch(e) { Toast.err(e.message); }
  }

  return { health, audit, loadMore, clearProductionDialog, _confirmClear };
})();

window.DBX = DBX;

// ═══════════════════════════════════════════════════════
//  DEFECT CATEGORIES (for Not-OK breakdown in operator)
//  Stored in localStorage — no backend table needed.
//  Key: ProTrackDefectCats  →  JSON array of strings
// ═══════════════════════════════════════════════════════
const DefectCat = (() => {
  const STORAGE_KEY = 'ProTrackDefectCats';

  const DEFAULTS = [
    'Dimensional Out of Spec',
    'Surface Defect / Scratch',
    'Assembly Error',
    'Wrong Part / Mismatch',
    'Weld Defect',
    'Leak / Seal Failure',
    'Electrical Fault',
    'Paint / Coating Defect',
    'Material Defect',
    'Operator Error',
    'Machine Defect',
    'Others',
  ];

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch(_) {}
    return [...DEFAULTS];
  }

  function save(cats) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cats));
  }

  // Expose globally so operator.js can read it
  function getAll() { return load(); }

  let _draft = null;

  function $ (id) { return document.getElementById(id); }

  function render() {
    const box = $('defcat-box');
    if (!box) return;
    if (!_draft) _draft = load();

    box.innerHTML = `
      <div class="draft-bar">
        <span><b>Draft Mode</b> — changes are temporary until Save.</span>
        <div style="display:flex;gap:6px">
          <button class="btn btn--success" data-onclick="DefectCat.saveAll()">Save Categories</button>
          <button class="btn" data-onclick="DefectCat.cancel()">Cancel</button>
        </div>
      </div>
      <div class="card">
        <div class="card__title">Not-OK Defect Categories</div>
        <div class="alert alert--info" style="margin-bottom:10px">
          These categories appear in the operator Not-OK breakdown modal. Add, edit or remove as needed.
          Changes take effect immediately after Save.
        </div>
        <button class="btn btn--primary btn--sm" data-onclick="DefectCat.add()">＋ Add Category</button>
        <div class="tbl-wrap" style="margin-top:10px"><table>
          <tr><th>#</th><th>Defect Category Name</th><th>Action</th></tr>
          ${_draft.map((name, i) => `<tr class="${name===null?'deleted':''}">
            <td>${i+1}</td>
            <td>${name===null
              ? '<span style="text-decoration:line-through;color:#94a3b8">Removed</span>'
              : `<input value="${esc(name)}" class="field__input"
                  data-oninput="DefectCat._set(${i},this.value)"
                  style="max-width:400px">`}
            </td>
            <td>
              ${name===null
                ? `<button class="btn btn--sm btn--xs" data-onclick="DefectCat._restore(${i})">Undo</button>`
                : `<button class="btn btn--danger btn--xs" data-onclick="DefectCat._remove(${i})">Remove</button>`}
            </td>
          </tr>`).join('')}
        </table></div>
        <div class="alert" style="margin-top:8px">
          Removed categories are highlighted. Click Undo to restore before saving.
        </div>
      </div>`;
  }

  function add() {
    if (!_draft) _draft = load();
    _draft.push('New Defect Category');
    render();
    // Focus the new input
    setTimeout(() => {
      const inputs = document.querySelectorAll('#defcat-box .field__input');
      inputs[inputs.length-1]?.focus();
      inputs[inputs.length-1]?.select();
    }, 50);
  }

  function _set(i, val) { if (_draft) _draft[i] = val; }
  function _remove(i)   { if (_draft) { _draft[i] = null; render(); } }
  function _restore(i)  { if (_draft) { _draft[i] = load()[i] || 'Restored Category'; render(); } }

  function saveAll() {
    if (!_draft) return;
    const clean = _draft.filter(x => x !== null && String(x).trim() !== '');
    if (!clean.length) { Toast.err('At least one category is required.'); return; }
    save(clean);
    _draft = null;
    Toast.ok('Defect categories saved.');
    render();
  }

  function cancel() { _draft = null; render(); }

  return { render, add, saveAll, cancel, getAll, _set, _remove, _restore };
})();

window.DefectCat = DefectCat;

// ═══════════════════════════════════════════════════════
//  JSON IMPORT (from prototype files)
// ═══════════════════════════════════════════════════════
const ImportJSON = (() => {
  let _masterData  = null;
  let _currentData = null;

  function $(id) { return document.getElementById(id); }

  function _readFile(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => { try { resolve(JSON.parse(r.result)); } catch(e) { reject(e); } };
      r.onerror = () => reject(new Error('File read error'));
      r.readAsText(file);
    });
  }

  function bindMasterFile() {
    const el = $('import-master-file');
    if (!el) return;
    el.onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        _masterData = await _readFile(f);
        $('import-master-name').textContent = `✓ ${f.name}`;
        _checkReady();
      } catch(ex) { Toast.err('Invalid JSON: ' + ex.message); }
    };
  }

  function bindCurrentFile() {
    const el = $('import-current-file');
    if (!el) return;
    el.onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        _currentData = await _readFile(f);
        $('import-current-name').textContent = `✓ ${f.name}`;
        _checkReady();
      } catch(ex) { Toast.err('Invalid JSON: ' + ex.message); }
    };
  }

  function _checkReady() {
    const btn = $('import-run-btn');
    if (btn) btn.disabled = !(_masterData || _currentData);
  }

  async function run() {
    if (!_masterData && !_currentData) { Toast.err('Load at least one JSON file.'); return; }
    const box = $('import-result');
    if (box) box.innerHTML = '<div class="alert">Importing…</div>';
    try {
      const r = await API.AdminAPI.importJson({ master: _masterData, current: _currentData });
      if (box) box.innerHTML = `<div class="alert alert--ok">
        <b>Import complete!</b><br>
        ${Object.entries(r.report?.created||{}).map(([k,v])=>`${k}: <b>${v}</b> created`).join(' | ')}
      </div>`;
      Toast.ok('Import successful. Reloading master data…');
      await AppState.loadMasters();
    } catch(e) {
      if (box) box.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
      Toast.err('Import failed: ' + e.message);
    }
  }

  function init() {
    bindMasterFile();
    bindCurrentFile();
    const btn = $('import-run-btn');
    if (btn) btn.addEventListener('click', run);
  }

  return { init };
})();

window.ImportJSON = ImportJSON;
