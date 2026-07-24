'use strict';
/**
 * ProTrack Enterprise — SAR Engine (Sequence Adherence Rate)
 * ═══════════════════════════════════════════════════════════
 * Standalone, pure-function engine so SAR logic can be fine-tuned
 * without touching OEE/DLE. No database calls, no side effects.
 *
 * DEFINITION (per plant spec):
 *   For every planned sequence row:
 *     Qty Adh = Y  if actual qty is within ±tolerance% of planned qty
 *     Seq Adh = Y  if any qty of that part was produced recorded WITH
 *                  the planned sequence number (sequence-based, NOT
 *                  hour-based — timing does not matter, order does)
 *     SAR row = Y  only when BOTH Qty Adh AND Seq Adh are Y
 *
 *   SAR % = (rows where SAR = Y) / (total plan rows) × 100
 *
 *   Example:  seq 1 Y/Y=Y, 2 Y/N=N, 3 N/N=N, 4 Y/Y=Y, 5 Y/Y=Y
 *             SAR = 3/5 = 60%
 *
 * SCOPE: plans are per DAY (uploaded by PPC). SAR is always evaluated
 * at day level — callers must pass full-day slots, never shift-filtered.
 *
 * QTY MATCHING RULES:
 *   - Part planned in ONE sequence   → actual = total produced of that
 *     part from all slots (including unplanned entries of the same part)
 *   - Part planned in MULTIPLE sequences → actual per row = qty recorded
 *     with that row's sequence number (prevents double counting)
 *
 * TUNABLES (options object):
 *   tolerancePct   ±% band for Qty Adh (default 10; admin-configurable
 *                  via Plant Settings → sarTolerancePct)
 *   requireQtyInSeq if true, Qty Adh for single-sequence parts also uses
 *                  only correctly-sequenced qty (stricter). Default false.
 */

const num = (x, fb = 0) => { const n = parseFloat(x); return Number.isFinite(n) ? n : fb; };
// The operator screen saves unplanned entries with this sequence marker
// alongside isUnplanned:true; either signal identifies unplanned output.
const UNPLANNED_SEQ = 999;
const round = (x, p = 1) => { const f = 10 ** p; return Math.round(x * f) / f; };

function calcSAR(plans, slots, options = {}) {
  const tolerancePct    = num(options.tolerancePct, 10);
  const requireQtyInSeq = !!options.requireQtyInSeq;

  // An entry the operator marked "Unplanned Product" IS unplanned — even
  // when the same part appears elsewhere in the day's plan. Without this,
  // unplanned qty of a planned part was silently absorbed into that
  // part's plan row, making adherence look perfect while a UP row that
  // should have counted against SAR never appeared.
  const isUP = (item) => !!item.isUnplanned || num(item.sequence) === UNPLANNED_SEQ;

  // byProduct/bySeq: PLANNED production only (what plan rows are judged on)
  // upByProduct:     production explicitly flagged unplanned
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

  // How many plan rows exist per part per day/line (single vs multi sequence)
  const seqCount = {};
  const planSeqKeys = new Set();
  for (const p of (plans || [])) {
    const pk = `${p.date}|${p.lineId}|${p.productId}`;
    seqCount[pk] = (seqCount[pk] || 0) + 1;
    planSeqKeys.add(`${pk}|${num(p.sequence)}`);
  }

  let total = 0, qtyY = 0, seqY = 0, sarHits = 0;
  const rows = [];
  const partMatched = {};   // qty attributed to plan rows, per part

  for (const p of (plans || [])) {
    const pk       = `${p.date}|${p.lineId}|${p.productId}`;
    const sk       = `${pk}|${num(p.sequence)}`;
    const planned  = num(p.plannedQty);
    const multiSeq = (seqCount[pk] || 1) > 1;

    const seqQty = bySeq[sk] || 0;                       // qty in the planned sequence
    const aq = (multiSeq || requireQtyInSeq) ? seqQty    // per-sequence basis
                                             : (byProduct[pk] || 0); // whole-part basis

    const tol   = planned * (tolerancePct / 100);
    const qtyOk = planned > 0
      ? (aq >= planned - tol && aq <= planned + tol)
      : aq === 0;

    const qtyAdh = qtyOk      ? 'Y' : 'N';
    const seqAdh = seqQty > 0 ? 'Y' : 'N';
    const sar    = (qtyAdh === 'Y' && seqAdh === 'Y') ? 1 : 0;

    total++;
    if (qtyAdh === 'Y') qtyY++;
    if (seqAdh === 'Y') seqY++;
    sarHits += sar;
    partMatched[pk] = (partMatched[pk] || 0) + aq;

    rows.push({
      ...p,
      actualQty: byProduct[pk] || 0,  // whole-part total (all sources)
      seqQty,                          // qty recorded in this sequence
      adherenceQty: aq,                // the qty Qty-Adh was judged on — DISPLAY THIS
      multiSeq,
      qtyAdh, seqAdh, sar,
      // kept for any consumer still reading the old field name
      rsf: sar,
    });
  }

  // ── Diagnostics: separate a discipline problem from a data-entry one ──
  // Qty recorded with sequence numbers that match NO plan row, plus parts
  // produced that were never planned at all.
  let unsequencedQty = 0;
  const unplannedParts = [];
  const plannedParts = new Set(Object.keys(seqCount));
  const partTotalsSeen = {};
  for (const [sk, qty] of Object.entries(bySeq)) {
    const pk = sk.slice(0, sk.lastIndexOf('|'));
    if (plannedParts.has(pk) && !planSeqKeys.has(sk)) unsequencedQty += qty;
    partTotalsSeen[pk] = true;
  }
  for (const pk of Object.keys(byProduct)) {
    if (!plannedParts.has(pk)) {
      const [date, lineId, productId] = pk.split('|');
      unplannedParts.push({ date, lineId, productId, qty: byProduct[pk] });
    }
  }

  // ── Unplanned production rows (per plant rule) ─────────────────────
  // Any OK qty NOT attributed to a plan row — whether an unplanned entry
  // of a multi-sequence part or a part never planned at all — appears as
  // its own row with sequence "UP", Qty Adh = N, Seq Adh = N, and COUNTS
  // in the SAR denominator: unplanned production hurts adherence.
  if (options.includeUnplannedRows !== false) {
    // (a0) production the operator explicitly flagged as unplanned —
    //      always its own row, always N/N, always in the denominator.
    for (const pk of Object.keys(upByProduct)) {
      if (upByProduct[pk] <= 0) continue;
      const [date, lineId, productId] = pk.split('|');
      rows.push({
        date, lineId, productId, sequence: 'UP', plannedQty: 0,
        actualQty: upByProduct[pk], seqQty: upByProduct[pk], adherenceQty: upByProduct[pk],
        multiSeq: false, qtyAdh: 'N', seqAdh: 'N', sar: 0, rsf: 0, unplanned: true,
      });
      total++;
    }
    // (a) planned parts with qty beyond what plan rows absorbed
    for (const pk of Object.keys(seqCount)) {
      const extra = (byProduct[pk] || 0) - (partMatched[pk] || 0);
      if (extra > 0) {
        const [date, lineId, productId] = pk.split('|');
        rows.push({
          date, lineId, productId, sequence: 'UP', plannedQty: 0,
          actualQty: byProduct[pk] || 0, seqQty: extra, adherenceQty: extra,
          multiSeq: false, qtyAdh: 'N', seqAdh: 'N', sar: 0, rsf: 0, unplanned: true,
        });
        total++;
      }
    }
    // (b) parts produced with no plan at all
    for (const pk of Object.keys(byProduct)) {
      if (!seqCount[pk] && byProduct[pk] > 0) {
        const [date, lineId, productId] = pk.split('|');
        rows.push({
          date, lineId, productId, sequence: 'UP', plannedQty: 0,
          actualQty: byProduct[pk], seqQty: byProduct[pk], adherenceQty: byProduct[pk],
          multiSeq: false, qtyAdh: 'N', seqAdh: 'N', sar: 0, rsf: 0, unplanned: true,
        });
        total++;
      }
    }
  }

  return {
    total, qtyY, seqY, sarHits,
    sarPct: total ? round(sarHits / total * 100, 1) : 0,
    tolerancePct,
    rows,
    diagnostics: {
      totalOkAllProduction: totalOkAll,
      unsequencedQty,        // produced for planned parts but with a sequence matching no plan row
      unplannedParts,        // parts produced with no plan at all
      flaggedUnplannedQty: Object.values(upByProduct).reduce((a, b) => a + b, 0),
    },
    // legacy aliases so existing consumers keep working
    rsfHits: sarHits,
    rsfPct: total ? round(sarHits / total * 100, 1) : 0,
  };
}

module.exports = { calcSAR };
