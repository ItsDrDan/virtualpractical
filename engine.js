/* Exp 5i Virtual Practical: shared engine (chemistry model, codes, records, grading).
   Original code by ItsDrDan / Claude, 2026. Used by index.html, instructor.html and tools/check.js. */
(function (root) {
  'use strict';
  const MM = 133.998; // g/mol Na2C2O4, the value students are given (lab manual / MyOpenMath Part I)

  // ---------------------------------------------------------------- seeded random
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  function fnv(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }

  // ---------------------------------------------------------------- student codes
  // A code holds the true KMnO4 molarity (0.01960-0.02049 M) and the unknown's true % (12.00-36.99 %).
  // Base 32 without I, L, O, U. Format 5I-XXXXX-XX (5 data chars = 25 bits, 2 check chars).
  const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const MUL = 0x1E3779B, MASK = (1 << 25) - 1; // MUL is odd, so multiplying mod 2^25 can be undone
  const MOD = 33554432; // 2^25; products stay below 2^50, exact in doubles
  function mulmod(a, b) { return (a * b) % MOD; }
  function invmod(a) { let x = 1; for (let i = 0; i < 6; i++) x = mulmod(x, (2 + MOD - mulmod(a, x)) % MOD); return x; }
  const MULINV = invmod(MUL);
  function enc(n, len) { let s = ''; for (let i = 0; i < len; i++) { s = B32[n & 31] + s; n = Math.floor(n / 32); } return s; }
  function dec(s) { let n = 0; for (const ch of s) { const i = B32.indexOf(ch); if (i < 0) return NaN; n = n * 32 + i; } return n; }
  // Optional time limit: "-T120" after the code (minutes, 30-300). It is part of the check characters, so it cannot be removed.
  const chkOf = (body, mins) => enc(fnv('5i:' + body + (mins ? ':t' + mins : '')) % 1024, 2);
  function makeCode(M, pct, salt, mins) {
    const k = Math.round((M - 0.01960) / 0.00001), j = Math.round((pct - 12) * 100);
    if (!(k >= 0 && k < 90 && j >= 0 && j < 2500)) throw new Error('Values out of range: M 0.01960-0.02049, % 12.00-36.99');
    if (salt == null) salt = Math.floor(Math.random() * 128);
    const N = ((k * 2500 + j) * 128 + (salt & 127)); // < 2^25
    const P = (mulmod(N, MUL) ^ 0x15A5A5A) & MASK;
    mins = mins ? Math.round(+mins) : 0; if (mins && !(mins >= 30 && mins <= 300)) throw new Error('Time limit must be 30-300 minutes (or blank for none)');
    const body = enc(P, 5);
    return '5I-' + body + '-' + chkOf(body, mins) + (mins ? '-T' + mins : '');
  }
  function readCode(code) {
    let c = String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (c === 'PRACTICE') return { practice: true, M: 0.02, pct: 20 };
    if (!/^5I[0-9A-Z]{7}(T\d{2,3})?$/.test(c)) return null;
    const tm = c.slice(9), mins = tm ? +tm.slice(1) : 0;
    c = '5I' + c.slice(2, 9).replace(/O/g, '0').replace(/[IL]/g, '1');
    const body = c.slice(2, 7), chk = c.slice(7);
    if (chkOf(body, mins) !== chk) return null;
    const P = dec(body); if (!(P >= 0)) return null;
    const N = mulmod((P ^ 0x15A5A5A) & MASK, MULINV);
    const n = Math.floor(N / 128), k = Math.floor(n / 2500), j = n % 2500;
    if (k >= 90) return null;
    return { M: +(0.01960 + k * 0.00001).toFixed(5), pct: +(12 + j / 100).toFixed(2), mins, code: '5I-' + body + '-' + chk + (mins ? '-T' + mins : '') };
  }
  function normCode(code) { const r = readCode(code); return r && r.code; }

  // ---------------------------------------------------------------- chemistry model
  // Electron bookkeeping: each oxalate gives 2 e-. MnO4- -> Mn2+ takes 5 e-, MnO4- -> MnO2 takes 3 e-,
  // MnO2 -> Mn2+ takes 2 e-. The endpoint is when the oxalate electrons are used up and MnO4- stays.
  const DROP = 0.05, HALF = 0.025, STREAM = 0.55; // mL, mL, mL/s
  function newFlask(nOx, opts = {}) {
    return { nOx0: nOx, E0: 2 * nOx, E: 2 * nOx, P: 0, MnO2: 0, Mn2: 0, water: 0, acid: 0, T: 22, onPlate: false,
      added: 0, maxMnO2: 0, maxT: 22, minTitrT: 999, decomposed: 0, titrStarted: false, overshootPeak: 0, ...opts };
  }
  function volL(f) { return Math.max(0.005, (f.water + f.acid + f.added) / 1000); }
  // Hot plate dial 1-10: each setting holds the flask near its own temperature (setting 5 is about 70 °C; 10 boils it).
  const plateSet = d => 22 + 9.6 * d;
  function step(f, dt, heat) {
    const dial = heat === true ? 10 : (+heat || 0);
    // temperature
    if (f.onPlate && dial > 0) f.T = Math.min(99.5, f.T + (plateSet(dial) - f.T) * 0.03 * dt); // water boils at about 100 °C
    else f.T -= (f.T - 22) * 0.0021 * dt;
    if (f.T > f.maxT) f.maxT = f.T;
    if (f.titrStarted && f.E > 0 && f.T < f.minTitrT) f.minTitrT = f.T;
    const A = Math.exp((f.T - 60) / 11), acid = f.acid >= 4;
    const c = f.P / volL(f);
    // oxalate breaks down if overheated
    if (f.T > 85 && f.E > 0) { const d = f.E * 0.0035 * dt * (f.T - 85) / 10; f.E -= d; f.decomposed += d / 2; }
    if (f.E > 0 && f.P > 0) {
      const cat = Math.min(f.Mn2 / 1e-5, 4), ox = f.E / f.E0;
      const k = A * (0.03 + 0.5 * cat) * Math.min(1, 0.15 + 6 * ox) * (acid ? 1 : 0.3);
      let r = Math.min(f.P * (1 - Math.exp(-k * dt)), f.E / 5); f.P -= r; f.Mn2 += r; f.E -= 5 * r;
      const k2 = 0.03 * Math.max(0, c / 3e-4 - 1) * (f.T < 50 ? 2.2 : 1) * (acid ? 1 : 12) + (acid ? 0 : 0.04) + (f.T < 45 ? 0.004 : 0);
      r = Math.min(f.P * (1 - Math.exp(-k2 * dt)), Math.max(0, f.E) / 3); f.P -= r; f.MnO2 += r; f.E -= 3 * r;
    }
    if (f.MnO2 > 0 && f.E > 0) {
      const kd = (f.T > 55 ? 0.06 : 0.01) * A * (acid ? 1 : 0.1) * Math.min(1, (f.E / f.E0) * 12) / (1 + f.MnO2 / 5e-6);
      const d = Math.min(f.MnO2 * (1 - Math.exp(-kd * dt)), f.E / 2); f.MnO2 -= d; f.Mn2 += d; f.E -= 2 * d;
    }
    if (f.E <= 1e-12 && f.P > 0) { f.E = Math.max(0, f.E); f.P -= f.P * 0.0012 * dt; }
    if (f.MnO2 > f.maxMnO2) f.maxMnO2 = f.MnO2;
    const ex = f.E <= 1e-12 ? f.P / volL(f) : 0; if (ex > f.overshootPeak) f.overshootPeak = ex;
  }
  function addTitrant(f, mL, M) { // mL actually delivered at concentration M
    f.P += mL / 1000 * M; f.added += mL; f.titrStarted = true;
    const tv = f.water + f.acid + f.added; f.T = (f.T * (tv - mL) + 22 * mL) / tv; // cool titrant mixes in
  }
  // What the flask looks like: {pink 0-1, purple 0-1, brown 0-1, label}
  function look(f) {
    const c = f.P / volL(f), b = f.MnO2 / volL(f);
    const pink = Math.min(1, c / 4.5e-5), purple = Math.min(1, Math.max(0, (c - 6e-5) / 2.5e-4)), brown = Math.min(1, Math.max(0, (b - 3e-5) / 4e-4));
    let label = 'colorless';
    if (brown > 0.12) label = brown > 0.5 ? 'murky brown' : 'cloudy tan-brown';
    else if (purple > 0.5) label = 'deep purple'; else if (purple > 0.05) label = 'dark pink-purple';
    else if (pink > 0.55) label = 'pink'; else if (pink > 0.14) label = 'light pink'; else if (pink > 0.05) label = 'very faint pink';
    return { pink, purple, brown, label, c, b };
  }
  function idealVolume(nOx, M) { return nOx * 2 / 5 / M * 1000; }

  // ---------------------------------------------------------------- statistics (same rules as the lab manual)
  const GCRIT = { 3: 1.153, 4: 1.463, 5: 1.672, 6: 1.822, 7: 1.938, 8: 2.032, 9: 2.110, 10: 2.176 };
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); };
  function grubbs(vals) {
    const n = vals.length, m = mean(vals), s = sd(vals);
    let sus = vals[0]; for (const v of vals) if (Math.abs(v - m) > Math.abs(sus - m)) sus = v;
    const gexp = s > 0 ? Math.abs(sus - m) / s : 0, gcrit = GCRIT[n] || null;
    const reject = gcrit != null && +gexp.toFixed(3) > gcrit;
    let kept = vals.slice(); if (reject) { kept.splice(kept.indexOf(sus), 1); }
    const fm = mean(kept), fs = kept.length > 1 ? sd(kept) : 0;
    return { n, avg: m, sd: s, suspect: sus, gexp, gcrit, reject, finalAvg: fm, finalSd: fs, rsd: fm ? fs / fm * 100 : 0, kept };
  }
  function round1sf(x) { if (!x) return 0; const p = Math.floor(Math.log10(Math.abs(x))); return +(Math.round(x / 10 ** p) * 10 ** p).toFixed(Math.max(0, -p)); }
  function reportPair(avg, s) { const r = round1sf(s); const dp = r ? Math.max(0, -Math.floor(Math.log10(r))) : 4; return { avg: avg.toFixed(dp), sd: r.toFixed(dp) }; }
  const molarityFor = (mass, vol) => mass / MM * 2 / 5 / (vol / 1000);
  const percentFor = (mass, vol, M) => vol / 1000 * M * 5 / 2 * MM / mass * 100;

  // ---------------------------------------------------------------- records
  const SALT = 'drdan-exp5i-v1';
  function b64e(s) { return typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(s))) : Buffer.from(s, 'utf8').toString('base64'); }
  function b64d(s) { return typeof atob === 'function' ? decodeURIComponent(escape(atob(s))) : Buffer.from(s, 'base64').toString('utf8'); }
  // Records and saved progress are scrambled (keyed XOR, then base64) so a base64 decoder shows nothing readable.
  // Records made before this change (plain base64 JSON) still open.
  function scr(str) { const r = rng(fnv(SALT + ':x')); let o = ''; for (let i = 0; i < str.length; i++) o += String.fromCharCode(str.charCodeAt(i) ^ (Math.floor(r() * 256) & 0xff)); return o; }
  function hide(j) { const x = scr(unescape(encodeURIComponent(j))); return '~' + (typeof btoa === 'function' ? btoa(x) : Buffer.from(x, 'latin1').toString('base64')); }
  function show(t) { return t[0] === '~' ? decodeURIComponent(escape(scr(typeof atob === 'function' ? atob(t.slice(1)) : Buffer.from(t.slice(1), 'base64').toString('latin1')))) : b64d(t); }
  function packRecord(rec) { const j = JSON.stringify(rec); const h = fnv(SALT + j).toString(36); return 'EXP5I-RECORD:' + hide(j) + ':' + h; }
  function packStore(o) { return hide(JSON.stringify(o)); }
  function unpackStore(t) { if (!t) return null; t = String(t); return JSON.parse(t[0] === '{' ? t : show(t)); }
  function unpackRecord(txt) {
    const m = String(txt || '').replace(/\s+/g, '').match(/EXP5I-RECORD:(~?[A-Za-z0-9+/=]+):([0-9a-z]+)/);
    if (!m) return { error: 'No lab record found. It starts with EXP5I-RECORD:' };
    let j; try { j = show(m[1]); } catch (e) { return { error: 'The record is damaged (could not decode).' }; }
    let rec; try { rec = JSON.parse(j); } catch (e) { return { error: 'The record is damaged (bad data).' }; }
    return { rec, intact: fnv(SALT + j).toString(36) === m[2] };
  }

  // ---------------------------------------------------------------- grading (mirrors the FA26 practical rubric)
  // Parts I and II: 45 points each. Trial data 12 (per trial: mass 1/4, volume 1/4, result 1/2 of 12/n),
  // average 1.5, s / suspect / Gcrit / Gexp / decision / final avg / final s 1 each, accuracy 12, precision 12,
  // trial count 0.25, carboy or vial 0.25.
  const BANDS = { p1: { full: 2.03, zero: 2.88, floor: 25 }, p2: { full: 0.30, zero: 1.0, floor: 0 }, prec: { full: 0.8, zero: 3 } };
  const TOL = { result: 0.001, avg: 0.02, sd: 0.03, suspect: 0.001, gexp: 0.01, finalAvg: 0.02, finalSd: 0.02 };
  const close = (a, b, rel) => a != null && b != null && isFinite(a) && isFinite(b) && (b === 0 ? Math.abs(a) < 1e-9 : Math.abs(a - b) / Math.abs(b) <= rel);
  function band(err, b) { if (err == null || !isFinite(err)) return 0; let s = err <= b.full ? 1 : err >= b.zero ? 0 : (b.zero - err) / (b.zero - b.full); return (b.floor || 0) / 100 + (1 - (b.floor || 0) / 100) * s; }
  function gradePart(part, rec, truth) {
    const P = rec['part' + part] || { trials: [], results: null };
    const R = P.results || {}, out = { part, items: [], score: 0, max: 45, notes: [] };
    const add = (label, pts, earned, detail) => { out.items.push({ label, pts, earned: +earned.toFixed(3), detail }); out.score += earned; };
    const used = (R.used || []).map(i => P.trials[i]).filter(Boolean);
    const n = used.length;
    add('Number of trials used', 0.25, n >= 4 ? 0.25 : 0, n + ' trial' + (n === 1 ? '' : 's') + (n < 4 ? ' (4 or more needed)' : ''));
    add(part === 1 ? 'KMnO4 batch noted' : 'Unknown vial noted', 0.25, 0.25, 'recorded by the program');
    if (!n) { out.notes.push('No results were submitted for this part.'); out.max = 45; return out; }
    const per = 12 / n;
    const Mpart2 = part === 2 ? (() => { const m = +R.molarityUsed; if (!(m > 0) || Math.abs(m - truth.M) / truth.M > 0.01) { out.notes.push('Part II molarity ' + (m || 'blank') + ' is more than 1% off the true value, so the true value ' + truth.M + ' M is used to check the % results.'); return truth.M; } return m; })() : null;
    const results = [];
    used.forEach((t, ii) => {
      const idx = R.used[ii], rr = (R.trials || {})[idx] || {};
      const vol = t.final - t.initial;
      const massOK = t.mass != null && Math.abs(t.mass - t.balance) < 0.00005;
      const readVol = t.trueFinal - t.trueInitial; // what the readings should have given
      const volOK = rr.vol != null && Math.abs(rr.vol - vol) < 0.0051 && Math.abs(vol - readVol) <= 0.06;
      const val = part === 1 ? molarityFor(t.mass, vol) : percentFor(t.mass, vol, Mpart2);
      const resOK = close(+rr.result, val, TOL.result);
      results.push(val);
      add('Trial ' + (idx + 1) + ' mass', per * 0.25, massOK ? per * 0.25 : 0, 'notebook ' + t.mass + ' g; balance read ' + t.balance.toFixed(4) + ' g');
      add('Trial ' + (idx + 1) + ' net volume', per * 0.25, volOK ? per * 0.25 : 0, 'entered ' + (rr.vol ?? 'blank') + ' mL; notebook readings give ' + vol.toFixed(2) + ' mL; true readings give ' + readVol.toFixed(2) + ' mL');
      add('Trial ' + (idx + 1) + (part === 1 ? ' molarity' : ' % Na2C2O4'), per * 0.5, resOK ? per * 0.5 : 0, 'entered ' + (rr.result ?? 'blank') + '; from data ' + (part === 1 ? val.toFixed(6) + ' M' : val.toFixed(3) + ' %'));
    });
    const g = grubbs(results);
    const chk = (label, pts, v, want, tol, fmt) => add(label, pts, close(+v, want, tol) ? pts : 0, 'entered ' + (v ?? 'blank') + '; from data ' + fmt(want));
    const f6 = x => (+x).toPrecision(6);
    chk('Average', 1.5, R.avg, g.avg, TOL.avg, f6);
    chk('Standard deviation', 1, R.sd, g.sd, TOL.sd, f6);
    chk('Suspected outlier', 1, R.suspect, g.suspect, TOL.suspect, f6);
    add('G critical', 1, close(+R.gcrit, g.gcrit, 0.001) ? 1 : 0, 'entered ' + (R.gcrit ?? 'blank') + '; for ' + n + ' values ' + g.gcrit);
    chk('G experimental', 1, R.gexp, g.gexp, TOL.gexp, x => x.toFixed(3));
    add('Rejected or accepted', 1, (R.decision === 'reject') === g.reject && R.decision ? 1 : 0, 'chose ' + (R.decision || 'blank') + '; correct: ' + (g.reject ? 'reject' : 'accept'));
    chk('Final average', 1, R.finalAvg, g.finalAvg, TOL.finalAvg, f6);
    add('Final standard deviation', 1, (close(+R.finalSd, g.finalSd, TOL.finalSd) || close(+R.finalSd, round1sf(g.finalSd), 0.001)) ? 1 : 0, 'entered ' + (R.finalSd ?? 'blank') + '; from data ' + f6(g.finalSd));
    let accErr, accScore;
    if (part === 1) { accErr = Math.abs(g.finalAvg - truth.M) / truth.M * 100; accScore = band(accErr, BANDS.p1); }
    else { accErr = Math.abs(g.finalAvg - truth.pct); accScore = band(accErr, BANDS.p2); }
    add('Accuracy', 12, 12 * accScore, part === 1 ? 'final ' + g.finalAvg.toFixed(6) + ' M vs true ' + truth.M + ' M: ' + accErr.toFixed(2) + ' % error' : 'final ' + g.finalAvg.toFixed(3) + ' % vs true ' + truth.pct + ' %: off by ' + accErr.toFixed(2));
    // fewer than 2 kept trials: no spread to measure, so no precision credit (2026-12-18; the student page already needs 4 trials)
    if (g.kept.length < 2) add('Precision', 12, 0, 'only ' + g.kept.length + ' trial used: precision needs at least 2');
    else add('Precision', 12, 12 * band(g.rsd, BANDS.prec), '%RSD ' + g.rsd.toFixed(2) + ' % (full credit at 0.8 % or less, zero at 3 %)');
    out.stats = g; out.accErr = accErr; out.score = +out.score.toFixed(2);
    return out;
  }
  function grade(rec, truth) { const p1 = gradePart(1, rec, truth), p2 = gradePart(2, rec, truth); const raw = p1.score + p2.score; return { p1, p2, raw: +raw.toFixed(2), scaled60: +(raw / 90 * 60).toFixed(1) }; }

  // Extra-time codes: DD<minutes>-<n><4 check chars>, e.g. DD30-1K7QM. Tied to one student code; n (1-9) lets Dr. Dan give
  // more than one. Each works once on the student's device. Made on the instructor page.
  const xchk = (code, mins, n) => enc(fnv('5i-extra|' + normCode(code) + '|' + mins + '|' + n) % 1048576, 4);
  function makeExtraCode(code, mins, n) { mins = Math.round(+mins); n = Math.round(+n || 1);
    if (!readCode(code) || readCode(code).practice) throw new Error('Not a student code');
    if (!(mins >= 5 && mins <= 120)) throw new Error('Extra time must be 5-120 minutes'); if (!(n >= 1 && n <= 9)) throw new Error('Number must be 1-9');
    return 'DD' + mins + '-' + n + xchk(code, mins, n); }
  function readExtraCode(code, text) { const m = String(text || '').toUpperCase().replace(/[^0-9A-Z]/g, '').match(/^DD(\d{1,3})([1-9])([0-9A-Z]{4})$/);
    if (!m || !readCode(code)) return null; const mins = +m[1], n = +m[2], ck = m[3].replace(/O/g, '0').replace(/[IL]/g, '1');
    if (!(mins >= 5 && mins <= 120) || ck !== xchk(code, mins, n)) return null; return { mins, n, code: 'DD' + mins + '-' + n + ck }; }
  const api = { makeExtraCode, readExtraCode, MM, DROP, HALF, STREAM, plateSet, rng, fnv, makeCode, readCode, normCode, newFlask, step, addTitrant, look, idealVolume, volL,
    GCRIT, mean, sd, grubbs, round1sf, reportPair, molarityFor, percentFor, packRecord, unpackRecord, packStore, unpackStore, gradePart, grade, BANDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Exp5i = api;
})(typeof window !== 'undefined' ? window : globalThis);
/* practice calculator: the shared ddCalc (games/brand/calc.v1.js) adds a Calculator button after each Hint button in a question's button row and near the top of the page */
(function(){if(typeof document==='undefined'||typeof window==='undefined'||typeof document.querySelector!=='function'||!document.head||window.ddCalc||document.querySelector('script[src*="calc.v1.js"]'))return;window.ddCalcOpts={hint:'.btnrow > button.hint',top:'#tourSlot,header.hero'};var s=document.createElement('script');s.src='https://itsdrdan.github.io/games/brand/calc.v1.js';document.head.appendChild(s)})();
