'use strict';
/**
 * ProTrack Enterprise — Plan Module (PPC)
 * CSV upload, manual entry, plan view with inline edit/remove.
 */
const Plan = (() => {
  let _editingId   = null;
  let _csvDraft    = [];   // pending CSV rows before commit

  function $ (id) { return document.getElementById(id); }

  // ─── CSV Template ────────────────────────────────
  function template() {
    dl('production-plan-template.csv',
      'Date,LineName,PartNumber,Sequence,PlannedQty\n' + today() + ',Line Name,PartNumber,1,45\n',
      'text/csv');
  }

  // ─── Normalise CSV lookup ─────────────────────────
  function _normKey(s) { return String(s||'').toLowerCase().replace(/[^a-z0-9]/g,''); }
  function _findLine(txt) {
    const k = _normKey(txt);
    return AppState.lines.find(l => _normKey(l.name)===k || _normKey(l.id)===k) || null;
  }
  function _findProduct(txt) {
    const k = _normKey(txt);
    return AppState.products.find(p => _normKey(p.partNumber)===k || _normKey(p.name)===k || _normKey(p.id)===k) || null;
  }

  // ─── Load CSV file ────────────────────────────────
  function loadCSV(e) {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const records  = csvParse(r.result);
        const draft = [], rejected = [];
        records.forEach((o, rowNo) => {
          const h = o.ix, c = o.c;
          const csvV = (aliases) => { const idx = h(aliases); return idx >= 0 ? String(c[idx]||'').trim() : ''; };
          const rawDate = csvV(['Date','PlanDate','ProductionDate']);
          const rawLine = csvV(['LineName','Line Name','Line','LineCode','Cell']);
          const rawPart = csvV(['PartNumber','Part Number','ProductID','PartNo','Product','ProductCode']);
          const rawSeq  = csvV(['Sequence','Seq','SeqNo']) || '1';
          const rawQty  = csvV(['PlannedQty','Planned Qty','PlanQty','Plan Qty','Qty','Quantity']);
          const date    = parsePlanDate(rawDate);
          const line    = _findLine(rawLine);
          const prod    = _findProduct(rawPart);
          const seq     = num(rawSeq, 1);
          const qty     = num(String(rawQty).replace(/,/g,''), 0);
          if (date && line && prod && qty > 0) {
            draft.push({ date, lineId: line.id, productId: prod.id, sequence: seq, plannedQty: qty });
          } else {
            rejected.push(`Row ${rowNo+2}: ${[
              !date ? 'Date invalid' : '',
              !line ? `Line not found: ${rawLine||'(blank)'}` : '',
              !prod ? `Product not found: ${rawPart||'(blank)'}` : '',
              !(qty>0) ? `Qty invalid: ${rawQty||'(blank)'}` : ''
            ].filter(Boolean).join(' | ')}`);
          }
        });

        _csvDraft = draft;
        const box = $('plan-csv-preview');
        if (!box) return;
        box.innerHTML = `
          <div class="card">
            <div class="card__title">CSV Preview — ${draft.length} valid rows, ${rejected.length} rejected</div>
            ${rejected.length ? `<div class="alert alert--warn">${rejected.map(r=>esc(r)).join('<br>')}</div>` : ''}
            ${draft.length ? `
              <div class="tbl-wrap"><table>
                <tr><th>Date</th><th>Line</th><th>Product</th><th>Seq</th><th>Qty</th></tr>
                ${draft.slice(0,20).map(p=>`<tr>
                  <td>${esc(p.date)}</td>
                  <td>${esc(AppState.lineName(p.lineId))}</td>
                  <td>${esc(AppState.productById(p.productId)?.partNumber||p.productId)}</td>
                  <td>${p.sequence}</td><td>${p.plannedQty}</td></tr>`).join('')}
                ${draft.length>20?`<tr><td colspan="5" style="color:#64748b">…${draft.length-20} more rows</td></tr>`:''}
              </table></div>
              <button class="btn btn--success" style="margin-top:8px" data-onclick="Plan.commitCSV()">✓ Import ${draft.length} rows</button>
              <button class="btn" style="margin-left:6px" data-onclick="Plan.cancelCSV()">Cancel</button>` : `<div class="alert">No valid rows found.</div>`}
          </div>`;
        Toast.info(`CSV parsed: ${draft.length} valid, ${rejected.length} rejected.`);
      } catch(ex) {
        Toast.err('CSV parse error: ' + ex.message);
      }
      e.target.value = '';
    };
    r.readAsText(f);
  }

  async function commitCSV(replace = false) {
    if (!_csvDraft.length) { Toast.err('No CSV data to import.'); return; }
    try {
      const r = await API.ProductionAPI.csvImportPlans(_csvDraft, replace);
      Toast.ok(`Plan imported: ${r.total} rows, ${r.groups} date-line groups.`);
      _csvDraft = [];
      $('plan-csv-preview').innerHTML = '';
      render();
      view();
    } catch(e) {
      // Manual plans already exist for day/line combos in this CSV —
      // never overwrite silently; show exactly what would be replaced.
      if (e.code === 'PLAN_EXISTS') {
        const list = (e.data.conflicts || [])
          .map(c => `  • ${c.date}  ${AppState.lineName(c.lineId)}  (${c.existingRows} existing row${c.existingRows > 1 ? 's' : ''})`)
          .join('\n');
        const ok = confirm(
          `Plans already exist for:\n\n${list}\n\n` +
          `Importing will REPLACE the entire plan for these day/line combinations ` +
          `(including manually entered rows).\n\nReplace them with the CSV?`);
        if (ok) return commitCSV(true);
        Toast.info('Import cancelled — existing plans kept.');
        return;
      }
      Toast.err('CSV import failed: ' + e.message);
    }
  }

  function cancelCSV() { _csvDraft = []; if ($('plan-csv-preview')) $('plan-csv-preview').innerHTML = ''; }

  // ─── Manual add ──────────────────────────────────
  async function add() {
    const date      = $('pl-date')?.value;
    const lineId    = $('pl-line')?.value;
    const productId = $('pl-prod')?.value;
    const sequence  = num($('pl-seq')?.value, 1);
    const plannedQty = num($('pl-qty')?.value, 0);
    if (!date)      { Toast.err('Select a date.');    return; }
    if (!lineId)    { Toast.err('Select a line.');    return; }
    if (!productId) { Toast.err('Select a product.'); return; }
    if (!plannedQty){ Toast.err('Enter planned qty > 0.'); return; }
    try {
      await API.ProductionAPI.addPlan({ date, lineId, productId, sequence, plannedQty });
      Toast.ok('Plan saved.');
      $('pl-qty').value = '';
      render();
      view();
    } catch(e) {
      Toast.err('Save failed: ' + e.message);
    }
  }

  // ─── Render plan-box (PPC Plan upload page) ──────
  async function render() {
    const date   = $('pl-date')?.value;
    const lineId = $('pl-line')?.value;
    const box    = $('plan-box');
    if (!box || !date || !lineId) return;
    try {
      const rows = await API.ProductionAPI.getPlans({ date, lineId });
      box.innerHTML = rows.length ? _planTable(rows, false) : '<div class="alert">No plan for this date/line.</div>';
    } catch(e) {
      box.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
    }
  }

  // ─── Plan View page ───────────────────────────────
  /** Selecting a fractal narrows the Plan View line dropdown. */
  function fractalChange() {
    const fid = $('pv-fractal')?.value || '';
    const sel = $('pv-line');
    if (!sel) return;
    const cur = sel.value;
    const lines = (AppState.lines || []).filter(l => !fid || l.fractalId === fid);
    sel.innerHTML = '<option value="">All Lines</option>'
      + lines.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
    sel.value = lines.some(l => l.id === cur) ? cur : '';
  }

  async function view() {
    const box  = $('plan-view-box');
    if (!box) return;
    const from = $('pv-from')?.value;
    const to   = $('pv-to')?.value || from;
    const lineId  = $('pv-line')?.value;
    const fractal = $('pv-fractal')?.value;
    if (!from) { box.innerHTML = '<div class="alert">Select date range.</div>'; return; }
    box.innerHTML = '<div class="alert">Loading…</div>';
    try {
      const params = { from, ...(to ? { to } : {}), ...(lineId ? { lineId } : {}),
                       ...(fractal ? { fractalId: fractal } : {}) };
      const rows   = await API.ProductionAPI.getPlans(params);
      box.innerHTML = rows.length ? _planTable(rows, true) : '<div class="alert">No plan rows found.</div>';
    } catch(e) {
      box.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
    }
  }

  function _planTable(rows, allowEdit) {
    return `<div class="card"><input class="field__input" placeholder="🔍 Filter…" style="max-width:230px;margin-bottom:8px" data-oninput="TableFilter.apply(this)">
      <div class="tbl-wrap"><table>
      <tr><th>Date</th><th>Fractal</th><th>Line</th><th>Seq</th><th>Part Number</th><th>Product</th><th>Planned Qty</th>${allowEdit ? '<th>Action</th>' : ''}</tr>
      ${rows.map(p => {
        const prod = AppState.productById(p.productId);
        const isEditable = allowEdit && p.date === today();
        if (_editingId === p.id && isEditable) {
          return `<tr style="background:#eff6ff">
            <td>${esc(p.date)}</td>
            <td>${esc(AppState.fractalByLine(p.lineId))}</td>
            <td>${esc(AppState.lineName(p.lineId))}</td>
            <td><input id="pv-edit-seq-${p.id}" type="number" min="1" value="${p.sequence}" style="width:60px" class="field__input"></td>
            <td colspan="2">
              <select id="pv-edit-prod-${p.id}" class="field__select">
                ${AppState.products.map(pr => `<option value="${esc(pr.id)}" ${pr.id===p.productId?'selected':''}>${esc(pr.partNumber)} – ${esc(pr.name)}</option>`).join('')}
              </select>
            </td>
            <td><input id="pv-edit-qty-${p.id}" type="number" min="0" value="${p.plannedQty}" style="width:80px" class="field__input"></td>
            <td>
              <button class="btn btn--success btn--xs" data-onclick="Plan.saveEdit('${p.id}')">Save</button>
              <button class="btn btn--xs" data-onclick="Plan.cancelEdit()">Cancel</button>
            </td>
          </tr>`;
        }
        return `<tr>
          <td>${esc(p.date)}</td>
          <td>${esc(AppState.fractalByLine(p.lineId))}</td>
          <td>${esc(AppState.lineName(p.lineId))}</td>
          <td>${p.sequence}</td>
          <td><b>${esc(prod?.partNumber||p.productId)}</b></td>
          <td>${esc(prod?.name||'')}</td>
          <td>${p.plannedQty}</td>
          ${allowEdit ? `<td>${isEditable
            ? `<button class="btn btn--primary btn--xs" data-onclick="Plan.edit('${p.id}')">Edit</button>
               <button class="btn btn--danger btn--xs" data-onclick="Plan.remove('${p.id}')">Remove</button>`
            : '<span class="pill" style="font-size:10px">Locked</span>'}</td>` : ''}
        </tr>`;
      }).join('')}
    </table></div></div>`;
  }

  function edit(id) { _editingId = id; view(); }
  function cancelEdit() { _editingId = null; view(); }

  async function saveEdit(id) {
    const prod = $(`pv-edit-prod-${id}`)?.value;
    const qty  = num($(`pv-edit-qty-${id}`)?.value, 0);
    const seq  = num($(`pv-edit-seq-${id}`)?.value, 1);
    if (!prod)     { Toast.err('Select product.');         return; }
    if (!(qty > 0)){ Toast.err('Planned qty must be > 0.'); return; }
    if (!(seq >= 1)){ Toast.err('Sequence must be 1 or higher.'); return; }
    try {
      await API.ProductionAPI.updatePlan(id, { productId: prod, sequence: seq, plannedQty: qty });
      _editingId = null;
      Toast.ok('Plan updated.');
      view();
    } catch (e) {
      // Server rejects duplicate sequences with a clear message
      Toast.err(e.message);
    }
    _editingId = null;
    view();
  }

  async function remove(id) {
    if (!confirm('Remove this plan row?')) return;
    try {
      await API.ProductionAPI.deletePlan(id);
      Toast.ok('Plan row removed.');
      render();
      view();
    } catch(e) {
      Toast.err('Remove failed: ' + e.message);
    }
  }

  async function exportPlan() {
    const from = $('pv-from')?.value;
    const to   = $('pv-to')?.value || from;
    if (!from) { Toast.err('Select date range.'); return; }
    try {
      const rows = await API.ProductionAPI.getPlans({ from, ...(to ? { to } : {}) });
      const header = 'Date,Fractal,Line,Sequence,PartNumber,ProductName,PlannedQty\n';
      const body   = rows.map(p => {
        const prod = AppState.productById(p.productId);
        return [p.date, AppState.fractalByLine(p.lineId), AppState.lineName(p.lineId), p.sequence,
          prod?.partNumber||p.productId, prod?.name||'', p.plannedQty].map(csvCell).join(',');
      }).join('\n');
      dl(`plan_export_${from}_to_${to||from}.csv`, header + body, 'text/csv');
      Toast.ok('Plan exported.');
    } catch(e) {
      Toast.err('Export failed: ' + e.message);
    }
  }

  return { template, loadCSV, commitCSV, cancelCSV, add, render, view, edit, cancelEdit, saveEdit, remove, exportPlan , fractalChange };
})();

window.Plan = Plan;
