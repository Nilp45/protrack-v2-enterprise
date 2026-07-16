'use strict';
/**
 * ProTrack — Plant Head live view.
 * Wall-screen friendly: today's plant at a glance, andon-colored line
 * grid, top losses, 7-day trend. Auto-refreshes every 60 seconds.
 */
const PlantHead = (() => {
  let _timer = null;

  const CLR = { GREEN:'#15803d', AMBER:'#b45309', RED:'#b91c1c' };
  const pct = (v, good = 75, warn = 60) =>
    `<span style="color:${v >= good ? CLR.GREEN : v >= warn ? CLR.AMBER : CLR.RED}">${v}%</span>`;

  async function render() {
    const out = document.getElementById('planthead-output');
    if (!out) return;
    const date = document.getElementById('ph-date')?.value || '';
    try {
      const d = await apiFetch('/api/reports/plant-head' + (date ? `?date=${date}` : ''));
      out.innerHTML = _view(d);
    } catch (e) {
      out.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
    }
    clearTimeout(_timer);
    _timer = setTimeout(render, 60_000);   // live: refresh every minute
  }

  function _big(label, value, sub = '', color = '') {
    return `<div class="card" style="text-align:center;padding:18px 10px">
      <div style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.8px;color:#64748b">${label}</div>
      <div style="font-size:40px;font-weight:900;letter-spacing:-.02em;font-variant-numeric:tabular-nums;${color?`color:${color}`:''}">${value}</div>
      ${sub ? `<div style="font-size:11px;color:#94a3b8;margin-top:2px">${sub}</div>` : ''}
    </div>`;
  }

  function _view(d) {
    const o = d.overall;
    const oeeColor = o.oee >= 75 ? CLR.GREEN : o.oee >= 60 ? CLR.AMBER : CLR.RED;
    const compColor = o.completion >= 95 ? CLR.GREEN : o.completion >= 85 ? CLR.AMBER : CLR.RED;

    // ── KPI band ──
    let html = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px">
      ${_big('OEE', o.oee + '%', `A ${o.availability} · P ${o.performance} · Q ${o.quality}`, oeeColor)}
      ${_big('Plan Completion', o.completion + '%', `${o.actual} / ${o.plan} pcs`, compColor)}
      ${_big('SAR', o.sar + '%', 'sequence adherence', o.sar >= 90 ? CLR.GREEN : o.sar >= 75 ? CLR.AMBER : CLR.RED)}
      ${_big('DLE', o.dle + '%', `entry coverage ${o.entryCoveragePct}%`, o.dle >= 85 ? CLR.GREEN : o.dle >= 70 ? CLR.AMBER : CLR.RED)}
      ${_big('Unplanned DT', o.unplannedDt + '<span style="font-size:18px"> min</span>', `planned ${o.plannedDt} min`, o.unplannedDt > 60 ? CLR.RED : o.unplannedDt > 0 ? CLR.AMBER : CLR.GREEN)}
      ${_big('Defects', o.defects, `${o.okQty} OK produced`, o.defects > 0 ? CLR.AMBER : CLR.GREEN)}
    </div>`;

    // ── Line andon grid ──
    html += `<div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 10px;font-size:14px;font-weight:900">Lines — live status</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px">
      ${d.byLine.map(l => `
        <div style="border:1px solid #e2e8f0;border-left:6px solid ${CLR[l.state]};border-radius:9px;padding:10px 12px;${!l.hasData?'opacity:.55':''}">
          <div style="display:flex;justify-content:space-between;align-items:baseline">
            <b style="font-size:14px">${esc(l.name)}</b>
            <span style="font-size:10px;color:#94a3b8">${esc(l.fractal)}</span>
          </div>
          <div style="font-size:12px;margin-top:6px;font-variant-numeric:tabular-nums">
            OEE ${pct(l.oee)} &nbsp;·&nbsp; Compl ${pct(l.completion, 95, 85)}<br>
            <span style="color:#64748b">${l.actual}/${l.plan} pcs · DT ${l.unplannedDt}m · NOK ${l.defects}</span>
            ${!l.hasData ? '<br><span style="color:#94a3b8;font-size:10px">no entries yet</span>' : ''}
          </div>
        </div>`).join('') || '<div style="color:#64748b;font-size:13px">No lines with plan or production today.</div>'}
      </div>
    </div>`;

    // ── Losses + trend row ──
    const bar = (v, max, color) => `<div style="background:#eef1f4;border-radius:5px;height:10px;overflow:hidden"><div style="width:${max?Math.round(v/max*100):0}%;background:${color};height:10px"></div></div>`;
    const maxDt = Math.max(...d.topDowntime.map(x=>x.minutes), 1);
    const maxDef = Math.max(...d.topDefects.map(x=>x.qty), 1);
    const maxOk = Math.max(...d.trend.map(t=>t.ok), 1);

    html += `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px">
      <div class="card"><h3 style="margin:0 0 10px;font-size:13px;font-weight:900">⏱ Top downtime today (unplanned)</h3>
        ${d.topDowntime.map(x=>`<div style="margin-bottom:8px;font-size:12px"><div style="display:flex;justify-content:space-between"><span>${esc(x.category)}</span><b>${x.minutes} min</b></div>${bar(x.minutes,maxDt,CLR.RED)}</div>`).join('') || '<div style="color:#64748b;font-size:12px">No unplanned downtime. 👍</div>'}
      </div>
      <div class="card"><h3 style="margin:0 0 10px;font-size:13px;font-weight:900">🔴 Top defects today</h3>
        ${d.topDefects.map(x=>`<div style="margin-bottom:8px;font-size:12px"><div style="display:flex;justify-content:space-between"><span>${esc(x.category)}</span><b>${x.qty}</b></div>${bar(x.qty,maxDef,CLR.AMBER)}</div>`).join('') || '<div style="color:#64748b;font-size:12px">No defects recorded. 👍</div>'}
      </div>
      <div class="card"><h3 style="margin:0 0 10px;font-size:13px;font-weight:900">📈 Last 7 days</h3>
        <div style="display:flex;align-items:flex-end;gap:6px;height:90px">
          ${d.trend.map(t=>`<div style="flex:1;text-align:center">
            <div title="${t.date} — OEE ${t.oee}% · Compl ${t.completion}% · ${t.ok} OK" style="background:${t.hasData?(t.oee>=75?CLR.GREEN:t.oee>=60?CLR.AMBER:CLR.RED):'#e2e8f0'};height:${t.hasData?Math.max(8,Math.round(t.ok/maxOk*74)):6}px;border-radius:4px 4px 0 0"></div>
            <div style="font-size:9px;color:#94a3b8;margin-top:3px">${t.date.slice(5)}</div>
            <div style="font-size:10px;font-weight:800;font-variant-numeric:tabular-nums">${t.hasData?t.oee+'%':'—'}</div>
          </div>`).join('')}
        </div>
        <div style="font-size:10px;color:#94a3b8;margin-top:6px">bar height = OK output · color = OEE band · hover for detail</div>
      </div>
    </div>
    <div style="text-align:right;font-size:10px;color:#94a3b8;margin-top:8px">Auto-refreshes every 60 s · ${new Date().toLocaleTimeString()}</div>`;
    return html;
  }

  function stop() { clearTimeout(_timer); }

  return { render, stop };
})();
window.PlantHead = PlantHead;
