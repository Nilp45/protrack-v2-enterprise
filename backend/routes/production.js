'use strict';
/**
 * ProTrack Enterprise — Production Routes  /api/production/*
 */
const router = require('express').Router();
const { Op } = require('sequelize');
const { sequelize, Plan, ProductionSlot, SlotItem, DowntimeEvent, ShiftInterval, Product, ProductRevision, DowntimeCategory, ProductionLine } = require('../models');
const { auditLog } = require('../middleware');
const { revisionAt, slotMinutes, allocatePlansToSlots, num } = require('../config/calcEngine');

function uid(p='x'){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
function today(){ return new Date().toISOString().slice(0,10); }
function sameDayEditable(date){ return String(date||'')===today(); }

async function getProdIntervals(shiftCode){
  const ivs=await ShiftInterval.findAll({where:{shiftCode,intervalType:'PROD'},order:[['startTime','ASC']]});
  return ivs.map(iv=>({timeSlot:`${iv.startTime}-${iv.endTime}`,availableMinutes:slotMinutes(`${iv.startTime}-${iv.endTime}`)}));
}
async function fetchSlots(where){
  return ProductionSlot.findAll({
    where,
    include:[{model:SlotItem,as:'items'},{model:DowntimeEvent,as:'downtimes'}],
    order:[['date','ASC'],['timeSlot','ASC']],
  });
}

// ── Plans ──────────────────────────────────────────────

router.get('/plans', async (req,res,next)=>{
  try {
    const {date,lineId,from,to,fractalId}=req.query;
    const where={};
    if (date)       where.date=date;
    // Explicit line wins; otherwise scope to the selected fractal so the
    // PPC Plan View shows only that fractal's plans.
    if (lineId) {
      where.lineId=lineId;
    } else if (fractalId) {
      const fl = await ProductionLine.findAll({ where:{ fractalId }, attributes:['id'] });
      where.lineId = { [Op.in]: fl.map(l => l.id) };
    }
    if (from&&to)   where.date={[Op.between]:[from,to]};
    else if (from)  where.date={[Op.gte]:from};
    else if (to)    where.date={[Op.lte]:to};
    const rows=await Plan.findAll({where,order:[['date','ASC'],['lineId','ASC'],['sequence','ASC']]});
    res.json(rows);
  } catch(e){next(e);}
});

router.post('/plans/save', async (req,res,next)=>{
  try {
    const {date,lineId,plans}=req.body;
    if (!date||!lineId||!Array.isArray(plans))
      return res.status(400).json({error:'date, lineId, plans[] required'});
    const dup = findDupSeq(plans.map(p=>({date,lineId,sequence:p.sequence})));
    if (dup!==null) return res.status(400).json({error:`Duplicate sequence ${dup} in the plan — each sequence number must be unique per day per line.`});
    await Plan.destroy({where:{date,lineId}});
    const rows=plans.map(p=>({id:p.id||uid('pl'),date,lineId,productId:p.productId,sequence:num(p.sequence,1),plannedQty:num(p.plannedQty)}));
    await Plan.bulkCreate(rows);
    await auditLog('SAVE_PLAN',`${date} ${lineId} ${rows.length} rows`, req.user?.role || 'ppc', req.user?.username);
    res.json({ok:true,count:rows.length});
  } catch(e){next(e);}
});

/** Sequence must be unique within a day+line — it is the run order. */
async function sequenceTaken(date, lineId, sequence, excludeId) {
  const where = { date, lineId, sequence };
  const clash = await Plan.findOne({ where });
  return clash && clash.id !== excludeId ? clash : null;
}

/** Reject arrays that repeat a sequence within the same day+line. */
function findDupSeq(rows) {
  const seen = new Set();
  for (const r of rows) {
    const key = `${r.date||''}|${r.lineId||''}|${num(r.sequence,1)}`;
    if (seen.has(key)) return num(r.sequence,1);
    seen.add(key);
  }
  return null;
}

router.post('/plans', async (req,res,next)=>{
  try {
    const {date,lineId,productId,sequence,plannedQty}=req.body;
    if (!date||!lineId||!productId) return res.status(400).json({error:'date, lineId, productId required'});
    const seq = num(sequence,1);
    const clash = await sequenceTaken(date, lineId, seq);
    if (clash) return res.status(409).json({error:`Sequence ${seq} is already used on this line for ${date} (${clash.productId}). Each sequence number must be unique per day per line.`});
    const row=await Plan.create({id:uid('pl'),date,lineId,productId,sequence:seq,plannedQty:num(plannedQty)});
    await auditLog('ADD_PLAN',`${date} ${lineId} seq ${seq}`, req.user?.role || 'ppc', req.user?.username);
    res.status(201).json(row);
  } catch(e){next(e);}
});

// ── Edit a plan row (PPC) ──
router.patch('/plans/:id', async (req,res,next)=>{
  try {
    const row=await Plan.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Plan not found'});
    const {productId,sequence,plannedQty}=req.body;
    const seq = sequence!==undefined ? num(sequence, row.sequence) : row.sequence;
    if (seq !== row.sequence) {
      const clash = await sequenceTaken(row.date, row.lineId, seq, row.id);
      if (clash) return res.status(409).json({error:`Sequence ${seq} is already used on this line for ${row.date} (${clash.productId}).`});
    }
    if (productId!==undefined)  row.productId = productId;
    row.sequence = seq;
    if (plannedQty!==undefined) row.plannedQty = num(plannedQty, row.plannedQty);
    await row.save();
    await auditLog('EDIT_PLAN',`${row.date} ${row.lineId} seq ${row.sequence} qty ${row.plannedQty}`, req.user?.role || 'ppc', req.user?.username);
    res.json(row);
  } catch(e){next(e);}
});

router.delete('/plans/:id', async (req,res,next)=>{
  try {
    const row=await Plan.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Plan not found'});
    await row.destroy();
    res.json({ok:true});
  } catch(e){next(e);}
});

router.post('/plans/csv-import', async (req,res,next)=>{
  try {
    const {rows}=req.body;
    if (!Array.isArray(rows)) return res.status(400).json({error:'rows[] required'});
    const groups={};
    for (const r of rows){
      const key=`${r.date}|${r.lineId}`;
      if (!groups[key]) groups[key]={date:r.date,lineId:r.lineId,rows:[]};
      groups[key].rows.push(r);
    }
    const dup = findDupSeq(rows);
    if (dup!==null) return res.status(400).json({error:`CSV contains duplicate sequence ${dup} within the same day and line — each sequence number must be unique per day per line. Nothing was imported.`});

    // ── Manual-plan protection: importing a day+line REPLACES that day's
    //    plan, so if rows already exist (e.g. entered manually by PPC),
    //    require an explicit confirmation instead of overwriting silently.
    if (!req.body.replace) {
      const conflicts = [];
      for (const g of Object.values(groups)) {
        const n = await Plan.count({ where: { date: g.date, lineId: g.lineId } });
        if (n > 0) conflicts.push({ date: g.date, lineId: g.lineId, existingRows: n });
      }
      if (conflicts.length) {
        return res.status(409).json({
          code: 'PLAN_EXISTS',
          conflicts,
          error: 'Plans already exist for some day/line combinations in this CSV. Confirm to replace them.',
        });
      }
    }
    for (const g of Object.values(groups)){
      await Plan.destroy({where:{date:g.date,lineId:g.lineId}});
      await Plan.bulkCreate(g.rows.map(r=>({id:uid('pl'),date:r.date,lineId:r.lineId,productId:r.productId,sequence:num(r.sequence,1),plannedQty:num(r.plannedQty)})));
    }
    await auditLog('CSV_PLAN',`${rows.length} rows`, req.user?.role || 'ppc', req.user?.username);
    res.json({ok:true,total:rows.length,groups:Object.keys(groups).length});
  } catch(e){next(e);}
});

// ── Production Slots ───────────────────────────────────

router.get('/slots', async (req,res,next)=>{
  try {
    const {date,lineId,shiftCode}=req.query;
    if (!date||!lineId) return res.status(400).json({error:'date, lineId required'});
    const where={date,lineId};
    if (shiftCode) where.shiftCode=shiftCode;   // omit for whole-day view
    res.json(await fetchSlots(where));
  } catch(e){next(e);}
});

router.post('/save-slot', async (req,res,next)=>{
  try {
    // ── Validate EVERYTHING before writing anything, so a rejected save
    //    never leaves a half-saved (phantom) slot behind ──
    const _dts = Array.isArray(req.body.downtimes) ? req.body.downtimes : [];
    const _slotCap = num(req.body.availableTime, 60);
    const cleanedDowntimes = [];
    for (const d of _dts) {
      const st = d.startTime||d.start||'', en = d.endTime||d.end||'';
      let mins = num(d.minutes);
      if (st && en) {
        const parse = t => { const [h,m]=String(t).split(':').map(Number); return (h||0)*60+(m||0); };
        let derived = parse(en) - parse(st);
        if (derived < 0) derived += 1440;
        mins = derived;
      }
      if (mins <= 0) return res.status(400).json({ error: `Downtime "${d.category}" has no duration — enter minutes or valid start/end times.` });
      if (mins > _slotCap) return res.status(400).json({ error: `Downtime "${d.category}" (${mins} min) exceeds the slot's available time (${_slotCap} min).` });
      cleanedDowntimes.push({ id:d.id||uid('dt'), category:d.category, startTime:st, endTime:en, minutes:mins, remark:d.remark||'' });
    }
    // The SUM matters as much as each event: 40 + 40 minutes cannot happen
    // inside a 60-minute hour, and if accepted it drives availability to 0.
    const _dtTotal = cleanedDowntimes.reduce((a, d) => a + num(d.minutes), 0);
    if (_dtTotal > _slotCap) {
      return res.status(400).json({
        error: `Total downtime ${_dtTotal} min exceeds the hour's available time (${_slotCap} min). ` +
               `Please check the entries — overlapping stops should be logged once.`,
      });
    }

    const {date,lineId,shiftCode,timeSlot,availableTime,plannedSetupTime,deployedMp,remark,entries,downtimes}=req.body;
    if (!date||!lineId||!shiftCode||!timeSlot)
      return res.status(400).json({error:'date, lineId, shiftCode, timeSlot required'});

    // ── Entry sanity checks (typos must never reach the database) ──
    const MAX_QTY = 1000000;      // one hour of production, generous ceiling
    const MAX_ROWS = 500;         // rows in a single hour
    const MAX_TEXT = 2000;        // free-text length
    if (Array.isArray(entries)) {
      if (entries.length > MAX_ROWS)
        return res.status(400).json({ error: `Too many rows in one hour (${entries.length}); maximum is ${MAX_ROWS}.` });
      for (const e of entries) {
        const okQ = Number(e.actualOk), nokQ = Number(e.actualNotOk);
        if (e.actualOk != null && (!Number.isFinite(okQ) || okQ < 0))
          return res.status(400).json({ error: `OK quantity must be zero or more (got "${e.actualOk}").` });
        if (e.actualNotOk != null && (!Number.isFinite(nokQ) || nokQ < 0))
          return res.status(400).json({ error: `Not-OK quantity must be zero or more (got "${e.actualNotOk}").` });
        if (okQ > MAX_QTY || nokQ > MAX_QTY)
          return res.status(400).json({ error: `Quantity looks like a typo (over ${MAX_QTY.toLocaleString()}). Please check the entry.` });
        if (e.nokRemark && String(e.nokRemark).length > MAX_TEXT)
          return res.status(400).json({ error: 'Defect note is too long.' });
      }
    }
    if (remark && String(remark).length > MAX_TEXT)
      return res.status(400).json({ error: 'Hour remark is too long (max 2000 characters).' });
    if (Number(availableTime) < 0 || Number(plannedSetupTime) < 0 || Number(deployedMp) < 0)
      return res.status(400).json({ error: 'Time and manpower values cannot be negative.' });
    if ((downtimes||[]).length>0 && !sameDayEditable(date))
      return res.status(400).json({error:'Downtime can only be added on the current day.'});

    // ── Merge duplicate rows ───────────────────────────
    // (product + sequence + planned/unplanned) identifies a row within an
    // hour. A malformed client sending the same key twice would otherwise
    // double-count output, so fold them into one row.
    let cleanEntries = entries;
    if (Array.isArray(entries) && entries.length) {
      const byKey = new Map();
      for (const e of entries) {
        const k = `${e.productId}|${num(e.sequence,1)}|${e.isUnplanned ? 1 : 0}`;
        const prev = byKey.get(k);
        if (!prev) { byKey.set(k, { ...e }); continue; }
        prev.actualOk    = num(prev.actualOk)    + num(e.actualOk);
        prev.actualNotOk = num(prev.actualNotOk) + num(e.actualNotOk);
        // merge defect breakdowns by category
        const parse = v => { try { return JSON.parse(v || '[]'); } catch { return []; } };
        const agg = {};
        for (const b of [...parse(prev.nokRemark), ...parse(e.nokRemark)])
          agg[b.category] = (agg[b.category] || 0) + num(b.qty);
        const rows = Object.entries(agg).map(([category, qty]) => ({ category, qty }));
        prev.nokRemark = rows.length ? JSON.stringify(rows) : null;
      }
      cleanEntries = [...byKey.values()];
    }

    // ── Atomic write ──────────────────────────────────
    // A slot is REPLACED on save (delete rows, insert fresh). Without a
    // transaction, two saves arriving together (double-clicked Save, or
    // two terminals on the same hour) interleave their delete/insert and
    // leave duplicated rows — production would read 2-3x actual. One
    // transaction plus the unique slot index makes the save idempotent.
    let slot;
    // Retry on lock contention: when two saves land together the loser
    // gets SQLITE_BUSY / a lock timeout. Retrying briefly makes a
    // double-clicked Save succeed quietly instead of showing an error.
    const withRetry = async (fn, tries = 5) => {
      for (let i = 0; i < tries; i++) {
        try { return await fn(); }
        catch (err) {
          const msg = `${err.name || ''} ${err.parent?.code || ''} ${err.message || ''}`;
          const transient = /SQLITE_BUSY|database is locked|SequelizeTimeoutError|deadlock|could not serialize/i.test(msg);
          if (!transient || i === tries - 1) throw err;
          await new Promise(r => setTimeout(r, 60 * (i + 1) + Math.random() * 40));
        }
      }
    };
    await withRetry(() => sequelize.transaction(async (t) => {
      slot = await ProductionSlot.findOne({
        where: { date, lineId, shiftCode, timeSlot }, transaction: t, lock: t.LOCK.UPDATE,
      });
      if (slot) {
        await slot.update({availableTime:num(availableTime,60),plannedSetupTime:num(plannedSetupTime),deployedMp:num(deployedMp),remark:remark||'',savedAt:new Date()}, { transaction: t });
      } else {
        try {
          slot = await ProductionSlot.create({id:uid('e'),date,lineId,shiftCode,timeSlot,availableTime:num(availableTime,60),plannedSetupTime:num(plannedSetupTime),deployedMp:num(deployedMp),remark:remark||'',savedAt:new Date()}, { transaction: t });
        } catch (err) {
          // Lost the race to create — the other request just made it.
          if (err.name === 'SequelizeUniqueConstraintError') {
            slot = await ProductionSlot.findOne({
              where: { date, lineId, shiftCode, timeSlot }, transaction: t, lock: t.LOCK.UPDATE,
            });
            await slot.update({availableTime:num(availableTime,60),plannedSetupTime:num(plannedSetupTime),deployedMp:num(deployedMp),remark:remark||'',savedAt:new Date()}, { transaction: t });
          } else { throw err; }
        }
      }
      // Replace this slot's rows wholesale, inside the same transaction.
      await SlotItem.destroy({ where: { slotId: slot.id }, transaction: t });
      await DowntimeEvent.destroy({ where: { slotId: slot.id }, transaction: t });
      if (Array.isArray(cleanEntries) && cleanEntries.length) {
        await SlotItem.bulkCreate(cleanEntries.map(e=>({slotId:slot.id,productId:e.productId,pnSnap:e.pnSnap||'',nameSnap:e.nameSnap||'',sequence:num(e.sequence,1),planQty:num(e.planQty),hourlyPlanQty:num(e.hourlyPlanQty),actualOk:num(e.actualOk),actualNotOk:num(e.actualNotOk),ctSnap:num(e.ctSnap,1),pitchSnap:num(e.pitchSnap,1),revisionSnap:e.revisionSnap||'R0',isUnplanned:!!e.isUnplanned,nokRemark:e.nokRemark||null})), { transaction: t });
      }
      if (Array.isArray(downtimes) && downtimes.length) {
        await DowntimeEvent.bulkCreate(cleanedDowntimes.map(d=>({ ...d, slotId: slot.id })), { transaction: t });
      }
    }));
    await auditLog('SAVE_ENTRY',`${date} ${shiftCode} ${lineId} ${timeSlot}`, req.user?.role || 'operator', req.user?.username);
    const saved=await fetchSlots({id:slot.id});
    res.json({ok:true,slot:saved[0]||null});
  } catch(e){next(e);}
});

router.get('/plan-allocation', async (req,res,next)=>{
  try {
    const {date,lineId,shiftCode}=req.query;
    if (!date||!lineId||!shiftCode) return res.status(400).json({error:'date, lineId, shiftCode required'});
    const [plans,prodSlots]=await Promise.all([
      Plan.findAll({where:{date,lineId},order:[['sequence','ASC']]}),
      getProdIntervals(shiftCode),
    ]);
    const productIds=[...new Set(plans.map(p=>p.productId))];
    const products=await Product.findAll({where:{id:productIds},include:[{model:ProductRevision,as:'revisions'}]});
    const pitchMap={};
    for (const p of products){ const rev=revisionAt(p.toJSON(),date); pitchMap[p.id]=num(rev.pitchTime,1); }

    // ── Option A: plans are per DAY, so the hourly plan shown to THIS
    //    shift must be what REMAINS after earlier shifts already produced.
    //    "Earlier" = shifts whose blueprint starts before this shift's.
    //    Only the plan quantity fed to the allocator is reduced; saved
    //    production and day-level reports are untouched.
    const parse = t => { const [h,m]=String(t).split(':').map(Number); return (h||0)*60+(m||0); };
    const earlierShiftCodes = [];
    {
      const allIvs = await ShiftInterval.findAll({ where:{ intervalType:'PROD' }, order:[['startTime','ASC']] });
      const startByShift = {};
      for (const iv of allIvs) {
        const st = parse(iv.startTime);
        if (startByShift[iv.shiftCode] === undefined || st < startByShift[iv.shiftCode]) startByShift[iv.shiftCode] = st;
      }
      const thisStartMin = startByShift[shiftCode];   // this shift's own earliest PROD start
      if (thisStartMin !== undefined) {
        for (const [code, st] of Object.entries(startByShift)) {
          if (code !== shiftCode && st < thisStartMin) earlierShiftCodes.push(code);
        }
      }
    }
    // Quantity already OK-produced per (product|sequence) in earlier shifts today
    const producedEarlier = {};
    if (earlierShiftCodes.length) {
      const priorSlots = await fetchSlots({ date, lineId, shiftCode: { [Op.in]: earlierShiftCodes } });
      for (const sl of priorSlots) for (const it of (sl.items||[])) {
        const k = `${it.productId}|${num(it.sequence)}`;
        producedEarlier[k] = (producedEarlier[k]||0) + num(it.actualOk);
      }
    }
    // Reduce each plan row by what earlier shifts already made of it
    const remainingPlans = plans.map(p=>{
      const j = p.toJSON();
      const done = producedEarlier[`${j.productId}|${num(j.sequence)}`] || 0;
      return { ...j, plannedQty: Math.max(0, num(j.plannedQty) - done), _fullPlannedQty: num(j.plannedQty), _producedEarlier: done };
    });

    const allocation=allocatePlansToSlots(remainingPlans,prodSlots,id=>pitchMap[id]||1);
    res.json({ plans:remainingPlans, allocation, prodSlots,
               priorShiftAdjusted: earlierShiftCodes.length>0 });
  } catch(e){next(e);}
});

router.get('/shift-view', async (req,res,next)=>{
  try {
    const {date,from,to,lineId,shiftCode,fractalId}=req.query;
    if (!date && !from) return res.status(400).json({error:'date or from required'});
    const where={};
    if (from && to)      where.date = { [Op.between]: [from, to] };
    else if (from)       where.date = { [Op.gte]: from };
    else                 where.date = date;
    // An explicit line wins; otherwise scope to the selected fractal, so
    // the Defect report shows only that fractal's categories.
    if (lineId) {
      where.lineId = lineId;
    } else if (fractalId) {
      const fl = await ProductionLine.findAll({ where:{ fractalId }, attributes:['id'] });
      where.lineId = { [Op.in]: fl.map(l => l.id) };
    }
    if (shiftCode) where.shiftCode = shiftCode;
    res.json(await fetchSlots(where));
  } catch(e){next(e);}
});

router.put('/downtime/:id', async (req,res,next)=>{
  try {
    const dt=await DowntimeEvent.findByPk(req.params.id,{include:[{model:ProductionSlot,as:'slot'}]});
    if (!dt) return res.status(404).json({error:'Downtime not found'});
    if (!sameDayEditable(dt.slot?.date)) return res.status(400).json({error:'Downtime can only be edited on the current day.'});
    const {category,startTime,endTime,minutes,remark}=req.body;
    if (category!==undefined)  dt.category =category;
    if (startTime!==undefined) dt.startTime=startTime;
    if (endTime!==undefined)   dt.endTime  =endTime;
    if (minutes!==undefined)   dt.minutes  =num(minutes);
    if (remark!==undefined)    dt.remark   =remark;
    dt.editedAt=new Date(); await dt.save();
    await auditLog('EDIT_DOWNTIME',`${dt.slot?.date} ${dt.category}`, req.user?.role || 'operator', req.user?.username);
    res.json(dt);
  } catch(e){next(e);}
});

router.delete('/downtime/:id', async (req,res,next)=>{
  try {
    const dt=await DowntimeEvent.findByPk(req.params.id,{include:[{model:ProductionSlot,as:'slot'}]});
    if (!dt) return res.status(404).json({error:'Downtime not found'});
    if (!sameDayEditable(dt.slot?.date)) return res.status(400).json({error:'Downtime can only be deleted on the current day.'});
    await dt.destroy();
    await auditLog('DELETE_DOWNTIME',`${dt.slot?.date} ${dt.category}`, req.user?.role || 'operator', req.user?.username);
    res.json({ok:true});
  } catch(e){next(e);}
});

router.get('/dashboard', async (req,res,next)=>{
  try {
    const {date,shiftCode}=req.query;
    if (!date) return res.status(400).json({error:'date required'});
    const where={date}; if (shiftCode) where.shiftCode=shiftCode;
    const [rawSlots,plans,dtCats]=await Promise.all([
      fetchSlots(where),
      Plan.findAll({where:{date},order:[['lineId','ASC'],['sequence','ASC']]}),
      DowntimeCategory.findAll(),
    ]);

    // ── Single source of truth: same engines as the reports ──
    const { calcOEE, calcPlanVsActual } = require('../config/calcEngine');
    const plannedByName = {};
    for (const c of dtCats) plannedByName[c.name] = !!c.isPlanned;
    const slots = rawSlots.map(sl => {
      const j = sl.toJSON();
      for (const d of (j.downtimes||[])) d.isPlanned = plannedByName[d.category] || false;
      return j;
    });
    const plainPlans = plans.map(p=>p.toJSON());

    const lineIds = [...new Set([...slots.map(x=>x.lineId), ...plainPlans.map(x=>x.lineId)])];
    const kpiByLine = {};
    for (const lid of lineIds) {
      const ls = slots.filter(x=>x.lineId===lid);
      const lp = plainPlans.filter(x=>x.lineId===lid);
      const oee = calcOEE(ls);
      const pva = calcPlanVsActual(lp, ls);
      kpiByLine[lid] = {
        oee: oee.oee, availability: oee.availability, performance: oee.performanceCapped, quality: oee.quality,
        dtMin: oee.unplannedDtMin + oee.plannedDtMin, unplannedDtMin: oee.unplannedDtMin,
        okQty: oee.okQty, defects: oee.totalQty - oee.okQty,
        plan: pva.planTotal, actualTotal: pva.actualTotal,
        matched: pva.reconciliation.matchedToPlan,
        totalOk: pva.reconciliation.totalOkAllProduction,
        outOfSeq: pva.reconciliation.unsequencedQty, unplannedQty: pva.reconciliation.unplannedQty,
        completion: pva.completion, gap: pva.gap,
      };
    }
    const oeeAll = calcOEE(slots);
    const pvaAll = calcPlanVsActual(plainPlans, slots);
    res.json({
      slots, plans: plainPlans,
      kpis: {
        overall: {
          oee: oeeAll.oee, dtMin: oeeAll.unplannedDtMin + oeeAll.plannedDtMin,
          defects: oeeAll.totalQty - oeeAll.okQty,
          plan: pvaAll.planTotal, actualTotal: pvaAll.actualTotal,
          matched: pvaAll.reconciliation.matchedToPlan,
          totalOk: pvaAll.reconciliation.totalOkAllProduction,
          outOfSeq: pvaAll.reconciliation.unsequencedQty, unplannedQty: pvaAll.reconciliation.unplannedQty,
          completion: pvaAll.completion, gap: pvaAll.gap,
        },
        byLine: kpiByLine,
      },
    });
  } catch(e){next(e);}
});

module.exports = router;
