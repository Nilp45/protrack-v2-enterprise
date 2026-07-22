'use strict';
/**
 * ProTrack Enterprise — Reports & Analytics Routes  /api/reports/*
 */
const router = require('express').Router();
const { Op }  = require('sequelize');
const { ProductionSlot, SlotItem, DowntimeEvent, Plan, ProductionLine, Fractal, Product, ProductRevision, ShiftInterval, DowntimeCategory, PlantSettings } = require('../models');
const { calcOEE, calcLabour, sumLabour, calcDowntimePareto, calcPlanVsActual, slotMinutes, num } = require('../config/calcEngine');
const { calcSAR } = require('../config/sarEngine');
const { validate, F } = require('../middleware/validate');

// ─── Query validation shared by every report endpoint ───
const reportQuery = validate.query({
  date:      F.date(),
  from:      F.date(),
  to:        F.date(),
  lineId:    F.str({ max: 64 }),
  shiftCode: F.pattern(/^[A-Za-z0-9_-]{1,16}$/),
});

// Cap ranges so one URL can't ask the DB to materialise years of slots
function rangeGuard(req, res, next) {
  const { from, to } = req.query;
  if (from && to) {
    const days = (Date.parse(to) - Date.parse(from)) / 86400_000;
    if (days < 0)   return res.status(400).json({ error: '"to" must not be before "from"' });
    if (days > 366) return res.status(400).json({ error: 'Date range too large (max 366 days)' });
  }
  next();
}
const guarded = [reportQuery, rangeGuard];

// ─── Helpers ─────────────────────────────────────────
async function fetchSlotRange(where) {
  return ProductionSlot.findAll({
    where,
    include: [
      { model: SlotItem,      as: 'items'     },
      { model: DowntimeEvent, as: 'downtimes' },
    ],
    order: [['date','ASC'],['lineId','ASC'],['shiftCode','ASC'],['timeSlot','ASC']],
  });
}

/**
 * Resolve a fractal filter to the lines it contains. Returns null when no
 * fractal is selected, or [] when the fractal has no lines (so the report
 * correctly comes back empty instead of silently showing everything).
 */
async function getFractalLineIds(query) {
  if (!query.fractalId) return null;
  const lines = await ProductionLine.findAll({
    where: { fractalId: query.fractalId }, attributes: ['id'],
  });
  return lines.map(l => l.id);
}

function buildWhere(query, fractalLineIds) {
  const { date, from, to, lineId, shiftCode } = query;
  const where = {};
  if (date)           where.date      = date;
  if (from && to)     where.date      = { [Op.between]: [from, to] };
  else if (from)      where.date      = { [Op.gte]: from };
  else if (to)        where.date      = { [Op.lte]: to };
  // An explicit line wins; otherwise scope to the selected fractal.
  if (lineId)                       where.lineId = lineId;
  else if (Array.isArray(fractalLineIds)) where.lineId = { [Op.in]: fractalLineIds };
  if (shiftCode)      where.shiftCode = shiftCode;
  return where;
}

/** Blueprint PROD minutes per shiftCode, loaded once per request */
/**
 * Standard shift length in production minutes — the Required-MP basis.
 * Uses the plant setting when configured, otherwise derives it from the
 * shift blueprint (the most common shift length), so a 420-minute plant
 * and a 12-hour/720-minute plant both work with no configuration.
 */
async function getStandardShiftMin(shiftMinMap) {
  const st = await PlantSettings.findOne();
  const configured = num(st?.standardShiftMinutes, 0);
  if (configured > 0) return configured;
  const lens = Object.values(shiftMinMap || {}).filter(v => num(v) > 0);
  if (!lens.length) return 480;                       // sane fallback
  const tally = {};
  for (const v of lens) tally[v] = (tally[v] || 0) + 1;
  return num(Object.entries(tally).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0], 480);
}

async function getShiftMinMap() {
  const ivs = await ShiftInterval.findAll({ where: { intervalType: 'PROD' } });
  const map = {};
  for (const iv of ivs) {
    if (!iv.startTime || !iv.endTime) continue;
    const parse = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
    let mins = parse(iv.endTime) - parse(iv.startTime);
    if (mins < 0) mins += 1440;
    map[iv.shiftCode] = (map[iv.shiftCode] || 0) + mins;
  }
  return map;
}

/**
 * Total Shift Time for DLE = blueprint minutes summed over every distinct
 * (line × date × shift) present in the slots in scope. This is what makes
 * DLE correct for date ranges, multi-line views, and partially-entered
 * shifts: once a shift has any entry, its FULL blueprint time counts.
 */
function totalBlueprintMin(slots, shiftMinMap) {
  const seen = new Set();
  let total = 0;
  for (const s of (slots || [])) {
    const key = `${s.lineId}|${s.date}|${s.shiftCode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    total += num(shiftMinMap[s.shiftCode], 0);
  }
  return total;
}

/** Tag every downtime event with its category's planned/unplanned flag */
async function annotatePlannedDt(slots) {
  const cats = await DowntimeCategory.findAll();
  const plannedByName = {};
  for (const c of cats) plannedByName[c.name] = !!c.isPlanned;
  for (const s of slots) {
    for (const d of (s.downtimes || [])) d.isPlanned = plannedByName[d.category] || false;
  }
  return slots;
}

/** SAR qty tolerance (±%) from Plant Settings */
async function getSarTolerance() {
  const st = await PlantSettings.findOne();
  return num(st?.sarTolerancePct, 10);
}

/**
 * Plans are per DAY (uploaded by PPC), so plan-adherence reports (SAR,
 * Plan-vs-Actual) always compare against FULL-DAY production — a shift
 * filter applies only to time-based reports (OEE, DLE, Downtime).
 */
function buildDayWhere(query, fractalLineIds) {
  const w = buildWhere(query, fractalLineIds);
  delete w.shiftCode;
  return w;
}

function plainSlots(slots) {
  return slots.map(s => ({
    ...s.toJSON(),
    items:     (s.items     || []).map(i => i.toJSON()),
    downtimes: (s.downtimes || []).map(d => d.toJSON()),
  }));
}

// ═══════════════════════════════════════════════════════
//  OEE REPORT
// ═══════════════════════════════════════════════════════
router.get('/oee', ...guarded, async (req,res,next) => {
  try {
    const _fl = await getFractalLineIds(req.query);
    const slots  = await annotatePlannedDt(plainSlots(await fetchSlotRange(buildWhere(req.query, _fl))));
    const lines  = await ProductionLine.findAll({ include:[{ model:Fractal, as:'fractal' }] });
    const lineMap = {};
    for (const l of lines) lineMap[l.id] = { name:l.name, fractal:l.fractal?.name||'' };
    const lineIds = [...new Set(slots.map(s => s.lineId))];
    const byLine  = lineIds.map(lid => {
      const ls = slots.filter(s => s.lineId===lid);
      return { lineId:lid, lineName:lineMap[lid]?.name||lid, fractal:lineMap[lid]?.fractal||'', ...calcOEE(ls) };
    });
    res.json({ overall:calcOEE(slots), byLine, slotCount:slots.length });
  } catch(e){next(e);}
});

// ═══════════════════════════════════════════════════════
//  DLE & MANPOWER REPORT
// ═══════════════════════════════════════════════════════
router.get('/labour', ...guarded, async (req,res,next) => {
  try {
    const _fl = await getFractalLineIds(req.query);
    const slots  = plainSlots(await fetchSlotRange(buildWhere(req.query, _fl)));
    const lines  = await ProductionLine.findAll({ include:[{ model:Fractal, as:'fractal' }] });
    const lineMap = {};
    for (const l of lines) lineMap[l.id]={ name:l.name, fractal:l.fractal?.name||'' };

    // Blueprint minutes per (line × date × shift) actually in scope —
    // computed separately for each line and for the overall figure.
    const shiftMinMap = await getShiftMinMap();

    const stdShiftMin = await getStandardShiftMin(shiftMinMap);
    const lineIds = [...new Set(slots.map(s => s.lineId))];
    const byLine  = lineIds.map(lid => {
      const ls   = slots.filter(s => s.lineId===lid);
      const days = new Set(ls.map(s => s.date)).size || 1;
      return { lineId:lid, lineName:lineMap[lid]?.name||lid, fractal:lineMap[lid]?.fractal||'',
               ...calcLabour(ls, totalBlueprintMin(ls, shiftMinMap), stdShiftMin * days) };
    });
    // Which shifts/days actually contributed time, so the report can
    // explain its denominator (a whole-day view spans every shift that
    // has entries, which is why it differs from one shift's figure).
    const shiftsIncluded = [...new Set(slots.map(s => s.shiftCode))].sort();
    const daysIncluded   = [...new Set(slots.map(s => s.date))].length;
    res.json({ overall: sumLabour(byLine), byLine, shiftsIncluded, daysIncluded, stdShiftMin });
  } catch(e){next(e);}
});

// ═══════════════════════════════════════════════════════
//  SAR — Sequence Adherence Rate (day-level, sequence-based)
// ═══════════════════════════════════════════════════════
async function sarHandler(req,res,next) {
  try {
    // Day-level: plans are per day, so actuals are full-day regardless
    // of any shift filter (shift affects only time-based reports).
    const _fl = await getFractalLineIds(req.query);
    const where     = buildDayWhere(req.query, _fl);
    const planWhere = { date: where.date || { [Op.gte]:'2000-01-01' } };
    if (req.query.lineId) planWhere.lineId = req.query.lineId;
    const [slots, plans, tolerancePct] = await Promise.all([
      fetchSlotRange(where),
      Plan.findAll({ where:planWhere, order:[['sequence','ASC']] }),
      getSarTolerance(),
    ]);
    res.json(calcSAR(plans.map(p=>p.toJSON()), plainSlots(slots), { tolerancePct }));
  } catch(e){next(e);}
}
router.get('/sar', ...guarded, sarHandler);
router.get('/rsf', ...guarded, sarHandler);   // legacy alias

// ═══════════════════════════════════════════════════════
//  DOWNTIME PARETO
// ═══════════════════════════════════════════════════════
router.get('/downtime', ...guarded, async (req,res,next) => {
  try {
    const _fl = await getFractalLineIds(req.query);
    const slots  = await annotatePlannedDt(plainSlots(await fetchSlotRange(buildWhere(req.query, _fl))));
    const pareto = calcDowntimePareto(slots);
    const events = slots.flatMap(s =>
      (s.downtimes||[]).map(d => ({ ...d, date:s.date, lineId:s.lineId, shiftCode:s.shiftCode, timeSlot:s.timeSlot }))
    );
    res.json({ ...pareto, events });
  } catch(e){next(e);}
});

// ═══════════════════════════════════════════════════════
//  PLAN VS ACTUAL
// ═══════════════════════════════════════════════════════
router.get('/plan-vs-actual', ...guarded, async (req,res,next) => {
  try {
    // Day-level (plans are per day — see buildDayWhere)
    const _fl = await getFractalLineIds(req.query);
    const where    = buildDayWhere(req.query, _fl);
    const planWhere = { date: where.date || { [Op.gte]:'2000-01-01' } };
    if (req.query.lineId) planWhere.lineId = req.query.lineId;
    const [slots,plans,lines,prods] = await Promise.all([
      fetchSlotRange(where),
      Plan.findAll({ where:planWhere, order:[['date','ASC'],['lineId','ASC'],['sequence','ASC']] }),
      ProductionLine.findAll({ include:[{ model:Fractal, as:'fractal' }] }),
      Product.findAll(),
    ]);
    const lineMap={}, prodMap={};
    for (const l of lines) lineMap[l.id]={ name:l.name, fractal:l.fractal?.name||'' };
    for (const p of prods) prodMap[p.id]={ partNumber:p.partNumber, name:p.name };
    const result = calcPlanVsActual(plans.map(p=>p.toJSON()), plainSlots(slots));
    result.rows  = result.rows.map(r => ({
      ...r,
      lineName:    lineMap[r.lineId]?.name    || r.lineId,
      fractal:     lineMap[r.lineId]?.fractal  || '',
      partNumber:  prodMap[r.productId]?.partNumber || r.productId,
      productName: prodMap[r.productId]?.name       || '',
    }));
    res.json(result);
  } catch(e){next(e);}
});

// ═══════════════════════════════════════════════════════
//  PMR — Production Monitoring Report (full combined)
// ═══════════════════════════════════════════════════════
router.get('/pmr', ...guarded, async (req,res,next) => {
  try {
    const _fl = await getFractalLineIds(req.query);
    const whereShift = buildWhere(req.query, _fl);     // shift-filtered: OEE, DLE, downtime
    const whereDay   = buildDayWhere(req.query, _fl);  // full day: SAR, plan-vs-actual
    const planWhere  = { date: whereDay.date || { [Op.gte]:'2000-01-01' } };
    if (req.query.lineId) planWhere.lineId = req.query.lineId;

    const [rawSlotsShift, rawSlotsDay, plans, lines, prods, shiftMinMap, tolerancePct] = await Promise.all([
      fetchSlotRange(whereShift),
      fetchSlotRange(whereDay),
      Plan.findAll({ where:planWhere, order:[['date','ASC'],['lineId','ASC'],['sequence','ASC']] }),
      ProductionLine.findAll({ include:[{ model:Fractal, as:'fractal' }] }),
      Product.findAll({ include:[{ model:ProductRevision, as:'revisions' }] }),
      getShiftMinMap(),
      getSarTolerance(),
    ]);

    const slots    = await annotatePlannedDt(plainSlots(rawSlotsShift));
    const daySlots = plainSlots(rawSlotsDay);
    const pmrStdShiftMin = await getStandardShiftMin(shiftMinMap);
    const lineMap={}, prodMap={};
    for (const l of lines) lineMap[l.id]={ name:l.name, fractal:l.fractal?.name||'' };
    for (const p of prods) prodMap[p.id]=p.toJSON();

    const lineIds = [...new Set([...plans.map(p=>p.lineId), ...slots.map(s=>s.lineId), ...daySlots.map(s=>s.lineId)])];

    const groups = lineIds.map(lid => {
      const ls     = slots.filter(s => s.lineId===lid);       // shift scope
      const lsDay  = daySlots.filter(s => s.lineId===lid);    // day scope
      const lPlans = plans.filter(p => p.lineId===lid).map(p => ({ ...p.toJSON(), lineId:lid }));

      const sarResult = calcSAR(lPlans, lsDay, { tolerancePct });
      const pvaResult = calcPlanVsActual(lPlans, lsDay);

      const sarMap = {};
      for (const r of sarResult.rows) {
        sarMap[`${r.date}|${r.lineId}|${r.productId}|${r.sequence}`] = r;
      }

      const mergedRows = pvaResult.rows.map(r => {
        const m = sarMap[`${r.date}|${r.lineId}|${r.productId}|${r.sequence}`] || {};
        return {
          ...r,
          qtyAdh:      r.unplanned ? '—' : (m.qtyAdh || 'N'),
          seqAdh:      r.unplanned ? '—' : (m.seqAdh || 'N'),
          sar:         m.sar || 0,
          rsf:         m.sar || 0,   // legacy field name
          rowQty:      r.actual,               // per-sequence qty — rows sum to the total
          partTotalQty: m.actualQty ?? r.actual, // whole-part total (context)
          actualQty:   r.actual,               // legacy consumers now get the per-seq figure
          partNumber:  prodMap[r.productId]?.partNumber || r.productId,
          productName: prodMap[r.productId]?.name       || '',
        };
      });

      const _pmrDays = new Set(ls.map(x => x.date)).size || 1;
      const labourRes = calcLabour(ls, totalBlueprintMin(ls, shiftMinMap), pmrStdShiftMin * _pmrDays);

      return {
        lineId:   lid,
        lineName: lineMap[lid]?.name   || lid,
        fractal:  lineMap[lid]?.fractal || '',
        oee:      calcOEE(ls),
        labour:   labourRes,
        sar:      sarResult,
        rsf:      sarResult,          // legacy key
        pva:      pvaResult,
        downtime: calcDowntimePareto(ls),
        pva_rows: mergedRows,
      };
    });

    res.json({
      meta: {
        date:req.query.date, from:req.query.from, to:req.query.to,
        shift:req.query.shiftCode||'All',
        note: req.query.shiftCode
          ? 'OEE/DLE/Downtime are shift-filtered; SAR and Plan-vs-Actual are whole-day (plans are per day).'
          : undefined,
        sarTolerancePct: tolerancePct,
      },
      overall: {
        oee:     calcOEE(slots),
        labour:  sumLabour(groups.map(g => g.labour)),
        pva:     calcPlanVsActual(plans.map(p=>p.toJSON()), daySlots),
        downtime: calcDowntimePareto(slots),
      },
      groups,
    });
  } catch(e){next(e);}
});

// ═══════════════════════════════════════════════════════
//  PLANT HEAD — executive live view (today + 7-day trend)
// ═══════════════════════════════════════════════════════
router.get('/plant-head', ...guarded, async (req,res,next) => {
  try {
    const today = req.query.date || new Date().toISOString().slice(0,10);
    const from7 = new Date(Date.parse(today) - 6*86400_000).toISOString().slice(0,10);

    const [rawWeek, plansWeek, lines, shiftMinMap, tolerancePct] = await Promise.all([
      fetchSlotRange({ date: { [Op.between]: [from7, today] } }),
      Plan.findAll({ where: { date: { [Op.between]: [from7, today] } } }),
      ProductionLine.findAll({ include:[{ model:Fractal, as:'fractal' }] }),
      getShiftMinMap(),
      getSarTolerance(),
    ]);
    const week = await annotatePlannedDt(plainSlots(rawWeek));
    const lineMap = {};
    for (const l of lines) lineMap[l.id] = { name:l.name, fractal:l.fractal?.name||'' };

    const dayOf = d => week.filter(s => s.date === d);
    const plansOf = d => plansWeek.filter(p => p.date === d).map(p=>p.toJSON());

    // ── Today, overall + per line ──
    const tSlots = dayOf(today), tPlans = plansOf(today);
    const oeeT  = calcOEE(tSlots);
    const pvaT  = calcPlanVsActual(tPlans, tSlots);
    const sarT  = calcSAR(tPlans, tSlots, { tolerancePct });
    const phStdShiftMin = await getStandardShiftMin(shiftMinMap);
    const labT  = calcLabour(tSlots, totalBlueprintMin(tSlots, shiftMinMap), phStdShiftMin);
    const dtT   = calcDowntimePareto(tSlots);

    const lineIds = [...new Set([...tSlots.map(s=>s.lineId), ...tPlans.map(p=>p.lineId)])];
    const byLine = lineIds.map(lid => {
      const ls = tSlots.filter(s=>s.lineId===lid);
      const lp = tPlans.filter(p=>p.lineId===lid);
      const oee = calcOEE(ls), pva = calcPlanVsActual(lp, ls), dt = calcDowntimePareto(ls);
      // Andon state: red = heavy unplanned DT or very low OEE; amber = attention
      const state = (dt.unplannedMin >= 45 || (oee.oee < 60 && ls.length)) ? 'RED'
                  : (oee.oee < 75 || pva.completion < 85) ? 'AMBER' : 'GREEN';
      return {
        lineId: lid, name: lineMap[lid]?.name || lid, fractal: lineMap[lid]?.fractal || '',
        oee: oee.oee, completion: pva.completion, plan: pva.planTotal,
        actual: pva.actualTotal, unplannedDt: dt.unplannedMin, defects: oee.totalQty - oee.okQty,
        hasData: ls.length > 0, state,
      };
    }).sort((a,b) => (a.fractal+a.name).localeCompare(b.fractal+b.name));

    // ── Top losses today ──
    const topDowntime = dtT.rows.filter(r=>!r.isPlanned).slice(0,5)
      .map(r => ({ category:r.category, minutes:r.minutes, pct:r.pctOfUnplanned }));
    const defAgg = {};
    for (const sl of tSlots) for (const it of (sl.items||[])) {
      let classified = 0;
      try {
        for (const b of JSON.parse(it.nokRemark||'[]')) {
          defAgg[b.category] = (defAgg[b.category]||0) + num(b.qty); classified += num(b.qty);
        }
      } catch {}
      const rem = num(it.actualNotOk) - classified;
      if (rem > 0) defAgg['(Unclassified)'] = (defAgg['(Unclassified)']||0) + rem;
    }
    const topDefects = Object.entries(defAgg).sort((a,b)=>b[1]-a[1]).slice(0,5)
      .map(([category,qty]) => ({ category, qty }));

    // ── 7-day trend ──
    const trend = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.parse(today) - i*86400_000).toISOString().slice(0,10);
      const ds = dayOf(d), dp = plansOf(d);
      const o = calcOEE(ds), pv = calcPlanVsActual(dp, ds);
      trend.push({ date: d, oee: o.oee, completion: pv.completion, ok: o.okQty, hasData: ds.length>0 });
    }

    res.json({
      date: today,
      overall: {
        oee: oeeT.oee, availability: oeeT.availability, performance: oeeT.performanceCapped,
        quality: oeeT.quality, plan: pvaT.planTotal, actual: pvaT.actualTotal,
        completion: pvaT.completion, sar: sarT.sarPct, dle: labT.dle,
        entryCoveragePct: labT.entryCoveragePct,
        unplannedDt: dtT.unplannedMin, plannedDt: dtT.plannedMin,
        defects: oeeT.totalQty - oeeT.okQty, okQty: oeeT.okQty,
      },
      byLine, topDowntime, topDefects, trend,
    });
  } catch(e){next(e);}
});

module.exports = router;
