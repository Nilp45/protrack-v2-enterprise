'use strict';
/**
 * ProTrack Enterprise — Master Data Routes  /api/master/*
 */
const router = require('express').Router();
const { Op }  = require('sequelize');
const { PlantSettings, Fractal, ProductionLine, Product, ProductRevision, DowntimeCategory, ShiftInterval, ProductionSlot, Plan } = require('../models');
const { auditLog, requireAdmin } = require('../middleware');
const { revisionAt } = require('../config/calcEngine');

function uid(p='x'){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
function today(){ return new Date().toISOString().slice(0,10); }

// ── Plant Settings ──────────────────────────────────────

router.get('/settings', async (req,res,next)=>{
  try {
    let s=await PlantSettings.findOne();
    if (!s) s=await PlantSettings.create({plantName:'Manufacturing Plant',adminPassword:'admin123'});
    res.json({plantName:s.plantName,sarTolerancePct:s.sarTolerancePct??10,standardShiftMinutes:s.standardShiftMinutes??0});
  } catch(e){next(e);}
});

router.put('/settings', requireAdmin, async (req,res,next)=>{
  try {
    let s=await PlantSettings.findOne();
    if (!s) s=await PlantSettings.create({});
    const {plantName,adminPassword,sarTolerancePct,standardShiftMinutes}=req.body;
    if (plantName!==undefined)     s.plantName    =plantName;
    if (adminPassword!==undefined) s.adminPassword=adminPassword;
    if (sarTolerancePct!==undefined) {
      const t=parseFloat(sarTolerancePct);
      if (!Number.isFinite(t)||t<0||t>100) return res.status(400).json({error:'SAR tolerance must be 0–100 (%)'});
      s.sarTolerancePct=t;
    }
    if (standardShiftMinutes!==undefined) {
      const m=parseFloat(standardShiftMinutes);
      if (!Number.isFinite(m)||m<0||m>1440) return res.status(400).json({error:'Standard shift minutes must be 0–1440 (0 = derive from shift blueprint)'});
      s.standardShiftMinutes=m;
    }
    await s.save();
    await auditLog('UPDATE_SETTINGS',`plantName=${s.plantName}`, req.user?.role || 'admin', req.user?.username);
    res.json({ok:true,plantName:s.plantName});
  } catch(e){next(e);}
});

// ── Fractals ────────────────────────────────────────────

router.get('/fractals', async (req,res,next)=>{
  try { res.json(await Fractal.findAll({order:[['name','ASC']]})); } catch(e){next(e);}
});
router.post('/fractals', requireAdmin, async (req,res,next)=>{
  try {
    const {name,isActive=true}=req.body;
    if (!name) return res.status(400).json({error:'name required'});
    const row=await Fractal.create({id:uid('f'),name,isActive});
    await auditLog('CREATE_FRACTAL',name, req.user?.role || 'admin', req.user?.username);
    res.status(201).json(row);
  } catch(e){next(e);}
});
router.put('/fractals/:id', requireAdmin, async (req,res,next)=>{
  try {
    const row=await Fractal.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Fractal not found'});
    const {name,isActive}=req.body;
    if (name!==undefined)     row.name    =name;
    if (isActive!==undefined) row.isActive=isActive;
    await row.save(); res.json(row);
  } catch(e){next(e);}
});
router.delete('/fractals/:id', requireAdmin, async (req,res,next)=>{
  try {
    const row=await Fractal.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Fractal not found'});
    await row.destroy(); res.json({ok:true});
  } catch(e){next(e);}
});

// ── Production Lines ────────────────────────────────────

router.get('/lines', async (req,res,next)=>{
  try {
    const rows=await ProductionLine.findAll({order:[['name','ASC']],include:[{model:Fractal,as:'fractal',attributes:['id','name']}]});
    res.json(rows);
  } catch(e){next(e);}
});
router.post('/lines', requireAdmin, async (req,res,next)=>{
  try {
    const {id,fractalId,name,isActive=true}=req.body;
    if (!name) return res.status(400).json({error:'name required'});
    const row=await ProductionLine.create({id:id||uid('l'),fractalId,name,isActive});
    await auditLog('CREATE_LINE',name, req.user?.role || 'admin', req.user?.username);
    res.status(201).json(row);
  } catch(e){next(e);}
});
router.put('/lines/:id', requireAdmin, async (req,res,next)=>{
  try {
    const row=await ProductionLine.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Line not found'});
    const {fractalId,name,isActive}=req.body;
    if (fractalId!==undefined) row.fractalId=fractalId;
    if (name!==undefined)      row.name     =name;
    if (isActive!==undefined)  row.isActive =isActive;
    await row.save(); res.json(row);
  } catch(e){next(e);}
});
router.delete('/lines/:id', requireAdmin, async (req,res,next)=>{
  try {
    const row=await ProductionLine.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Line not found'});
    // Never destroy a line that carries history — the production records
    // would be orphaned and every past report for it would lose its name.
    // Deactivating hides it from entry screens and keeps the history intact.
    const [slots, plans] = await Promise.all([
      ProductionSlot.count({ where: { lineId: row.id } }),
      Plan.count({ where: { lineId: row.id } }),
    ]);
    if (slots > 0 || plans > 0) {
      return res.status(409).json({
        code: 'LINE_IN_USE',
        error: `"${row.name}" has ${slots} saved production hour(s) and ${plans} plan row(s). ` +
               `Set it to Inactive instead — that hides it from entry screens while keeping all history.`,
      });
    }
    await row.destroy(); res.json({ok:true});
  } catch(e){next(e);}
});

// ── Products ────────────────────────────────────────────

router.get('/products', async (req,res,next)=>{
  try {
    const rows=await Product.findAll({order:[['partNumber','ASC']],include:[{model:ProductRevision,as:'revisions',order:[['effectiveFrom','ASC']]}]});
    const date=req.query.date||today();
    const out=rows.map(p=>{ const pl=p.toJSON(); const rev=revisionAt(pl,date); return {...pl,effectiveCt:rev.ct,effectivePitch:rev.pitchTime,effectiveMaxMp:rev.maxManpower,activeRevision:rev.rev}; });
    res.json(out);
  } catch(e){next(e);}
});

router.get('/products/:id', async (req,res,next)=>{
  try {
    const row=await Product.findByPk(req.params.id,{include:[{model:ProductRevision,as:'revisions',order:[['effectiveFrom','ASC']]}]});
    if (!row) return res.status(404).json({error:'Product not found'});
    const pl=row.toJSON(); const rev=revisionAt(pl,req.query.date||today());
    res.json({...pl,effectiveCt:rev.ct,effectivePitch:rev.pitchTime,activeRevision:rev.rev});
  } catch(e){next(e);}
});

router.post('/products', requireAdmin, async (req,res,next)=>{
  try {
    const {partNumber,name,ct=1,pitchTime=1,maxManpower=1,isActive=true}=req.body;
    if (!partNumber) return res.status(400).json({error:'partNumber required'});
    const prod=await Product.create({id:uid('p'),partNumber,name:name||partNumber,ct,pitchTime,maxManpower,isActive});
    await ProductRevision.create({productId:prod.id,rev:'R0',effectiveFrom:today(),ct,pitchTime,maxManpower,reason:'Initial',changedAt:new Date()});
    await auditLog('CREATE_PRODUCT',partNumber, req.user?.role || 'admin', req.user?.username);
    const out=await Product.findByPk(prod.id,{include:[{model:ProductRevision,as:'revisions'}]});
    res.status(201).json(out);
  } catch(e){next(e);}
});

router.put('/products/:id', requireAdmin, async (req,res,next)=>{
  try {
    const prod=await Product.findByPk(req.params.id,{include:[{model:ProductRevision,as:'revisions'}]});
    if (!prod) return res.status(404).json({error:'Product not found'});
    const {name,ct,pitchTime,maxManpower,isActive,effectiveFrom,reason}=req.body;
    if (name!==undefined)     prod.name    =name;
    if (isActive!==undefined) prod.isActive=isActive;
    const plain=prod.toJSON();
    const currRev=revisionAt(plain,today());
    const changed=(ct!==undefined&&Number(ct)!==Number(currRev.ct))||(pitchTime!==undefined&&Number(pitchTime)!==Number(currRev.pitchTime))||(maxManpower!==undefined&&Number(maxManpower)!==Number(currRev.maxManpower));
    if (changed){
      const newCt   =ct!==undefined          ?Number(ct)         :currRev.ct;
      const newPitch=pitchTime!==undefined   ?Number(pitchTime)  :currRev.pitchTime;
      const newMp   =maxManpower!==undefined ?Number(maxManpower):currRev.maxManpower;
      const revCount=plain.revisions?plain.revisions.length:0;
      await ProductRevision.create({productId:prod.id,rev:`R${revCount}`,effectiveFrom:effectiveFrom||today(),ct:newCt,pitchTime:newPitch,maxManpower:newMp,reason:reason||'Admin update',changedAt:new Date()});
      prod.ct=newCt; prod.pitchTime=newPitch; prod.maxManpower=newMp;
      await auditLog('REVISE_PRODUCT',`${prod.partNumber} R${revCount}`, req.user?.role || 'admin', req.user?.username);
    }
    await prod.save();
    const out=await Product.findByPk(prod.id,{include:[{model:ProductRevision,as:'revisions'}]});
    res.json(out);
  } catch(e){next(e);}
});

router.post('/products/bulk-import', requireAdmin, async (req,res,next)=>{
  try {
    const {rows}=req.body;
    if (!Array.isArray(rows)) return res.status(400).json({error:'rows array required'});
    let created=0,revised=0,skipped=0;
    for (const r of rows){
      if (!r.partNumber) continue;
      let prod=await Product.findOne({where:{partNumber:{[Op.like]:r.partNumber}},include:[{model:ProductRevision,as:'revisions'}]});
      if (!prod){
        prod=await Product.create({id:uid('p'),partNumber:r.partNumber,name:r.name||r.partNumber,ct:Number(r.ct||1),pitchTime:Number(r.pitchTime||r.ct||1),maxManpower:Number(r.maxManpower||1),isActive:r.isActive!==false});
        await ProductRevision.create({productId:prod.id,rev:'R0',effectiveFrom:r.effectiveFrom||today(),ct:Number(r.ct||1),pitchTime:Number(r.pitchTime||r.ct||1),maxManpower:Number(r.maxManpower||1),reason:r.reason||'CSV import',changedAt:new Date()});
        created++;
      } else {
        const plain=prod.toJSON(); const curr=revisionAt(plain,today());
        if (Number(r.ct)!==curr.ct||Number(r.pitchTime)!==curr.pitchTime||Number(r.maxManpower)!==curr.maxManpower){
          await ProductRevision.create({productId:prod.id,rev:`R${plain.revisions.length}`,effectiveFrom:r.effectiveFrom||today(),ct:Number(r.ct),pitchTime:Number(r.pitchTime||r.ct),maxManpower:Number(r.maxManpower),reason:r.reason||'CSV import',changedAt:new Date()});
          await prod.update({ct:Number(r.ct),pitchTime:Number(r.pitchTime||r.ct),maxManpower:Number(r.maxManpower),name:r.name||prod.name});
          revised++;
        } else {
          // No CT/pitch/MP change → no revision, but still honour a
          // name correction from the CSV instead of silently skipping it.
          if (r.name && r.name !== prod.name) { await prod.update({ name: r.name }); revised++; }
          else skipped++;
        }
      }
    }
    await auditLog('CSV_PRODUCTS',`created=${created} revised=${revised} skipped=${skipped}`, req.user?.role || 'admin', req.user?.username);
    res.json({ok:true,created,revised,skipped,total:rows.length});
  } catch(e){next(e);}
});

// ── Downtime Categories ─────────────────────────────────

router.get('/downtime-categories', async (req,res,next)=>{
  try { res.json(await DowntimeCategory.findAll({order:[['name','ASC']]})); } catch(e){next(e);}
});
router.post('/downtime-categories', requireAdmin, async (req,res,next)=>{
  try {
    const {name,department,isActive=true}=req.body;
    if (!name) return res.status(400).json({error:'name required'});
    res.status(201).json(await DowntimeCategory.create({id:uid('dt'),name,department,isActive,isPlanned:!!req.body.isPlanned}));
  } catch(e){next(e);}
});
router.put('/downtime-categories/:id', requireAdmin, async (req,res,next)=>{
  try {
    const row=await DowntimeCategory.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Category not found'});
    const {name,department,isActive,isPlanned}=req.body;
    if (name!==undefined)       row.name      =name;
    if (department!==undefined) row.department=department;
    if (isActive!==undefined)   row.isActive  =isActive;
    if (isPlanned!==undefined)  row.isPlanned =!!isPlanned;
    await row.save(); res.json(row);
  } catch(e){next(e);}
});
router.delete('/downtime-categories/:id', requireAdmin, async (req,res,next)=>{
  try {
    const row=await DowntimeCategory.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Category not found'});
    await row.destroy(); res.json({ok:true});
  } catch(e){next(e);}
});

// ── Shift Intervals ─────────────────────────────────────

router.get('/shift-intervals', async (req,res,next)=>{
  try {
    const rows=await ShiftInterval.findAll({order:[['shiftCode','ASC'],['startTime','ASC']]});
    const grouped={A:[],B:[],C:[]};
    for (const r of rows){ if (!grouped[r.shiftCode]) grouped[r.shiftCode]=[]; grouped[r.shiftCode].push(r); }
    res.json(grouped);
  } catch(e){next(e);}
});
router.post('/shift-intervals', requireAdmin, async (req,res,next)=>{
  try {
    const {shiftCode,startTime,endTime,intervalType,remark}=req.body;
    if (!shiftCode||!startTime||!endTime||!intervalType) return res.status(400).json({error:'shiftCode, startTime, endTime, intervalType required'});
    res.status(201).json(await ShiftInterval.create({id:uid('s'),shiftCode,startTime,endTime,intervalType,remark}));
  } catch(e){next(e);}
});
router.put('/shift-intervals/:id', requireAdmin, async (req,res,next)=>{
  try {
    const row=await ShiftInterval.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Interval not found'});
    const {shiftCode,startTime,endTime,intervalType,remark}=req.body;
    if (shiftCode!==undefined)    row.shiftCode   =shiftCode;
    if (startTime!==undefined)    row.startTime   =startTime;
    if (endTime!==undefined)      row.endTime     =endTime;
    if (intervalType!==undefined) row.intervalType=intervalType;
    if (remark!==undefined)       row.remark      =remark;
    await row.save(); res.json(row);
  } catch(e){next(e);}
});
router.delete('/shift-intervals/:id', requireAdmin, async (req,res,next)=>{
  try {
    const row=await ShiftInterval.findByPk(req.params.id);
    if (!row) return res.status(404).json({error:'Interval not found'});
    await row.destroy(); res.json({ok:true});
  } catch(e){next(e);}
});
router.post('/shift-intervals/bulk-save', requireAdmin, async (req,res,next)=>{
  try {
    const {shiftCode,intervals}=req.body;
    if (!shiftCode||!Array.isArray(intervals)) return res.status(400).json({error:'shiftCode and intervals[] required'});
    await ShiftInterval.destroy({where:{shiftCode}});
    const created=await ShiftInterval.bulkCreate(intervals.map(iv=>({id:iv.id||uid('s'),shiftCode,startTime:iv.startTime,endTime:iv.endTime,intervalType:iv.intervalType,remark:iv.remark||''})));
    await auditLog('SAVE_SLOTS',`Shift ${shiftCode}: ${created.length}`, req.user?.role || 'admin', req.user?.username);
    res.json({ok:true,count:created.length});
  } catch(e){next(e);}
});

// ── Full Master Export ──────────────────────────────────

router.get('/export', requireAdmin, async (req,res,next)=>{
  try {
    const [settings,fractals,lines,products,downtimeCategories,intervals]=await Promise.all([
      PlantSettings.findOne(),
      Fractal.findAll({order:[['name','ASC']]}),
      ProductionLine.findAll({order:[['name','ASC']]}),
      Product.findAll({include:[{model:ProductRevision,as:'revisions'}],order:[['partNumber','ASC']]}),
      DowntimeCategory.findAll({order:[['name','ASC']]}),
      ShiftInterval.findAll({order:[['shiftCode','ASC'],['startTime','ASC']]}),
    ]);
    const slots={A:[],B:[],C:[]};
    for (const iv of intervals){ if (!slots[iv.shiftCode]) slots[iv.shiftCode]=[]; slots[iv.shiftCode].push(iv.toJSON()); }
    res.json({_exported:new Date().toISOString(),settings:settings?.toJSON()||{},fractals:fractals.map(r=>r.toJSON()),lines:lines.map(r=>r.toJSON()),products:products.map(r=>r.toJSON()),downtimeCategories:downtimeCategories.map(r=>r.toJSON()),slots});
  } catch(e){next(e);}
});

module.exports = router;
