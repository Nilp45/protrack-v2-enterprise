'use strict';
/**
 * ProTrack Enterprise — Calculation Engine
 * ──────────────────────────────────────────
 * Pure functions only. No database calls, no side effects.
 */

// ─── Helpers ─────────────────────────────────────────

function slotMinutes(timeSlot) {
  const parts = String(timeSlot || '').split('-');
  if (parts.length < 2) return 0;
  const parse = t => {
    const [h, m] = String(t).split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };
  let a = parse(parts[0]), b = parse(parts[1]);
  if (b <= a) b += 1440;
  return Math.max(0, b - a);
}

function minuteDiff(start, end) {
  return slotMinutes(`${start || '00:00'}-${end || '00:00'}`);
}

function num(x, fallback = 0) {
  const n = parseFloat(x);
  return Number.isFinite(n) ? n : fallback;
}

function round(x, places = 2) {
  const f = Math.pow(10, places);
  return Math.round(x * f) / f;
}

// ─── Revision Resolver ───────────────────────────────

function revisionAt(product, date) {
  const revs = Array.isArray(product.revisions) ? product.revisions : [];
  if (!revs.length) {
    return {
      rev: 'R0', effectiveFrom: '2000-01-01',
      ct: num(product.ct), pitchTime: num(product.pitchTime || product.ct),
      maxManpower: num(product.maxManpower),
    };
  }
  // Sort by effective date, then by revision NUMBER — so when several
  // revisions share one effective date (e.g. CT corrected twice in a
  // day), the highest revision wins, matching what the admin last saved.
  const revNum = r => { const m = String(r.rev || '').match(/\d+/); return m ? +m[0] : 0; };
  const sorted = revs.slice().sort((a, b) =>
    String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)) || (revNum(a) - revNum(b))
  );
  let sel = sorted[0];
  const target = String(date || '').slice(0, 10);
  for (const r of sorted) {
    if (String(r.effectiveFrom) <= target) sel = r;
  }
  return sel;
}

// ─── Hourly Plan Allocation ──────────────────────────

function allocatePlansToSlots(plans, prodSlots, getPitch) {
  const result = {};
  const remaining = plans
    .slice()
    .sort((a, b) => (a.sequence || 0) - (b.sequence || 0))
    .map(p => ({ ...p, remaining: num(p.plannedQty) }));

  for (const slot of prodSlots) {
    const key = slot.timeSlot;
    result[key] = [];
    let availMin = num(slot.availableMinutes);

    for (const p of remaining) {
      if (availMin <= 0) break;
      if (p.remaining <= 0) continue;
      const rawPitch = num(getPitch(p.productId), 0);
      const pitch    = rawPitch > 0 ? rawPitch : 1;   // decimal pitches OK
      const possible = Math.floor(availMin / pitch);
      // Strict run order: if the NEXT sequence doesn't fit in this hour,
      // the hour ends — later sequences must never jump ahead of it.
      if (possible <= 0) break;
      const assign  = Math.min(possible, p.remaining);
      result[key].push({ ...p, hourlyQty: assign });
      p.remaining -= assign;
      availMin    -= assign * pitch;
    }
  }
  return result;
}

// ─── OEE Metrics ─────────────────────────────────────

function calcOEE(slots) {
  let actualWorkedMin = 0, setupMin = 0;
  let plannedDtMin = 0, unplannedDtMin = 0;
  let idealMin = 0, okQty = 0, totalQty = 0;
  let itemsMissingPitch = 0;

  for (const slot of (slots || [])) {
    const worked = num(slot.availableTime, slotMinutes(slot.timeSlot));
    const setup  = num(slot.plannedSetupTime);
    actualWorkedMin += worked;
    setupMin        += setup;
    for (const d of (slot.downtimes || [])) {
      // Planned stoppages (breaks, scheduled maintenance, meetings) are
      // NOT an availability loss — they reduce planned production time.
      if (d.isPlanned) plannedDtMin   += num(d.minutes);
      else             unplannedDtMin += num(d.minutes);
    }
    for (const item of (slot.items || [])) {
      const rawPitch = num(item.pitchSnap, 0) || num(item.ctSnap, 0);
      if (rawPitch <= 0) itemsMissingPitch++;
      const pitch = rawPitch > 0 ? rawPitch : 1;
      const ok    = num(item.actualOk);
      const nok   = num(item.actualNotOk);
      okQty    += ok;
      totalQty += ok + nok;
      idealMin += pitch * (ok + nok);
    }
  }

  // Planned production (loading) time = worked − setup − planned stoppages
  const loadedMin    = Math.max(0, actualWorkedMin - setupMin - plannedDtMin);
  // Operating time = loading time − unplanned downtime
  const operatingMin = Math.max(0, loadedMin - unplannedDtMin);

  const availRate   = loadedMin    > 0 ? operatingMin / loadedMin : 0;
  const perfRateRaw = operatingMin > 0 ? idealMin / operatingMin  : 0;
  const perfRate    = Math.min(perfRateRaw, 1.0);
  const qualRate    = totalQty     > 0 ? okQty / totalQty         : 1.0;
  const oeeRate     = availRate * perfRate * qualRate;

  return {
    actualWorkedMin:  round(actualWorkedMin),
    setupMin:         round(setupMin),
    plannedDtMin:     round(plannedDtMin),
    unplannedDtMin:   round(unplannedDtMin),
    downtimeMin:      round(plannedDtMin + unplannedDtMin), // legacy total
    loadedMin:        round(loadedMin),
    operatingMin:     round(operatingMin),
    idealMin:         round(idealMin),
    availability:     round(availRate    * 100, 1),
    performance:      round(perfRateRaw  * 100, 1),
    performanceCapped: round(perfRate    * 100, 1),
    quality:          round(qualRate     * 100, 1),
    oee:              round(oeeRate      * 100, 1),
    okQty, totalQty,
    // Data-quality flags — surfaced in reports instead of hidden by the cap
    perfAnomaly: perfRateRaw > 1.05,          // check CT/pitch master data
    itemsMissingPitch,                        // entries saved without a real pitch
  };
}

// ─── DLE & Manpower Metrics ──────────────────────────

/**
 * DLE — Direct Labour Efficiency
 *
 * Per updated spec:
 *   DLE % = Σ(CT × OK) / ((Total Shift Time − Planned Setup) × Actual MP) × 100
 *
 *   Total Shift Time  = sum of ALL production slot durations from the shift blueprint
 *                       (i.e. the full available shift, not just submitted hours)
 *                       Passed in as shiftAvailMin. Falls back to Σ(slot.availableTime).
 *
 *   Planned Setup     = Σ(slot.plannedSetupTime) across all submitted slots
 *
 *   Actual MP         = Σ(deployedMp × availableTime) / Σ(availableTime)
 *                       weighted average across submitted slots
 *
 *   Required MP       = Σ(CT × OK) / (Total Shift Time − Planned Setup)
 *
 * @param {Array}  slots          - ProductionSlot[] with .items[] and .downtimes[]
 * @param {number} shiftAvailMin  - Total shift production minutes (from shift intervals blueprint).
 *                                  If 0/undefined, falls back to summing slot.availableTime.
 */
/**
 * Roll up per-line labour results into a plant/overall total.
 * Manpower is a HEADCOUNT, so Required MP and Actual MP SUM across lines
 * (two lines each needing staff run at the same time) — they are never
 * averaged. Earned/available minutes sum; DLE is recomputed from the
 * summed earned minutes and summed man-minute denominator.
 */
function sumLabour(perLine) {
  let requiredMP = 0, actualMP = 0, netAvail = 0, dleEarnedMin = 0,
      clockedDLMin = 0, totalShiftTime = 0, sumSetup = 0, sumAvail = 0, dleDenom = 0,
      workContentMin = 0, mpBasisMin = 0;
  for (const l of (perLine || [])) {
    requiredMP     += num(l.requiredMP);
    actualMP       += num(l.actualMP);
    netAvail       += num(l.netAvail);
    dleEarnedMin   += num(l.dleEarnedMin);
    workContentMin += num(l.workContentMin);
    mpBasisMin     += num(l.mpBasisMin);
    clockedDLMin   += num(l.clockedDLMin);
    totalShiftTime += num(l.totalShiftTime);
    sumSetup       += num(l.sumSetup);
    // reconstruct each line's man-minute denominator = netAvail × actualMP
    dleDenom       += num(l.netAvail) * num(l.actualMP);
    sumAvail       += num(l.totalShiftTime) > 0 ? (num(l.entryCoveragePct) / 100) * num(l.totalShiftTime) : 0;
  }
  const dle = dleDenom > 0 ? (dleEarnedMin / dleDenom) * 100 : 0;
  return {
    requiredMP:     round(requiredMP, 2),
    actualMP:       round(actualMP,   2),
    mpGap:          round(actualMP - requiredMP, 2),
    dle:            round(dle, 1),
    netAvail:       round(netAvail),
    clockedDLMin:   round(clockedDLMin),
    dleEarnedMin:   round(dleEarnedMin),
    workContentMin: round(workContentMin, 1),
    mpBasisMin:     round(mpBasisMin),
    totalShiftTime: round(totalShiftTime),
    sumSetup:       round(sumSetup),
    entryCoveragePct: totalShiftTime > 0 ? round(sumAvail / totalShiftTime * 100, 1) : 0,
  };
}

function calcLabour(slots, totalShiftMin, mpBasisMin) {
  let sumCTxOK    = 0;
  let sumSetup    = 0;
  let sumAvail    = 0;   // submitted slot minutes (entry coverage)
  let sumMPxAvail = 0;

  for (const slot of (slots || [])) {
    const avail = num(slot.availableTime, slotMinutes(slot.timeSlot));
    const setup = num(slot.plannedSetupTime);
    const mp    = num(slot.deployedMp);

    sumAvail    += avail;
    sumSetup    += setup;
    sumMPxAvail += mp * avail;

    for (const item of (slot.items || [])) {
      sumCTxOK += num(item.ctSnap) * num(item.actualOk);
    }
  }

  // Total Shift Time comes from the shift blueprint, summed by the caller
  // over every (line × date × shift) in scope. Falls back to submitted
  // slot minutes only when no blueprint is resolvable.
  const totalShiftTime = (totalShiftMin && totalShiftMin > 0) ? totalShiftMin : sumAvail;

  const netAvail = Math.max(0, totalShiftTime - sumSetup);

  // Actual MP = deployed manpower, weighted by submitted slot duration
  const actualMP = sumAvail > 0 ? sumMPxAvail / sumAvail : 0;

  // ── Required MP ───────────────────────────────────────
  // Plant definition: manpower required depends ONLY on the quantity
  // produced, not on how many shifts were used to produce it.
  //   Required MP = Σ(CT × OK Qty) ÷ (standard shift minutes × days)
  // The basis is supplied by the caller (standard shift length from the
  // plant's shift structure — 420 min, 720 min for 12-hour plants —
  // multiplied by the number of days in scope). Falls back to Net
  // Available only when no basis is provided.
  const mpBasis    = (mpBasisMin && mpBasisMin > 0) ? mpBasisMin : netAvail;
  const requiredMP = mpBasis > 0 ? sumCTxOK / mpBasis : 0;

  // DLE % = Σ(CT × OK) / ((Total Shift Time − Planned Setup) × Actual MP) × 100
  const dleDenom = netAvail * actualMP;
  const dle      = dleDenom > 0 ? (sumCTxOK / dleDenom) * 100 : 0;

  return {
    requiredMP:     round(requiredMP, 2),
    actualMP:       round(actualMP,   2),
    mpGap:          round(actualMP - requiredMP, 2),
    dle:            round(dle,        1),
    netAvail:       round(netAvail),
    clockedDLMin:   round(sumMPxAvail),
    dleEarnedMin:   round(sumCTxOK),
    // Work content = Σ(CT × qty) in standard man-minutes. This is the
    // INVARIANT figure: the labour a given quantity requires, identical
    // on any shift or day. Required MP is this divided by available
    // time, so it is a RATE and necessarily moves with the window.
    workContentMin: round(sumCTxOK, 1),
    mpBasisMin:     round(mpBasis),
    totalShiftTime: round(totalShiftTime),
    sumSetup:       round(sumSetup),
    // Entry coverage: how much of the blueprint shift actually has data.
    // Low coverage means DLE reflects missing entries, not efficiency.
    entryCoveragePct: totalShiftTime > 0 ? round(sumAvail / totalShiftTime * 100, 1) : 0,
  };
}

// ─── RSF → renamed to SAR, moved to config/sarEngine.js ──
// Kept as a deprecated alias so any older caller keeps working.
const { calcSAR } = require('./sarEngine');
const calcRSF = (plans, slots, options) => calcSAR(plans, slots, options);

// ─── Downtime Pareto ─────────────────────────────────

function calcDowntimePareto(slots) {
  const cats = {};
  let totalMin = 0, plannedMin = 0, unplannedMin = 0;
  for (const slot of (slots || [])) {
    for (const dt of (slot.downtimes || [])) {
      const m = num(dt.minutes);
      if (!cats[dt.category]) cats[dt.category] = { minutes: 0, isPlanned: !!dt.isPlanned };
      cats[dt.category].minutes += m;
      totalMin += m;
      if (dt.isPlanned) plannedMin += m; else unplannedMin += m;
    }
  }
  const rows = Object.entries(cats)
    .sort((a, b) => b[1].minutes - a[1].minutes)
    .map(([category, v]) => ({
      category,
      minutes: v.minutes,
      isPlanned: v.isPlanned,
      pct: totalMin ? round(v.minutes / totalMin * 100, 1) : 0,
      // % of unplanned only — the true loss pareto
      pctOfUnplanned: (!v.isPlanned && unplannedMin) ? round(v.minutes / unplannedMin * 100, 1) : 0,
    }));
  return { totalMin, plannedMin, unplannedMin, rows };
}

// ─── Plan vs Actual Summary ───────────────────────────

/**
 * Plan vs Actual — per sequence row.
 *
 * KEY FIX: When the same part appears in multiple plan sequences,
 * each sequence row should show the qty produced IN THAT SEQUENCE SLOT,
 * not the total for the whole part. This prevents double-counting.
 *
 * Actual per sequence = Σ(actualOk) for items where sequence = plan sequence
 * Actual for single-sequence parts = Σ(all items for that part) incl. unplanned same part
 */
function calcPlanVsActual(plans, slots) {
  // Production the operator flagged "Unplanned Product" never counts
  // toward a plan row — even when that part is planned elsewhere in the
  // day. It appears as its own UP row and is reported as unplanned.
  const UNPLANNED_SEQ = 999;
  const isUP = (item) => !!item.isUnplanned || num(item.sequence) === UNPLANNED_SEQ;

  const byProduct = {}, bySeq = {}, upByProduct = {};
  let totalOkAll = 0;

  for (const slot of (slots || [])) {
    for (const item of (slot.items || [])) {
      const ok = num(item.actualOk);
      const pk = `${slot.date}|${slot.lineId}|${item.productId}`;
      totalOkAll += ok;
      if (isUP(item)) { upByProduct[pk] = (upByProduct[pk] || 0) + ok; continue; }
      const sk = `${pk}|${num(item.sequence)}`;
      byProduct[pk] = (byProduct[pk] || 0) + ok;
      bySeq[sk]     = (bySeq[sk]     || 0) + ok;
    }
  }

  const productSeqCount = {};
  for (const p of (plans || [])) {
    const pk = `${p.date}|${p.lineId}|${p.productId}`;
    productSeqCount[pk] = (productSeqCount[pk] || 0) + 1;
  }

  let planTotal = 0, actualTotal = 0;
  const partMatched = {};
  const rows = plans.map(p => {
    const pk       = `${p.date}|${p.lineId}|${p.productId}`;
    const sk       = `${pk}|${num(p.sequence)}`;
    const multiSeq = (productSeqCount[pk] || 1) > 1;
    const actual   = multiSeq ? (bySeq[sk] || 0) : (byProduct[pk] || 0);

    planTotal   += num(p.plannedQty);
    actualTotal += actual;
    partMatched[pk] = (partMatched[pk] || 0) + actual;

    return {
      ...p,
      actual,
      gap:        num(p.plannedQty) - actual,
      completion: num(p.plannedQty) ? round(actual / num(p.plannedQty) * 100, 1) : 0,
      unplanned:  false,
    };
  });

  // ── Unplanned production rows (per plant rule) ──────────────────
  // ALL production not attributed to a plan row appears as explicit
  // "UP" rows with the part number and is INCLUDED in the totals, so
  // Total Actual always equals total OK production (ties to OEE).
  const plannedParts = new Set(Object.keys(productSeqCount));
  const unplannedRows = [];
  let unsequencedQty = 0;

  // (a0) explicitly flagged unplanned production — always its own row
  for (const [pk, qty] of Object.entries(upByProduct)) {
    if (qty <= 0) continue;
    const [date, lineId, productId] = pk.split('|');
    unplannedRows.push({
      date, lineId, productId, sequence: 'UP',
      plannedQty: 0, actual: qty, gap: -qty, completion: 0,
      unplanned: true,
    });
  }

  // (a) planned parts: qty beyond what the plan rows absorbed
  for (const pk of plannedParts) {
    const extra = (byProduct[pk] || 0) - (partMatched[pk] || 0);
    if (extra > 0) {
      const [date, lineId, productId] = pk.split('|');
      unsequencedQty += extra;
      unplannedRows.push({
        date, lineId, productId, sequence: 'UP',
        plannedQty: 0, actual: extra, gap: -extra, completion: 0,
        unplanned: true,
      });
    }
  }
  // (b) parts produced with no plan row at all
  for (const [pk, qty] of Object.entries(byProduct)) {
    if (!plannedParts.has(pk) && qty > 0) {
      const [date, lineId, productId] = pk.split('|');
      unplannedRows.push({
        date, lineId, productId, sequence: 'UP',
        plannedQty: 0, actual: qty, gap: -qty, completion: 0,
        unplanned: true,
      });
    }
  }

  const unplannedQty  = unplannedRows.reduce((a, r) => a + r.actual, 0) - unsequencedQty;
  const matchedToPlan = actualTotal;
  actualTotal = totalOkAll;   // totals INCLUDE unplanned production

  return {
    planTotal,
    actualTotal,
    matchedToPlan,
    gap:        planTotal - actualTotal,
    completion: planTotal ? round(actualTotal / planTotal * 100, 1) : 0,
    rows: [...rows, ...unplannedRows],
    // ── Reconciliation: these three always sum to total OK production ──
    reconciliation: {
      matchedToPlan,
      unsequencedQty,       // planned parts, sequence didn't match any plan row
      unplannedQty,         // parts never planned
      totalOkAllProduction: totalOkAll,
    },
  };
}

module.exports = {
  sumLabour,
  slotMinutes, minuteDiff, num, round, revisionAt,
  allocatePlansToSlots,
  calcOEE, calcLabour, calcRSF,
  calcDowntimePareto, calcPlanVsActual,
};
