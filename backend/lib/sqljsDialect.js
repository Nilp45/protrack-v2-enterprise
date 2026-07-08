'use strict';
/**
 * sql.js shim for Sequelize sqlite3 dialect — final version
 * Handles BEGIN/COMMIT/ROLLBACK transparently (sql.js autocommit mode).
 */
const fs   = require('fs');
const path = require('path');

let _SQL      = null;
let _sharedDb = null;
let _sharedPath = null;

function _injectSQL(SQL) { _SQL = SQL; }

function getOrCreateDb(filename) {
  if (!_SQL) throw new Error('[sqljsDialect] sql.js not initialised. Ensure sqlInit() is called before db.sync().');
  if (_sharedDb && _sharedPath === filename) return _sharedDb;
  let data;
  try {
    if (filename && filename !== ':memory:' && fs.existsSync(filename)) data = fs.readFileSync(filename);
  } catch(_) {}
  _sharedDb   = data ? new _SQL.Database(data) : new _SQL.Database();
  _sharedPath = filename;
  _sharedDb.run('PRAGMA foreign_keys = ON;');
  return _sharedDb;
}

function persistDb(filename, db) {
  if (!filename || filename === ':memory:') return;
  try {
    fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
    fs.writeFileSync(filename, Buffer.from(db.export()));
  } catch(e) { console.error('[sqljsDialect] persist:', e.message); }
}

// Statements that should be silently ignored (sql.js autocommit handles them)
const IGNORE_SQL = /^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)/i;

class Database {
  constructor(filename, mode, callback) {
    if (typeof mode === 'function') { callback = mode; }
    this.filename = filename;
    try {
      this._db = getOrCreateDb(filename);
      if (callback) setImmediate(() => callback(null));
    } catch(e) {
      if (callback) setImmediate(() => callback(e));
      else throw e;
    }
  }

  _lastId()  { try { return this._db.exec('SELECT last_insert_rowid()')[0]?.values[0][0]||0; } catch { return 0; } }
  _changes() { try { return this._db.exec('SELECT changes()')[0]?.values[0][0]||0; } catch { return 0; } }
  _persist() { persistDb(this.filename, this._db); }

  run(sql, params, cb) {
    if (typeof params==='function'){cb=params;params=[];}
    params=params||[];
    // Silently ignore transaction control — sql.js is autocommit
    if (IGNORE_SQL.test(sql)) {
      if (cb) setImmediate(()=>cb.call({lastID:0,changes:0},null));
      return this;
    }
    try {
      this._db.run(sql, params);
      this._persist();
      if (cb) cb.call({lastID:this._lastId(),changes:this._changes()},null);
    } catch(e) {
      if (cb) cb(e);
      else console.error('[sqljsDialect] run err:',e.message,'SQL:',sql.slice(0,120));
    }
    return this;
  }

  get(sql, params, cb) {
    if (typeof params==='function'){cb=params;params=[];}
    params=params||[];
    if (IGNORE_SQL.test(sql)) { if (cb) setImmediate(()=>cb(null,undefined)); return this; }
    try {
      const s=this._db.prepare(sql); s.bind(params);
      const row=s.step()?s.getAsObject():undefined; s.free();
      if (cb) cb(null,row);
    } catch(e) { if (cb) cb(e); }
    return this;
  }

  all(sql, params, cb) {
    if (typeof params==='function'){cb=params;params=[];}
    params=params||[];
    if (IGNORE_SQL.test(sql)) { if (cb) setImmediate(()=>cb(null,[])); return this; }
    try {
      const s=this._db.prepare(sql); s.bind(params);
      const rows=[]; while(s.step()) rows.push(s.getAsObject()); s.free();
      if (cb) cb(null,rows);
    } catch(e) { if (cb) cb(e); }
    return this;
  }

  each(sql, params, rowCb, doneCb) {
    if (typeof params==='function'){doneCb=rowCb;rowCb=params;params=[];}
    params=params||[];
    if (IGNORE_SQL.test(sql)) { if (doneCb) setImmediate(()=>doneCb(null,0)); return this; }
    try {
      const s=this._db.prepare(sql); s.bind(params);
      let n=0; while(s.step()){rowCb(null,s.getAsObject());n++;} s.free();
      if (doneCb) doneCb(null,n);
    } catch(e) { if (doneCb) doneCb(e,0); }
    return this;
  }

  exec(sql, cb) {
    if (IGNORE_SQL.test(sql)) { if (cb) setImmediate(()=>cb(null)); return this; }
    try { this._db.exec(sql); this._persist(); if (cb) cb(null); }
    catch(e) { if (cb) cb(e); }
    return this;
  }

  prepare(sql, params, cb) {
    if (typeof params==='function'){cb=params;}
    try {
      const stmt = this._db.prepare(sql);
      const wrapped = {
        bind:(p)=>{ stmt.bind(p||[]); return wrapped; },
        step:()=>stmt.step(),
        getAsObject:()=>stmt.getAsObject(),
        reset:()=>stmt.reset(),
        free:()=>stmt.free(),
        finalize:(c)=>{ stmt.free(); if(c)c(null); },
      };
      if (cb) cb(null,wrapped);
    } catch(e) { if (cb) cb(e); }
  }

  close(cb) {
    try { this._persist(); if (cb) cb(null); }
    catch(e) { if (cb) cb(e); }
  }

  serialize(fn)   { if (fn) fn(); }
  parallelize(fn) { if (fn) fn(); }
}

Database.verbose  = () => Database;
module.exports    = Database;
module.exports.Database   = Database;
module.exports._injectSQL = _injectSQL;
