'use strict';
/**
 * ProTrack Enterprise — PMR (Production Monitoring Report)
 * Full report: KPIs · Per-line table · Downtime Pareto · Excel export
 */
const PMR = (() => {
  // ONE fetch for view and Excel export (cached per filters).
  let _cache = { key: null, data: null };
  async function getData(params) {
    const key = JSON.stringify(params || {});
    if (_cache.key === key) return _cache.data;
    const data = await API.ReportsAPI.pmr(params);
    _cache = { key, data };
    return data;
  }

  const PIE_COLORS = ['var(--blue)','#059669','#dc2626','#d97706','#7c3aed','#0891b2','#be123c','#4b5563','#0f766e','#c2410c'];

  function _params() {
    const p = { date: document.getElementById('pmr-date')?.value || today() };
    const shift   = document.getElementById('pmr-shift')?.value;
    const lineId  = document.getElementById('pmr-line')?.value;
    const fractal = document.getElementById('pmr-fractal')?.value;
    if (shift)   p.shiftCode = shift;
    if (lineId)  p.lineId    = lineId;
    if (fractal) p.fractalId = fractal;   // scope to the fractal, not just the dropdown
    return p;
  }

  async function render() {
    const out = document.getElementById('pmr-report');
    if (!out) return;
    out.innerHTML = '<div class="alert">Loading…</div>';
    try {
      _cache = { key: null, data: null };   // View = always fresh; Export reuses this fetch
      const data = await getData(_params());
      out.innerHTML = _buildReport(data);
    } catch(e) {
      out.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
    }
  }

  // ═══════════════════════════════════════════════════════
  //  REPORT BUILDER
  // ═══════════════════════════════════════════════════════
  function _buildReport(data) {
    const m      = data.meta    || {};
    const ov     = data.overall || {};
    const groups = data.groups  || [];
    const oee    = ov.oee       || {};
    const labour = ov.labour    || {};
    const pva    = ov.pva       || {};
    const dt     = ov.downtime  || {};
    const pareto = dt.rows      || [];
    const dtTotal= dt.totalMin  || 0;

    // ── Overall KPI strip ──
    const kpiStrip = `
    <div style="display:grid;grid-template-columns:repeat(8,1fr);gap:8px;margin-bottom:16px">
      ${_kpi('Plan',        pva.planTotal||0,    '')}
      ${_kpi('Actual',      pva.actualTotal||0,  (pva.actualTotal||0)>=(pva.planTotal||0)?'green':'red')}
      ${_kpi('Completion',  (pva.completion||0)+'%', (pva.completion||0)>=95?'green':(pva.completion||0)>=75?'amber':'red')}
      ${_kpi('Req MP',      labour.requiredMP||0, '')}
      ${_kpi('Act MP',      labour.actualMP||0,   '')}
      ${_kpi('DLE',         (labour.dle||0)+'%',  (labour.dle||0)>=85?'green':'red')}
      ${_kpi('OEE',         (oee.oee||0)+'%',     (oee.oee||0)>=75?'green':'red')}
      ${_kpi('DT Min',      dtTotal,              dtTotal>0?'amber':'')}
    </div>`;

    // ── OEE breakdown bar ──
    const oeeBar = `
    <div style="background:#fff;border:1px solid #dde3ef;border-radius:12px;padding:14px 18px;margin-bottom:14px">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:10px">OEE Breakdown</div>
      <div style="display:flex;gap:0;border-radius:8px;overflow:hidden;height:28px">
        ${_oeeSegment('Availability', oee.availability||0, 'var(--blue)')}
        ${_oeeSegment('Performance',  oee.performance||0,  '#059669')}
        ${_oeeSegment('Quality',      oee.quality||0,      '#7c3aed')}
      </div>
      <div style="display:flex;gap:16px;margin-top:8px;font-size:11px;flex-wrap:wrap">
        <span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--blue);margin-right:4px"></span>A: <b>${oee.availability||0}%</b></span>
        <span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#059669;margin-right:4px"></span>P: <b>${oee.performance||0}%</b>${(oee.performance||0)>100?' <span class="badge badge--warn" style="font-size:9px">Exceeds 100%</span>':''}</span>
        <span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#7c3aed;margin-right:4px"></span>Q: <b>${oee.quality||0}%</b></span>
        <span style="font-weight:800;color:${(oee.oee||0)>=75?'#059669':'#dc2626'}">OEE: ${oee.oee||0}%</span>
      </div>
    </div>`;

    // ── Per-line cards ──
    const lineCards = groups.map(g => _lineCard(g)).join('');

    // ── Main production table ──
    let sr = 0;
    let tableBody = '';
    groups.forEach(g => {
      const rows = g.pva_rows || [];
      const gOEE = g.oee     || {};
      const gLM  = g.labour  || {};
      const gRSF = g.sar || g.rsf || {};
      const gPVA = g.pva     || {};
      const gDT  = g.downtime|| {};

      rows.forEach((r, i) => {
        sr++;
        tableBody += `<tr style="${i%2===0?'background:#fafbfc':''}">
          ${i===0 ? `<td rowspan="${rows.length}" style="font-weight:800;text-align:center;background:#f1f5f9;vertical-align:middle;font-size:11px">${esc(g.fractal||"—")}</td>
                     <td rowspan="${rows.length}" style="font-weight:800;text-align:center;background:#f1f5f9;vertical-align:middle;color:var(--blue)">${esc(g.lineName)}</td>` : ''}
          <td style="text-align:center;color:#64748b;font-size:11px">${sr}</td>
          <td style="font-size:11px;color:#64748b">${esc(r.date)}</td>
          <td style="text-align:center;font-weight:700">${r.sequence}</td>
          <td><b>${esc(r.partNumber)}</b><br><span style="font-size:10px;color:#94a3b8">${esc(r.productName)}</span></td>
          <td style="text-align:right;font-weight:700;color:var(--blue)">${r.plannedQty}</td>
          <td style="text-align:right;font-weight:800;color:${(r.rowQty??r.actual??0)>=r.plannedQty?'#059669':'#dc2626'}">${r.unplanned?`<span style="background:#fed7aa;border-radius:4px;padding:0 5px;font-size:9px;font-weight:800;margin-right:4px">UP</span>`:''}${r.rowQty??r.actual??0}${(r.partTotalQty!==undefined&&r.partTotalQty!==(r.rowQty??r.actual))?` <span style="font-size:9px;color:#94a3b8" title="Part total across all sequences">/${r.partTotalQty}</span>`:''}</td>
          <td style="text-align:center;font-weight:800;background:${r.qtyAdh==='Y'?'#dcfce7':'#fee2e2'};color:${r.qtyAdh==='Y'?'#065f46':'#991b1b'}">${r.qtyAdh}</td>
          <td style="text-align:center;font-weight:800;background:${r.seqAdh==='Y'?'#dcfce7':'#fee2e2'};color:${r.seqAdh==='Y'?'#065f46':'#991b1b'}">${r.seqAdh}</td>
          <td style="text-align:center;font-size:16px">${r.rsf?'<span style="color:#059669">✓</span>':'<span style="color:#dc2626">✕</span>'}</td>
        </tr>`;
      });

      // Sub-total row per line
      tableBody += `
        <tr style="background:#fef3c7;font-weight:700;font-size:11px">
          <td colspan="2" style="text-align:center;background:#fed7aa;font-weight:800;padding:6px">${esc(g.lineName)} — Summary</td>
          <td colspan="3" style="text-align:right">Plan: ${gPVA.planTotal||0} → Actual: ${gPVA.actualTotal||0}</td>
          <td style="text-align:center;color:${(gPVA.completion||0)>=95?'#065f46':'#991b1b'}">Compl: ${gPVA.completion||0}%</td>
          <td style="text-align:center">DT: ${gDT.totalMin||0}min</td>
          <td style="text-align:center">SAR: ${gRSF.sarPct??gRSF.rsfPct??0}%</td>
          <td colspan="2" style="text-align:center">DT: ${gDT.totalMin||0}min</td>
          <td style="text-align:center;font-weight:800;color:${(gOEE.oee||0)>=75?'#065f46':'#991b1b'}">OEE: ${gOEE.oee||0}%</td>
        </tr>
        <tr style="background:#eff6ff;font-size:11px">
          <td colspan="2" style="text-align:center;color:#64748b">KPIs</td>
          <td colspan="2">ReqMP: <b>${gLM.requiredMP||0}</b> | ActMP: <b>${gLM.actualMP||0}</b></td>
          <td colspan="2">MP Gap: <b style="color:${(gLM.mpGap||0)>0?'#dc2626':'#059669'}">${gLM.mpGap||0}</b></td>
          <td colspan="2">DLE: <b style="color:${(gLM.dle||0)>=85?'#059669':'#dc2626'}">${gLM.dle||0}%</b></td>
          <td>A: <b>${gOEE.availability||0}%</b></td>
          <td>P: <b>${gOEE.performance||0}%</b></td>
          <td>Q: <b>${gOEE.quality||0}%</b></td>
        </tr>`;
    });

    const mainTable = `
    <div style="background:#fff;border:1px solid #dde3ef;border-radius:12px;overflow:hidden;margin-bottom:14px;box-shadow:0 2px 8px #0f172a0d">
      <div style="background:linear-gradient(135deg,#0f172a,#1e293b);color:#fff;padding:12px 18px;display:flex;justify-content:space-between;align-items:center">
        <div>
          <div style="font-size:15px;font-weight:800">Production Monitoring Report</div>
          <div style="font-size:11px;color:#94a3b8;margin-top:2px">
            Date: ${esc(m.date||'—')} &nbsp;|&nbsp; Shift: ${esc(m.shift||'All')} &nbsp;|&nbsp; Qty Adh tolerance: ±10%
          </div>
        </div>
      </div>
      <div style="overflow-x:auto">
        <table style="width:100%;border-collapse:collapse;font-size:12px">
          <thead>
            <tr style="background:#1e293b;color:#e2e8f0;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.3px">
              <th style="padding:9px 8px">Fractal</th>
              <th style="padding:9px 8px">Line</th>
              <th style="padding:9px 4px">#</th>
              <th style="padding:9px 8px">Date</th>
              <th style="padding:9px 4px">Seq</th>
              <th style="padding:9px 8px">Product</th>
              <th style="padding:9px 8px;text-align:right">Plan</th>
              <th style="padding:9px 8px;text-align:right">Actual</th>
              <th style="padding:9px 6px;text-align:center">Qty Adh</th>
              <th style="padding:9px 6px;text-align:center">Seq Adh</th>
              <th style="padding:9px 6px;text-align:center">SAR</th>
            </tr>
          </thead>
          <tbody>${tableBody}</tbody>
          <tfoot>
            <tr style="background:#fef08a;font-weight:900;font-size:12px">
              <td colspan="2" style="padding:9px;text-align:center">OVERALL TOTAL</td>
              <td colspan="3" style="padding:9px;text-align:right">Plan: ${pva.planTotal||0} → Actual: ${pva.actualTotal||0}</td>
              <td colspan="2" style="padding:9px;text-align:center;color:${(pva.completion||0)>=95?'#065f46':'#991b1b'}">Compl: ${pva.completion||0}%</td>
              <td style="padding:9px;text-align:center">Gap: ${pva.gap||0}</td>
              <td colspan="2" style="padding:9px;text-align:center">
                SAR: ${groups.length?Math.round(groups.reduce((a,g)=>a+((g.sar||g.rsf)?.sarHits??(g.sar||g.rsf)?.rsfHits??0),0)/Math.max(1,groups.reduce((a,g)=>a+((g.sar||g.rsf)?.total||0),0))*100):0}%
              </td>
              <td style="padding:9px;text-align:center;color:${(oee.oee||0)>=75?'#065f46':'#991b1b'}">OEE: ${oee.oee||0}%</td>
            </tr>
            <tr style="background:#dbeafe;font-size:11px">
              <td colspan="2" style="padding:7px;text-align:center;color:#64748b">Overall KPIs</td>
              <td colspan="2" style="padding:7px">ReqMP: <b>${labour.requiredMP||0}</b> | ActMP: <b>${labour.actualMP||0}</b></td>
              <td colspan="2" style="padding:7px">MP Gap: <b style="color:${(labour.mpGap||0)>0?'#dc2626':'#059669'}">${labour.mpGap||0}</b></td>
              <td colspan="2" style="padding:7px">DLE: <b style="color:${(labour.dle||0)>=85?'#059669':'#dc2626'}">${labour.dle||0}%</b></td>
              <td style="padding:7px">A: <b>${oee.availability||0}%</b></td>
              <td style="padding:7px">P: <b>${oee.performance||0}%</b></td>
              <td style="padding:7px">Q: <b>${oee.quality||0}%</b></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>`;

    // ── Downtime Pareto ──
    const dtSection = dtTotal > 0 ? `
    <div style="background:#fff;border:1px solid #dde3ef;border-radius:12px;padding:16px;margin-bottom:14px">
      <div style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:12px">Downtime Pareto</div>
      <div style="display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap">
        <div style="position:relative;width:160px;height:160px;flex-shrink:0">
          <div style="width:160px;height:160px;border-radius:50%;background:conic-gradient(${_pieGradient(pareto,dtTotal)})"></div>
          <div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:80px;height:80px;border-radius:50%;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 0 0 2px #e2e8f0">
            <div style="font-size:16px;font-weight:900;color:#0f172a">${dtTotal}</div>
            <div style="font-size:9px;color:#64748b;font-weight:700">TOTAL MIN</div>
          </div>
        </div>
        <div style="flex:1;min-width:200px">
          ${pareto.map((r,i) => `
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            <div style="width:10px;height:10px;border-radius:2px;background:${PIE_COLORS[i%PIE_COLORS.length]};flex-shrink:0"></div>
            <div style="flex:1;font-size:12px">${esc(r.category)}</div>
            <div style="font-weight:800;font-size:12px">${r.minutes} min</div>
            <div style="background:#f1f5f9;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:700;color:#64748b">${r.pct}%</div>
            <div style="width:80px;background:#eef2f7;border-radius:4px;height:8px;overflow:hidden">
              <div style="height:100%;background:${PIE_COLORS[i%PIE_COLORS.length]};width:${r.pct}%"></div>
            </div>
          </div>`).join('')}
        </div>
      </div>
    </div>` : `<div class="alert alert--ok">No downtime recorded for this period.</div>`;

    return kpiStrip + oeeBar + lineCards + mainTable + dtSection;
  }

  function _kpi(label, value, accent) {
    const colors = { green:'#059669', red:'#dc2626', amber:'#d97706', '':'var(--blue)' };
    const c = colors[accent] || 'var(--blue)';
    return `<div style="background:#fff;border:1px solid #dde3ef;border-left:4px solid ${c};border-radius:10px;padding:10px 13px;box-shadow:0 1px 4px #0f172a0d">
      <div style="font-size:9px;font-weight:700;text-transform:uppercase;color:#64748b;letter-spacing:.4px">${esc(label)}</div>
      <div style="font-size:20px;font-weight:900;color:#0f172a;line-height:1.2;margin-top:4px">${esc(String(value))}</div>
    </div>`;
  }

  function _oeeSegment(label, pct, color) {
    const w = Math.min(pct, 100);
    return `<div style="width:${w/3}%;background:${color};display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;white-space:nowrap;overflow:hidden;padding:0 4px" title="${label}: ${pct}%">
      ${pct > 20 ? label + ': ' + pct + '%' : ''}
    </div>`;
  }

  function _lineCard(g) {
    const oee = g.oee    || {};
    const lm  = g.labour || {};
    const pva = g.pva    || {};
    const rsf = g.sar || g.rsf || {};
    const oeeColor = (oee.oee||0) >= 75 ? '#059669' : '#dc2626';
    return `
    <div style="background:#fff;border:1px solid #dde3ef;border-radius:12px;margin-bottom:10px;overflow:hidden;box-shadow:0 1px 6px #0f172a0a">
      <div style="background:#1e293b;color:#fff;padding:8px 14px;display:flex;justify-content:space-between;align-items:center">
        <div>
          <span style="font-weight:800;font-size:13px">${esc(g.lineName)}</span>
          <span style="font-size:10px;color:#94a3b8;margin-left:8px">${esc(g.fractal||"")}</span>
        </div>
        <span style="font-size:14px;font-weight:900;color:${oeeColor}">OEE ${oee.oee||0}%</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:1px;background:#eef2f7">
        ${[
          ['Plan',    pva.planTotal||0,         '#1e293b'],
          ['Actual',  pva.actualTotal||0,        (pva.actualTotal||0)>=(pva.planTotal||0)?'#059669':'#dc2626'],
          ['Compl.',  (pva.completion||0)+'%',   (pva.completion||0)>=95?'#059669':'#dc2626'],
          ['RSF',     (rsf.rsfPct||0)+'%',       (rsf.rsfPct||0)>=95?'#059669':'#dc2626'],
          ['DLE',     (lm.dle||0)+'%',           (lm.dle||0)>=85?'#059669':'#dc2626'],
          ['DT Min',  (g.downtime?.totalMin||0), (g.downtime?.totalMin||0)>0?'#d97706':'#059669'],
        ].map(([lbl,val,color])=>`
          <div style="background:#fff;padding:9px 10px">
            <div style="font-size:9px;font-weight:700;text-transform:uppercase;color:#94a3b8">${lbl}</div>
            <div style="font-size:17px;font-weight:900;color:${color}">${val}</div>
          </div>`).join('')}
      </div>
      <div style="background:#f8fafc;padding:7px 14px;display:flex;gap:20px;font-size:11px;color:#64748b;border-top:1px solid #eef2f7;flex-wrap:wrap">
        <span>Req MP: <b style="color:#0f172a">${lm.requiredMP||0}</b></span>
        <span>Act MP: <b style="color:#0f172a">${lm.actualMP||0}</b></span>
        <span>MP Gap: <b style="color:${(lm.mpGap||0)>0?'#dc2626':'#059669'}">${lm.mpGap||0}</b></span>
        <span>A: <b>${oee.availability||0}%</b></span>
        <span>P: <b>${oee.performance||0}%</b></span>
        <span>Q: <b>${oee.quality||0}%</b></span>
      </div>
    </div>`;
  }

  function _pieGradient(pareto, total) {
    let start = 0;
    return pareto.map((r,i) => {
      const deg = total ? (r.minutes/total)*360 : 0;
      const seg = `${PIE_COLORS[i%PIE_COLORS.length]} ${start.toFixed(1)}deg ${(start+deg).toFixed(1)}deg`;
      start += deg; return seg;
    }).join(',');
  }

  // ═══════════════════════════════════════════════════════
  //  CANVAS PIE (for Excel embed)
  // ═══════════════════════════════════════════════════════
  function _makePiePng(pareto, total) {
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 320;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,640,320);

    const cx=130, cy=160, r=110;
    let start = -Math.PI/2;
    pareto.forEach((row,i) => {
      const angle = total ? (row.minutes/total)*Math.PI*2 : 0;
      ctx.beginPath(); ctx.moveTo(cx,cy);
      ctx.arc(cx,cy,r,start,start+angle);
      ctx.closePath();
      ctx.fillStyle=PIE_COLORS[i%PIE_COLORS.length]; ctx.fill();
      ctx.strokeStyle='#fff'; ctx.lineWidth=2; ctx.stroke();
      start+=angle;
    });
    // Donut hole
    ctx.beginPath(); ctx.arc(cx,cy,44,0,Math.PI*2);
    ctx.fillStyle='#fff'; ctx.fill();
    ctx.fillStyle='#0f172a'; ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.font='bold 15px Segoe UI,Arial'; ctx.fillText(total+' min',cx,cy-7);
    ctx.font='11px Segoe UI,Arial'; ctx.fillStyle='#64748b'; ctx.fillText('Total DT',cx,cy+11);

    // Legend
    let ly=30; ctx.textAlign='left';
    ctx.font='bold 13px Segoe UI,Arial'; ctx.fillStyle='#0f172a';
    ctx.fillText('Downtime Pareto',280,ly); ly+=28;
    ctx.font='12px Segoe UI,Arial';
    pareto.forEach((row,i)=>{
      ctx.fillStyle=PIE_COLORS[i%PIE_COLORS.length];
      ctx.fillRect(280,ly-9,12,12);
      ctx.fillStyle='#0f172a';
      const cat = row.category.length>40?row.category.slice(0,37)+'...':row.category;
      ctx.fillText(cat,298,ly);
      ctx.font='bold 12px Segoe UI,Arial';
      ctx.fillText(row.minutes+' min ('+row.pct+'%)',298,ly+16);
      ctx.font='12px Segoe UI,Arial';
      ly+=38;
      if(ly>300){ ly=30; }
    });
    return canvas.toDataURL('image/png');
  }

  // ═══════════════════════════════════════════════════════
  //  EXCEL EXPORT — clean tabular structure
  // ═══════════════════════════════════════════════════════
  async function exportExcel() {
    // Uses ExcelExport engine — 3-sheet SpreadsheetML workbook
    await ExcelExport.pmr(_params());
  }


  function fractalChange() {
    const fid    = document.getElementById('pmr-fractal')?.value || '';
    const lineEl = document.getElementById('pmr-line');
    if (!lineEl) return;
    const cur = lineEl.value;
    const allOpt = '<option value="">All Lines</option>';
    const opts   = AppState.lines
      .filter(l => !fid || l.fractalId === fid)
      .map(l => `<option value="${esc(l.id)}" ${l.id===cur?'selected':''}>${esc(l.name)}</option>`)
      .join('');
    lineEl.innerHTML = allOpt + opts;
    render();
  }

  return { render, exportExcel, fractalChange, getData };
})();

window.PMR = PMR;
