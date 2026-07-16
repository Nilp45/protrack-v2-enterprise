'use strict';
/**
 * ProTrack Enterprise — Admin Routes  /api/admin/*
 */
require('dotenv').config();
const { Op } = require('sequelize');
const router = require('express').Router();
const {
  sequelize, AuditEvent, ProductionSlot, SlotItem, DowntimeEvent, Plan,
  PlantSettings, Fractal, ProductionLine, Product, ProductRevision,
  DowntimeCategory, ShiftInterval,
} = require('../models');
const { auditLog, requireAdmin } = require('../middleware');

function uid(p='x'){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
function today(){ return new Date().toISOString().slice(0,10); }

// ─── Audit Log ───────────────────────────────────────
router.get('/audit', requireAdmin, async (req,res,next)=>{
  try {
    const limit=Math.min(parseInt(req.query.limit||'200',10),1000);
    const offset=parseInt(req.query.offset||'0',10);
    const rows=await AuditEvent.findAll({order:[['id','DESC']],limit,offset});
    const total=await AuditEvent.count();
    res.json({total,rows});
  } catch(e){next(e);}
});

// ─── DB Health ───────────────────────────────────────
router.get('/health', requireAdmin, async (req,res,next)=>{
  try {
    const [fractals,lines,products,plans,slots,auditCount]=await Promise.all([
      Fractal.count(),ProductionLine.count(),Product.count(),
      Plan.count(),ProductionSlot.count(),AuditEvent.count(),
    ]);
    res.json({
      adapter:process.env.DB_ADAPTER||'sqlite',
      dbPath:process.env.SQLITE_PATH||'./protrack_enterprise.db',
      fractals,lines,products,plans,productionSlots:slots,auditEvents:auditCount,
      checkedAt:new Date().toISOString(),
    });
  } catch(e){next(e);}
});

// ─── Clear Production Data ───────────────────────────
router.post('/clear-production', requireAdmin, async (req,res,next)=>{
  try {
    const {confirm,clearPlans=false,clearAudit=false}=req.body;
    if (confirm!==true) return res.status(400).json({error:'confirm: true is required.'});
    const counts={};
    counts.downtimeEvents = await DowntimeEvent.destroy({where:{}});
    counts.slotItems      = await SlotItem.destroy({where:{}});
    counts.slots          = await ProductionSlot.destroy({where:{}});
    if (clearPlans)  counts.plans = await Plan.destroy({where:{}});
    if (clearAudit)  counts.audit = await AuditEvent.destroy({where:{}});
    await auditLog('CLEAR_PRODUCTION',JSON.stringify(counts), req.user?.role || 'admin', req.user?.username);
    res.json({ok:true,cleared:counts});
  } catch(e){next(e);}
});

// ─── Import from JSON (migrate from prototype) ────────
router.post('/import-json', requireAdmin, async (req,res,next)=>{
  try {
    const {master,current}=req.body;
    const report={created:{fractals:0,lines:0,products:0,downtimeCategories:0,shiftIntervals:0,plans:0,slots:0}};

    // Settings
    if (master?.settings){
      const s=await PlantSettings.findOne();
      if (s) await s.update({plantName:master.settings.plantName||s.plantName,adminPassword:master.settings.adminPassword||s.adminPassword});
      else await PlantSettings.create({plantName:master.settings.plantName||'',adminPassword:master.settings.adminPassword||'admin123'});
    }

    // Fractals
    for (const f of (master?.fractals||[])){
      const [,c]=await Fractal.findOrCreate({where:{id:f.id},defaults:{id:f.id,name:f.name,isActive:f.active!==false}});
      if (c) report.created.fractals++;
    }

    // Lines
    for (const l of (master?.lines||[])){
      const [,c]=await ProductionLine.findOrCreate({where:{id:l.id},defaults:{id:l.id,fractalId:l.fractalId,name:l.name,isActive:l.active!==false}});
      if (c) report.created.lines++;
    }

    // Products + Revisions
    for (const p of (master?.products||[])){
      const [prod,c]=await Product.findOrCreate({
        where:{id:p.id},
        defaults:{id:p.id,partNumber:p.partNumber,name:p.name,isActive:p.active!==false,ct:p.ct,pitchTime:p.pitchTime||p.ct,maxManpower:p.maxManpower},
      });
      if (c){
        report.created.products++;
        for (const rev of (p.revisions||[])){
          await ProductRevision.findOrCreate({
            where:{productId:prod.id,rev:rev.rev},
            defaults:{productId:prod.id,rev:rev.rev,effectiveFrom:rev.effectiveFrom,ct:rev.ct,pitchTime:rev.pitchTime||rev.ct,maxManpower:rev.maxManpower,reason:rev.reason,changedAt:rev.changedAt?new Date(rev.changedAt):null},
          });
        }
      }
    }

    // Downtime Categories
    for (const d of (master?.downtimeCategories||[])){
      const [,c]=await DowntimeCategory.findOrCreate({where:{id:d.id},defaults:{id:d.id,name:d.name,department:d.department,isActive:d.active!==false}});
      if (c) report.created.downtimeCategories++;
    }

    // Shift Intervals
    for (const [shift,ivs] of Object.entries(master?.slots||{})){
      for (const iv of (ivs||[])){
        const [,c]=await ShiftInterval.findOrCreate({
          where:{id:iv.id},
          defaults:{id:iv.id,shiftCode:shift,startTime:iv.start,endTime:iv.end,intervalType:iv.type,remark:iv.remark||''},
        });
        if (c) report.created.shiftIntervals++;
      }
    }

    // Plans
    for (const p of (current?.plans||[])){
      const [,c]=await Plan.findOrCreate({where:{id:p.id},defaults:{id:p.id,date:p.date,lineId:p.lineId,productId:p.productId,sequence:p.sequence,plannedQty:p.plannedQty}});
      if (c) report.created.plans++;
    }

    // Production → Slots + Items + Downtimes
    for (const e of (current?.production||[])){
      const [slot,c]=await ProductionSlot.findOrCreate({
        where:{id:e.id},
        defaults:{id:e.id,date:e.date,lineId:e.lineId,shiftCode:e.shift,timeSlot:e.hour,
          availableTime:e.availableTime||60,plannedSetupTime:e.plannedSetupTime||0,
          deployedMp:e.manpower||0,remark:e.remark||'',savedAt:e.savedAt?new Date(e.savedAt):new Date()},
      });
      if (c){
        report.created.slots++;
        for (const item of (e.entries||[])){
          await SlotItem.create({slotId:slot.id,productId:item.productId,pnSnap:item.pnSnap||'',nameSnap:item.nameSnap||'',
            sequence:item.sequence||1,planQty:item.planQty||0,hourlyPlanQty:item.hourlyPlanQty||0,
            actualOk:item.qty||0,actualNotOk:item.notOkQty||0,ctSnap:item.ctSnap||1,
            pitchSnap:item.pitchSnap||item.ctSnap||1,revisionSnap:item.revisionSnap||'R0',isUnplanned:!!item.isUnplanned});
        }
        for (const dt of (e.downtimes||[])){
          await DowntimeEvent.create({id:dt.id||uid('dt'),slotId:slot.id,category:dt.category,
            startTime:dt.start||'',endTime:dt.end||'',minutes:dt.minutes||0,remark:dt.remark||''});
        }
      }
    }

    await auditLog('IMPORT_JSON',JSON.stringify(report.created), req.user?.role || 'admin', req.user?.username);
    res.json({ok:true,report});
  } catch(e){next(e);}
});

// ─── Verify admin (legacy) ────────────────────────────
// The shared admin password is gone. Admin status is now determined by
// the signed-in user's role. This endpoint is kept only so old clients
// fail loudly instead of silently.
router.post('/verify-password', requireAdmin, async (req, res) => {
  res.json({ ok: true, user: req.user.username, role: req.user.role });
});

module.exports = router;
