'use strict';
// Pre-initialise sql.js WASM before anything else uses it.
// Call await require('./sqlInit')() at the very start of server.js.
const initSqlJs = require('sql.js');
let _ready = null;
module.exports = () => {
  if (!_ready) _ready = initSqlJs().then(SQL => {
    // Inject into the shim module so it's ready synchronously
    const shim = require('./sqljsDialect');
    shim._injectSQL(SQL);
  });
  return _ready;
};
