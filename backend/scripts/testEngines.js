'use strict';
/**
 * Calculation engine verification — run:  node backend/scripts/testEngines.js
 * Uses known scenarios (including the plant's own SAR example) and fails
 * loudly if any formula drifts. Add cases here whenever a client reports
 * a number that looks wrong.
 */
const { calcOEE, calcLabour, sumLabour, calcPlanVsActual, allocatePlansToSlots, revisionAt } = require('../config/calcEngine');
const { calcSAR } = require('../config/sarEngine');

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else    { fail++; console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
}

// ═══ SAR — the plant's worked example ═══════════════════
// seq1 Y/Y, seq2 Y/N, seq3 N/N, seq4 Y/Y, seq5 Y/Y → SAR = 3/5 = 60%
console.log('SAR — plant example (5 sequences → 60%)');
{
  const D = '2026-07-01', L = 'l1';
  const plans = [1,2,3,4,5].map(seq => ({ date:D, lineId:L, productId:`p${seq}`, sequence:seq, plannedQty:100 }));
  const slots = [{
    date:D, lineId:L, items: [
      { productId:'p1', sequence:1, actualOk:100 },  // Y/Y
      { productId:'p2', sequence:9, actualOk:100 },  // qty ok (single-seq: whole part) but wrong sequence → Y/N
      { productId:'p3', sequence:9, actualOk:20  },  // qty short AND wrong sequence → N/N
      { productId:'p4', sequence:4, actualOk:95  },  // within ±10% → Y/Y
      { productId:'p5', sequence:5, actualOk:108 },  // within ±10% → Y/Y
    ],
  }];
  const r = calcSAR(plans, slots, { tolerancePct: 10 });
  check('row adherence pattern', r.rows.map(x=>`${x.qtyAdh}${x.seqAdh}`), ['YY','YN','NN','YY','YY']);
  check('SAR = 60%', r.sarPct, 60);
  check('unsequenced qty diagnostic (p2:100 + p3:20)', r.diagnostics.unsequencedQty, 120);
}

// ═══ SAR — tolerance is configurable ════════════════════
console.log('SAR — tolerance from settings');
{
  const plans = [{ date:'d', lineId:'l', productId:'p', sequence:1, plannedQty:100 }];
  const slots = [{ date:'d', lineId:'l', items:[{ productId:'p', sequence:1, actualOk:85 }] }];
  check('85/100 fails at ±10%',  calcSAR(plans, slots, { tolerancePct:10 }).rows[0].qtyAdh, 'N');
  check('85/100 passes at ±20%', calcSAR(plans, slots, { tolerancePct:20 }).rows[0].qtyAdh, 'Y');
}

// ═══ DLE — exact plant formula ══════════════════════════
// DLE = Σ(CT×OK) / ((TotalShiftTime − Setup) × MP) × 100
console.log('DLE — plant formula');
{
  // One shift: blueprint 450 min, setup 30, MP 10 constant,
  // earned = CT 1.5 × OK 2000 = 3000 min
  // DLE = 3000 / ((450−30) × 10) = 71.4%
  const slots = [{ availableTime:450, plannedSetupTime:30, deployedMp:10,
                   items:[{ ctSnap:1.5, actualOk:2000 }] }];
  const r = calcLabour(slots, 450);
  check('DLE = 71.4%', r.dle, 71.4);
  check('Required MP = 3000/420 = 7.14', r.requiredMP, 7.14);
  check('coverage 100%', r.entryCoveragePct, 100);
}
{
  // Partial entry: only 1 of 8 hourly slots submitted, blueprint 480.
  // Old bug: denominator = 60 (submitted only) → DLE looked great.
  // Now: denominator = full blueprint 480 − setup.
  const slots = [{ availableTime:60, plannedSetupTime:0, deployedMp:10,
                   items:[{ ctSnap:1, actualOk:600 }] }];   // earned 600
  const r = calcLabour(slots, 480);
  check('partial-entry DLE uses full shift (600/(480×10)=12.5%)', r.dle, 12.5);
  check('coverage flags missing entries (60/480)', r.entryCoveragePct, 12.5);
}
{
  // Decimal industrial minutes: CT 1.89
  const slots = [{ availableTime:450, plannedSetupTime:0, deployedMp:5,
                   items:[{ ctSnap:1.89, actualOk:1000 }] }];
  const r = calcLabour(slots, 450);
  check('decimal CT 1.89 → DLE 84%', r.dle, 84);
}

// ═══ OEE — planned stoppages excluded ═══════════════════
console.log('OEE — planned vs unplanned downtime');
{
  // 480 min slot, 30 setup, 30 planned break, 60 unplanned breakdown
  // loaded = 480−30−30 = 420; operating = 420−60 = 360
  // availability = 360/420 = 85.7%
  const slots = [{
    availableTime:480, plannedSetupTime:30,
    downtimes:[ { minutes:30, isPlanned:true }, { minutes:60, isPlanned:false } ],
    items:[{ pitchSnap:1, actualOk:340, actualNotOk:20 }],   // ideal 360
  }];
  const r = calcOEE(slots);
  check('availability = 85.7 (planned break excluded)', r.availability, 85.7);
  check('performance = 100 (ideal 360 / operating 360)', r.performance, 100);
  check('quality = 94.4 (340/360)', r.quality, 94.4);
  check('OEE = 81.0 (from unrounded rates)', r.oee, 81);
  check('planned/unplanned split', [r.plannedDtMin, r.unplannedDtMin], [30, 60]);
}

// ═══ PVA — reconciliation always ties out ═══════════════
console.log('PVA — unplanned production reconciliation');
{
  const D='2026-07-01', L='l1';
  const plans = [{ date:D, lineId:L, productId:'pA', sequence:1, plannedQty:100 }];
  const slots = [{ date:D, lineId:L, items:[
    { productId:'pA', sequence:1, actualOk:90 },
    { productId:'pZ', sequence:2, actualOk:40 },   // never planned
  ]}];
  const r = calcPlanVsActual(plans, slots);
  check('matched 90', r.reconciliation.matchedToPlan, 90);
  check('TOTAL includes unplanned (90+40=130)', r.actualTotal, 130);
  check('completion uses total (130/100)', r.completion, 130);
  check('unplanned 40 appears', r.reconciliation.unplannedQty, 40);
  check('UP row with part number present', r.rows.some(x=>x.unplanned && x.productId==='pZ' && x.actual===40 && x.sequence==='UP'), true);
  check('reconciles to total OK (90+40)', r.reconciliation.matchedToPlan + r.reconciliation.unsequencedQty + r.reconciliation.unplannedQty, r.reconciliation.totalOkAllProduction);
}

// ═══ SAR — unplanned rows count in the denominator ══════
console.log('SAR — unplanned production counts as N/N rows');
{
  // The user's live scenario: 4 plan rows (3 SAR hits) + 10 pcs of a
  // multi-seq part entered unplanned → 1 UP row → SAR = 3/5 = 60%
  const D='2026-06-28', L='l1';
  const plans = [
    { date:D, lineId:L, productId:'ABC', sequence:1, plannedQty:50 },
    { date:D, lineId:L, productId:'QWE', sequence:2, plannedQty:20 },
    { date:D, lineId:L, productId:'ABC', sequence:3, plannedQty:20 },
    { date:D, lineId:L, productId:'QWE', sequence:4, plannedQty:40 },
  ];
  const slots = [{ date:D, lineId:L, items:[
    { productId:'ABC', sequence:1, actualOk:40 },
    { productId:'ABC', sequence:0, actualOk:10 },  // unplanned entry, no valid seq
    { productId:'QWE', sequence:2, actualOk:20 },
    { productId:'ABC', sequence:3, actualOk:20 },
    { productId:'QWE', sequence:4, actualOk:40 },
  ]}];
  const r = calcSAR(plans, slots, { tolerancePct:10 });
  check('total rows = 4 plan + 1 UP = 5', r.total, 5);
  const up = r.rows.find(x=>x.unplanned);
  check('UP row is ABC ×10, N/N', [up.productId, up.adherenceQty, up.qtyAdh, up.seqAdh], ['ABC', 10, 'N', 'N']);
  check('SAR = 3/5 = 60%', r.sarPct, 60);

  const pva = calcPlanVsActual(plans, slots);
  check('PVA total = 130 (incl. UP)', pva.actualTotal, 130);
  check('PVA completion = 100%', pva.completion, 100);
  check('PVA UP row for ABC ×10', pva.rows.some(x=>x.unplanned && x.productId==='ABC' && x.actual===10), true);
}

// ═══ Hourly allocation — strict sequence order ══════════
console.log('Allocation — sequences never jump ahead');
{
  // Plan: s1 ABC×20 (pitch 2), s2 asd×20 (1.5), s3 bcd×10 (1), s4 ABC×10 (2)
  // Hour1 (60m): s1=20 (40m) + s2=13 (19.5m) → 0.5m left → s3 does NOT fit
  //              → hour ENDS (old bug allocated s4 here).
  // Hour2: s2 rest=7, s3=10, s4=10.
  const pitches = { ABC: 2, asd: 1.5, bcd: 1 };
  const plans = [
    { productId:'ABC', sequence:1, plannedQty:20 },
    { productId:'asd', sequence:2, plannedQty:20 },
    { productId:'bcd', sequence:3, plannedQty:10 },
    { productId:'ABC', sequence:4, plannedQty:10 },
  ];
  const slots = [ { timeSlot:'06:15-07:15', availableMinutes:60 },
                  { timeSlot:'07:15-08:15', availableMinutes:60 } ];
  const r = allocatePlansToSlots(plans, slots, pid => pitches[pid]);
  const h1 = r['06:15-07:15'].map(x=>[x.sequence, x.hourlyQty]);
  const h2 = r['07:15-08:15'].map(x=>[x.sequence, x.hourlyQty]);
  check('hour1 = s1:20, s2:13 and NOTHING after', h1, [[1,20],[2,13]]);
  check('hour2 = s2:7, s3:10, s4:10 in order', h2, [[2,7],[3,10],[4,10]]);
  check('no sequence skipped ahead of an unfinished one',
    h1.every(x=>x[0]<=2) && h2[0][0]===2, true);
}

// ═══ Revision selection — same-day corrections ══════════
console.log('Revisions — highest number wins on a same-day tie');
{
  const product = { ct: 9, pitchTime: 9, maxManpower: 9, revisions: [
    { rev:'R2', effectiveFrom:'2026-07-17', ct:2, pitchTime:1, maxManpower:2 },  // DB order scrambled on purpose
    { rev:'R0', effectiveFrom:'2026-07-05', ct:2, pitchTime:1, maxManpower:2 },
    { rev:'R1', effectiveFrom:'2026-07-17', ct:1, pitchTime:1, maxManpower:2 },
  ]};
  check('effective today = R2 (ct 2)', [revisionAt(product,'2026-07-17').rev, revisionAt(product,'2026-07-17').ct], ['R2',2]);
  check('effective on 07-10 = R0',      revisionAt(product,'2026-07-10').rev, 'R0');
  check('before all revisions = earliest (R0)', revisionAt(product,'2026-07-01').rev, 'R0');
}

// ═══ Overall manpower = SUM of lines, not average ══════
console.log('Manpower roll-up — plant total sums the lines');
{
  // Two lines, each a full 420-min shift (no setup).
  // Line1: CT 1 × 200 OK = 200 earned → Req 200/420 = 0.48, MP 2 deployed
  // Line2: CT 1 × 100 OK = 100 earned → Req 100/420 = 0.24, MP 1 deployed
  const l1 = calcLabour([{ availableTime:420, plannedSetupTime:0, deployedMp:2,
                           items:[{ ctSnap:1, actualOk:200 }] }], 420);
  const l2 = calcLabour([{ availableTime:420, plannedSetupTime:0, deployedMp:1,
                           items:[{ ctSnap:1, actualOk:100 }] }], 420);
  const overall = sumLabour([l1, l2]);
  check('per-line Required MP', [l1.requiredMP, l2.requiredMP], [0.48, 0.24]);
  check('overall Required MP = SUM (0.48+0.24=0.72)', overall.requiredMP, 0.72);
  check('overall Actual MP = SUM (2+1=3)', overall.actualMP, 3);
  check('overall net avail = sum (840)', overall.netAvail, 840);
}

// ═══ Unplanned production of a PLANNED part ═════════════
// Regression: the operator marks extra output "Unplanned Product" for a
// part that is also planned elsewhere that day. It must NOT be absorbed
// into the plan row — it gets its own UP row and counts against SAR.
console.log('Unplanned flag is authoritative (planned part produced unplanned)');
{
  const plans = [
    { date:'2026-07-23', lineId:'L1', productId:'ABC', sequence:1, plannedQty:30 },
    { date:'2026-07-23', lineId:'L1', productId:'ASD', sequence:2, plannedQty:20 },
    { date:'2026-07-23', lineId:'L1', productId:'ABC', sequence:3, plannedQty:10 },
    { date:'2026-07-23', lineId:'L1', productId:'BCD', sequence:4, plannedQty:30 },
  ];
  const slots = [
    { date:'2026-07-23', lineId:'L1', shiftCode:'A', timeSlot:'06:15-07:15', availableTime:60, deployedMp:1,
      items:[{ productId:'ABC', sequence:1, actualOk:30, actualNotOk:0, ctSnap:2, pitchSnap:2 },
             { productId:'ASD', sequence:2, actualOk:10, actualNotOk:0, ctSnap:3, pitchSnap:3 }] },
    { date:'2026-07-23', lineId:'L1', shiftCode:'A', timeSlot:'07:15-08:15', availableTime:60, deployedMp:1,
      items:[{ productId:'ABC', sequence:3, actualOk:10, actualNotOk:0, ctSnap:2, pitchSnap:2 },
             { productId:'BCD', sequence:4, actualOk:30, actualNotOk:0, ctSnap:1.5, pitchSnap:1.5 }] },
    { date:'2026-07-23', lineId:'L1', shiftCode:'A', timeSlot:'09:30-10:30', availableTime:60, deployedMp:1,
      items:[{ productId:'ASD', sequence:999, actualOk:10, actualNotOk:0, isUnplanned:true, ctSnap:3, pitchSnap:3 }] },
  ];
  const sar = calcSAR(plans, slots, { tolerancePct:10 });
  check('SAR total rows = 4 plan + 1 UP', sar.total, 5);
  check('SAR hits = 3 (seq2 fails on qty)', sar.sarHits, 3);
  check('SAR % = 60', sar.sarPct, 60);
  const seq2 = sar.rows.find(r => r.sequence === 2);
  check('seq2 judged on planned qty only (10)', seq2.adherenceQty, 10);
  check('seq2 qty adherence = N', seq2.qtyAdh, 'N');
  const up = sar.rows.filter(r => r.sequence === 'UP');
  check('one UP row of 10', [up.length, up[0] && up[0].adherenceQty], [1, 10]);

  const pva = calcPlanVsActual(plans, slots);
  check('PVA total actual includes unplanned (90)', pva.actualTotal, 90);
  check('PVA matched to plan = 80', pva.reconciliation.matchedToPlan, 80);
  check('PVA unplanned = 10, not out-of-sequence',
    [pva.reconciliation.unplannedQty, pva.reconciliation.unsequencedQty], [10, 0]);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
