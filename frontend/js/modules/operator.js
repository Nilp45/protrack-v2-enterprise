'use strict';
/**
 * ProTrack Enterprise — Operator Module
 * Collapsible hour cards · Multi-category Not-OK breakdown · Unplanned Product
 *
 * Not-OK storage format (nokRemark field, JSON string):
 *   [{ "category": "Dimensional Out of Spec", "qty": 10 }, { "category": "Surface Defect", "qty": 5 }]
 *   Total actualNotOk = sum of all qty values in the array.
 */

// Defect categories are managed in Admin → Defect Cats
// Falls back to defaults if DefectCat module not yet loaded
function getNokCategories() {
  try { return DefectCat.getAll(); } catch(_) {}
  return ['Dimensional Out of Spec','Surface Defect / Scratch','Assembly Error',
    'Wrong Part / Mismatch','Weld Defect','Leak / Seal Failure','Electrical Fault',
    'Paint / Coating Defect','Material Defect','Operator Error','Machine Defect','Others'];
}

// Parse nokRemark JSON → array of {category, qty}
function parseNokBreakdown(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(x => ({ category: String(x.category||''), qty: num(x.qty) })).filter(x=>x.category && x.qty>0);
  } catch(_) {}
  // Legacy: plain string → wrap as single entry
  if (typeof raw === 'string' && raw.trim()) {
    const cat = raw.includes('|') ? raw.split('|')[0] : raw;
    return [{ category: cat, qty: 1 }];
  }
  return [];
}

function nokBreakdownTotal(breakdown) {
  return breakdown.reduce((a, x) => a + num(x.qty), 0);
}

function nokBreakdownLabel(breakdown) {
  if (!breakdown.length) return '—';
  return breakdown.map(x => x.category + ': ' + x.qty).join(' · ');
}

const Op = (() => {
  let _allocation = {};
  let _priorAdjusted = false;
  let _savedSlots = [];
  let _prodSlots  = [];
  let _collapsed  = {};

  const _sel = id => document.getElementById(id);
  const _key = slot => String(slot).replace(/\W/g, '_');

  function updateDTTotal(key) {
    const st  = _sel('dtstart-'+key)?.value;
    const en  = _sel('dtend-'+key)?.value;
    const out = _sel('dttotal-'+key);
    const warn= _sel('dtwarn-'+key);
    const m   = (st && en) ? minuteDiff(st, en) : 0;
    if (out)  out.value        = m ? m+' min' : '';
    if (warn) warn.textContent = (st && en && m<=0) ? '⚠ Check start/end time.' : '';
  }

  function _toggleCollapse(key) {
    _collapsed[key] = !_collapsed[key];
    const body = _sel('hcard-body-'+key);
    const icon = _sel('hcard-icon-'+key);
    if (body) body.style.display = _collapsed[key] ? 'none' : 'block';
    if (icon) icon.textContent   = _collapsed[key] ? '▶' : '▼';
    const sv = document.getElementById(`hcard-save-${key}`);
    if (sv) sv.style.display = _collapsed[key] ? 'none' : 'inline-flex';
  }

  function _toggleDT(key) {
    const p = _sel('dt-panel-'+key);
    if (!p) return;
    const open = p.style.display !== 'block';
    p.style.display = open ? 'block' : 'none';
    const b = _sel('dt-toggle-'+key);
    if (b) b.innerHTML = open ? '▲ Hide Downtime' : (b.dataset.hasdt==='1'?'⚠ Downtime — View / Edit':'＋ Add Downtime');
  }
  function _dtUpdate(key) { updateDTTotal(key); }

  // ── Not-OK Breakdown Modal ────────────────────────────────────────────────
  // Opens a modal showing a table of defect categories + qty fields.
  // The hidden field `nkbrk-${key}-${i}` stores JSON [{category,qty},...].
  // `actualNotOk` is auto-computed as the sum.
  function _nokBreakdown(key, i, isNew, rid) {
    const storageId = isNew
      ? (rid === 'u' ? `u-nkbrk-${key}-${i}` : `new-u-nkbrk-${key}-${rid}`)
      : `nkbrk-${key}-${i}`;
    const nqId = isNew
      ? (rid === 'u' ? `u-nq-${key}-${i}` : `new-u-nq-${key}-${rid}`)
      : `nq-${key}-${i}`;
    const lblId = isNew
      ? (rid === 'u' ? `u-nkbrk-${key}-${i}-lbl` : `new-u-nkbrk-${key}-${rid}-lbl`)
      : `nkbrk-${key}-${i}-lbl`;

    const existing = parseNokBreakdown(_sel(storageId)?.value);
    // Pre-fill map from existing
    const existMap = {};
    for (const e of existing) existMap[e.category] = e.qty;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal" style="max-width:500px">
        <h2 class="modal__title">🔴 Not-OK Defects</h2>
        <p class="modal__sub">Enter quantity for each defect type. Leave 0 for none. Total will auto-update.</p>
        <div style="max-height:340px;overflow-y:auto;border:1px solid #dde3ef;border-radius:8px;margin-bottom:12px">
          <table style="width:100%;border-collapse:collapse">
            <tr style="background:#f8fafc;font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b">
              <td style="padding:7px 10px">Defect Category</td>
              <td style="padding:7px 10px;width:100px;text-align:center">Qty</td>
            </tr>
            ${getNokCategories().map((cat, ci) => `
            <tr style="border-top:1px solid #eef2f7;${existMap[cat]>0?'background:#fff1f2':''}">
              <td style="padding:7px 10px;font-size:12px">${esc(cat)}</td>
              <td style="padding:5px 8px;text-align:center">
                <input id="nok-qty-${ci}" type="number" min="0" value="${existMap[cat]||0}"
                  class="field__input" style="width:80px;text-align:center;border-color:${existMap[cat]>0?'#fca5a5':'#d0d9e8'}"
                  data-oninput="Op._nokRecalc()">
              </td>
            </tr>`).join('')}
          </table>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;padding:8px 12px;background:#fff1f2;border-radius:8px;font-weight:800">
          <span>Total Not-OK:</span>
          <span id="nok-modal-total" style="font-size:20px;color:#dc2626">
            ${nokBreakdownTotal(existing)}
          </span>
        </div>
        <div class="modal__actions">
          <button class="btn" data-onclick="this.closest('.modal-overlay').remove()">Cancel</button>
          <button class="btn btn--danger" data-onclick="Op._nokApply('${storageId}','${nqId}','${lblId}')">Apply Defects</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
  }

  /** Live total inside the Defects modal (sums all qty inputs). */
  function _nokRecalc() {
    const totalEl = document.getElementById('nok-modal-total');
    if (!totalEl) return 0;
    const total = Array.from(document.querySelectorAll("[id^='nok-qty-']"))
      .reduce((a, el) => a + (parseInt(el.value, 10) || 0), 0);
    totalEl.textContent = total;
    return total;
  }

  /** Apply Defects: collect per-category quantities, write them back to the
   *  hidden storage field (JSON), the Not-OK field, and the label. */
  function _nokApply(storageId, nqId, lblId) {
    const cats = getNokCategories();
    const rows = [];
    let total = 0;
    cats.forEach((cat, ci) => {
      const q = parseInt(document.getElementById(`nok-qty-${ci}`)?.value, 10) || 0;
      if (q > 0) { rows.push({ category: cat, qty: q }); total += q; }
    });
    const storEl = document.getElementById(storageId);
    const nqEl   = document.getElementById(nqId);
    const lblEl  = document.getElementById(lblId);
    if (storEl) storEl.value = JSON.stringify(rows);
    if (nqEl) { nqEl.value = total; nqEl.style.borderColor = total > 0 ? '#fca5a5' : '#d0d9e8'; }
    if (lblEl) lblEl.textContent = rows.length ? rows.map(r => `${r.category}: ${r.qty}`).join(' · ') : '—';
    document.querySelector('.modal-overlay')?.remove();
  }

  // ── Render shift ──────────────────────────────────────────────────────────
  async function render() {
    const date   = _sel('op-date')?.value;
    const lineId = _sel('op-line')?.value;
    const shift  = _sel('op-shift')?.value || 'A';
    const allSlots = AppState.intervals[shift] || [];
    const prodIvs  = allSlots.filter(iv=>iv.intervalType==='PROD').sort((a,b)=>a.startTime.localeCompare(b.startTime));
    const brkIvs   = allSlots.filter(iv=>iv.intervalType==='BREAK');

    _prodSlots = prodIvs.map(iv=>({ timeSlot:`${iv.startTime}-${iv.endTime}`, availableMinutes:slotMinutes(`${iv.startTime}-${iv.endTime}`) }));
    const shiftProdMin = prodIvs.reduce((a,iv)=>a+slotMinutes(`${iv.startTime}-${iv.endTime}`),0);
    _sel('op-prod-min').textContent  = shiftProdMin;
    _sel('op-break-min').textContent = brkIvs.reduce((a,iv)=>a+slotMinutes(`${iv.startTime}-${iv.endTime}`),0);
    _sel('op-timeline').innerHTML = allSlots.sort((a,b)=>a.startTime.localeCompare(b.startTime)).map((iv,i)=>`
      <div class="timechip timechip--${iv.intervalType==='PROD'?'prod':'break'}">
        <b>H${i+1}</b> ${esc(iv.startTime)}–${esc(iv.endTime)}<br>
        <small>${iv.intervalType} · ${slotMinutes(`${iv.startTime}-${iv.endTime}`)}m</small>
      </div>`).join('');

    const hoursEl = _sel('op-hours');
    if (!date || !lineId) {
      hoursEl.innerHTML = '<div class="alert">Select date, line and shift then click Load Shift.</div>';
      _sel('op-submitted').textContent='—'; _sel('op-pending').textContent='—';
      const sumEl0 = _sel('op-live-summary'); if (sumEl0) sumEl0.innerHTML='';
      return;
    }
    hoursEl.innerHTML = '<div class="alert">Loading…</div>';
    try {
      const [allocData, slotsData, dayPlans, daySlots] = await Promise.all([
        API.ProductionAPI.getAllocation({ date, lineId, shiftCode:shift }),
        API.ProductionAPI.getSlots({ date, lineId, shiftCode:shift }),
        API.ProductionAPI.getPlans({ date, lineId }),
        API.ProductionAPI.getSlots({ date, lineId }),           // whole day
      ]);
      _allocation = allocData.allocation || {};
      _priorAdjusted = !!allocData.priorShiftAdjusted;
      _savedSlots = slotsData || [];
      _sel('op-submitted').textContent = _savedSlots.length;
      _sel('op-pending').textContent   = Math.max(0, _prodSlots.length - _savedSlots.length);
      // Required MP depends only on the QUANTITY planned for the day —
      // not on how many shifts are used to build it. Basis = the plant's
      // standard shift length (setting, else this shift's blueprint).
      const mpBasisMin = num(AppState.standardShiftMinutes, 0) > 0
        ? num(AppState.standardShiftMinutes) : shiftProdMin;
      const sumEl = _sel('op-live-summary');
      if (sumEl) sumEl.innerHTML = _liveSummary(dayPlans || [], daySlots || [], mpBasisMin);
      hoursEl.innerHTML =
        (_priorAdjusted ? '<div class="alert" style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-size:12px;margin-bottom:10px">ℹ Hourly plan below shows the <b>balance remaining for this shift</b> — quantities already produced in earlier shifts today have been deducted. Whole-day progress is in the table above.</div>' : '')
        + _prodSlots.map(slotObj => _hourCard(slotObj, date, shift)).join('');
    } catch(e) {
      hoursEl.innerHTML = `<div class="alert alert--err">Error: ${esc(e.message)}</div>`;
    }
  }

  // ── Live day summary (above the hour cards) ──────────────────────────────
  // Today's plan sequence per model with produced-so-far, Not-OK, remaining,
  // plus the day's total downtime. Uses the SAME attribution rules as the
  // SAR / Plan-vs-Actual reports (per-sequence for multi-sequence parts,
  // unplanned production as its own UP row) so numbers always agree.
  // Refreshes automatically after every hourly save.
  function _liveSummary(plans, slots, mpBasisMin) {
    if (!plans.length && !slots.length) return '';

    // Entries flagged "Unplanned Product" must never be counted toward a
    // plan row — otherwise a part planned elsewhere in the day absorbs
    // them and the plan looks complete when it is not (matches the SAR
    // and Plan-vs-Actual engines).
    const isUP = it => !!it.isUnplanned || num(it.sequence) === 999;
    const byProdOk={}, byProdNok={}, bySeqOk={}, bySeqNok={};
    const upOk={}, upNok={};
    let dtMin=0;
    for (const sl of slots) {
      for (const d of (sl.downtimes||[])) dtMin += num(d.minutes);
      for (const it of (sl.items||[])) {
        const pk=it.productId, sk=`${pk}|${num(it.sequence)}`;
        if (isUP(it)) {
          upOk[pk]=(upOk[pk]||0)+num(it.actualOk);
          upNok[pk]=(upNok[pk]||0)+num(it.actualNotOk);
          continue;
        }
        byProdOk[pk]=(byProdOk[pk]||0)+num(it.actualOk);
        byProdNok[pk]=(byProdNok[pk]||0)+num(it.actualNotOk);
        bySeqOk[sk]=(bySeqOk[sk]||0)+num(it.actualOk);
        bySeqNok[sk]=(bySeqNok[sk]||0)+num(it.actualNotOk);
      }
    }
    const seqCount={};
    for (const p of plans) seqCount[p.productId]=(seqCount[p.productId]||0)+1;

    const matchedOk={}, matchedNok={};
    let totPlan=0, totOk=0, totNok=0, totRem=0, planStdMin=0;
    const rows = [...plans].sort((a,b)=>num(a.sequence)-num(b.sequence)).map(p=>{
      const multi = (seqCount[p.productId]||1) > 1;
      const sk = `${p.productId}|${num(p.sequence)}`;
      const ok  = multi ? (bySeqOk[sk]||0)  : (byProdOk[p.productId]||0);
      const nok = multi ? (bySeqNok[sk]||0) : (byProdNok[p.productId]||0);
      matchedOk[p.productId]=(matchedOk[p.productId]||0)+ok;
      matchedNok[p.productId]=(matchedNok[p.productId]||0)+nok;
      const plan = num(p.plannedQty);
      const rem  = Math.max(0, plan - ok);
      totPlan+=plan; totOk+=ok; totNok+=nok; totRem+=rem;
      const prod = AppState.productById(p.productId);
      planStdMin += num(prod?.ct, 0) * plan;   // Σ(CT × Plan) — standard minutes for the day plan
      const done = ok >= plan && plan > 0;
      return `<tr>
        <td><span class="pill" style="background:#dbeafe;font-weight:800">${p.sequence}</span></td>
        <td><b>${esc(prod?.partNumber||p.productId)}</b> <span style="color:#94a3b8;font-size:11px">${esc(prod?.name||'')}</span></td>
        <td style="text-align:right">${plan}</td>
        <td style="text-align:right;font-weight:800;color:${done?'#059669':'#334155'}">${ok}</td>
        <td style="text-align:right;font-weight:700;color:${nok>0?'#dc2626':'#94a3b8'}">${nok}</td>
        <td style="text-align:right;font-weight:800;color:${rem===0?'#059669':'#d97706'}">${done?'✓ Done':rem}${ok>plan&&plan>0?` <span style=\"font-size:10px;color:#059669\">(+${ok-plan})</span>`:''}</td>
      </tr>`;
    });

    // Unplanned / out-of-sequence production (UP rows, same as reports)
    const upSeen=new Set([...Object.keys(byProdOk), ...Object.keys(byProdNok),
                          ...Object.keys(upOk), ...Object.keys(upNok)]);
    for (const pk of upSeen) {
      const extraOk  = (byProdOk[pk]||0)  - (matchedOk[pk]||0)  + (upOk[pk]||0);
      const extraNok = (byProdNok[pk]||0) - (matchedNok[pk]||0) + (upNok[pk]||0);
      if (extraOk > 0 || extraNok > 0) {
        const prod = AppState.productById(pk);
        totOk += Math.max(0, extraOk); totNok += Math.max(0, extraNok);
        rows.push(`<tr style="background:#fff7ed">
          <td><span style="background:#fed7aa;border-radius:4px;padding:1px 6px;font-size:10px;font-weight:800">UP</span></td>
          <td><b>${esc(prod?.partNumber||pk)}</b> <span style="color:#94a3b8;font-size:11px">(Unplanned)</span></td>
          <td style="text-align:right">—</td>
          <td style="text-align:right;font-weight:800">${Math.max(0,extraOk)}</td>
          <td style="text-align:right;font-weight:700;color:${extraNok>0?'#dc2626':'#94a3b8'}">${Math.max(0,extraNok)}</td>
          <td style="text-align:right">—</td>
        </tr>`);
      }
    }

    return `<div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px">
        <h3 style="font-size:14px;font-weight:900;margin:0">📊 Today's Progress <span style="font-weight:600;color:#64748b;font-size:11px">(whole day · updates on save)</span></h3>
        <span style="display:flex;gap:8px;flex-wrap:wrap">
          ${mpBasisMin > 0 && planStdMin > 0 ? `<span class="pill" style="background:#e0f2fe;font-weight:800"
            title="Manpower the day's planned QUANTITY requires. Independent of how many shifts are used.\nΣ(CT × Plan qty) = ${Math.round(planStdMin)} std min ÷ ${mpBasisMin} min (standard shift) = ${(planStdMin/mpBasisMin).toFixed(2)} MP">
            👥 Required MP (plan): ${(planStdMin/mpBasisMin).toFixed(2)}</span>
          <span class="pill" style="background:#f1f5f9;font-weight:800"
            title="Work content = Σ(CT × qty) in standard man-minutes — fixed for this quantity on any shift or day.">
            🧮 Work: ${Math.round(planStdMin)} std min</span>` : ''}
          <span class="pill" style="background:${dtMin>0?'#fef3c7':'#f1f5f9'};font-weight:800">⏱ Downtime: ${dtMin} min</span>
        </span>
      </div>
      <div style="overflow-x:auto"><table class="table" style="font-size:12px">
        <tr><th>Seq</th><th>Model</th><th style="text-align:right">Plan</th><th style="text-align:right">OK till now</th><th style="text-align:right">Not-OK</th><th style="text-align:right">Remaining</th></tr>
        ${rows.join('')}
        <tr class="total-row" style="font-weight:900;background:#fef9c3">
          <td colspan="2">TOTAL</td>
          <td style="text-align:right">${totPlan}</td>
          <td style="text-align:right">${totOk}</td>
          <td style="text-align:right;color:${totNok>0?'#dc2626':'inherit'}">${totNok}</td>
          <td style="text-align:right">${totRem}</td>
        </tr>
      </table></div>
    </div>`;
  }

  // ── Build hour card ───────────────────────────────────────────────────────
  function _hourCard(slotObj, date, shift) {
    const slot     = slotObj.timeSlot;
    const key      = _key(slot);
    const saved    = _savedSlots.find(s=>s.timeSlot===slot) || null;
    const planRows = _allocation[slot] || [];
    const dtList   = saved?.downtimes || [];
    const dtTotal  = dtList.reduce((a,d)=>a+num(d.minutes),0);
    const totalOk  = (saved?.items||[]).reduce((a,i)=>a+num(i.actualOk),0);
    const totalNok = (saved?.items||[]).reduce((a,i)=>a+num(i.actualNotOk),0);
    const isToday  = date===today();
    const isCollapsed = _collapsed[key] ?? true;   // collapsed by default
    const statusColor = saved ? (totalNok>0?'#dc2626':'#059669') : '#d97706';
    const statusText  = saved ? `✓ ${totalOk} OK${totalNok>0?' · '+totalNok+' NOK':''}` : '⏳ Pending';
    const dtBadge = dtTotal>0 ? `<span class="badge badge--warn" style="margin-left:4px">⚠ DT ${dtTotal}min</span>` : '';

    return `
    <div style="background:#fff;border-radius:14px;box-shadow:0 2px 12px #0f172a14;margin-bottom:14px;overflow:hidden;border:1px solid #dde3ef;border-left:5px solid ${statusColor}">

      <!-- Collapsible Header -->
      <div data-onclick="Op._toggleCollapse('${key}')" style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;cursor:pointer;background:#f8fafc;border-bottom:1px solid #eef2f7;user-select:none">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span id="hcard-icon-${key}" style="font-size:11px;color:#64748b">${isCollapsed?'▶':'▼'}</span>
          <span style="font-size:14px;font-weight:800;color:#0f172a">🕐 ${esc(slot)}</span>
          <span style="font-size:12px;font-weight:700;color:${statusColor}">${statusText}</span>
          ${dtBadge}
          <span style="font-size:11px;color:#94a3b8">${slotObj.availableMinutes} min</span>
        </div>
        <span style="display:flex;align-items:center;gap:8px">
          <button id="hcard-save-${key}" class="btn btn--primary btn--sm" style="pointer-events:auto;display:${isCollapsed?'none':'inline-flex'}"
            data-onclick="event.stopPropagation();Op.save('${esc(slot)}','${esc(date)}','${esc(shift)}')">
            💾 Save
          </button>
          <span style="font-size:10px;color:#94a3b8">${isCollapsed?'tap to open':''}</span>
        </span>
      </div>

      <!-- Body -->
      <div id="hcard-body-${key}" style="display:${isCollapsed?'none':'block'}">

        <!-- Slot metadata -->
        <div style="display:flex;gap:10px;padding:10px 16px;background:#fafbfc;border-bottom:1px solid #eef2f7;flex-wrap:wrap">
          <div class="field field--sm">
            <label class="field__label">Planned Setup (min)</label>
            <input id="setup-${key}" type="number" min="0" value="${num(saved?.plannedSetupTime)}" class="field__input" title="Subtracted from available time in DLE calculation">
          </div>
          <div class="field field--sm">
            <label class="field__label">Deployed Manpower</label>
            <input id="mp-${key}" type="number" min="0" value="${num(saved?.deployedMp)}" class="field__input">
          </div>
          <div class="field">
            <label class="field__label">Hour Remark</label>
            <input id="remark-${key}" type="text" value="${esc(saved?.remark||'')}" class="field__input" placeholder="Optional">
          </div>
        </div>

        <!-- Production Table -->
        <div style="padding:10px 16px">
          <!-- Header row -->
          <div style="display:grid;grid-template-columns:40px 1fr 70px 90px 90px 1fr;gap:8px;align-items:center;font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;border-bottom:2px solid #e2e8f0;padding-bottom:5px;margin-bottom:6px">
            <span>Seq</span><span>Product</span><span>Plan</span>
            <span style="color:#059669">✅ OK Qty</span>
            <span style="color:#dc2626">🔴 Not-OK</span>
            <span>Defects</span>
          </div>

          ${planRows.map((p,i) => {
            const savedItem = (saved?.items||[]).find(x=>x.productId===p.productId&&num(x.sequence)===num(p.sequence)&&!x.isUnplanned);
            const prod = AppState.productById(p.productId);
            const breakdown = parseNokBreakdown(savedItem?.nokRemark||'');
            const brkTotal  = nokBreakdownTotal(breakdown);
            const brkLabel  = nokBreakdownLabel(breakdown);
            return `
            <div style="display:grid;grid-template-columns:40px 1fr 70px 90px 90px 1fr;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid #f1f5f9">
              <span class="badge badge--info" style="text-align:center">${p.sequence}</span>
              <div>
                <div style="font-weight:800;font-size:13px">${esc(prod?.partNumber||p.productId)}</div>
                <div style="font-size:11px;color:#64748b">${esc(prod?.name||'')}</div>
              </div>
              <span style="font-weight:700;font-size:14px;color:var(--blue)">${num(p.hourlyQty)}</span>
              <input id="q-${key}-${i}" type="number" min="0"
                value="${num(savedItem?.actualOk)}" class="field__input"
                style="font-weight:700;border-color:#bbf7d0">
              <input id="nq-${key}-${i}" type="number" min="0"
                value="${brkTotal || num(savedItem?.actualNotOk)}" class="field__input"
                style="border-color:${brkTotal>0?'#fca5a5':'#d0d9e8'}" readonly
                title="Set via Defects button →">
              <div style="display:flex;align-items:center;gap:6px">
                <input type="hidden" id="nkbrk-${key}-${i}" value="${esc(savedItem?.nokRemark||'')}">
                <span id="nkbrk-${key}-${i}-lbl" style="font-size:10px;color:#64748b;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:160px" title="${esc(brkLabel)}">${esc(brkLabel)}</span>
                <button class="btn btn--sm btn--xs" style="white-space:nowrap;flex-shrink:0"
                  data-onclick="Op._nokBreakdown('${key}',${i},false,'')">📋 Defects</button>
              </div>
            </div>`;
          }).join('') || `<div style="color:#94a3b8;font-size:12px;padding:8px 0">No planned production for this slot.</div>`}

          <!-- Existing unplanned products -->
          ${(saved?.items||[]).filter(x=>x.isUnplanned).map((x,i) => {
            const breakdown = parseNokBreakdown(x.nokRemark||'');
            const brkTotal  = nokBreakdownTotal(breakdown);
            const brkLabel  = nokBreakdownLabel(breakdown);
            return `
            <div id="up-row-${key}-${i}" style="display:grid;grid-template-columns:40px 1fr 70px 90px 90px 1fr;gap:8px;align-items:center;padding:8px;background:#fff7ed;border-radius:8px;margin-top:6px;border:1px dashed #fdba74">
              <span class="badge badge--warn" style="text-align:center;font-size:9px">UP</span>
              <div>
                <div style="font-weight:800;font-size:13px">${esc(x.pnSnap)}</div>
                <div style="font-size:11px;color:#92400e">${esc(x.nameSnap)} <em style="font-size:10px">(Unplanned)</em></div>
              </div>
              <span style="font-size:11px;color:#94a3b8">—</span>
              <input id="u-qty-${key}-${i}" type="number" min="0" value="${num(x.actualOk)}" class="field__input" style="border-color:#bbf7d0">
              <input id="u-nq-${key}-${i}" type="number" min="0" value="${brkTotal||num(x.actualNotOk)}" class="field__input" style="border-color:${brkTotal>0?'#fca5a5':'#d0d9e8'}" readonly>
              <div style="display:flex;align-items:center;gap:6px">
                <input type="hidden" id="u-nkbrk-${key}-${i}" value="${esc(x.nokRemark||'')}">
                <input type="hidden" id="u-pid-${key}-${i}" value="${esc(x.productId)}">
                <input type="hidden" id="u-del-${key}-${i}" value="0">
                <span id="u-nkbrk-${key}-${i}-lbl" style="font-size:10px;color:#64748b;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:120px">${esc(brkLabel)}</span>
                <button class="btn btn--xs btn--sm" style="white-space:nowrap;flex-shrink:0" data-onclick="Op._nokBreakdown('${key}',${i},true,'u')">📋</button>
                <button class="btn btn--danger btn--xs" data-onclick="Op._delUnplanned('${key}',${i})">✕</button>
              </div>
            </div>`;
          }).join('')}

          <!-- New unplanned product rows -->
          <div id="new-u-box-${key}"></div>
        </div>

        <!-- Action Bar -->
        <div style="display:flex;gap:8px;padding:10px 16px;background:#f8fafc;border-top:1px solid #eef2f7;flex-wrap:wrap;align-items:center">
          <button class="btn btn--sm" style="background:#fff7ed;border-color:#fdba74;color:#92400e"
            data-onclick="Op._addUnplanned('${key}')">＋ Unplanned Product</button>
          <div style="flex:1"></div>
          <button class="btn btn--sm" id="dt-toggle-${key}" data-hasdt="${dtList.length?'1':'0'}"
            data-onclick="Op._toggleDT('${key}')"
            style="${dtTotal>0?'background:#fff7ed;border-color:#fdba74;color:#92400e':''}">
            ${dtList.length?'⚠ Downtime — View / Edit':'＋ Add Downtime'}
          </button>
        </div>

        <!-- Downtime Panel -->
        <div id="dt-panel-${key}" class="dt-panel" style="display:none;margin:0 16px 12px;padding:12px;background:#fafbfc;border-radius:10px;border:1px dashed #cbd5e1">
          ${dtList.length ? `
          <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:6px">Logged Downtime — ${dtTotal} min total</div>
          <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:10px">
            <tr style="background:#fed7aa;font-weight:700">
              <td style="padding:5px 8px">Category</td><td style="padding:5px 8px">Start</td>
              <td style="padding:5px 8px">End</td><td style="padding:5px 8px;text-align:center">Min</td>
              <td style="padding:5px 8px">Remark</td>${isToday?'<td style="padding:5px 8px">Action</td>':''}
            </tr>
            ${dtList.map((d,di)=>`
            <tr id="dt-row-${key}-${di}" style="border-bottom:1px solid #fed7aa;background:#fff7ed">
              <td style="padding:5px 8px">${esc(d.category)}</td>
              <td style="padding:5px 8px">${esc(d.startTime)}</td>
              <td style="padding:5px 8px">${esc(d.endTime)}</td>
              <td style="padding:5px 8px;text-align:center;font-weight:800">${d.minutes}</td>
              <td style="padding:5px 8px;font-size:11px;color:#64748b">${esc(d.remark||'')}</td>
              ${isToday?`<td style="padding:5px 8px;white-space:nowrap">
                <button class="btn btn--primary btn--xs" data-onclick="Op._editDT('${key}',${di})">Edit</button>
                <button class="btn btn--danger btn--xs" data-onclick="Op._deleteDT('${esc(d.id)}')">Del</button>
              </td>`:''}
            </tr>
            <tr id="dt-edit-row-${key}-${di}" style="display:none;background:#eff6ff">
              <td colspan="${isToday?'6':'5'}" style="padding:8px">
                <div class="form-row" style="flex-wrap:wrap;gap:6px;margin:0">
                  <div class="field"><label class="field__label">Category</label>
                    <select id="dt-edit-cat-${key}-${di}" class="field__select">
                      ${AppState.dtCats.map(c=>`<option value="${esc(c.name)}" ${c.name===d.category?'selected':''}>${esc(c.name)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="field field--sm"><label class="field__label">Start</label>
                    <input id="dt-edit-st-${key}-${di}" type="time" class="field__input" value="${esc(d.startTime)}" data-oninput="Op._dtEditCalc('${key}',${di})">
                  </div>
                  <div class="field field--sm"><label class="field__label">End</label>
                    <input id="dt-edit-en-${key}-${di}" type="time" class="field__input" value="${esc(d.endTime)}" data-oninput="Op._dtEditCalc('${key}',${di})">
                  </div>
                  <div class="field field--sm"><label class="field__label">Min</label>
                    <input id="dt-edit-min-${key}-${di}" type="text" class="field__input" readonly value="${d.minutes} min">
                  </div>
                  <div class="field"><label class="field__label">Remark</label>
                    <input id="dt-edit-rem-${key}-${di}" type="text" class="field__input" value="${esc(d.remark||'')}">
                  </div>
                  <button class="btn btn--success btn--sm" style="align-self:flex-end" data-onclick="Op._saveDTEdit('${key}',${di},'${esc(d.id)}')">Save</button>
                  <button class="btn btn--sm" style="align-self:flex-end" data-onclick="Op._cancelDTEdit('${key}',${di})">Cancel</button>
                </div>
              </td>
            </tr>`).join('')}
          </table>` : ''}
          ${isToday ? `
          <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:6px">＋ Add New Downtime</div>
          <div class="form-row" style="flex-wrap:wrap;gap:8px">
            <div class="field"><label class="field__label">Category</label>
              <select id="dtcat-${key}" class="field__select">
                <option value="">Select Category</option>
                ${AppState.dtCats.map(c=>`<option value="${esc(c.name)}">${esc(c.name)} (${esc(c.department||'')})</option>`).join('')}
              </select>
            </div>
            <div class="field field--sm"><label class="field__label">Start</label>
              <input id="dtstart-${key}" type="time" class="field__input" data-oninput="Op._dtUpdate('${key}')">
            </div>
            <div class="field field--sm"><label class="field__label">End</label>
              <input id="dtend-${key}" type="time" class="field__input" data-oninput="Op._dtUpdate('${key}')">
            </div>
            <div class="field field--sm"><label class="field__label">Total</label>
              <input id="dttotal-${key}" type="text" class="field__input" readonly placeholder="Auto">
            </div>
            <div class="field"><label class="field__label">Remark</label>
              <input id="dtremark-${key}" type="text" class="field__input" placeholder="Optional">
            </div>
          </div>
          <div id="dtwarn-${key}" style="color:#dc2626;font-size:11px;margin-top:2px"></div>` : `
          <div class="alert alert--warn" style="margin:0">Downtime can only be added on the current day.</div>`}
        </div>

      </div><!-- /body -->
    </div><!-- /card -->`;
  }

  // ── Save slot ─────────────────────────────────────────────────────────────
  async function save(slot, date, shiftCode) {
    const key      = _key(slot);
    const lineId   = _sel('op-line')?.value;
    const planRows = _allocation[slot] || [];
    const saved    = _savedSlots.find(s=>s.timeSlot===slot) || null;
    const entries  = [];

    const mp = num(_sel(`mp-${key}`)?.value, 0);
    if (!(mp > 0)) { Toast.err('Enter Deployed Manpower before saving.'); return; }

    // Planned rows — Not-OK comes from breakdown JSON, not the readonly field
    planRows.forEach((p, i) => {
      const savedItem = (saved?.items||[]).find(x=>x.productId===p.productId&&num(x.sequence)===num(p.sequence)&&!x.isUnplanned);
      const ok  = num(_sel(`q-${key}-${i}`)?.value, num(savedItem?.actualOk));
      const brk = parseNokBreakdown(_sel(`nkbrk-${key}-${i}`)?.value || savedItem?.nokRemark || '');
      const nok = nokBreakdownTotal(brk);
      const prod = AppState.productById(p.productId);
      if (nok > 0 && !brk.length) { Toast.warn(`Add defect details for Not-OK on ${prod?.partNumber||p.productId}.`); }
      entries.push({
        productId: p.productId, pnSnap: prod?.partNumber||p.productId,
        nameSnap: prod?.name||'', sequence: p.sequence,
        planQty: num(p.plannedQty), hourlyPlanQty: num(p.hourlyQty),
        actualOk: ok, actualNotOk: nok,
        nokRemark: JSON.stringify(brk),
        isUnplanned: false,
        ctSnap: num(prod?.effectiveCt||prod?.ct),
        pitchSnap: num(prod?.effectivePitch||prod?.pitchTime||prod?.ct),
        revisionSnap: prod?.activeRevision||'R0',
      });
    });

    // Existing unplanned
    (saved?.items||[]).filter(x=>x.isUnplanned).forEach((x,i) => {
      if (_sel(`u-del-${key}-${i}`)?.value==='1') return;
      const ok  = num(_sel(`u-qty-${key}-${i}`)?.value, num(x.actualOk));
      const brk = parseNokBreakdown(_sel(`u-nkbrk-${key}-${i}`)?.value || x.nokRemark || '');
      const nok = nokBreakdownTotal(brk);
      entries.push({ ...x, actualOk:ok, actualNotOk:nok, nokRemark:JSON.stringify(brk) });
    });

    // New unplanned products
    document.querySelectorAll(`#new-u-box-${key} .new-unplanned-row`).forEach(row => {
      const rid  = row.dataset.rid;
      const pid  = _sel(`new-u-prod-${key}-${rid}`)?.value;
      const ok   = num(_sel(`new-u-qty-${key}-${rid}`)?.value, 0);
      const brk  = parseNokBreakdown(_sel(`new-u-nkbrk-${key}-${rid}`)?.value || '');
      const nok  = nokBreakdownTotal(brk);
      if (pid && ok > 0) {
        const prod = AppState.productById(pid);
        entries.push({
          productId:pid, pnSnap:prod?.partNumber||pid, nameSnap:prod?.name||'',
          sequence:999, planQty:0, hourlyPlanQty:0,
          actualOk:ok, actualNotOk:nok, nokRemark:JSON.stringify(brk), isUnplanned:true,
          ctSnap:num(prod?.effectiveCt||prod?.ct),
          pitchSnap:num(prod?.effectivePitch||prod?.pitchTime||prod?.ct),
          revisionSnap:prod?.activeRevision||'R0',
        });
      }
    });

    // Downtime
    const downtimes = saved ? [...(saved.downtimes||[])] : [];
    const cat=_sel(`dtcat-${key}`)?.value, dtStart=_sel(`dtstart-${key}`)?.value, dtEnd=_sel(`dtend-${key}`)?.value;
    if (cat) {
      if (!dtStart||!dtEnd) { Toast.err('Select DT Start and End.'); return; }
      const dtm = minuteDiff(dtStart, dtEnd);
      if (!(dtm>0)) { Toast.err('Check DT times.'); return; }
      downtimes.push({ category:cat, startTime:dtStart, endTime:dtEnd, minutes:dtm, remark:_sel(`dtremark-${key}`)?.value||'' });
    }

    try {
      await API.ProductionAPI.saveSlot({
        date, lineId, shiftCode, timeSlot:slot,
        availableTime:slotMinutes(slot),
        plannedSetupTime:num(_sel(`setup-${key}`)?.value),
        deployedMp:mp,
        remark:_sel(`remark-${key}`)?.value||'',
        entries, downtimes,
      });
      Toast.ok(`✓ ${slot} saved.`);
      _collapsed[_key(slot)] = true;   // fold the hour away after a save
      render();
    } catch(e) { Toast.err('Save failed: '+e.message); }
  }

  // ── Unplanned Product ─────────────────────────────────────────────────────
  function _addUnplanned(key) {
    const box = document.getElementById(`new-u-box-${key}`);
    if (!box) return;
    const rid = uid('r');
    const div = document.createElement('div');
    div.className = 'new-unplanned-row';
    div.dataset.rid = rid;
    div.style.cssText = 'display:grid;grid-template-columns:40px 1fr 90px 90px 1fr 30px;gap:8px;align-items:center;padding:8px;background:#fff7ed;border-radius:8px;margin-top:6px;border:1px dashed #fdba74';
    div.innerHTML = `
      <span class="badge badge--warn" style="text-align:center;font-size:9px">NEW</span>
      <div class="field" style="margin:0">
        <label class="field__label" style="font-size:9px">Product</label>
        <select id="new-u-prod-${key}-${rid}" class="field__select" data-fill="products"></select>
      </div>
      <div class="field" style="margin:0">
        <label class="field__label" style="font-size:9px;color:#059669">OK Qty</label>
        <input id="new-u-qty-${key}-${rid}" type="number" min="0" value="0" class="field__input" style="border-color:#bbf7d0">
      </div>
      <div class="field" style="margin:0">
        <label class="field__label" style="font-size:9px;color:#dc2626">Not-OK Qty</label>
        <input id="new-u-nq-${key}-${rid}" type="number" min="0" value="0" class="field__input" style="border-color:#fecaca" readonly>
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        <input type="hidden" id="new-u-nkbrk-${key}-${rid}" value="">
        <span id="new-u-nkbrk-${key}-${rid}-lbl" style="font-size:10px;color:#64748b;flex:1">No defects</span>
        <button class="btn btn--xs btn--sm" style="white-space:nowrap" data-onclick="Op._nokBreakdown('${key}',0,true,'${rid}')">📋 Defects</button>
      </div>
      <button class="btn btn--danger btn--xs" style="justify-self:center" data-onclick="this.closest('.new-unplanned-row').remove()">✕</button>`;
    box.appendChild(div);
    UI.refreshDropdowns();
  }

  function _delUnplanned(key, i) {
    const el = document.getElementById(`u-del-${key}-${i}`);
    if (el) el.value = '1';
    const row = document.getElementById(`up-row-${key}-${i}`);
    if (row) { row.style.opacity='0.35'; row.style.textDecoration='line-through'; }
  }

  // ── DT helpers ────────────────────────────────────────────────────────────
  function _editDT(key, di) {
    document.getElementById(`dt-row-${key}-${di}`)?.style.setProperty('display','none');
    document.getElementById(`dt-edit-row-${key}-${di}`)?.style.setProperty('display','');
  }
  function _cancelDTEdit(key, di) {
    document.getElementById(`dt-row-${key}-${di}`)?.style.setProperty('display','');
    document.getElementById(`dt-edit-row-${key}-${di}`)?.style.setProperty('display','none');
  }
  function _dtEditCalc(key, di) {
    const st=document.getElementById(`dt-edit-st-${key}-${di}`)?.value;
    const en=document.getElementById(`dt-edit-en-${key}-${di}`)?.value;
    const out=document.getElementById(`dt-edit-min-${key}-${di}`);
    if (out) out.value=(st&&en)?minuteDiff(st,en)+' min':'';
  }
  async function _saveDTEdit(key, di, dtId) {
    const cat=document.getElementById(`dt-edit-cat-${key}-${di}`)?.value;
    const st=document.getElementById(`dt-edit-st-${key}-${di}`)?.value;
    const en=document.getElementById(`dt-edit-en-${key}-${di}`)?.value;
    const rem=document.getElementById(`dt-edit-rem-${key}-${di}`)?.value||'';
    const min=(st&&en)?minuteDiff(st,en):0;
    if (!cat)    { Toast.err('Select a category.'); return; }
    if (!(min>0)){ Toast.err('Check start/end times.'); return; }
    try { await API.ProductionAPI.editDowntime(dtId,{category:cat,startTime:st,endTime:en,minutes:min,remark:rem}); Toast.ok('Updated.'); render(); }
    catch(e) { Toast.err('Failed: '+e.message); }
  }
  async function _deleteDT(dtId) {
    if (!confirm('Delete this downtime?')) return;
    try { await API.ProductionAPI.deleteDowntime(dtId); Toast.ok('Deleted.'); render(); }
    catch(e) { Toast.err('Failed: '+e.message); }
  }

  // ── Shift View ────────────────────────────────────────────────────────────
  async function view() {
    const date=_sel('ov-date')?.value, lineId=_sel('ov-line')?.value, box=_sel('op-view-box');
    if (!box) return;
    if (!date) { box.innerHTML='<div class="alert">Select a date.</div>'; return; }
    box.innerHTML='<div class="alert">Loading…</div>';
    try {
      const slots=await API.ProductionAPI.getShiftView({date,...(lineId?{lineId}:{})});
      if (!slots.length){ box.innerHTML=UI.emptyState('No entries found.'); return; }
      box.innerHTML=`<div class="card"><div class="tbl-wrap"><table>
        <tr><th>Date</th><th>Line</th><th>Shift</th><th>Slot</th><th>OK</th><th>Not-OK</th><th>Unplanned</th><th>MP</th><th>Setup</th><th>Avail</th><th>DT Min</th></tr>
        ${slots.map(s=>{
          const ok=(s.items||[]).reduce((a,i)=>a+num(i.actualOk),0);
          const nok=(s.items||[]).reduce((a,i)=>a+num(i.actualNotOk),0);
          const up=(s.items||[]).filter(i=>i.isUnplanned).reduce((a,i)=>a+num(i.actualOk),0);
          const dt=(s.downtimes||[]).reduce((a,d)=>a+num(d.minutes),0);
          return `<tr><td>${esc(s.date)}</td><td>${esc(AppState.lineName(s.lineId))}</td><td>${esc(s.shiftCode)}</td><td>${esc(s.timeSlot)}</td>
            <td style="font-weight:800;color:#059669">${ok}</td>
            <td style="font-weight:800;color:${nok>0?'#dc2626':'inherit'}">${nok}</td>
            <td>${up}</td><td>${num(s.deployedMp)}</td><td>${num(s.plannedSetupTime)}</td>
            <td>${num(s.availableTime,slotMinutes(s.timeSlot))}</td>
            <td style="color:${dt>0?'#dc2626':'inherit'}">${dt}</td></tr>`;
        }).join('')}
      </table></div></div>`;
    } catch(e){ box.innerHTML=`<div class="alert alert--err">${esc(e.message)}</div>`; }
  }

  return { render, save, view,
    _toggleCollapse, _toggleDT, _dtUpdate,
    _nokBreakdown, _nokApply, _nokRecalc, _addUnplanned, _delUnplanned,
    _editDT, _cancelDTEdit, _dtEditCalc, _saveDTEdit, _deleteDT };
})();

window.Op = Op;
