'use strict';
/**
 * ProTrack Enterprise — Excel Export Engine
 * Generates clean .xlsx-compatible SpreadsheetML XML.
 * No dependency on screen HTML — data is re-fetched and structured properly.
 *
 * Usage:
 *   ExcelExport.reports(type, params)   — all 7 report types
 *   ExcelExport.pmr(params)             — full PMR workbook
 */

const ExcelExport = (() => {

  // ── Colour palette (Excel hex, no #) ──────────────────
  const C = {
    navy:    '0F172A', slate:   '1E293B', blue:    '2563EB',
    green:   '059669', red:     'DC2626', amber:   'D97706',
    purple:  '7C3AED', white:   'FFFFFF', yellow:  'FEF08A',
    lgtGrn:  'DCFCE7', lgtRed:  'FEE2E2', lgtBlue: 'DBEAFE',
    lgtAmb:  'FEF3C7', rowAlt:  'F8FAFC', muted:   '64748B',
  };

  // ── Minimal SpreadsheetML builder ─────────────────────

  function _esc(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function _style(opts={}) {
    // opts: bg, fg, bold, border, align, wrap, size, italic
    const bg     = opts.bg   ? `<Interior ss:Color="#${opts.bg}" ss:Pattern="Solid"/>` : '';
    const font   = `<Font ss:FontName="Segoe UI" ss:Size="${opts.size||11}"${opts.bold?' ss:Bold="1"':''}${opts.italic?' ss:Italic="1"':''}${opts.fg?` ss:Color="#${opts.fg}"`:''}/>`; 
    const align  = `<Alignment ss:Horizontal="${opts.align||'Left'}" ss:Vertical="Center"${opts.wrap?' ss:WrapText="1"':''}/>`;
    const border = opts.border
      ? `<Borders>
           <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
           <Border ss:Position="Right"  ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
           <Border ss:Position="Top"    ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
           <Border ss:Position="Left"   ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
         </Borders>`
      : '';
    return `<Style ss:ID="${_styleId(opts)}"><Alignment ss:Horizontal="${opts.align||'Left'}" ss:Vertical="Center"${opts.wrap?' ss:WrapText="1"':''}/>` +
           font + bg + border + `</Style>`;
  }

  // Cache style IDs
  const _styleCache = {};
  let   _styleSeq   = 1;
  function _styleId(opts) {
    const key = JSON.stringify(opts);
    if (!_styleCache[key]) _styleCache[key] = 's' + (_styleSeq++);
    return _styleCache[key];
  }

  // Pre-defined named style configs
  const S = {
    title:    { bg:C.navy,   fg:C.white,  bold:true, size:13, border:true, align:'Left'   },
    sh:       { bg:C.slate,  fg:C.white,  bold:true, size:10, border:true, align:'Center' },  // section header
    col:      { bg:'334155', fg:C.white,  bold:true, size:10, border:true, align:'Center' },  // column header
    data:     { border:true, size:10 },
    dataR:    { border:true, size:10, align:'Right' },
    dataC:    { border:true, size:10, align:'Center' },
    dataBold: { border:true, size:10, bold:true },
    total:    { bg:C.yellow, bold:true, size:10, border:true, align:'Center' },
    totalL:   { bg:C.yellow, bold:true, size:10, border:true, align:'Left'   },
    green:    { bg:C.lgtGrn, fg:'065F46', bold:true, size:10, border:true, align:'Center' },
    red:      { bg:C.lgtRed, fg:'991B1B', bold:true, size:10, border:true, align:'Center' },
    amber:    { bg:C.lgtAmb, fg:'92400E', bold:true, size:10, border:true, align:'Center' },
    blue:     { bg:C.lgtBlue,fg:'1E40AF', bold:true, size:10, border:true, align:'Center' },
    alt:      { bg:C.rowAlt, border:true, size:10 },
    altR:     { bg:C.rowAlt, border:true, size:10, align:'Right' },
    altC:     { bg:C.rowAlt, border:true, size:10, align:'Center' },
    formula:  { bg:'EFF6FF', fg:'1D4ED8', border:true, size:10, italic:true, wrap:true },
    muted:    { fg:C.muted,  border:true, size:10, align:'Center' },
  };

  function _cell(val, style, span=1) {
    const sid  = _styleId(S[style]||style);
    const type = (typeof val === 'number') ? 'Number' : 'String';
    const merge = span>1 ? ` ss:MergeAcross="${span-1}"` : '';
    return `<Cell ss:StyleID="${sid}"${merge}><Data ss:Type="${type}">${_esc(val)}</Data></Cell>`;
  }

  function _row(...cells) { return `<Row ss:AutoFitHeight="1">${cells.join('')}</Row>\n`; }
  function _emptyRow(cols=1) { return `<Row><Cell ss:MergeAcross="${cols-1}" ss:StyleID="${_styleId(S.data)}"/></Row>\n`; }

  function _sheet(name, colWidths, rows) {
    const cols = colWidths.map(w=>`<Column ss:Width="${w}"/>`).join('');
    return `<Worksheet ss:Name="${_esc(name)}">
  <Table>${cols}\n${rows}</Table>
  <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
    <FreezePanes/><FrozenNoSplit/><SplitHorizontal>3</SplitHorizontal><TopRowBottomPane>3</TopRowBottomPane>
  </WorksheetOptions>
</Worksheet>\n`;
  }

  function _workbook(sheets, styles) {
    const allStyles = Object.values(_styleCache).length
      ? Object.entries(_styleCache).map(([key]) => _style(JSON.parse(key))).join('\n')
      : '';
    return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:x="urn:schemas-microsoft-com:office:excel">
<Styles>
  <Style ss:ID="Default"><Font ss:FontName="Segoe UI" ss:Size="10"/></Style>
  ${allStyles}
</Styles>
${sheets}
</Workbook>`;
  }

  function _dl(filename, content) {
    dl(filename, content, 'application/vnd.ms-excel');
  }

  // ════════════════════════════════════════════════════════
  //  REPORT EXPORTS
  // ════════════════════════════════════════════════════════

  async function reports(type, p) {
    // Reset style cache for each export
    Object.keys(_styleCache).forEach(k=>delete _styleCache[k]);
    _styleSeq = 1;

    try {
      let xml = '';
      switch(type) {
        case 'plan':  xml = await _xlPlan(p);  break;
        case 'mp':    xml = await _xlMP(p);    break;
        case 'dle':   xml = await _xlDLE(p);   break;
        case 'oee':   xml = await _xlOEE(p);   break;
        case 'rsf':   xml = await _xlRSF(p);   break;
        case 'dt':    xml = await _xlDT(p);    break;
        case 'notok': xml = await _xlNotOK(p); break;
        default: Toast.err('Unknown report type'); return;
      }
      const names = { plan:'Plan_vs_Actual', mp:'Manpower', dle:'DLE', oee:'OEE', rsf:'RSF', dt:'Downtime_Pareto', notok:'Defect_Report' };
      _dl(`ProTrack_${names[type]}_${p.from||today()}.xls`, _workbook(xml));
      Toast.ok('Excel exported.');
    } catch(e) { Toast.err('Export failed: '+e.message); }
  }

  // ── 1. Plan vs Actual ─────────────────────────────────
  async function _xlPlan(p) {
    const d = await Reports.getData('plan', p);
    const rows = d.rows||[];
    let body = '';
    // Title
    body += _row(_cell('PLAN vs ACTUAL REPORT','title',10));
    body += _row(_cell(`Period: ${p.from} to ${p.to||p.from}  |  Shift: ${p.shiftCode||'All'}  |  Line: ${p.lineId?AppState.lineName(p.lineId):'All'}`,'formula',10));
    body += _emptyRow(10);
    // KPIs
    body += _row(_cell('Total Plan','sh',2), _cell('Total Actual','sh',2), _cell('Total Gap','sh',2), _cell('Completion %','sh',2), _cell('','sh',2));
    body += _row(_cell(d.planTotal,'total',2), _cell(d.actualTotal,'total',2), _cell(d.gap,'total',2), _cell(d.completion+'%','total',2), _cell('','total',2));
    body += _emptyRow(10);
    // Column headers
    body += _row(
      _cell('Date','col'), _cell('Fractal','col'), _cell('Line','col'),
      _cell('Seq','col'), _cell('Part No','col'), _cell('Product','col'),
      _cell('Plan Qty','col'), _cell('Actual Qty','col'),
      _cell('Gap','col'), _cell('Completion %','col')
    );
    rows.forEach((r,i)=>{
      const alt = i%2===0;
      const actStyle = r.actual>=r.plannedQty ? 'green' : 'red';
      body += _row(
        _cell(r.date,       alt?'alt':'data'),
        _cell(r.fractal||AppState.fractalByLine(r.lineId), alt?'alt':'data'),
        _cell(r.lineName||AppState.lineName(r.lineId), alt?'alt':'data'),
        _cell(r.sequence,   alt?'altC':'dataC'),
        _cell(r.partNumber, alt?'alt':'dataBold'),
        _cell(r.productName,alt?'alt':'data'),
        _cell(r.plannedQty, alt?'altR':'dataR'),
        _cell(r.actual,     actStyle),
        _cell(r.gap,        r.gap>0?'red':'green'),
        _cell(r.completion+'%', alt?'altC':'dataC')
      );
    });
    body += _row(
      _cell('TOTAL','totalL',6),
      _cell(d.planTotal,'total'), _cell(d.actualTotal,'total'),
      _cell(d.gap,'total'), _cell(d.completion+'%','total')
    );
    return _sheet('Plan vs Actual',[60,70,80,40,80,120,70,70,60,70], body);
  }

  // ── 2. Manpower ───────────────────────────────────────
  async function _xlMP(p) {
    const d  = await Reports.getData('mp', p);
    const ov = d.overall||{};
    const rows= d.byLine||[];
    let body = '';
    body += _row(_cell('MANPOWER REPORT','title',7));
    body += _row(_cell(`Period: ${p.from} to ${p.to||p.from}  |  Shift: ${p.shiftCode||'All'}  |  Line: ${p.lineId?AppState.lineName(p.lineId):'All'}`,'formula',7));
    body += _row(_cell('Formula: Required MP = Σ(CT × OK) ÷ Net Avail  |  Actual MP = Weighted avg of deployed manpower  |  MP Gap = Actual − Required','formula',7));
    body += _emptyRow(7);
    body += _row(_cell('Req MP','sh'), _cell('Actual MP','sh'), _cell('MP Gap','sh'), _cell('Net Avail Min','sh'), _cell('','sh',3));
    body += _row(_cell(ov.requiredMP,'total'), _cell(ov.actualMP,'total'), _cell(ov.mpGap,'total'), _cell(ov.netAvail,'total'), _cell('','total',3));
    body += _emptyRow(7);
    body += _row(_cell('Fractal','col'),_cell('Line','col'),_cell('Req MP','col'),_cell('Act MP','col'),_cell('MP Gap','col'),_cell('Net Avail Min','col'),_cell('MP × Avail Min','col'));
    rows.forEach((r,i)=>{
      const alt=i%2===0;
      body += _row(
        _cell(r.fractal, alt?'alt':'data'),
        _cell(r.lineName, alt?'alt':'dataBold'),
        _cell(r.requiredMP, alt?'altC':'dataC'),
        _cell(r.actualMP, r.actualMP>r.requiredMP?'red':'green'),
        _cell(r.mpGap, r.mpGap>0?'red':'green'),
        _cell(r.netAvail, alt?'altR':'dataR'),
        _cell(r.clockedDLMin, alt?'altR':'dataR')
      );
    });
    body += _row(_cell('OVERALL','totalL',2),_cell(ov.requiredMP,'total'),_cell(ov.actualMP,'total'),_cell(ov.mpGap,'total'),_cell(ov.netAvail,'total'),_cell(ov.clockedDLMin,'total'));
    return _sheet('Manpower',[70,100,70,70,70,90,90],body);
  }

  // ── 3. DLE ────────────────────────────────────────────
  async function _xlDLE(p) {
    const d  = await Reports.getData('dle', p);
    const ov = d.overall||{};
    const rows= d.byLine||[];
    const denom = Math.round(ov.netAvail * ov.actualMP);
    let body = '';
    body += _row(_cell('DLE — DIRECT LABOUR EFFICIENCY','title',9));
    body += _row(_cell(`Period: ${p.from} to ${p.to||p.from}  |  Shift: ${p.shiftCode||'All'}  |  Line: ${p.lineId?AppState.lineName(p.lineId):'All'}`,'formula',9));
    body += _row(_cell('Formula: DLE % = Σ(CT × OK) ÷ (Net Avail × Act MP) × 100  |  Earned Min = Σ(CT × OK)  |  DLE >100% = team outperformed standard CT','formula',9));
    body += _emptyRow(9);
    body += _row(_cell('DLE %','sh'),_cell('Earned Min (CT×OK)','sh'),_cell('Net Avail Min','sh'),_cell('Act MP','sh'),_cell('DLE Denom (NetAvail×MP)','sh'),_cell('Req MP','sh'),_cell('','sh',3));
    body += _row(
      _cell(ov.dle+'%', ov.dle>=85?'green':ov.dle>=70?'amber':'red'),
      _cell(ov.dleEarnedMin,'total'), _cell(ov.netAvail,'total'),
      _cell(ov.actualMP,'total'), _cell(denom,'total'),
      _cell(ov.requiredMP,'total'), _cell('','total',3)
    );
    body += _emptyRow(9);
    body += _row(_cell('Fractal','col'),_cell('Line','col'),_cell('DLE %','col'),_cell('Req MP','col'),_cell('Act MP','col'),_cell('MP Gap','col'),_cell('Earned Min','col'),_cell('Net Avail Min','col'),_cell('DLE Denom','col'));
    rows.forEach((r,i)=>{
      const alt=i%2===0;
      const dleStyle = r.dle>=85?'green':r.dle>=70?'amber':'red';
      body += _row(
        _cell(r.fractal,    alt?'alt':'data'),
        _cell(r.lineName,   alt?'alt':'dataBold'),
        _cell(r.dle+'%',    dleStyle),
        _cell(r.requiredMP, alt?'altC':'dataC'),
        _cell(r.actualMP,   alt?'altC':'dataC'),
        _cell(r.mpGap,      r.mpGap>0?'red':'green'),
        _cell(r.dleEarnedMin,alt?'altR':'dataR'),
        _cell(r.netAvail,   alt?'altR':'dataR'),
        _cell(Math.round(r.netAvail*r.actualMP), alt?'altR':'dataR')
      );
    });
    body += _row(_cell('OVERALL','totalL',2),_cell(ov.dle+'%','total'),_cell(ov.requiredMP,'total'),_cell(ov.actualMP,'total'),_cell(ov.mpGap,'total'),_cell(ov.dleEarnedMin,'total'),_cell(ov.netAvail,'total'),_cell(denom,'total'));
    return _sheet('DLE',[70,100,70,70,70,70,80,90,80],body);
  }

  // ── 4. OEE ────────────────────────────────────────────
  async function _xlOEE(p) {
    const d  = await Reports.getData('oee', p);
    const ov = d.overall||{};
    const rows= d.byLine||[];
    let body = '';
    body += _row(_cell('OEE — OVERALL EQUIPMENT EFFECTIVENESS','title',9));
    body += _row(_cell(`Period: ${p.from} to ${p.to||p.from}  |  Shift: ${p.shiftCode||'All'}  |  Line: ${p.lineId?AppState.lineName(p.lineId):'All'}`,'formula',9));
    body += _row(_cell('OEE = Availability × Performance × Quality  |  Availability = Operating ÷ Worked  |  Performance = Ideal ÷ Operating (raw)  |  Quality = OK ÷ Total','formula',9));
    body += _emptyRow(9);
    body += _row(_cell('OEE %','sh'),_cell('Availability %','sh'),_cell('Performance %','sh'),_cell('Quality %','sh'),_cell('Operating Min','sh'),_cell('DT Min','sh'),_cell('Worked Min','sh'),_cell('Setup Min','sh'),_cell('OK Qty','sh'));
    body += _row(
      _cell(ov.oee+'%',       ov.oee>=75?'green':'red'),
      _cell(ov.availability+'%', ov.availability>=90?'green':'amber'),
      _cell(ov.performance+'%','total'),
      _cell(ov.quality+'%',   ov.quality>=99?'green':'amber'),
      _cell(ov.operatingMin,  'total'),
      _cell(ov.downtimeMin,   ov.downtimeMin>0?'amber':'total'),
      _cell(ov.actualWorkedMin,'total'),
      _cell(ov.setupMin,      'total'),
      _cell(ov.okQty,         'total')
    );
    body += _emptyRow(9);
    body += _row(_cell('Fractal','col'),_cell('Line','col'),_cell('OEE %','col'),_cell('Avail %','col'),_cell('Perf %','col'),_cell('Quality %','col'),_cell('Operating Min','col'),_cell('DT Min','col'),_cell('OK Qty','col'));
    rows.forEach((r,i)=>{
      const alt=i%2===0;
      body += _row(
        _cell(r.fractal,      alt?'alt':'data'),
        _cell(r.lineName,     alt?'alt':'dataBold'),
        _cell(r.oee+'%',      r.oee>=75?'green':'red'),
        _cell(r.availability+'%', alt?'altC':'dataC'),
        _cell(r.performance+'%', alt?'altC':'dataC'),
        _cell(r.quality+'%',  alt?'altC':'dataC'),
        _cell(r.operatingMin, alt?'altR':'dataR'),
        _cell(r.downtimeMin,  r.downtimeMin>0?'amber':'dataC'),
        _cell(r.okQty,        alt?'altR':'dataR')
      );
    });
    body += _row(_cell('OVERALL','totalL',2),_cell(ov.oee+'%','total'),_cell(ov.availability+'%','total'),_cell(ov.performance+'%','total'),_cell(ov.quality+'%','total'),_cell(ov.operatingMin,'total'),_cell(ov.downtimeMin,'total'),_cell(ov.okQty,'total'));
    return _sheet('OEE',[70,100,70,70,70,70,80,70,70],body);
  }

  // ── 5. RSF ────────────────────────────────────────────
  async function _xlRSF(p) {
    const d    = await Reports.getData('rsf', p);
    const rows = d.rows||[];
    let body = '';
    body += _row(_cell('RSF — RIGHT SEQUENCE FILL','title',9));
    body += _row(_cell(`Period: ${p.from} to ${p.to||p.from}  |  Shift: ${p.shiftCode||'All'}  |  Line: ${p.lineId?AppState.lineName(p.lineId):'All'}`,'formula',9));
    body += _row(_cell('Qty Adh = Y when Actual (incl. unplanned same part) is within ±10% of Plan  |  Seq Adh = Y when produced in planned sequence slot  |  RSF = Y only when BOTH = Y','formula',9));
    body += _emptyRow(9);
    body += _row(_cell('RSF %','sh',3),_cell('RSF Hits','sh',3),_cell('Total Rows','sh',3));
    body += _row(_cell(d.rsfPct+'%',d.rsfPct>=95?'green':d.rsfPct>=80?'amber':'red',3),_cell(d.rsfHits,'total',3),_cell(d.total,'total',3));
    body += _emptyRow(9);
    body += _row(_cell('Date','col'),_cell('Line','col'),_cell('Seq','col'),_cell('Part No','col'),_cell('Product','col'),_cell('Plan Qty','col'),_cell('Actual Qty','col'),_cell('Qty Adh','col'),_cell('Seq Adh','col'));
    rows.forEach((r,i)=>{
      const alt=i%2===0;
      const prod=AppState.productById(r.productId);
      body += _row(
        _cell(r.date,       alt?'alt':'data'),
        _cell(AppState.lineName(r.lineId), alt?'alt':'data'),
        _cell(r.sequence,   alt?'altC':'dataC'),
        _cell(prod?.partNumber||r.productId, alt?'alt':'dataBold'),
        _cell(prod?.name||'',alt?'alt':'data'),
        _cell(r.plannedQty, alt?'altR':'dataR'),
        _cell(r.actualQty,  r.actualQty>=r.plannedQty?'green':'red'),
        _cell(r.qtyAdh,     r.qtyAdh==='Y'?'green':'red'),
        _cell(r.seqAdh,     r.seqAdh==='Y'?'green':'red')
      );
    });
    body += _row(_cell('RSF TOTAL','totalL',5),_cell(d.qtyY+'/'+d.total+' Qty Adh','total',2),_cell(d.seqY+'/'+d.total+' Seq Adh','total'),_cell(d.rsfPct+'%','total'));
    return _sheet('RSF',[60,100,40,80,120,70,70,70,70],body);
  }

  // ── 6. Downtime Pareto ────────────────────────────────
  async function _xlDT(p) {
    const d      = await Reports.getData('dt', p);
    const pareto = d.rows||[];
    const events = d.events||[];
    let body = '';
    body += _row(_cell('DOWNTIME PARETO REPORT','title',8));
    body += _row(_cell(`Period: ${p.from} to ${p.to||p.from}  |  Shift: ${p.shiftCode||'All'}  |  Line: ${p.lineId?AppState.lineName(p.lineId):'All'}`,'formula',8));
    body += _emptyRow(8);
    // Pareto table
    body += _row(_cell('PARETO SUMMARY','sh',4),_cell('','sh',4));
    body += _row(_cell('#','col'),_cell('Category','col'),_cell('Minutes','col'),_cell('% of Total','col'),_cell('','col',4));
    let cum=0;
    pareto.forEach((r,i)=>{
      cum+=r.minutes;
      const cumPct=d.totalMin?Math.round(cum/d.totalMin*100):0;
      const is80=cumPct<=80||(i>0);
      body += _row(
        _cell(i+1,          'dataC'),
        _cell(r.category,   is80&&i<3?'dataBold':'data'),
        _cell(r.minutes,    'red'),
        _cell(r.pct+'%',    'dataC'),
        _cell(cumPct+'%',   cumPct<=80?'red':'muted'),
        _cell('','data',3)
      );
    });
    body += _row(_cell('TOTAL','totalL',2),_cell(d.totalMin,'total'),_cell('100%','total'),_cell('','total',4));
    body += _emptyRow(8);
    // Events detail
    body += _row(_cell('DOWNTIME EVENT LOG','sh',8));
    body += _row(_cell('Date','col'),_cell('Line','col'),_cell('Shift','col'),_cell('Slot','col'),_cell('Category','col'),_cell('Start','col'),_cell('End','col'),_cell('Minutes','col'));
    events.forEach((e,i)=>{
      const alt=i%2===0;
      body += _row(
        _cell(e.date,     alt?'alt':'data'),
        _cell(AppState.lineName(e.lineId), alt?'alt':'data'),
        _cell(e.shiftCode,alt?'altC':'dataC'),
        _cell(e.timeSlot, alt?'alt':'data'),
        _cell(e.category, alt?'alt':'dataBold'),
        _cell(e.startTime,alt?'altC':'dataC'),
        _cell(e.endTime,  alt?'altC':'dataC'),
        _cell(e.minutes,  'red')
      );
    });
    return _sheet('Downtime Pareto',[60,100,50,80,160,60,60,60],body);
  }

  // ── 7. Not-OK Defect Report ───────────────────────────
  async function _xlNotOK(p) {
    // Same fetch (and same cached data) as the on-screen report.
    const [slots] = await Reports.getData('notok', p);

    function parseBreakdown(raw){
      if(!raw)return[];
      try{const a=JSON.parse(raw);if(Array.isArray(a))return a.filter(x=>x.qty>0);}catch(_){}
      if(raw.trim()){const c=raw.includes('|')?raw.split('|')[0]:raw;return[{category:c,qty:1}];}
      return[];
    }

    const rows=[]; let totalNok=0,totalOk=0;
    const catMap={},lineMap={},partMap={},shiftMap={};
    for(const s of(slots||[])){
      for(const item of(s.items||[])){
        const ok=num(item.actualOk);
        const bd=parseBreakdown(item.nokRemark);
        // The Not-OK FIELD is authoritative — classified categories on
        // top, any remainder shows as (Unclassified) so the export always
        // accounts for 100% of Not-OK units (matches the on-screen report).
        const classified=bd.reduce((a,x)=>a+num(x.qty),0);
        const nok=Math.max(num(item.actualNotOk),classified);
        totalOk+=ok;
        if(nok<=0)continue;
        const cats=[...bd];
        if(nok>classified)cats.push({category:'(Unclassified)',qty:nok-classified});
        for(const b of cats){
          rows.push({date:s.date,line:AppState.lineName(s.lineId),shift:s.shiftCode,slot:s.timeSlot,part:item.pnSnap,product:item.nameSnap,ok,nok:b.qty,cat:b.category,unplanned:item.isUnplanned});
          totalNok+=b.qty;
          catMap[b.category]=(catMap[b.category]||0)+b.qty;
          lineMap[AppState.lineName(s.lineId)]=(lineMap[AppState.lineName(s.lineId)]||0)+b.qty;
          partMap[item.pnSnap]=(partMap[item.pnSnap]||0)+b.qty;
          shiftMap[s.shiftCode]=(shiftMap[s.shiftCode]||0)+b.qty;
        }
      }
    }
    const totalProd=totalOk+totalNok;
    const defRate=totalProd>0?(totalNok/totalProd*100).toFixed(2):0;
    const pareto=Object.entries(catMap).sort((a,b)=>b[1]-a[1]);

    let body='';
    body+=_row(_cell('NOT-OK / DEFECT REDUCTION REPORT','title',10));
    body+=_row(_cell(`Period: ${p.from} to ${p.to||p.from}  |  Shift: ${p.shiftCode||'All'}  |  Line: ${p.lineId?AppState.lineName(p.lineId):'All'}`,'formula',10));
    body+=_row(_cell('Defect Rate = Not-OK ÷ (OK + Not-OK) × 100  |  Pareto 80/20: focus on VITAL FEW categories causing 80% of defects','formula',10));
    body+=_emptyRow(10);
    // Summary KPIs
    body+=_row(_cell('Total Not-OK','sh',2),_cell('Total Produced','sh',2),_cell('Defect Rate %','sh',2),_cell('Defect Types','sh',2),_cell('','sh',2));
    body+=_row(_cell(totalNok,'red',2),_cell(totalProd,'total',2),_cell(defRate+'%',parseFloat(defRate)>2?'red':parseFloat(defRate)>0.5?'amber':'green',2),_cell(pareto.length,'total',2),_cell('','total',2));
    body+=_emptyRow(10);

    // Pareto
    body+=_row(_cell('DEFECT PARETO — 80/20 ANALYSIS','sh',10));
    body+=_row(_cell('#','col'),_cell('Defect Category','col',3),_cell('NOK Qty','col'),_cell('This Cat %','col'),_cell('Cumulative %','col'),_cell('Priority','col'),_cell('','col',2));
    let cum=0;
    pareto.forEach(([cat,qty],i)=>{
      cum+=qty;
      const pct=Math.round(qty/totalNok*100);
      const cumPct=Math.round(cum/totalNok*100);
      const vital=cumPct<=80||(i<3);
      body+=_row(
        _cell(i+1,           vital?'red':'muted'),
        _cell(cat,           vital?'dataBold':'data',3),
        _cell(qty,           'red'),
        _cell(pct+'%',       'dataC'),
        _cell(cumPct+'%',    cumPct<=80?'red':'muted'),
        _cell(vital?'VITAL FEW':'Trivial Many', vital?'red':'muted'),
        _cell('','data',2)
      );
    });
    body+=_row(_cell('TOTAL','totalL',4),_cell(totalNok,'total'),_cell('100%','total'),_cell('100%','total'),_cell('','total',3));
    body+=_emptyRow(10);

    // Shift breakdown
    body+=_row(_cell('SHIFT-WISE DEFECT DISTRIBUTION','sh',10));
    body+=_row(_cell('Shift','col'),_cell('NOK Qty','col'),_cell('% of Total','col'),_cell('','col',7));
    Object.entries(shiftMap).sort((a,b)=>b[1]-a[1]).forEach(([ shift,qty],i)=>{
      body+=_row(_cell('Shift '+shift,'data'),_cell(qty,'red'),_cell(Math.round(qty/totalNok*100)+'%','dataC'),_cell('','data',7));
    });
    body+=_emptyRow(10);

    // Detail log
    body+=_row(_cell('FULL DEFECT EVENT LOG','sh',10));
    body+=_row(_cell('Date','col'),_cell('Line','col'),_cell('Shift','col'),_cell('Slot','col'),_cell('Part No','col'),_cell('Product','col'),_cell('OK Qty','col'),_cell('NOK Qty','col'),_cell('Defect Rate','col'),_cell('Defect Category','col'));
    rows.forEach((r,i)=>{
      const alt=i%2===0;
      const tot=r.ok+r.nok;
      const rate=tot>0?(r.nok/tot*100).toFixed(1)+'%':'—';
      body+=_row(
        _cell(r.date,    alt?'alt':'data'),
        _cell(r.line,    alt?'alt':'data'),
        _cell(r.shift,   alt?'altC':'dataC'),
        _cell(r.slot,    alt?'alt':'data'),
        _cell(r.part,    alt?'alt':'dataBold'),
        _cell(r.product, alt?'alt':'data'),
        _cell(r.ok,      'green'),
        _cell(r.nok,     'red'),
        _cell(rate,      parseFloat(rate)>5?'red':parseFloat(rate)>1?'amber':'green'),
        _cell(r.cat,     alt?'alt':'dataBold')
      );
    });
    return _sheet('Defect Report',[60,100,50,80,80,120,60,60,70,140],body);
  }

  // ════════════════════════════════════════════════════════
  //  PMR EXPORT
  // ════════════════════════════════════════════════════════
  async function pmr(p) {
    Object.keys(_styleCache).forEach(k=>delete _styleCache[k]);
    _styleSeq=1;
    try {
      const data=await PMR.getData(p);
      const m=data.meta||{}, ov=data.overall||{}, groups=data.groups||[];
      const oee=ov.oee||{}, lm=ov.labour||{}, pva=ov.pva||{}, dt=ov.downtime||{};
      const pareto=dt.rows||[];

      // Sheet 1: Summary
      let s1='';
      s1+=_row(_cell('PRODUCTION MONITORING REPORT','title',12));
      s1+=_row(_cell(`Date: ${m.date||''}  |  Shift: ${m.shift||'All'}  |  Generated: ${new Date().toLocaleString()}`,'formula',12));
      s1+=_row(_cell('Qty Adherence tolerance: ±10%  |  DLE = Σ(CT×OK) ÷ (NetAvail×MP) × 100  |  OEE = Availability × Performance × Quality','formula',12));
      s1+=_emptyRow(12);
      // Overall KPIs
      s1+=_row(_cell('OVERALL KPIs','sh',12));
      s1+=_row(_cell('Plan','sh'),_cell('Actual','sh'),_cell('Compl%','sh'),_cell('Gap','sh'),_cell('RSF%','sh'),_cell('Req MP','sh'),_cell('Act MP','sh'),_cell('MP Gap','sh'),_cell('DLE%','sh'),_cell('Avail%','sh'),_cell('Perf%','sh'),_cell('OEE%','sh'));
      s1+=_row(
        _cell(pva.planTotal||0,'total'),
        _cell(pva.actualTotal||0,(pva.actualTotal||0)>=(pva.planTotal||0)?'green':'red'),
        _cell((pva.completion||0)+'%',(pva.completion||0)>=95?'green':'amber'),
        _cell(pva.gap||0,(pva.gap||0)>0?'red':'green'),
        _cell(groups.length?Math.round(groups.reduce((a,g)=>a+(g.rsf?.rsfHits||0),0)/Math.max(1,groups.reduce((a,g)=>a+(g.rsf?.total||0),0))*100):0+'%','total'),
        _cell(lm.requiredMP||0,'total'), _cell(lm.actualMP||0,'total'),
        _cell(lm.mpGap||0,(lm.mpGap||0)>0?'red':'green'),
        _cell((lm.dle||0)+'%',(lm.dle||0)>=85?'green':'red'),
        _cell((oee.availability||0)+'%','total'),
        _cell((oee.performance||0)+'%','total'),
        _cell((oee.oee||0)+'%',(oee.oee||0)>=75?'green':'red')
      );
      s1+=_emptyRow(12);
      // Line KPI summary
      s1+=_row(_cell('LINE KPI SUMMARY','sh',12));
      s1+=_row(_cell('Fractal','col'),_cell('Line','col'),_cell('Plan','col'),_cell('Actual','col'),_cell('Compl%','col'),_cell('RSF%','col'),_cell('DT Min','col'),_cell('DLE%','col'),_cell('Req MP','col'),_cell('Act MP','col'),_cell('MP Gap','col'),_cell('OEE%','col'));
      groups.forEach((g,i)=>{
        const go=g.oee||{},gl=g.labour||{},gp=g.pva||{},gr=g.rsf||{},gd=g.downtime||{};
        const alt=i%2===0;
        s1+=_row(
          _cell(g.fractal,      alt?'alt':'data'),
          _cell(g.lineName,     alt?'alt':'dataBold'),
          _cell(gp.planTotal||0,alt?'altR':'dataR'),
          _cell(gp.actualTotal||0,(gp.actualTotal||0)>=(gp.planTotal||0)?'green':'red'),
          _cell((gp.completion||0)+'%',(gp.completion||0)>=95?'green':'amber'),
          _cell((gr.rsfPct||0)+'%',(gr.rsfPct||0)>=95?'green':'amber'),
          _cell(gd.totalMin||0,gd.totalMin>0?'amber':'dataC'),
          _cell((gl.dle||0)+'%',(gl.dle||0)>=85?'green':'red'),
          _cell(gl.requiredMP||0,alt?'altC':'dataC'),
          _cell(gl.actualMP||0,alt?'altC':'dataC'),
          _cell(gl.mpGap||0,(gl.mpGap||0)>0?'red':'green'),
          _cell((go.oee||0)+'%',(go.oee||0)>=75?'green':'red')
        );
      });
      const sh1=_sheet('Summary',[70,100,60,60,60,60,60,60,60,60,60,60],s1);

      // Sheet 2: Production Detail
      let s2='';
      s2+=_row(_cell('PRODUCTION DETAIL','title',11));
      s2+=_row(_cell(`Date: ${m.date||''}  |  Shift: ${m.shift||'All'}  |  Qty Adherence tolerance: ±10%`,'formula',11));
      s2+=_emptyRow(11);
      s2+=_row(_cell('#','col'),_cell('Fractal','col'),_cell('Line','col'),_cell('Date','col'),_cell('Seq','col'),_cell('Part No','col'),_cell('Product','col'),_cell('Plan Qty','col'),_cell('Actual Qty','col'),_cell('Qty Adh','col'),_cell('Seq Adh','col'));
      let sr=0;
      groups.forEach(g=>{
        (g.pva_rows||[]).forEach((r,i)=>{
          sr++;
          s2+=_row(
            _cell(sr,'dataC'),
            _cell(g.fractal,'data'),
            _cell(g.lineName,'dataBold'),
            _cell(r.date,'data'),
            _cell(r.sequence,'dataC'),
            _cell(r.partNumber,'dataBold'),
            _cell(r.productName,'data'),
            _cell(r.plannedQty,'dataR'),
            _cell(r.actualQty||r.actual,(r.actualQty||r.actual)>=r.plannedQty?'green':'red'),
            _cell(r.qtyAdh, r.qtyAdh==='Y'?'green':'red'),
            _cell(r.seqAdh, r.seqAdh==='Y'?'green':'red')
          );
        });
        const gp=g.pva||{},gr=g.rsf||{},go=g.oee||{};
        s2+=_row(_cell('Sub-Total: '+g.lineName,'totalL',7),_cell(gp.planTotal||0,'total'),_cell(gp.actualTotal||0,'total'),_cell('RSF: '+(gr.rsfPct||0)+'%','total'),_cell('OEE: '+(go.oee||0)+'%','total'));
      });
      s2+=_row(_cell('OVERALL TOTAL','totalL',7),_cell(pva.planTotal||0,'total'),_cell(pva.actualTotal||0,'total'),_cell('Compl: '+(pva.completion||0)+'%','total'),_cell('OEE: '+(oee.oee||0)+'%','total'));
      const sh2=_sheet('Production Detail',[35,70,100,60,40,80,120,70,70,70,70],s2);

      // Sheet 3: Downtime
      let s3='';
      s3+=_row(_cell('DOWNTIME PARETO','title',8));
      s3+=_emptyRow(8);
      s3+=_row(_cell('#','col'),_cell('Category','col',3),_cell('Minutes','col'),_cell('% of Total','col'),_cell('Cumulative %','col'),_cell('','col'));
      let dtCum=0;
      (pareto||[]).forEach((r,i)=>{
        dtCum+=r.minutes;
        const cumP=dt.totalMin?Math.round(dtCum/dt.totalMin*100):0;
        s3+=_row(_cell(i+1,'dataC'),_cell(r.category,'dataBold',3),_cell(r.minutes,'red'),_cell(r.pct+'%','dataC'),_cell(cumP+'%',cumP<=80?'red':'muted'),_cell('','data'));
      });
      s3+=_row(_cell('TOTAL','totalL',4),_cell(dt.totalMin||0,'total'),_cell('100%','total'),_cell('100%','total'),_cell('','total'));
      const sh3=_sheet('Downtime',[35,160,0,0,70,70,70,70],s3);

      _dl(`ProTrack_PMR_${m.date||today()}.xls`, _workbook(sh1+sh2+sh3));
      Toast.ok('PMR exported — 3 sheets: Summary, Production Detail, Downtime.');
    } catch(e){ Toast.err('PMR export failed: '+e.message); }
  }

  return { reports, pmr };
})();

window.ExcelExport = ExcelExport;
