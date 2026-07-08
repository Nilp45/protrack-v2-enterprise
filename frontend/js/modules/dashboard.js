'use strict';
/**
 * ProTrack Enterprise — Dashboard Module
 * Dual view: Card grid + Table matrix.
 * Per-line OEE bars, uninitialized state detection.
 * Color: green ≥75%, crimson <75%.
 */
const Dash = (() => {
  let _currentView = 'cards'; // 'cards' | 'table'
  let _data = null;

  function $ (id) { return document.getElementById(id); }

  // ─── KPIs come from the SERVER (same calculation engines as the
  //     reports) so the Dashboard can never disagree with the PMR. ──
  function _kpi(lid) {
    const k = _data?.kpis;
    if (!k) return null;
    return lid ? (k.byLine?.[lid] || null) : (k.overall || null);
  }
  function _calcOEE(slots, lid) {           // legacy signature, server value
    return _kpi(lid)?.oee ?? 0;
  }


  // ─── Main render ─────────────────────────────────
  async function render(viewOverride) {
    if (viewOverride) _currentView = viewOverride;
    const date  = $('dash-date')?.value  || today();
    const shift = $('dash-shift')?.value || '';
    const kpisEl   = $('dash-kpis');
    const contentEl= $('dash-content');
    if (!contentEl) return;

    contentEl.innerHTML = '<div class="alert">Loading dashboard…</div>';

    try {
      const result = await API.ProductionAPI.getDashboard({ date, ...(shift ? { shiftCode: shift } : {}) });
      _data = result;

      const slots  = result.slots  || [];
      const plans  = result.plans  || [];
      const lineIds = [...new Set([...plans.map(p=>p.lineId), ...slots.map(s=>s.lineId), ...AppState.lines.map(l=>l.id)])];

      // Overall KPIs — straight from the server engines (identical to PMR)
      const ov = _kpi(null) || {};
      const tp = ov.plan ?? 0, ta = ov.actualTotal ?? ov.totalOk ?? 0;
      const extra = (ov.outOfSeq ?? 0) + (ov.unplannedQty ?? 0);

      if (kpisEl) {
        kpisEl.innerHTML = [
          ['Plan',       tp,                ''],
          // Actual = ALL OK production incl. unplanned (same as PVA total);
          // the unplanned portion is flagged beside it.
          ['Actual',     extra > 0 ? `${ta} (incl. ${extra} UP)` : ta, 'green'],
          ['Gap',        ov.gap ?? (tp-ta), (ov.gap ?? (tp-ta))>0?'red':'green'],
          ['Compl.',     (ov.completion ?? 0)+'%', ''],
          ['DT Min',     ov.dtMin ?? 0,     (ov.dtMin ?? 0)>0?'amber':''],
          ['OEE',        (ov.oee ?? 0)+'%', (ov.oee ?? 0)>=75?'green':'red'],
        ].map(([label, val, acc]) => UI.kpiCard(label, val, acc)).join('');
      }

      if (_currentView === 'cards') {
        contentEl.innerHTML = `<div class="line-cards">${lineIds.map(lid => _lineCard(lid, slots, plans, date, shift)).join('')}</div>`;
      } else {
        contentEl.innerHTML = _tableView(lineIds, slots, plans);
      }

    } catch(e) {
      contentEl.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
    }
  }

  // ─── Per-line card ────────────────────────────────
  function _lineCard(lid, slots, plans, date, shift) {
    const lSlots  = slots.filter(s => s.lineId === lid);
    const lPlans  = plans.filter(p => p.lineId === lid);
    const lineName = AppState.lineName(lid);
    const fractal  = AppState.fractalByLine(lid);
    const k        = _kpi(lid) || {};
    const oee      = k.oee ?? 0;
    const tp       = k.plan ?? lPlans.reduce((a,p) => a+num(p.plannedQty), 0);
    const ta       = k.actualTotal ?? k.matched ?? 0;  // ALL OK incl. unplanned (same as PVA total)
    const totalOk  = k.totalOk ?? ta;        // all OK produced
    const extraQty = (k.outOfSeq ?? 0) + (k.unplannedQty ?? 0);
    const dtMin    = k.dtMin ?? 0;
    const defects  = k.defects ?? 0;

    if (!lSlots.length) {
      // Uninitialized state
      return `
        <div class="line-card line-card--uninit">
          <div class="line-card__head">
            <div>
              <div class="line-card__name">${esc(lineName)}</div>
              <div class="line-card__fractal">${esc(fractal)}</div>
            </div>
            <span class="badge badge--warn">Uninitialized</span>
          </div>
          <div class="line-card__body">
            <p class="line-card__uninit-msg">Uninitialized frame. Operator tracking has not opened this shift log file sequence.</p>
            <a class="btn btn--amber btn--sm" href="/?date=${esc(date)}&line=${esc(lid)}&shift=${esc(shift||'A')}" data-onclick="Nav.goToEntry('${esc(lid)}','${esc(date)}','${esc(shift||'A')}');return false;">
              🚀 Initialize Shift Canvas Now
            </a>
          </div>
        </div>`;
    }

    // Active line card
    const activePart = (() => {
      const last = lSlots[lSlots.length-1];
      const lastItem = (last?.items||[]).filter(i=>!i.isUnplanned).sort((a,b)=>a.sequence-b.sequence)[0];
      return lastItem ? `${lastItem.pnSnap} – ${lastItem.nameSnap}` : '—';
    })();

    return `
      <div class="line-card">
        <div class="line-card__head">
          <div>
            <div class="line-card__name">${esc(lineName)}</div>
            <div class="line-card__fractal">${esc(fractal)}</div>
          </div>
          <span class="badge ${oee>=75?'badge--ok':'badge--fail'}">OEE ${oee}%</span>
        </div>
        <div class="line-card__body">
          <div class="line-card__stats">
            <div class="line-card__stat"><div class="line-card__stat-lbl">Plan</div><div class="line-card__stat-val">${tp}</div></div>
            <div class="line-card__stat"><div class="line-card__stat-lbl">Actual</div><div class="line-card__stat-val" style="color:${ta>=tp?'#059669':'#dc2626'}">${ta}</div></div>
            <div class="line-card__stat"><div class="line-card__stat-lbl">Defects</div><div class="line-card__stat-val" style="color:${defects>0?'#dc2626':'#059669'}">${defects}</div></div>
            <div class="line-card__stat"><div class="line-card__stat-lbl">DT Min</div><div class="line-card__stat-val" style="color:${dtMin>0?'#d97706':'#059669'}">${dtMin}</div></div>
          </div>
          <div style="font-size:11px;color:#64748b;margin-bottom:6px">Running: <b style="color:#172033">${esc(activePart)}</b></div>
          ${UI.oeeBar(oee)}
        </div>
      </div>`;
  }

  // ─── Table view ───────────────────────────────────
  function _tableView(lineIds, slots, plans) {
    const rows = lineIds.map(lid => {
      const lSlots = slots.filter(s=>s.lineId===lid);
      const lPlans = plans.filter(p=>p.lineId===lid);
      const k   = _kpi(lid) || {};
      const oee = k.oee ?? 0;
      const tp  = k.plan ?? lPlans.reduce((a,p)=>a+num(p.plannedQty),0);
      const ta  = k.actualTotal ?? k.matched ?? 0;
      const dt  = k.dtMin ?? 0;
      const comp= k.completion ?? (tp ? Math.round(ta/tp*100) : 0);
      return { lid, name: AppState.lineName(lid), fractal: AppState.fractalByLine(lid), tp, ta, gap: tp-ta, comp, oee, dt, initialized: lSlots.length>0 };
    });

    return `<div class="card"><div class="tbl-wrap"><table>
      <tr><th>Fractal</th><th>Line</th><th>Plan</th><th>Actual</th><th>Gap</th><th>Compl %</th><th>DT Min</th><th>OEE</th><th>Status</th></tr>
      ${rows.map(r => `<tr>
        <td>${esc(r.fractal)}</td>
        <td><b>${esc(r.name)}</b></td>
        <td>${r.tp}</td>
        <td style="font-weight:800;color:${r.ta>=r.tp?'#059669':'#dc2626'}">${r.ta}</td>
        <td style="color:${r.gap>0?'#dc2626':'#059669'}">${r.gap}</td>
        <td>${r.comp}%</td>
        <td style="color:${r.dt>0?'#d97706':'inherit'}">${r.dt}</td>
        <td>${UI.oeeBar(r.oee)}</td>
        <td>${r.initialized
          ? `<span class="badge badge--ok">Active</span>`
          : `<span class="badge badge--warn">Uninitialized</span>`}</td>
      </tr>`).join('')}
    </table></div></div>`;
  }

  function setView(v) { _currentView = v; render(); }

  return { render, setView };
})();

window.Dash = Dash;

// Global helper for dashboard "Initialize" links
window.Nav = {
  goToEntry(lineId, date, shift) {
    const lineEl = document.getElementById('op-line');
    const dateEl = document.getElementById('op-date');
    const shiftEl= document.getElementById('op-shift');
    if (lineEl)  lineEl.value  = lineId;
    if (dateEl)  dateEl.value  = date;
    if (shiftEl) shiftEl.value = shift;
    App.page('op-entry');
    Op.render();
  }
};
