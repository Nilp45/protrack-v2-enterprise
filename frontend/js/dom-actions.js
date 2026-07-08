'use strict';
/**
 * ProTrack — DOM action runtime (CSP-safe replacement for inline handlers)
 * ═══════════════════════════════════════════════════════════════════════
 * Templates declare  data-onclick / data-onchange / data-oninput  with the
 * SAME expressions the old inline attributes carried. One delegated
 * listener per event type parses and executes them.
 *
 * SECURITY: this is NOT eval. The parser accepts only a fixed grammar —
 * semicolon-separated calls of the form  Chain.method(arg, …)  where each
 * argument is a quoted string, a number, true/false/null, `this`,
 * `this.value`, `this.checked`, a comparison  this.value==='x' /!==,
 * or `event`. The trailing statement `return false` maps to
 * event.preventDefault(). Anything outside the grammar is rejected and
 * logged — it never executes. Chains resolve from window/this/event only.
 * Combined with CSP script-src 'self' + script-src-attr 'none', injected
 * markup cannot execute script.
 */
(() => {
  // Quote-aware split on a separator character at top level
  function splitTop(s, sep) {
    const out = []; let cur = '', q = null, depth = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { cur += c; if (c === q && s[i-1] !== '\\') q = null; continue; }
      if (c === "'" || c === '"') { q = c; cur += c; continue; }
      if (c === '(') { depth++; cur += c; continue; }
      if (c === ')') { depth--; cur += c; continue; }
      if (c === sep && depth === 0) { out.push(cur); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim() !== '') out.push(cur);
    return out;
  }

  function parseArg(tok, el, event) {
    tok = tok.trim();
    if (tok === '') return undefined;
    let m;
    if ((m = tok.match(/^'((?:[^'\\]|\\.)*)'$/)) || (m = tok.match(/^"((?:[^"\\]|\\.)*)"$/))) {
      return m[1].replace(/\\(['"\\])/g, '$1');
    }
    if (/^-?\d+(\.\d+)?$/.test(tok)) return Number(tok);
    if (tok === 'true')  return true;
    if (tok === 'false') return false;
    if (tok === 'null')  return null;
    if (tok === 'this')  return el;
    if (tok === 'event') return event;
    if (tok === 'this.value')   return el.value;
    if (tok === 'this.checked') return el.checked;
    if ((m = tok.match(/^this\.(value|checked)\s*(===|!==)\s*'((?:[^'\\]|\\.)*)'$/))) {
      const left = m[1] === 'value' ? el.value : el.checked;
      const right = m[3].replace(/\\(['"\\])/g, '$1');
      return m[2] === '===' ? left === right : left !== right;
    }
    throw new Error(`arg not in safe grammar: ${tok}`);
  }

  function runStatement(stmt, el, event) {
    stmt = stmt.trim();
    if (!stmt) return;
    if (stmt === 'return false') { event?.preventDefault?.(); return; }
    // Whitelisted chained form: this.closest('<selector>').remove()
    // (used by modal Cancel buttons). Selector is a plain string — the
    // only method ever invoked on the result is remove().
    let cm;
    if ((cm = stmt.match(/^this\.closest\('((?:[^'\\]|\\.)*)'\)\.remove\(\)$/))) {
      el.closest?.(cm[1].replace(/\\(['"\\])/g, '$1'))?.remove();
      return;
    }
    const m = stmt.match(/^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\((.*)\)$/s);
    if (!m) throw new Error(`statement not in safe grammar: ${stmt}`);
    const chain = m[1].split('.');
    const args = m[2].trim() === '' ? [] : splitTop(m[2], ',').map(t => parseArg(t, el, event));

    let ctx, obj;
    const rootName = chain[0];
    if (rootName === 'this')       obj = el;
    else if (rootName === 'event') obj = event;
    else                           obj = (typeof window !== 'undefined' ? window : globalThis)[rootName];
    for (let i = 1; i < chain.length; i++) {
      if (obj == null) throw new Error(`cannot resolve ${chain.slice(0, i + 1).join('.')}`);
      ctx = obj; obj = obj[chain[i]];
    }
    if (typeof obj !== 'function') throw new Error(`${m[1]} is not a function`);
    return obj.apply(ctx, args);
  }

  function runExpr(expr, el, event) {
    for (const stmt of splitTop(expr, ';')) {
      try { runStatement(stmt, el, event); }
      catch (e) { console.warn('[dom-actions] skipped:', e.message); }
    }
  }

  function delegate(eventType, attr) {
    document.addEventListener(eventType, (event) => {
      let el = event.target;
      while (el && el !== document) {
        if (el.hasAttribute?.(attr)) {
          runExpr(el.getAttribute(attr), el, event);
          return;   // one handling element per event, like inline handlers
        }
        el = el.parentElement;
      }
    }, eventType === 'change' || eventType === 'input' ? true : false);
  }

  if (typeof document !== 'undefined') {
    delegate('click',  'data-onclick');
    delegate('change', 'data-onchange');
    delegate('input',  'data-oninput');
  }

  // Exposed for unit testing under Node
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { runExpr, runStatement, parseArg, splitTop };
  } else if (typeof window !== 'undefined') {
    window.DomActions = { runExpr };
  }
})();
