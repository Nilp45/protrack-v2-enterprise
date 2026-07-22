'use strict';
/**
 * ProTrack Enterprise — Reports Module
 * Every report shows its formula, what each number means, and how it's calculated.
 */
const Reports = (() => {
  let _currentType = 'plan';
  const PIE_COLORS = ['var(--blue)','#059669','#dc2626','#d97706','#7c3aed','#0891b2','#be123c','#4b5563','#0f766e','#c2410c'];

  function _params() {
    const p = { from: document.getElementById('r-from')?.value || today(), to: document.getElementById('r-to')?.value || today() };
    const shift   = document.getElementById('r-shift')?.value;
    const lineId  = document.getElementById('r-line')?.value;
    const fractal = document.getElementById('r-fractal')?.value;
    if (shift)   p.shiftCode = shift;
    if (lineId)  p.lineId    = lineId;
    if (fractal) p.fractalId = fractal;
    return p;
  }

  /** Selecting a fractal narrows the Line dropdown to that fractal's lines. */
  function fractalChange() {
    const fid = document.getElementById('r-fractal')?.value || '';
    const sel = document.getElementById('r-line');
    if (!sel) return;
    const cur = sel.value;
    const lines = (AppState.lines || []).filter(l => !fid || l.fractalId === fid);
    sel.innerHTML = '<option value="">All Lines</option>'
      + lines.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
    sel.value = lines.some(l => l.id === cur) ? cur : '';
  }

  function _filterText(p) {
    const fName = p.fractalId
      ? (AppState.fractals.find(f => f.id === p.fractalId)?.name || p.fractalId)
      : 'All';
    return `Period: <b>${esc(p.from)}</b> to <b>${esc(p.to||p.from)}</b> | Shift: <b>${esc(p.shiftCode||'All')}</b>`
         + ` | Fractal: <b>${esc(fName)}</b> | Line: <b>${esc(p.lineId ? AppState.lineName(p.lineId) : 'All')}</b>`;
  }

  // Reusable header for every report
  function _hdr(title, subtitle, formulas) {
    return `
      <div style="border-bottom:3px solid var(--blue);padding-bottom:10px;margin-bottom:14px">
        <h3 style="font-size:16px;font-weight:900;color:#0f172a;margin:0">${title}</h3>
        <p style="font-size:12px;color:#64748b;margin:3px 0 0">${subtitle}</p>
      </div>
      <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:12px;line-height:1.9">
        <div style="font-size:10px;font-weight:800;text-transform:uppercase;color:#1d4ed8;letter-spacing:.5px;margin-bottom:4px">Formulas &amp; Definitions</div>
        ${formulas}
      </div>`;
  }

  async function show(type) {
    _currentType = type;
    const out = document.getElementById('report-output');
    if (!out) return;
    out.innerHTML = '<div class="alert">Loading…</div>';
    try {
      const p = _params();
      let html = '';
      switch (type) {
        case 'plan':  html = await _plan(p);  break;
        case 'mp':    html = await _mp(p);    break;
        case 'dle':   html = await _dle(p);   break;
        case 'oee':   html = await _oee(p);   break;
        case 'rsf':   html = await _rsf(p);   break; // tab renamed SAR, key kept
        case 'dt':    html = await _dt(p);    break;
        case 'notok': html = await _notok(p); break;
        default: html = '<div class="alert">Unknown report type.</div>';
      }
      out.innerHTML = `<div class="card">${html}</div>`;
    } catch(e) {
      out.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
    }
  }

  // ═══ ONE fetch, two outputs ═══════════════════════════
  // Every report type has exactly ONE fetcher, used by BOTH the on-screen
  // view and the Excel export (excelExport.js calls Reports.getData).
  // The last result is cached per type+filters, so clicking Export after
  // View reuses the very same data — screen and Excel cannot diverge.
  const _fetchers = {
    plan:  (p) => API.ReportsAPI.planVsActual(p),
    mp:    (p) => API.ReportsAPI.labour(p),
    dle:   (p) => API.ReportsAPI.labour(p),
    oee:   (p) => API.ReportsAPI.oee(p),
    rsf:   (p) => API.ReportsAPI.sar(p),
    dt:    (p) => API.ReportsAPI.downtime(p),
    notok: (p) => {
      const params = {};
      if (p.from)      params.from      = p.from;
      if (p.to)        params.to        = p.to;
      if (p.date)      params.date      = p.date;
      if (p.lineId)    params.lineId    = p.lineId;
      if (p.shiftCode) params.shiftCode = p.shiftCode;
      if (p.fractalId) params.fractalId = p.fractalId;
      return Promise.all([
        API.ProductionAPI.getShiftView(params).catch(() => []),
        API.ReportsAPI.planVsActual(p).catch(() => ({ actualTotal: 0 })),
      ]);
    },
  };
  let _cache = { key: null, data: null };
  async function getData(type, p) {
    const key = type + '|' + JSON.stringify(p || {});
    if (_cache.key === key) return _cache.data;
    const data = await _fetchers[type](p);
    _cache = { key, data };
    return data;
  }

  async function refresh() {
    // View always shows FRESH data: clear the cache so the fetch below
    // hits the server; the Export button then reuses exactly this result.
    _cache = { key: null, data: null }; show(_currentType); }

  // ════════════════════════════════════════════════════════
  //  1. PLAN vs ACTUAL
  // ════════════════════════════════════════════════════════
  async function _plan(p) {
    const d = await getData('plan', p);
    const rows = d.rows || [];
    return _hdr('Plan vs Actual',
      _filterText(p),
      `<b>Actual Qty</b> = OK production for that row; unplanned production appears as its own UP rows with the part number and is INCLUDED in the totals<br>
       <b>Gap</b> = Plan Qty − Actual Qty &nbsp;(negative = over-produced)<br>
       <b>Completion %</b> = (Actual ÷ Plan) × 100 · production not matched to any plan row is shown separately in the reconciliation below`) + `
    <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr)">
      ${_kpi('Total Plan Qty',   d.planTotal,     '',                                     'Sum of all planned quantities for the period')}
      ${_kpi('Total Actual Qty', d.actualTotal,  d.actualTotal>=d.planTotal?'green':'red','ALL OK production including unplanned (UP rows below)')}
      ${_kpi('Total Gap',        d.gap,           d.gap>0?'red':'green',                  'Plan − Actual (negative = over-produced)')}
      ${_kpi('Overall Compl.',   d.completion+'%',d.completion>=95?'green':d.completion>=75?'amber':'red','(Actual ÷ Plan) × 100')}
    </div>
    <div class="tbl-wrap"><table>
      <tr>
        <th>Date</th><th>Fractal</th><th>Line</th><th>Seq</th><th>Part No</th><th>Product</th>
        <th title="Scheduled production quantity">Plan Qty</th>
        <th title="Total OK produced including unplanned of same part">Actual Qty</th>
        <th title="Plan − Actual">Gap</th>
        <th title="Actual ÷ Plan × 100">Compl %</th>
      </tr>
      ${rows.map(r=>`<tr${r.unplanned?' style="background:#fff7ed"':''}>
        <td>${esc(r.date)}</td>
        <td>${esc(r.fractal||AppState.fractalByLine(r.lineId))}</td>
        <td>${esc(r.lineName||AppState.lineName(r.lineId))}</td>
        <td>${r.unplanned?'<span style="background:#fed7aa;border-radius:4px;padding:1px 6px;font-size:10px;font-weight:800">UP</span>':r.sequence}</td>
        <td><b>${esc(r.partNumber)}</b></td>
        <td>${esc(r.productName)}</td>
        <td>${r.plannedQty}</td>
        <td style="font-weight:800;color:${r.actual>=r.plannedQty?'#059669':'#dc2626'}">${r.actual}</td>
        <td style="color:${r.gap>0?'#dc2626':'#059669'}">${r.gap}</td>
        <td>${r.completion}%</td>
      </tr>`).join('') || '<tr><td colspan="10" style="color:#64748b;text-align:center">No plan data found.</td></tr>'}
      <tr class="total-row">
        <td colspan="6"><b>TOTAL</b></td>
        <td><b>${d.planTotal}</b></td><td><b>${d.actualTotal}</b></td>
        <td><b>${d.gap}</b></td><td><b>${d.completion}%</b></td>
      </tr>
    </table></div>
    ${d.reconciliation ? `<div class="card" style="margin-top:10px;font-size:12px;color:#334155">
      <b>Reconciliation (always ties to OEE):</b>
      Matched to plan <b>${d.reconciliation.matchedToPlan}</b>
      + out-of-sequence <b style="color:${d.reconciliation.unsequencedQty>0?'#d97706':'inherit'}">${d.reconciliation.unsequencedQty}</b>
      + unplanned parts <b style="color:${d.reconciliation.unplannedQty>0?'#d97706':'inherit'}">${d.reconciliation.unplannedQty}</b>
      = Total OK produced <b>${d.reconciliation.totalOkAllProduction}</b>
      ${d.reconciliation.unsequencedQty>0 ? '<br><span style="color:#64748b">Out-of-sequence = OK qty of planned parts recorded with a sequence matching no plan row (e.g. unplanned entries of a part planned in multiple sequences).</span>' : ''}
    </div>` : ''}`;
  }

  // ════════════════════════════════════════════════════════
  //  2. MANPOWER
  // ════════════════════════════════════════════════════════
  async function _mp(p) {
    const d = await getData('mp', p);
    const ov = d.overall || {};
    const rows = d.byLine || [];
    return _hdr('Manpower Report',
      _filterText(p),
      `<b>Work Content</b> = Σ(CT × Qty) in standard man-minutes &nbsp;→ the labour this quantity needs. <b>Same on any shift or any day</b><br>
       <b>Required MP</b> = Work Content ÷ (Standard shift minutes × No. of days) &nbsp;→ depends only on the <b>quantity produced</b>, not on how many shifts were used<br>
       <b>Actual MP</b> = average of the hourly manpower entries (time-weighted)<br>
       <b>MP Gap</b> = Actual MP − Required MP &nbsp;(positive = over-staffed, negative = under-staffed)<br>
       <b>Net Avail Min</b> = Total Shift Time (full shift blueprint) − Planned Setup`) + `
    <div class="kpi-grid" style="grid-template-columns:repeat(5,1fr)">
      ${_kpi('Work Content',   ov.workContentMin, '',                           'Σ(CT × Qty) std man-min — fixed for this quantity, any shift or day')}
      ${_kpi('Required MP',    ov.requiredMP, '',                               'Work Content ÷ Net Avail — headcount for THIS time window')}
      ${_kpi('Actual MP',      ov.actualMP,   ov.actualMP>ov.requiredMP?'red':'green','Weighted avg deployed manpower')}
      ${_kpi('MP Gap',         ov.mpGap,      ov.mpGap>0?'red':'green',        'Actual − Required (+ = over-staffed)')}
      ${_kpi('MP Basis Min',   ov.mpBasisMin, '',                              `Standard shift ${d.stdShiftMin||'—'} min × ${d.daysIncluded||1} day(s)`)}
    </div>
    ${(d.shiftsIncluded||[]).length > 1 ? `<div class="alert" style="background:#f0fdf4;border:1px solid #86efac;color:#166534;font-size:12px;margin-bottom:10px">
      ✓ ${d.shiftsIncluded.length} shifts ran (${d.shiftsIncluded.join(', ')}). Required MP is unaffected by this —
      it is the manpower the <b>quantity</b> needs, measured against a standard ${d.stdShiftMin||''}-minute shift per day.
    </div>` : ''}
    <div class="tbl-wrap"><table>
      <tr>
        <th>Fractal</th><th>Line</th>
        <th title="Σ(CT × OK) ÷ Net Avail">Req MP</th>
        <th title="Weighted avg of deployed manpower">Act MP</th>
        <th title="Actual − Required MP">MP Gap</th>
        <th title="Σ(Avail − Setup) in minutes">Net Avail Min</th>
        <th title="Σ(Deployed MP × Avail) — weighted numerator">MP × Avail Min</th>
      </tr>
      ${rows.map(r=>`<tr>
        <td>${esc(r.fractal)}</td><td><b>${esc(r.lineName)}</b></td>
        <td>${r.requiredMP}</td>
        <td style="color:${r.actualMP>r.requiredMP?'#dc2626':'#059669'}">${r.actualMP}</td>
        <td style="font-weight:800;color:${r.mpGap>0?'#dc2626':'#059669'}">${r.mpGap}</td>
        <td>${r.netAvail}</td>
        <td style="color:#64748b">${r.clockedDLMin}</td>
      </tr>`).join('')}
      <tr class="total-row">
        <td colspan="2"><b>OVERALL</b></td>
        <td><b>${ov.requiredMP}</b></td><td><b>${ov.actualMP}</b></td>
        <td><b>${ov.mpGap}</b></td><td><b>${ov.netAvail}</b></td><td><b>${ov.clockedDLMin}</b></td>
      </tr>
    </table></div>`;
  }

  // ════════════════════════════════════════════════════════
  //  3. DLE
  // ════════════════════════════════════════════════════════
  async function _dle(p) {
    const d = await getData('dle', p);
    const ov = d.overall || {};
    const rows = d.byLine || [];
    return _hdr('DLE — Direct Labour Efficiency',
      _filterText(p),
      `<b>DLE %</b> = Σ(CT × OK Qty) ÷ ((Total Shift Time − Planned Setup) × Actual MP) × 100<br>
       <b>Earned Min</b> = Σ(CT × OK) — standard minutes earned through production<br>
       <b>Total Shift Time</b> = FULL shift blueprint minutes, counted once per line × date × shift that has any entry (hours without entries still count against DLE)<br>
       <b>Actual MP</b> = average of the hourly manpower entries (time-weighted)<br>
       <b>DLE &gt; 100%</b> means workers produced MORE than the standard expectation → line outperformed standard CT<br>
       <b>DLE &lt; 100%</b> means workers produced LESS than standard → inefficiency or idle time`) + `
    <div class="kpi-grid" style="grid-template-columns:repeat(6,1fr)">
      ${_kpi('DLE %',          ov.dle+'%',       ov.dle>=85?'green':ov.dle>=70?'amber':'red','Earned ÷ ((Total Shift Time − Setup) × Act MP) × 100')}
      ${_kpi('Earned Min',     ov.dleEarnedMin,  '',   'Σ(CT × OK) — standard minutes earned')}
      ${_kpi('Net Avail Min',  ov.netAvail,      '',   'Total Shift Time (full blueprint) − Planned Setup')}
      ${_kpi('Actual MP',      ov.actualMP,      '',   'Average of hourly manpower entries (time-weighted)')}
      ${_kpi('Required MP',    ov.requiredMP,    '',   'Σ(CT × OK) ÷ Net Avail — theoretical headcount')}
      ${_kpi('Entry Coverage', (ov.entryCoveragePct??100)+'%', (ov.entryCoveragePct??100)>=95?'green':'amber','Recorded slot minutes ÷ Total Shift Time — low coverage means hours are missing entries')}
    </div>
    <div style="background:#f0fdf4;border:1px solid #86efac;border-radius:8px;padding:9px 14px;font-size:12px;margin-bottom:10px">
      <b>DLE Denominator</b> = (Total Shift Time <b>${ov.totalShiftTime??ov.netAvail}</b> − Setup <b>${ov.sumSetup??0}</b>) × ${ov.actualMP} MP = <b>${Math.round(ov.netAvail * ov.actualMP)} man-min</b>
      &nbsp;|&nbsp; <b>Earned</b> = ${ov.dleEarnedMin} man-min
      &nbsp;|&nbsp; <b>DLE</b> = ${ov.dleEarnedMin} ÷ ${Math.round(ov.netAvail * ov.actualMP)} × 100 = <b>${ov.dle}%</b>
    </div>
    ${(ov.entryCoveragePct??100) < 95 ? `<div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:9px 14px;font-size:12px;margin-bottom:10px">
      ⚠ <b>Entry coverage is ${ov.entryCoveragePct}%</b> — only ${ov.clockedDLMin ? Math.round(ov.clockedDLMin/Math.max(ov.actualMP,0.01)) : '?'} of ${ov.totalShiftTime} blueprint minutes have hourly entries.
      Per plant rule, DLE is judged against the FULL shift, so missing hours pull DLE down. Complete the hourly entries to see true efficiency.
    </div>` : ''}
    <div class="tbl-wrap"><table>
      <tr>
        <th>Fractal</th><th>Line</th>
        <th title="Σ(CT×OK) ÷ (Net Avail × Act MP) × 100">DLE %</th>
        <th title="Σ(CT×OK) ÷ Net Avail">Req MP</th>
        <th title="Weighted avg deployed manpower">Act MP</th>
        <th title="Actual − Required MP">MP Gap</th>
        <th title="Σ(CT × OK) — standard minutes earned through production">Earned Min<br><small style="font-weight:400;font-size:10px">CT × OK</small></th>
        <th title="Σ(Avail − Setup) — productive time available">Net Avail Min<br><small style="font-weight:400;font-size:10px">Avail − Setup</small></th>
        <th title="Net Avail × Act MP — total man-minutes available">DLE Denom<br><small style="font-weight:400;font-size:10px">NetAvail × MP</small></th>
        <th title="Recorded slot minutes ÷ Total Shift Time">Coverage</th>
      </tr>
      ${rows.map(r=>`<tr>
        <td>${esc(r.fractal)}</td><td><b>${esc(r.lineName)}</b></td>
        <td style="font-weight:800;color:${r.dle>=85?'#059669':r.dle>=70?'#d97706':'#dc2626'}">${r.dle}%</td>
        <td>${r.requiredMP}</td><td>${r.actualMP}</td>
        <td style="color:${r.mpGap>0?'#dc2626':'#059669'}">${r.mpGap}</td>
        <td style="font-weight:700">${r.dleEarnedMin}</td>
        <td>${r.netAvail}</td>
        <td style="color:#64748b">${Math.round(r.netAvail * r.actualMP)}</td>
        <td style="color:${(r.entryCoveragePct??100)>=95?'#059669':'#d97706'}">${r.entryCoveragePct??100}%</td>
      </tr>`).join('')}
      <tr class="total-row">
        <td colspan="2"><b>OVERALL</b></td>
        <td><b>${ov.dle}%</b></td><td><b>${ov.requiredMP}</b></td><td><b>${ov.actualMP}</b></td>
        <td><b>${ov.mpGap}</b></td><td><b>${ov.dleEarnedMin}</b></td>
        <td><b>${ov.netAvail}</b></td>
        <td><b>${Math.round(ov.netAvail * ov.actualMP)}</b></td>
        <td><b>${ov.entryCoveragePct??100}%</b></td>
      </tr>
    </table></div>`;
  }

  // ════════════════════════════════════════════════════════
  //  4. OEE
  // ════════════════════════════════════════════════════════
  async function _oee(p) {
    const d = await getData('oee', p);
    const ov = d.overall || {};
    const rows = d.byLine || [];
    return _hdr('OEE — Overall Equipment Effectiveness',
      _filterText(p),
      `<b>OEE %</b> = Availability × Performance × Quality × 100<br>
       <b>Availability</b> = Operating Min ÷ Worked Min &nbsp;→ How much of scheduled time was actually running<br>
       <b>Operating Min</b> = Worked − Setup − Downtime<br>
       <b>Performance</b> = Ideal Min ÷ Operating Min &nbsp;→ Speed vs standard rate (shown raw; may exceed 100%)<br>
       <b>Ideal Min</b> = Σ(Pitch Time × Total Qty) — time needed at standard rate<br>
       <b>Quality</b> = OK Qty ÷ Total Qty &nbsp;→ First-pass yield<br>
       <b>OEE Threshold</b>: ≥75% = Good (green), &lt;75% = Needs attention (red)`) + `
    <div class="kpi-grid" style="grid-template-columns:repeat(6,1fr)">
      ${_kpi('OEE %',         ov.oee+'%',          ov.oee>=75?'green':'red',   'A × P × Q × 100 — ≥75% is target')}
      ${_kpi('Availability',  ov.availability+'%',  ov.availability>=90?'green':'amber','Operating ÷ Worked × 100')}
      ${_kpi('Performance',   ov.performance+'%',   '',                         'Ideal ÷ Operating × 100 (raw, can exceed 100%)')}
      ${_kpi('Quality',       ov.quality+'%',       ov.quality>=99?'green':'amber','OK ÷ Total Qty × 100')}
      ${_kpi('Operating Min', ov.operatingMin,      '',                         'Worked − Setup − Downtime')}
      ${_kpi('Downtime Min',  ov.downtimeMin,       ov.downtimeMin>0?'amber':'','Total logged downtime across all slots')}
    </div>
    <div style="background:#f0fdf4;border:1px solid #86efac;border-radius:8px;padding:9px 14px;font-size:12px;margin-bottom:10px">
      <b>Worked Min</b> = ${ov.actualWorkedMin} &nbsp;|&nbsp;
      <b>Operating Min</b> = ${ov.actualWorkedMin} − ${ov.setupMin} setup − ${ov.downtimeMin} DT = <b>${ov.operatingMin}</b> &nbsp;|&nbsp;
      <b>Ideal Min</b> = ${ov.idealMin} &nbsp;|&nbsp;
      A = ${ov.availability}% &nbsp;|&nbsp; P = ${ov.performance}% &nbsp;|&nbsp; Q = ${ov.quality}%
      &nbsp;→&nbsp; OEE = <b>${ov.oee}%</b>
    </div>
    <div class="tbl-wrap"><table>
      <tr>
        <th>Fractal</th><th>Line</th>
        <th title="A × P × Q × 100">OEE %</th>
        <th title="Operating ÷ Worked × 100">Avail %</th>
        <th title="Ideal ÷ Operating × 100 (raw)">Perf %</th>
        <th title="OK ÷ Total Qty × 100">Quality %</th>
        <th title="Worked − Setup − DT">Operating Min</th>
        <th title="Total logged downtime">DT Min</th>
        <th title="Total OK produced">OK Qty</th>
      </tr>
      ${rows.map(r=>`<tr>
        <td>${esc(r.fractal)}</td><td><b>${esc(r.lineName)}</b></td>
        <td>${UI.oeeBar(r.oee)}</td>
        <td>${r.availability}%</td>
        <td>${r.performance}%${r.performance>100?' <span class="badge badge--warn" style="font-size:9px">Exceeds 100%</span>':''}</td>
        <td>${r.quality}%</td>
        <td>${r.operatingMin}</td>
        <td style="color:${r.downtimeMin>0?'#d97706':'inherit'}">${r.downtimeMin}</td>
        <td>${r.okQty}</td>
      </tr>`).join('')}
      <tr class="total-row">
        <td colspan="2"><b>OVERALL</b></td>
        <td>${UI.oeeBar(ov.oee)}</td>
        <td><b>${ov.availability}%</b></td><td><b>${ov.performance}%</b></td>
        <td><b>${ov.quality}%</b></td><td><b>${ov.operatingMin}</b></td>
        <td><b>${ov.downtimeMin}</b></td><td><b>${ov.okQty}</b></td>
      </tr>
    </table></div>`;
  }

  // ════════════════════════════════════════════════════════
  //  5. RSF
  // ════════════════════════════════════════════════════════
  async function _rsf(p) {
    const d = await getData('rsf', p);
    const rows = d.rows || [];
    return _hdr('SAR — Sequence Adherence Rate',
      _filterText(p),
      `<b>Actual Qty</b> = quantity judged for this row — single-sequence parts count ALL production of the part; a part planned in multiple sequences counts only qty recorded with that row's sequence (rows always add up to the total matched)<br>
       <b>Qty Adherence (Y/N)</b> = Y when Actual Qty is within the ± tolerance of Plan Qty (two-sided — over-production beyond the band also fails)<br>
       <b>Seq Adherence (Y/N)</b> = Y when any qty of that part was produced in the planned sequence slot<br>
       <b>SAR = Y</b> only when BOTH Qty Adherence AND Seq Adherence = Y (sequence-based, not hour-based)<br>
       <b>Unplanned production</b> = own row (UP), Qty Adh = N, Seq Adh = N, and COUNTS in the SAR denominator<br>
       <b>SAR %</b> = SAR Hits ÷ Total Rows (plan rows + UP rows) × 100 · Qty tolerance ±${d.tolerancePct??10}%`) + `
    <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr)">
      ${_kpi('SAR %',     (d.sarPct??d.rsfPct)+'%', (d.sarPct??d.rsfPct)>=95?'green':(d.sarPct??d.rsfPct)>=80?'amber':'red','SAR Hits ÷ Total Rows × 100')}
      ${_kpi('SAR Hits',  d.sarHits??d.rsfHits, '',                                      'Rows where BOTH Qty Adh AND Seq Adh = Y')}
      ${_kpi('Total Rows',d.total,      '',                                              'Plan rows + unplanned (UP) rows evaluated')}
    </div>
    <div class="tbl-wrap"><table>
      <tr>
        <th>Date</th><th>Line</th><th>Seq</th><th>Part No</th>
        <th title="Scheduled production quantity">Plan Qty</th>
        <th title="Qty judged for this row (per-sequence for multi-sequence parts) — rows sum to matched total">Actual Qty</th>
        <th title="Y = Actual within ±10% of Plan">Qty Adh</th>
        <th title="Y = Part was produced in this planned sequence slot">Seq Adh</th>
        <th title="Y only when both Qty Adh AND Seq Adh = Y">SAR</th>
      </tr>
      ${rows.map(r => {
        const prod = AppState.productById(r.productId);
        return `<tr>
          <td>${esc(r.date)}</td><td>${esc(AppState.lineName(r.lineId))}</td>
          <td>${r.unplanned?'<span style="background:#fed7aa;border-radius:4px;padding:1px 6px;font-size:10px;font-weight:800" title="Unplanned production — counts in SAR as N/N">UP</span>':r.sequence}</td>
          <td><b>${esc(prod?.partNumber||r.productId)}</b></td>
          <td>${r.unplanned?'—':r.plannedQty}</td>
          <td style="font-weight:800;color:${(r.adherenceQty??r.actualQty)>=r.plannedQty?'#059669':'#dc2626'}">${r.adherenceQty??r.actualQty}${r.multiSeq?` <span style="font-size:10px;color:#94a3b8" title="Total of this part across all sequences">/ ${r.actualQty} part</span>`:''}</td>
          <td class="${r.qtyAdh==='Y'?'adh-y':'adh-n'}" title="${r.qtyAdh==='Y'?'Within tolerance of plan':'Outside tolerance of plan'}">${r.qtyAdh}</td>
          <td class="${r.seqAdh==='Y'?'adh-y':'adh-n'}" title="${r.seqAdh==='Y'?'Produced in planned sequence slot':'Not produced in planned sequence slot'}">${r.seqAdh}</td>
          <td style="font-weight:800;text-align:center;color:${(r.sar??r.rsf)?'#059669':'#dc2626'}" title="${(r.sar??r.rsf)?'Both Qty & Seq adherent':'Failed adherence'}">${(r.sar??r.rsf)?'✓':'✕'}</td>
        </tr>`;
      }).join('')}
      <tr class="total-row">
        <td colspan="5"><b>SAR TOTAL</b></td>
        <td></td>
        <td><b>${d.qtyY}/${d.total} Qty Y</b></td>
        <td><b>${d.seqY}/${d.total} Seq Y</b></td>
        <td><b>${d.sarPct??d.rsfPct}%</b></td>
      </tr>
    </table></div>
    ${d.diagnostics ? `<div class="card" style="margin-top:10px;font-size:12px;color:#334155">
      <b>Reconciliation:</b>
      Total OK produced <b>${d.diagnostics.totalOkAllProduction}</b> =
      matched to plan <b>${d.diagnostics.totalOkAllProduction - d.diagnostics.unsequencedQty - (d.diagnostics.unplannedParts||[]).reduce((a,u)=>a+u.qty,0)}</b>
      + out-of-sequence <b style="color:${d.diagnostics.unsequencedQty>0?'#d97706':'inherit'}">${d.diagnostics.unsequencedQty}</b>
      + unplanned parts <b style="color:${(d.diagnostics.unplannedParts||[]).length?'#d97706':'inherit'}">${(d.diagnostics.unplannedParts||[]).reduce((a,u)=>a+u.qty,0)}</b>.
      ${d.diagnostics.unsequencedQty>0 ? 'Out-of-sequence qty was produced for planned parts but recorded with a sequence matching no plan row (e.g. unplanned entries) — it counts in OEE but not in adherence.' : ''}
    </div>` : ''}`;
  }

  // ════════════════════════════════════════════════════════
  //  6. DOWNTIME PARETO
  // ════════════════════════════════════════════════════════
  async function _dt(p) {
    const d = await getData('dt', p);
    const rows   = d.rows   || [];
    const events = d.events || [];
    let pieStart = 0;
    const pieStops = rows.map((r,i) => {
      const deg = d.totalMin ? (r.minutes/d.totalMin)*360 : 0;
      const seg = `${PIE_COLORS[i%PIE_COLORS.length]} ${pieStart.toFixed(1)}deg ${(pieStart+deg).toFixed(1)}deg`;
      pieStart += deg; return seg;
    });
    return _hdr('Downtime Pareto',
      _filterText(p),
      `<b>Total DT Min</b> = Sum of all logged downtime minutes across all slots<br>
       <b>Pareto</b> = Categories sorted by total minutes (highest first) to identify biggest losses<br>
       <b>%</b> = Category Minutes ÷ Total DT Min × 100<br>
       <b>Note:</b> Downtime minutes are logged by operator in the production entry screen`) + `
    <div class="kpi-grid" style="grid-template-columns:repeat(2,1fr)">
      ${_kpi('Total DT Min',   d.totalMin, d.totalMin>0?'red':'', 'Total logged downtime across all slots and lines')}
      ${_kpi('DT Categories',  rows.length,'',                    'Number of distinct downtime categories recorded')}
    </div>
    ${rows.length ? `
      <div class="pie-wrap">
        <div class="pie-chart" style="background:conic-gradient(${pieStops.join(',')})"></div>
        <div class="pie-legend">
          ${rows.map((r,i)=>`<div>
            <span class="pie-key" style="background:${PIE_COLORS[i%PIE_COLORS.length]}"></span>
            <b>${esc(r.category)}</b>: ${r.minutes} min (${r.pct}%)
          </div>`).join('')}
        </div>
      </div>
      <div class="tbl-wrap"><table>
        <tr><th>#</th><th>Downtime Category</th><th title="Total minutes logged for this category">Minutes</th><th title="Category ÷ Total × 100">% of Total</th></tr>
        ${rows.map((r,i)=>`<tr>
          <td>${i+1}</td><td>${esc(r.category)}</td>
          <td style="font-weight:800;color:#dc2626">${r.minutes}</td><td>${r.pct}%</td>
        </tr>`).join('')}
        <tr class="total-row"><td colspan="2"><b>TOTAL</b></td><td><b>${d.totalMin}</b></td><td><b>100%</b></td></tr>
      </table></div>
      <div class="card" style="margin-top:10px">
        <div class="card__title">Downtime Event Log</div>
        <div class="tbl-wrap"><table>
          <tr><th>Date</th><th>Line</th><th>Shift</th><th>Slot</th><th>Category</th><th>Start</th><th>End</th><th>Min</th><th>Remark</th></tr>
          ${events.map(e=>`<tr>
            <td>${esc(e.date)}</td><td>${esc(AppState.lineName(e.lineId))}</td>
            <td>${esc(e.shiftCode)}</td><td>${esc(e.timeSlot)}</td>
            <td><b>${esc(e.category)}</b></td>
            <td>${esc(e.startTime)}</td><td>${esc(e.endTime)}</td>
            <td style="font-weight:800">${e.minutes}</td><td style="font-size:11px;color:#64748b">${esc(e.remark||'—')}</td>
          </tr>`).join('')}
        </table></div>
      </div>` : '<div class="alert alert--ok">No downtime recorded for selected filters.</div>'}`;
  }

  // ════════════════════════════════════════════════════════
  //  7. NOT-OK / DEFECT REDUCTION REPORT
  // ════════════════════════════════════════════════════════
  async function _notok(p) {
    const [slots, pva] = await getData('notok', p);

    function parseBreakdown(raw) {
      if (!raw) return [];
      try { const a=JSON.parse(raw); if(Array.isArray(a)) return a.filter(x=>x.qty>0); } catch(_){}
      if (raw.trim()) { const cat=raw.includes('|')?raw.split('|')[0]:raw; return [{category:cat,qty:1}]; }
      return [];
    }

    // Build raw rows — one per defect category per product-slot entry
    const rows=[]; let totalNok=0, totalOk=0;
    const catMap={}, lineMap={}, partMap={}, shiftMap={}, dateMap={};

    for (const s of (slots||[])) {
      for (const item of (s.items||[])) {
        const ok  = num(item.actualOk);
        const breakdown = parseBreakdown(item.nokRemark);
        // The Not-OK FIELD is authoritative — every entered unit counts.
        // Categorised qty comes from the Defects modal; any remainder the
        // operator didn't classify shows explicitly as Unclassified so
        // the report always accounts for 100% of Not-OK units.
        const classified = breakdown.reduce((a,x)=>a+num(x.qty),0);
        const nok = Math.max(num(item.actualNotOk), classified);
        totalOk += ok;
        if (nok<=0) continue;

        const lineName = AppState.lineName(s.lineId);
        const cats = [...breakdown];
        if (nok > classified) cats.push({ category:'(Unclassified)', qty: nok - classified });

        for (const b of cats) {
          const row = {
            date:s.date, line:lineName, lineId:s.lineId,
            shift:s.shiftCode, slot:s.timeSlot,
            partNumber:item.pnSnap, product:item.nameSnap,
            ok, nok:b.qty, category:b.category,
            isUnplanned:item.isUnplanned,
          };
          rows.push(row);
          totalNok += b.qty;
          catMap[b.category]   = (catMap[b.category]  ||0) + b.qty;
          lineMap[lineName]    = (lineMap[lineName]    ||0) + b.qty;
          partMap[item.pnSnap] = (partMap[item.pnSnap]||0) + b.qty;
          shiftMap[s.shiftCode]= (shiftMap[s.shiftCode]||0) + b.qty;
          dateMap[s.date]      = (dateMap[s.date]      ||0) + b.qty;
        }
      }
    }

    const totalProduced = totalOk + totalNok;
    const defectRate    = totalProduced > 0 ? (totalNok / totalProduced * 100).toFixed(2) : '0.00';
    const pareto        = Object.entries(catMap).sort((a,b)=>b[1]-a[1]);

    if (!rows.length) {
      return _hdr('Not-OK / Defect Reduction Report', _filterText(p),
        `<b>Defect Rate</b> = Not-OK ÷ (OK + Not-OK) × 100 | <b>Pareto 80/20</b>: top categories causing 80% of defects`) +
        '<div class="alert alert--ok" style="margin-top:12px">✓ No defects recorded for selected period and filters.</div>';
    }

    // ── Cumulative Pareto ──
    let cumQty=0;
    const paretoRows = pareto.map(([cat,qty],i) => {
      cumQty += qty;
      const pct    = Math.round(qty/totalNok*100);
      const cumPct = Math.round(cumQty/totalNok*100);
      const is80   = cumPct <= 80 || (i>0 && Math.round((cumQty-qty)/totalNok*100) < 80);
      return { rank:i+1, cat, qty, pct, cumPct, is80 };
    });

    // ── Line × Defect matrix ──
    const lines   = [...new Set(rows.map(r=>r.line))];
    const cats    = pareto.map(([c])=>c);
    const matrix  = {};
    rows.forEach(r => {
      const k = r.line+'|||'+r.category;
      matrix[k] = (matrix[k]||0) + r.nok;
    });

    // ── Part × Defect breakdown ──
    const partDefMap = {};
    rows.forEach(r => {
      if (!partDefMap[r.partNumber]) partDefMap[r.partNumber] = { ok:0, nok:0, cats:{} };
      partDefMap[r.partNumber].nok += r.nok;
      partDefMap[r.partNumber].cats[r.category] = (partDefMap[r.partNumber].cats[r.category]||0)+r.nok;
    });
    // Add OK counts
    for (const s of (slots||[])) {
      for (const item of (s.items||[])) {
        if (!partDefMap[item.pnSnap]) continue;
        partDefMap[item.pnSnap].ok += num(item.actualOk);
      }
    }

    // ── Shift breakdown ──
    const shiftPareto = Object.entries(shiftMap).sort((a,b)=>b[1]-a[1]);

    // ── Date trend (if multi-day) ──
    const dates      = Object.keys(dateMap).sort();
    const multiDay   = dates.length > 1;

    return _hdr('Not-OK / Defect Reduction Report', _filterText(p),
      `<b>Defect Rate</b> = Not-OK ÷ (OK + Not-OK) × 100<br>
       <b>Pareto 80/20 Rule</b>: Focus on top categories causing 80% of defects → highlighted in red<br>
       <b>Line × Defect Matrix</b>: Which lines produce which defect types → targets containment actions<br>
       <b>Part × Defect</b>: Which part numbers have highest defect rates → prioritises design/process review`) + `

    <!-- ── Top KPIs ── -->
    <div class="kpi-grid" style="grid-template-columns:repeat(5,1fr);margin-bottom:14px">
      ${_kpi('Total Not-OK',    totalNok,          'red',                                     'Total defective units in period')}
      ${_kpi('Total Produced',  totalProduced,     '',                                        'OK + Not-OK across all entries')}
      ${_kpi('Defect Rate',     defectRate+'%',    parseFloat(defectRate)>2?'red':parseFloat(defectRate)>0.5?'amber':'green','Not-OK ÷ (OK+Not-OK) × 100')}
      ${_kpi('Defect Types',    pareto.length,     '',                                        'Distinct defect categories recorded')}
      ${_kpi('Lines Affected',  lines.length,      '',                                        'Production lines with at least one defect')}
    </div>

    <!-- ── Section 1: Pareto with 80/20 ── -->
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin:14px 0 8px;border-left:4px solid #dc2626;padding-left:10px">
      Section 1 — Defect Pareto (80/20 Analysis)
    </div>
    <div style="font-size:11px;color:#64748b;margin-bottom:8px">
      🔴 Highlighted rows = top categories causing ≤80% of total defects → prioritise these for root cause analysis
    </div>
    <div class="tbl-wrap" style="margin-bottom:16px"><table>
      <tr>
        <th>#</th>
        <th>Defect Category</th>
        <th title="Total not-ok units for this category">NOK Qty</th>
        <th title="Category ÷ Total × 100">This Cat %</th>
        <th title="Running total %">Cumulative %</th>
        <th title="Pareto bar">Distribution</th>
        <th title="In the vital 80% that cause most defects">Priority</th>
      </tr>
      ${paretoRows.map(r=>`<tr style="${r.is80?'background:#fff1f2':''}">
        <td style="font-weight:800;color:${r.is80?'#dc2626':'#64748b'}">${r.rank}</td>
        <td><b>${esc(r.cat)}</b></td>
        <td style="font-weight:800;color:#dc2626">${r.qty}</td>
        <td>${r.pct}%</td>
        <td style="font-weight:700;color:${r.cumPct<=80?'#dc2626':'#64748b'}">${r.cumPct}%</td>
        <td>
          <div style="background:#fee2e2;border-radius:4px;height:14px;width:200px;overflow:hidden">
            <div style="height:100%;width:${r.pct}%;background:${r.is80?'#dc2626':'#f87171'};transition:width .3s"></div>
          </div>
        </td>
        <td style="text-align:center">
          ${r.is80
            ? '<span style="background:#dc2626;color:#fff;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:800">VITAL FEW</span>'
            : '<span style="background:#e2e8f0;color:#64748b;padding:2px 8px;border-radius:999px;font-size:10px">Trivial Many</span>'}
        </td>
      </tr>`).join('')}
      <tr class="total-row">
        <td colspan="2"><b>TOTAL</b></td>
        <td><b>${totalNok}</b></td>
        <td><b>100%</b></td>
        <td><b>100%</b></td>
        <td colspan="2"></td>
      </tr>
    </table></div>

    <!-- ── Section 2: Line × Defect Matrix ── -->
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin:14px 0 8px;border-left:4px solid var(--blue);padding-left:10px">
      Section 2 — Line × Defect Category Matrix
    </div>
    <div style="font-size:11px;color:#64748b;margin-bottom:8px">
      Shows which defect types occur on which production lines → guides containment and process isolation
    </div>
    <div class="tbl-wrap" style="margin-bottom:16px"><table>
      <tr>
        <th>Line</th>
        <th title="Total NOK on this line">Total NOK</th>
        ${cats.slice(0,8).map(c=>`<th title="${esc(c)}" style="max-width:80px;white-space:normal;font-size:10px">${esc(c.length>20?c.slice(0,18)+'…':c)}</th>`).join('')}
        ${cats.length>8?`<th style="font-size:10px">Others</th>`:''}
      </tr>
      ${lines.map(line=>{
        const lineTotal = lineMap[line]||0;
        const topCats   = cats.slice(0,8).map(c => {
          const v = matrix[line+'|||'+c]||0;
          return `<td style="text-align:center;font-weight:${v>0?'800':'400'};color:${v>0?'#dc2626':'#cbd5e1'}">${v>0?v:'—'}</td>`;
        }).join('');
        const othersTotal = cats.slice(8).reduce((a,c)=>a+(matrix[line+'|||'+c]||0),0);
        return `<tr>
          <td><b>${esc(line)}</b></td>
          <td style="font-weight:800;color:#dc2626;text-align:center">${lineTotal}</td>
          ${topCats}
          ${cats.length>8?`<td style="text-align:center;color:${othersTotal>0?'#dc2626':'#cbd5e1'}">${othersTotal>0?othersTotal:'—'}</td>`:''}
        </tr>`;
      }).join('')}
    </table></div>

    <!-- ── Section 3: Part × Defect Rate ── -->
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin:14px 0 8px;border-left:4px solid #d97706;padding-left:10px">
      Section 3 — Part Number Defect Analysis
    </div>
    <div style="font-size:11px;color:#64748b;margin-bottom:8px">
      Defect rate per part number → identifies which products need design review or process tightening
    </div>
    <div class="tbl-wrap" style="margin-bottom:16px"><table>
      <tr>
        <th>Part Number</th>
        <th title="Total OK produced">OK Qty</th>
        <th title="Total not-ok units">Not-OK Qty</th>
        <th title="Not-OK ÷ (OK+Not-OK) × 100">Defect Rate %</th>
        <th>Top Defect Category</th>
        <th>All Defects</th>
      </tr>
      ${Object.entries(partDefMap).sort((a,b)=>b[1].nok-a[1].nok).map(([part,pd])=>{
        const tot     = pd.ok + pd.nok;
        const rate    = tot>0?(pd.nok/tot*100).toFixed(1):0;
        const topDef  = Object.entries(pd.cats).sort((a,b)=>b[1]-a[1])[0];
        const allDefs = Object.entries(pd.cats).sort((a,b)=>b[1]-a[1]).map(([c,q])=>`${c}: ${q}`).join(' | ');
        return `<tr>
          <td><b>${esc(part)}</b></td>
          <td style="color:#059669;font-weight:700">${pd.ok}</td>
          <td style="color:#dc2626;font-weight:800">${pd.nok}</td>
          <td style="font-weight:800;color:${parseFloat(rate)>5?'#dc2626':parseFloat(rate)>1?'#d97706':'#059669'}">${rate}%</td>
          <td>${topDef?`<b>${esc(topDef[0])}</b> (${topDef[1]})`:'-'}</td>
          <td style="font-size:11px;color:#64748b">${esc(allDefs)}</td>
        </tr>`;
      }).join('')}
    </table></div>

    <!-- ── Section 4: Shift Distribution ── -->
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin:14px 0 8px;border-left:4px solid #7c3aed;padding-left:10px">
      Section 4 — Shift-wise Defect Distribution
    </div>
    <div style="font-size:11px;color:#64748b;margin-bottom:8px">
      Which shift generates most defects → guides shift-specific training and supervision focus
    </div>
    <div class="tbl-wrap" style="margin-bottom:16px"><table>
      <tr><th>Shift</th><th>Not-OK Qty</th><th>% of Total</th><th>Distribution</th></tr>
      ${shiftPareto.map(([shift,qty])=>{
        const pct=Math.round(qty/totalNok*100);
        return `<tr>
          <td><b>Shift ${esc(shift)}</b></td>
          <td style="font-weight:800;color:#dc2626">${qty}</td>
          <td>${pct}%</td>
          <td>
            <div style="background:#ede9fe;border-radius:4px;height:14px;width:200px;overflow:hidden">
              <div style="height:100%;width:${pct}%;background:#7c3aed"></div>
            </div>
          </td>
        </tr>`;
      }).join('')}
    </table></div>

    ${multiDay ? `
    <!-- ── Section 5: Date Trend ── -->
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin:14px 0 8px;border-left:4px solid #059669;padding-left:10px">
      Section 5 — Daily Defect Trend
    </div>
    <div style="font-size:11px;color:#64748b;margin-bottom:8px">
      Day-by-day defect volumes → identifies if defects are improving, worsening, or spiking on specific dates
    </div>
    <div class="tbl-wrap" style="margin-bottom:16px"><table>
      <tr><th>Date</th><th>Not-OK Qty</th><th>% of Period Total</th><th>Trend Bar</th></tr>
      ${dates.map(dt=>{
        const qty=dateMap[dt];
        const pct=Math.round(qty/totalNok*100);
        const maxDay=Math.max(...Object.values(dateMap));
        const barW=Math.round(qty/maxDay*200);
        return `<tr>
          <td>${esc(dt)}</td>
          <td style="font-weight:800;color:#dc2626">${qty}</td>
          <td>${pct}%</td>
          <td>
            <div style="background:#dcfce7;border-radius:4px;height:14px;width:200px;overflow:hidden">
              <div style="height:100%;width:${barW}px;background:#059669"></div>
            </div>
          </td>
        </tr>`;
      }).join('')}
    </table></div>` : ''}

    <!-- ── Section 6: Full Detail Log ── -->
    <div style="font-size:13px;font-weight:800;color:#0f172a;margin:14px 0 8px;border-left:4px solid #64748b;padding-left:10px">
      Section ${multiDay?'6':'5'} — Full Defect Event Log
    </div>
    <div style="font-size:11px;color:#64748b;margin-bottom:8px">
      Complete audit trail — every not-ok entry with date, line, shift, slot, part, category and quantity
    </div>
    <div class="tbl-wrap"><table>
      <tr>
        <th>Date</th><th>Line</th><th>Shift</th><th>Slot</th>
        <th>Part No</th><th>Product</th>
        <th title="OK units in this slot for this product">OK Qty</th>
        <th title="Not-OK units for this specific defect">NOK Qty</th>
        <th title="NOK ÷ (OK+NOK) × 100">Defect Rate</th>
        <th>Defect Category</th>
        <th>Type</th>
      </tr>
      ${rows.map(r=>{
        const tot=r.ok+r.nok;
        const rate=tot>0?(r.nok/tot*100).toFixed(1)+'%':'—';
        return `<tr>
          <td>${esc(r.date)}</td><td>${esc(r.line)}</td>
          <td>${esc(r.shift)}</td><td>${esc(r.slot)}</td>
          <td><b>${esc(r.partNumber)}</b></td><td style="font-size:11px;color:#64748b">${esc(r.product)}</td>
          <td style="color:#059669;font-weight:700">${r.ok}</td>
          <td style="color:#dc2626;font-weight:800">${r.nok}</td>
          <td style="font-weight:700;color:${parseFloat(rate)>5?'#dc2626':parseFloat(rate)>1?'#d97706':'#059669'}">${rate}</td>
          <td><b>${esc(r.category)}</b></td>
          <td>${r.isUnplanned?'<span class="badge badge--warn">Unplanned</span>':'<span class="badge badge--info">Planned</span>'}</td>
        </tr>`;
      }).join('')}
    </table></div>`;
  }

  // ── KPI card with tooltip ────────────────────────────
  function _kpi(label, value, accent, tooltip) {
    const colors = { green:'#059669', red:'#dc2626', amber:'#d97706', '':'var(--blue)' };
    const c = colors[accent] || 'var(--blue)';
    return `<div style="background:#fff;border:1px solid #dde3ef;border-left:4px solid ${c};border-radius:10px;padding:10px 13px;box-shadow:0 1px 4px #0f172a0d" title="${esc(tooltip||'')}">
      <div style="font-size:9px;font-weight:700;text-transform:uppercase;color:#64748b;letter-spacing:.4px">${esc(label)}</div>
      <div style="font-size:20px;font-weight:900;color:#0f172a;line-height:1.2;margin-top:4px">${esc(String(value))}</div>
      ${tooltip?`<div style="font-size:10px;color:#94a3b8;margin-top:3px;line-height:1.3">${esc(tooltip)}</div>`:''}
    </div>`;
  }

  async function exportCurrent() {
    // Uses ExcelExport engine — proper SpreadsheetML with colours, borders, merged cells
    await ExcelExport.reports(_currentType, _params());
  }

  return { show, refresh, exportCurrent, getData, fractalChange };
})();

window.Reports = Reports;
