/* Page of LISAGB: settings, runs in web workers, plots. The physics and the fit are in lisagb.js. */
(function () {
  "use strict";
  const L = window.LISAGB, DEG = 180 / Math.PI, TAU = 2 * Math.PI, $ = (id) => document.getElementById(id), NS = "http://www.w3.org/2000/svg", INK = "#1d1d1f";
  // colours of the binaries, in order of frequency: on white, and brighter for the dark sky
  const COL = ["#1F4E9E", "#D1495B", "#00798C", "#C77C02", "#6A3D9A", "#2E8B57", "#8F5A00", "#2176C7", "#E4572E", "#0F8B8D", "#C2185B", "#5A31D6", "#6B84B8", "#8E2F42", "#4C9FAA", "#A8690A", "#9470B8", "#5FA67C", "#5F3D05", "#5D9BD3", "#A83A18", "#3F6F70", "#D85F92", "#8B72E8"];
  const COLD = ["#5B8DEF", "#FF6B7F", "#25C2D1", "#FFB23E", "#B07BEA", "#4CC98A", "#D9A35B", "#4AA8FF", "#FF8156", "#2FD3C0", "#FF5FA2", "#9A7BFF", "#9FB6E8", "#E08296", "#7FD3DD", "#F2C67A", "#CFA9F0", "#93DDB3", "#C9A774", "#9ACBF5", "#F0A184", "#8CC9C9", "#F59BC2", "#BFAEFA"];
  const WRONG = "#8b909b", fmt = (v, d) => (isFinite(v) ? v.toFixed(d).replace(/^-(?=[0.]*$)/, "").replace("-", "−") : "–"), wrap = (x) => ((x + Math.PI) % TAU + TAU) % TAU - Math.PI;
  const DEF = { src: "paper", pn: 12, ps: 34, n: 12, width: 4, start: 3, lo: 12, hi: 60, mass: 0.35, years: 1, thr: 7, sig: Math.log10(2e-16), mode: "group", pat: 100, seed: 1 };
  const ui = Object.assign({}, DEF), st = { hist: [], step: 0, sel: "T0", pair: [0, 1], chan: "two", round: 0, rounds: [], dcerr: 5, dc: null, dcit: 0, running: null, follow: true, nnoise: 300, nf: 20, time: 0.12 };
  const CA = "#1F4E9E", CE = "#C75B12";              // channels A and E
  let S = null, F = null, sky = null, paper = null, bases = null;

  // ================================================================ workers
  const POOL = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
  const pool = { w: [], q: [], id: 0, jobs: {},
    spawn() { const w = new Worker("worker.js"); w.busy = 0; w.onmessage = ({ data: m }) => { const j = this.jobs[m.id]; if (!j) return; if (m.step && j.onStep) j.onStep(m.step); if (m.progress && j.onProgress) j.onProgress(m.progress); if (m.done) { delete this.jobs[m.id]; w.busy = 0; this.next(); j.resolve(m.done); } }; w.onerror = (e) => { console.error(e.message); }; return w; },
    init() { while (this.w.length < POOL) this.w.push(this.spawn()); },
    run(msg, cb = {}) { this.init(); return new Promise((resolve) => { const id = ++this.id; this.jobs[id] = Object.assign({ resolve }, cb); this.q.push(Object.assign({ id }, msg)); this.next(); }); },
    next() { for (const w of this.w) { if (!this.q.length) return; if (!w.busy) { const m = this.q.shift(); w.busy = m.id; w.postMessage(m); } } },
    stop() { this.q = []; this.jobs = {}; this.w = this.w.map((w) => { if (!w.busy) return w; w.terminate(); return this.spawn(); }); } };

  // ================================================================ small drawing helpers
  function el(name, attrs, parent, text) { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; if (parent) parent.appendChild(e); return e; }
  function svg(box, w, h, label) { box.textContent = ""; return el("svg", { viewBox: `0 0 ${w} ${h}`, class: "plot", role: "img", "aria-label": label }, box); }
  function ticks(lo, hi, n) { const span = hi - lo, raw = span / n, m = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].map((f) => f * m).find((x) => span / x <= n + 0.5) || 10 * m, o = []; for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + 1e-9 * span; v += s) o.push(+v.toPrecision(10)); return o; }
  function axes(g, b, xr, yr, xl, yl, o = {}) {
    const X = (v) => b.l + (v - xr[0]) / (xr[1] - xr[0]) * b.w, Y = (v) => b.t + b.h - (v - yr[0]) / (yr[1] - yr[0]) * b.h, fs = o.fs || 12;
    el("rect", { x: b.l, y: b.t, width: b.w, height: b.h, fill: "none", stroke: INK, "stroke-width": 0.8 }, g);
    for (const v of o.xt || ticks(xr[0], xr[1], o.nx || 6)) { el("line", { x1: X(v), x2: X(v), y1: b.t + b.h, y2: b.t + b.h - 4, stroke: INK, "stroke-width": 0.8 }, g); if (!o.noX) el("text", { x: X(v), y: b.t + b.h + fs + 4, "text-anchor": "middle", "font-size": fs, fill: INK }, g, String(+v.toPrecision(6)).replace("-", "−")); }
    for (const v of o.yt || ticks(yr[0], yr[1], o.ny || 4)) { el("line", { x1: b.l, x2: b.l + 4, y1: Y(v), y2: Y(v), stroke: INK, "stroke-width": 0.8 }, g); el("text", { x: b.l - 6, y: Y(v) + fs / 3, "text-anchor": "end", "font-size": fs, fill: INK }, g, o.yf ? o.yf(v) : String(+v.toPrecision(6)).replace("-", "−")); }
    if (xl) el("text", { x: b.l + b.w / 2, y: b.t + b.h + 2.9 * fs, "text-anchor": "middle", "font-size": fs + 1, fill: INK }, g, xl);
    if (yl) el("text", { transform: `translate(${b.l - (o.yo || 38)},${b.t + b.h / 2}) rotate(-90)`, "text-anchor": "middle", "font-size": fs + 1, fill: INK }, g, yl);
    return { X, Y };
  }
  const poly = (xs, ys, X, Y) => { let s = ""; for (let i = 0; i < xs.length; i++) s += (i ? "L" : "M") + X(xs[i]).toFixed(1) + "," + Y(ys[i]).toFixed(1); return s; };
  const tip = $("tip"); function showTip(e, html) { tip.innerHTML = html; tip.classList.add("on"); const w = tip.offsetWidth, h = tip.offsetHeight; tip.style.left = Math.min(innerWidth - w - 8, Math.max(8, e.clientX + 14)) + "px"; tip.style.top = (e.clientY - h - 12 < 8 ? e.clientY + 18 : e.clientY - h - 12) + "px"; } const hideTip = () => tip.classList.remove("on");
  const icon = { band: (c, o = 0.4) => `<svg width="18" height="11" aria-hidden="true"><rect x="0" y="1" width="18" height="9" rx="2" fill="${c}" opacity="${o}"/></svg>`, line: (c, d, w = 1.6) => `<svg width="18" height="10" aria-hidden="true"><line x1="0" y1="5" x2="18" y2="5" stroke="${c}" stroke-width="${w}"${d ? ` stroke-dasharray="${d}"` : ""}/></svg>`, ring: (c) => `<svg width="13" height="13" aria-hidden="true"><circle cx="6.5" cy="6.5" r="5" fill="none" stroke="${c}" stroke-width="1.4"/></svg>`, dot: (c) => `<svg width="13" height="13" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4" fill="${c}"/></svg>`, cross: (c) => `<svg width="12" height="12" aria-hidden="true"><path d="M2 2L10 10M10 2L2 10" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/></svg>` };
  const legend = (id, a) => { $(id).innerHTML = a.map(([i, t]) => `<span>${i}${t}</span>`).join(""); };

  // ================================================================ the simulation and its fit
  const cfgOf = () => (ui.src === "paper" ? { years: 1, centre: 3.002e-3, width: 4e-6, sigFdot: 10 ** ui.sig } : { years: ui.years, centre: ui.start * 1e-3 + ui.width * 0.5e-6, width: ui.width * 1e-6, sigFdot: 10 ** ui.sig });
  const optOf = (n) => ({ threshold: ui.thr, nmax: 2 * n + 4, patience: ui.pat, oneByOne: ui.mode === "one" });
  const base = () => S.band[0], uHz = (f) => (f - base()) * 1e6, baseName = () => `${(S.band[0] * 1e3).toFixed(1).replace(/\.0$/, "")} mHz`;
  function paperField(n, seed) {
    let o = 0, i = 0; for (; i < paper.index.length; i++) { const f = paper.index[i]; if (f.n === n && f.seed === seed) break; o += f.n; }
    return { truth: Array.from({ length: n }, (_, k) => paper.T.slice(8 * (o + k), 8 * (o + k) + 8)), d: Float64Array.from(paper.D.subarray(1024 * i, 1024 * (i + 1))) };
  }
  function pushStep(e) { st.hist.push(e); if (st.follow) st.step = st.hist.length - 1; drawAll(); }
  function info(i) {                                    // quantities of one step of the search, computed once
    const h = st.hist[i]; if (h.info) return h.info; const P = h.P, r = L.residual(S, F.d, P), chi2 = L.dot(r, r), m = P.length ? L.recovered(S, P, F.truth) : { match: [], overlap: [], count: 0 };
    return (h.info = { r, chi2, dof: S.NDATA - 8 * P.length, match: m.match, overlap: m.overlap, count: m.count, score: L.score(S, F.d, P), snr: P.map((p) => L.norm(L.signal(S, p))) });
  }
  function covOf(i) {
    const h = st.hist[i]; if (h.cov || !h.P.length) return h.cov || null; const c = L.covariance(L.normalEquations(S, F.d, h.P)), n = 8 * h.P.length, sd = new Float64Array(n); for (let k = 0; k < n; k++) sd[k] = Math.sqrt(Math.max(0, c[k * n + k]));
    return (h.cov = { c, n, sd });
  }
  const cur = () => st.hist[st.step];
  function wrongName(k) { const P = cur().P, m = info(st.step).match; return "×" + (1 + P.filter((p, i) => m[i] < 0 && p[4] < P[k][4]).length); }      // wrong binaries, numbered in order of frequency
  function load(keepSel) {                              // new data or new settings: first pass from the start
    pool.stop(); st.running = null; bases = null; const cfg = cfgOf(); S = L.setup(cfg);
    F = ui.src === "paper" ? paperField(ui.pn, ui.ps) : L.simulate(S, ui.n, L.makeRng(ui.seed), { snrMin: ui.lo, snrMax: Math.max(ui.hi, ui.lo + 1), mass: ui.mass });
    F.snr = F.truth.map((p) => L.norm(L.signal(S, p))); st.hist = []; st.follow = true; st.done = false; st.tries = st.fails = 0; st.firstEnd = 0; st.dc = null; if (!keepSel || +st.sel.slice(1) >= F.truth.length) { st.sel = "T0"; st.pair = [0, 1]; }
    $("err-out").hidden = true; $("s-err").textContent = ""; bar("prog-err", null); setHash(); st.t0 = performance.now(); st.running = "first"; const run = (st.run = {});
    pushStep({ P: [], kind: "start" });
    pool.run({ cmd: "first", cfg, d: F.d, opt: optOf(F.truth.length) }, { onStep: (s) => run === st.run && pushStep({ P: s.P, kind: "add", snr: s.snr, it: s.it }) })
      .then(() => { if (run !== st.run) return; st.firstEnd = st.hist.length - 1; st.running = null; st.ms = performance.now() - st.t0; drawAll(); explain(); });
  }
  function moves() {                                    // group moves on all the workers, until `patience` attempts without gain
    if (st.running === "moves") { pool.stop(); st.running = null; drawAll(); return; }
    const cfg = cfgOf(), opt = optOf(F.truth.length), run = st.run; st.running = "moves"; st.follow = true; st.step = st.hist.length - 1; st.fails = 0; st.done = false; st.t0 = performance.now();
    let best = info(st.hist.length - 1).score, P = st.hist[st.hist.length - 1].P, n = 0; st.tries = st.tries || 0;
    const one = () => {
      if (run !== st.run || st.running !== "moves") return; if (!P.length) { st.running = null; st.done = true; drawAll(); return; }
      pool.run({ cmd: "move", cfg, d: F.d, P, seed: (ui.seed * 7919 + 104729 * ui.ps + 31 * ++n) >>> 0, opt }).then((r) => {
        if (run !== st.run || st.running !== "moves") return; st.tries++;
        if (r.score < best - 0.1) { best = r.score; P = r.P; st.fails = 0; pushStep({ P, kind: "move", removed: r.removed, tries: st.tries }); } else st.fails++;
        if (st.fails >= opt.patience) { pool.stop(); st.running = null; st.done = true; st.ms = performance.now() - st.t0; drawAll(); return; }
        bar("prog", st.fails / opt.patience); verdict(); one();
      });
    };
    for (let i = 0; i < POOL; i++) one(); drawAll();
  }

  // ================================================================ drawing: search, spectrum, frequency
  function bar(id, x) { $(id).classList.toggle("on", x !== null); if (x !== null) $(id).firstElementChild.style.width = 100 * Math.min(1, x) + "%"; }
  function verdict() {
    const i = info(st.step), n = cur().P.length, N = F.truth.length, w = n - i.count, last = st.step === st.hist.length - 1, right = i.count === N && !w; let t, s;
    if (cur().kind === "start") { t = `${N} ${N === 1 ? "binary" : "binaries"} to find`; s = "Only the data, before the search"; }
    else { t = `${i.count} of ${N} ${N === 1 ? "binary" : "binaries"} found${w ? `, ${w} false` : ""}`; s = st.running === "first" ? "First search: adding one binary at a time" : st.running === "moves" ? `Second search: ${st.tries} attempts, the last ${st.fails} did not help` : !last ? "An earlier step of the search" : st.done ? `Second search finished: ${st.tries} attempts, ${(st.ms / 1000).toFixed(0)} s` : st.tries ? `Second search stopped after ${st.tries} attempts` : `First search finished in ${(st.ms / 1000).toFixed(1)} s. ${right ? "All the binaries are right." : "The second search can correct the wrong ones."}`; }
    $("verdict").innerHTML = `${t}<small>${s}</small>`; const b = $("go"); b.textContent = st.running === "moves" ? "Stop" : st.done ? "Search again" : "Run the second search"; b.disabled = st.running === "first"; if (st.running !== "moves") bar("prog", null);
  }
  function drawSteps() {
    const r = $("step"), m = st.hist.length - 1; r.max = m; r.value = st.step; r.style.setProperty("--p", (m ? 100 * st.step / m : 0) + "%"); const h = cur(), i = info(st.step);
    const k = h.kind === "start" ? "Only the data" : h.kind === "add" ? `Step ${st.step} of ${m}: binary number ${h.P.length} added, with SNR ${h.snr.toFixed(1)}` : `Step ${st.step} of ${m}: ${h.removed} ${h.removed === 1 ? "binary" : "binaries"} taken out and found again`;
    $("v-step").textContent = `${k}. χ² per degree of freedom: ${(i.chi2 / i.dof).toFixed(2)} (1 when only noise is left)`;
  }
  function specBase() {                                 // spectra that do not change with the step
    if (!bases) bases = { f: Array.from(L.spectrumFreq(S), uHz), two: [0, 1].map((c) => L.spectrum(S, F.d, 8, c)), one: [L.spectrum(S, F.d)] }; return bases;
  }
  const colOf = (j, dark) => (j < 0 ? (dark ? "#aeb6c8" : WRONG) : (dark ? COLD : COL)[j % 24]);
  const keyOf = (i) => { const j = info(st.step).match[i]; return j >= 0 ? "T" + j : "W" + i; };
  function drawSpec() {
    const B = specBase(), two = st.chan === "two", nar = $("p-spec").clientWidth < 560, W = nar ? 470 : 860, h = two ? 128 : 190, rowsN = two ? 2 : 1, H = 8 + rowsN * (h + 10) + 74 + 42, i = info(st.step), P = cur().P, g = svg($("p-spec"), W, H, "Spectrum of the data, of each fitted binary and of what is left"), lo = -0.35 * Math.max(1, S.F0 / 3e-3), hi = S.width * 1e6 - lo;
    const k0 = B.f.findIndex((v) => v >= lo), k1 = B.f.findIndex((v) => v > hi), rng = (y) => Array.from(y).slice(k0, k1 < 0 ? undefined : k1), x = rng(B.f), ch = two ? [0, 1] : [undefined], data = ch.map((c, r) => rng((two ? B.two : B.one)[r])), mx = 1.08 * Math.max(3, ...data.flat()), sig = P.map((p) => L.signal(S, p));
    ch.forEach((c, r) => {
      const a = { l: 48, t: 8 + r * (h + 10), w: W - 58, h }, A = axes(g, a, [lo, hi], [0, mx], null, two ? "" : "Amplitude (noise = 1)", { noX: true, ny: two ? 3 : 4 }), sp = sig.map((s) => rng(L.spectrum(S, s, 8, c))), od = P.map((_, k) => k).sort((u, v) => Math.max(...sp[v]) - Math.max(...sp[u]));
      for (const k of od) {
        const s = sp[k], c0 = colOf(i.match[k]), key = keyOf(k), on = key === st.sel; let u = s.findIndex((v) => v > 0.12), v = s.length - 1; while (v > u && s[v] <= 0.12) v--; if (u < 0) continue; const q = poly(x.slice(u, v + 1), s.slice(u, v + 1), A.X, A.Y);
        const e = el("path", { d: `${q}L${A.X(x[v])},${A.Y(0)}L${A.X(x[u])},${A.Y(0)}Z`, fill: c0, "fill-opacity": on ? 0.62 : 0.34, stroke: c0, "stroke-width": on ? 2.2 : 1.1, style: "cursor:pointer" }, g); e.onclick = () => select(key); e.onmousemove = (ev) => showTip(ev, tipOf(k)); e.onmouseleave = hideTip;
      }
      el("path", { d: poly(x, data[r], A.X, A.Y), fill: "none", stroke: INK, "stroke-width": 1.1, "pointer-events": "none" }, g);
      if (two) { el("text", { x: a.l + a.w - 10, y: a.t + 21, "text-anchor": "end", "font-size": 16, "font-weight": 700, fill: c ? CE : CA, style: "font-family:var(--ui)" }, g, "Channel " + "AE"[c]); if (!r) el("text", { transform: `translate(${a.l - 38},${a.t + h + 5}) rotate(-90)`, "text-anchor": "middle", "font-size": 13, fill: INK }, g, "Amplitude (noise = 1)"); }
    });
    const left = ch.map((c) => rng(L.spectrum(S, i.r, 8, c))), m2 = Math.max(3.2, 1.08 * Math.max(...left.flat())), c = { l: 48, t: 8 + rowsN * (h + 10) + 6, w: W - 58, h: 68 }, R = axes(g, c, [lo, hi], [0, m2], `Frequency − ${baseName()} (µHz)`, "Left over", { ny: 2 });
    left.forEach((z, r) => { const col = two ? [CA, CE][r] : "#5b6472"; if (!two) el("path", { d: `${poly(x, z, R.X, R.Y)}L${R.X(x[x.length - 1])},${R.Y(0)}L${R.X(x[0])},${R.Y(0)}Z`, fill: "#8A93A3", "fill-opacity": 0.3 }, g); el("path", { d: poly(x, z, R.X, R.Y), fill: "none", stroke: col, "stroke-width": 1.1 }, g); }); el("line", { x1: R.X(lo), x2: R.X(hi), y1: R.Y(1), y2: R.Y(1), stroke: INK, "stroke-width": 0.8, "stroke-dasharray": "5 3" }, g);
  }
  function setChan(v) {
    st.chan = v; press("chan", v); legend("lg-spec", [[icon.line(INK), "Data"], [icon.band("#2176C7"), "Binaries found, each in its colour"], [icon.band(WRONG), "False binaries"]].concat(v === "two" ? [[icon.line(CA), "Left over in A"], [icon.line(CE), "Left over in E"]] : [[icon.line("#5b6472"), "Left over: data − binaries"]], [[icon.line(INK, "5 3", 1), "Noise level"]])); if (S) drawSpec();
  }
  function tipOf(k) { const i = info(st.step), p = cur().P[k], j = i.match[k]; return `<b>${j >= 0 ? "Binary " + (j + 1) : "False binary " + wrongName(k)}</b><br>${fmt(uHz(p[4]), 3)} µHz above ${baseName()}, SNR ${i.snr[k].toFixed(0)}`; }
  let cursor = null;
  function drawTracks() {
    const nar = $("p-track").clientWidth < 560, W = nar ? 470 : 860, H = nar ? 380 : 360, b = { l: 48, t: 8, w: W - 80, h: H - 56 }, g = svg($("p-track"), W, H, "Frequency received from each binary during the observation"), P = cur().P, i = info(st.step), Y0 = S.years, n = 160, t = Array.from({ length: n + 1 }, (_, k) => Y0 * k / n), w = S.width * 1e6, m = 0.35 * Math.max(1, S.F0 / 3e-3), A = axes(g, b, [0, 12 * Y0], [-m, w + m], "Time (months)", `Frequency − ${baseName()} (µHz)`, { xt: Y0 === 2 ? [0, 6, 12, 18, 24] : [0, 2, 4, 6, 8, 10, 12] });
    const clip = "clip-tr"; el("rect", { x: b.l, y: b.t, width: b.w, height: b.h }, el("clipPath", { id: clip }, g)); const gg = el("g", { "clip-path": `url(#${clip})` }, g);
    const env = P.map((p) => { const s = L.signal(S, p), N = S.N; return t.map((u) => { const k = Math.min(N - 1, Math.round(u * 256)); return Math.sqrt((s[k] ** 2 + s[k + N] ** 2 + s[k + 2 * N] ** 2 + s[k + 3 * N] ** 2) / 2); }); }), mx = Math.max(1e-9, ...env.flat()), od = P.map((_, k) => k).sort((u, v) => i.snr[v] - i.snr[u]), ends = [];
    for (const k of od) {
      const f = t.map((u) => uHz(L.receivedFrequency(S, P[k], u))), c = colOf(i.match[k]), key = keyOf(k), on = key === st.sel, h = env[k].map((e) => 0.5 + 4.6 * e / mx + (on ? 0.8 : 0)); let up = "", dn = "";
      t.forEach((u, q) => { up += (q ? "L" : "M") + A.X(12 * u).toFixed(1) + "," + (A.Y(f[q]) - h[q]).toFixed(1); dn = "L" + A.X(12 * u).toFixed(1) + "," + (A.Y(f[q]) + h[q]).toFixed(1) + dn; });
      const e = el("path", { d: up + dn + "Z", fill: c, stroke: "#fff", "stroke-width": 0.9, style: "cursor:pointer" }, gg); e.onclick = () => select(key); e.onmousemove = (ev) => showTip(ev, tipOf(k)); e.onmouseleave = hideTip; if (i.match[k] >= 0) ends.push([A.Y(f[n]), i.match[k], on]);
    }
    for (const p of F.truth) el("path", { d: poly(t.map((u) => 12 * u), t.map((u) => uHz(L.receivedFrequency(S, p, u))), A.X, A.Y), fill: "none", stroke: INK, "stroke-width": 0.8, "stroke-dasharray": "2 3", "pointer-events": "none", opacity: 0.75 }, gg);
    ends.sort((u, v) => u[0] - v[0]); const y = ends.map((e) => e[0]); for (let q = 0; q < 200; q++) for (let k = 1; k < y.length; k++) { const d = 13 - (y[k] - y[k - 1]); if (d > 0) { y[k] += d / 2; y[k - 1] -= d / 2; } }
    ends.forEach((e, k) => el("text", { x: b.l + b.w + 6, y: y[k] + 4, "font-size": e[2] ? 15 : 12.5, "font-weight": 700, fill: colOf(e[1]), style: "font-family:var(--ui)" }, g, e[1] + 1)); cursor = { e: el("line", { y1: b.t, y2: b.t + b.h, stroke: "#C75B12", "stroke-width": 1.2 }, g), X: (u) => A.X(12 * u) }; moveCursor(st.time);
  }
  function moveCursor(u) { st.time = u; if (cursor) { const x = cursor.X(u); cursor.e.setAttribute("x1", x); cursor.e.setAttribute("x2", x); } }

  // ================================================================ the sky
  function ellipse(C, n, k, p, m) {                     // m sigma contour of longitude and latitude
    const a = C[(k + 6) * n + k + 6], b = C[(k + 6) * n + k + 7], d = C[(k + 7) * n + k + 7], q = Math.sqrt(((a - d) / 2) ** 2 + b * b), u = (a + d) / 2 + q, v = Math.max(0, (a + d) / 2 - q), t = 0.5 * Math.atan2(2 * b, a - d), o = [];
    for (let i = 0; i < 48; i++) { const s = TAU * i / 48, x = m * Math.sqrt(u) * Math.cos(s), y = m * Math.sqrt(v) * Math.sin(s); o.push([p[6] + x * Math.cos(t) - y * Math.sin(t), p[7] + x * Math.sin(t) + y * Math.cos(t)]); } return o;
  }
  function skyItems() {
    const P = cur().P, i = info(st.step), C = covOf(st.step), it = [], seen = new Set();
    P.forEach((p, k) => { const j = i.match[k], w = j < 0; if (!w) seen.add(j); it.push({ key: keyOf(k), kind: w ? "wrong" : "found", lam: p[6], beta: p[7], color: colOf(j, true), label: w ? "" : String(j + 1), e1: w ? null : ellipse(C.c, C.n, 8 * k, p, 1), e2: w ? null : ellipse(C.c, C.n, 8 * k, p, 2) }); });
    F.truth.forEach((p, j) => it.push({ key: "T" + j, kind: "true", lam: p[6], beta: p[7], color: "#dfe6f7", label: "" })); return it;
  }
  const ham = (l, b) => { const x = wrap(l - Math.PI), z = Math.sqrt(1 + Math.cos(b) * Math.cos(x / 2)); return [2 * Math.cos(b) * Math.sin(x / 2) / z, Math.sin(b) / z]; };
  function drawMap(items) {
    const box = $("map"), W = box.clientWidth || 1100, H = box.clientHeight || 640, big = W > 760, fs = big ? 13 : 11, g = svg(box, W, H, "Map of the whole sky with the true and the fitted positions, and one enlargement for each binary"), n = F.truth.length, nc = big ? (n <= 12 ? Math.max(n, 6) : 10) : n <= 12 ? 4 : 5, nr = Math.ceil(n / nc), c = Math.min((W - 24) / nc, big ? (nr > 1 ? 78 : 96) : 84), zh = nr * c + 34;
    const R = Math.min((W - (big ? 120 : 74)) / 4, (H - 44 - zh) / 2), cy0 = Math.max(big ? 20 : 58, (H - zh - 2 * R) / 2) + R, X = (v) => W / 2 + (big ? 0 : 4) + v * R, Y = (v) => cy0 - v * R, GRID = "#8fa3cf", TXT = "#8d99b8";
    const line = (pts, a) => el("path", Object.assign({ d: pts.map(([l, b], k) => { const q = ham(l, b); return (k ? "L" : "M") + X(q[0]).toFixed(1) + "," + Y(q[1]).toFixed(1); }).join(""), fill: "none" }, a), g), e = 1e-6, seq = (f) => Array.from({ length: 91 }, (_, k) => f(k / 90));
    line(seq((t) => [e, Math.PI * (t - 0.5)]).concat(seq((t) => [TAU - e, Math.PI * (0.5 - t)])), { stroke: "#7f8fb8", "stroke-width": 1.3, fill: "rgba(110,140,220,.07)" });
    for (let b = -60; b <= 60; b += 30) line(seq((t) => [e + (TAU - 2 * e) * t, b / DEG]), { stroke: GRID, "stroke-width": b ? 0.6 : 1.1, opacity: b ? 0.4 : 0.8 });
    for (let l = 30; l < 360; l += 30) if (big || l % 60 === 0) line(seq((t) => [l / DEG, Math.PI * (t - 0.5)]), { stroke: GRID, "stroke-width": 0.6, opacity: 0.4 });
    for (let l = 0; l <= 360; l += 60) { if (!big && l % 360) continue; const q = ham(l === 0 ? e : l === 360 ? TAU - e : l / DEG, 0), end = l % 360 === 0; el("text", { x: X(q[0]) + (l === 0 ? -6 : l === 360 ? 6 : 4), y: Y(0) + (end ? 4 : fs + 3), "text-anchor": l === 0 ? "end" : "start", "font-size": fs, fill: TXT }, g, l + "°"); }
    for (const b of [-60, -30, 30, 60]) { const q = ham(e, b / DEG); el("text", { x: X(q[0]) - 6, y: Y(q[1]) + 4, "text-anchor": "end", "font-size": fs, fill: TXT }, g, (b + "°").replace("-", "−")); }
    const contour = (q, X1, Y1) => q.map(([l, b], k) => (k ? "L" : "M") + X1(l, b).toFixed(2) + "," + Y1(l, b).toFixed(2)).join("") + "Z", lim = (b) => Math.max(-1.57, Math.min(1.57, b)), at = (it) => { const v = ham(it.lam, it.beta); return [X(v[0]), Y(v[1])]; }, used = items.map(at);
    for (const it of items) {
      const [x, y] = at(it), on = it.key === st.sel, pick = (m) => { m.style.cursor = "pointer"; m.onclick = () => select(it.key); }; let m;
      if (it.kind === "true") m = el("circle", { cx: x, cy: y, r: (big ? 6.5 : 5) + (on ? 2 : 0), fill: "transparent", stroke: on ? "#fff" : "#dfe6f7", "stroke-width": on ? 1.9 : 1.1 }, g);
      else if (it.kind === "wrong") m = el("path", { d: `M${x - 5} ${y - 5}L${x + 5} ${y + 5}M${x + 5} ${y - 5}L${x - 5} ${y + 5}`, stroke: on ? "#fff" : "#aeb6c8", "stroke-width": 2, "stroke-linecap": "round" }, g);
      else {
        for (const [q, o] of [[it.e2, 0.4], [it.e1, 0.9]]) el("path", { d: contour(q, (l, b) => X(ham(l, lim(b))[0]), (l, b) => Y(ham(l, lim(b))[1])), fill: it.color, opacity: o, "pointer-events": "none" }, g); m = el("circle", { cx: x, cy: y, r: big ? 2.2 : 1.8, fill: it.color, "pointer-events": "none" }, g);
        const best = [[16, -11], [16, 17], [-16, -11], [-16, 17]].map((q) => q.map((v) => (big ? v : 0.75 * v))).map(([u, v]) => ({ x: x + u, y: y + v, d: Math.min(...used.filter(([a, b]) => Math.hypot(a - x, b - y) > 0.5).map(([a, b]) => Math.hypot(a - x - u, b - y - v + 5)), 60) })).reduce((a, b) => (b.d > a.d + 4 ? b : a)); used.push([best.x, best.y - 5]);
        pick(el("text", { x: best.x, y: best.y, "text-anchor": "middle", "font-size": (big ? 15 : 13) + (on ? 3 : 0), "font-weight": 600, fill: it.color }, g, it.label));
      }
      pick(m);
    }
    // enlargements around the true positions, all with the same width in degrees
    const y0 = H - zh + 26, x0 = (W - c * Math.min(nc, n)) / 2, sz = c - 6, by = {}; for (const it of items) if (it.kind === "found") by[it.key] = it;
    const ext = Object.values(by).map((it) => { const t = F.truth[+it.key.slice(1)]; return Math.max(...it.e2.map(([l, b]) => Math.max(Math.abs(wrap(l - t[6]) * Math.cos(t[7])), Math.abs(b - t[7])))) * DEG; }).sort((a, b) => a - b), h = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15].find((v) => v >= 1.05 * (ext.length ? ext[ext.length - 1] : 5)) || 20;
    el("text", { x: x0 + 3, y: y0 - 9, "font-size": fs, fill: "#aab4cc" }, g, `Each binary, in a box ${2 * h}° wide`);
    F.truth.forEach((t, j) => {
      const u = x0 + (j % nc) * c + 3, v = y0 + Math.floor(j / nc) * c, it = by["T" + j], on = st.sel === "T" + j, k = sz / (2 * h), X1 = (l) => u + sz / 2 + wrap(l - t[6]) * Math.cos(t[7]) * DEG * k, Y1 = (l, b) => v + sz / 2 - (b - t[7]) * DEG * k, id = "zc" + j; el("rect", { x: u, y: v, width: sz, height: sz }, el("clipPath", { id }, g));
      const q = el("g", { "clip-path": `url(#${id})`, style: "cursor:pointer" }, g); q.onclick = () => select("T" + j); el("rect", { x: u, y: v, width: sz, height: sz, rx: 5, fill: "rgba(140,165,230,.08)", stroke: on ? "#fff" : "rgba(143,163,207,.45)", "stroke-width": on ? 2.4 : 1 }, q);
      if (it) for (const [w, o] of [[it.e2, 0.35], [it.e1, 0.75]]) el("path", { d: contour(w, X1, Y1), fill: it.color, opacity: o }, q); const a = u + sz / 2, b = v + sz / 2; el("path", { d: `M${a - 5} ${b}H${a + 5}M${a} ${b - 5}V${b + 5}`, stroke: "#fff", "stroke-width": 1.3 }, q); if (it) el("circle", { cx: X1(it.lam), cy: Y1(0, it.beta), r: 1.8, fill: it.color, stroke: "#0b1020", "stroke-width": 0.5 }, q);
      el("text", { x: u + 5, y: v + 14, "font-size": 12, "font-weight": 600, fill: it ? it.color : TXT }, q, j + 1); if (!it) el("text", { x: a, y: v + sz - 7, "text-anchor": "middle", "font-size": 10.5, fill: TXT }, q, sz > 64 ? "not found" : "–");
    });
  }
  function drawSky() { const it = skyItems(); $("lg-cross").hidden = st.skymode !== "map"; if (st.skymode === "3d" && sky) sky.update(it, st.sel); if (st.skymode === "map") drawMap(it); }
  function setSky(m) { st.skymode = m; press("skymode", m); document.querySelector(".sky").classList.toggle("flat", m === "map"); set("lg-note", m === "map" ? "The whole sky in ecliptic coordinates. Select a binary to highlight it." : "The sky around the orbit of LISA, not to scale. Drag to turn it, select a binary to see its values."); $("sky").hidden = m !== "3d"; $("map").hidden = m !== "map"; $("zoomer").hidden = m !== "3d"; if (sky) { sky.hidden = m !== "3d"; sky.size(); } if (S) drawSky(); }

  // ================================================================ table and details
  const errOf = (k, c) => covOf(st.step).sd[8 * k + c];
  function rows() { const i = info(st.step), a = F.truth.map((_, j) => ({ j, k: i.match.indexOf(j), key: "T" + j })); return a.concat(i.match.map((j, k) => ({ j, k, key: "W" + k })).filter((r) => r.j < 0).sort((p, q) => cur().P[p.k][4] - cur().P[q.k][4])); }
  function drawTable() {
    const P = cur().P, i = info(st.step);
    const cell = (v, e, t, d) => `${v === null ? '<span class="miss">–</span>' : `${fmt(v, d)} <span class="pm">± ${fmt(e, d)}</span>`}<span class="tv">${t === null ? "&nbsp;" : fmt(t, d)}</span>`;
    const body = rows().map(({ j, k, key }) => {
      const p = k >= 0 ? P[k] : null, t = j >= 0 ? F.truth[j] : null; const dl = p && t ? t[6] + wrap(p[6] - t[6]) : p && p[6];
      return `<tr data-k="${key}" tabindex="0" aria-selected="${key === st.sel}"><td><i class="dot" style="background:${colOf(j)}"></i>${j >= 0 ? j + 1 : "False " + wrongName(k)}<span class="tv">&nbsp;</span></td>` + `<td>${cell(p && uHz(p[4]), p && errOf(k, 4) * 1e6, t && uHz(t[4]), 4)}</td><td>${cell(p && dl * DEG, p && errOf(k, 6) * DEG, t && t[6] * DEG, 1)}</td><td>${cell(p && p[7] * DEG, p && errOf(k, 7) * DEG, t && t[7] * DEG, 1)}</td><td>${cell(p && p[5] * 1e16, p && errOf(k, 5) * 1e16, t && t[5] * 1e16, 1)}</td>` + `<td>${p ? i.snr[k].toFixed(1) : '<span class="miss">–</span>'}<span class="tv">${t ? F.snr[j].toFixed(1) : "&nbsp;"}</span></td><td>${p ? `<span class="${j < 0 ? "bad" : ""}">${i.overlap[k].toFixed(3)}</span>` : '<span class="miss">not found</span>'}<span class="tv">&nbsp;</span></td></tr>`;
    }).join("");
    $("t-fit").innerHTML = `<thead><tr><th>Binary</th><th>Frequency − ${baseName()}<br>(µHz)</th><th>Longitude<br>(deg)</th><th>Latitude<br>(deg)</th><th>Drift ḟ<br>(10⁻¹⁶ Hz/s)</th><th>Signal-to-noise<br>ratio</th><th>Match with the<br>true signal (1 = same)</th></tr></thead><tbody>${body}</tbody>`;
    const n = P.length; $("facts").innerHTML = [[`${i.count} of ${F.truth.length}`, "binaries found"], [n - i.count, "false binaries"], [(i.chi2 / i.dof).toFixed(2), "χ² per degree of freedom (1 when only noise is left)"], [8 * n, `<a href="#par">parameters fitted</a> (8 for each binary), from ${S.NDATA} data`]].map(([a, b]) => `<div><b>${a}</b>${b}</div>`).join("");
    $("s-fit").textContent = `Step ${st.step} of ${st.hist.length - 1}`;
  }
  function drawDetail() {
    const box = $("detail"), row = rows().find((r) => r.key === st.sel) || rows()[0]; box.textContent = ""; if (!row) return; const { j, k } = row, p = k >= 0 ? cur().P[k] : null, t = j >= 0 ? F.truth[j] : null, c = colOf(j), C = covOf(st.step), q = p || t, name = j >= 0 ? `Binary ${j + 1}` : `False binary ${wrongName(k)}`;
    // position, at real scale
    const A0 = document.createElement("div"); A0.innerHTML = `<h3>${name}: position</h3><div id="zoom"></div>`; box.appendChild(A0); const W = 230, g = svg(A0.lastChild, W, W - 6, "Position error of the selected binary"), cb = Math.cos(q[7]); let h = 2; const e = p ? [2, 1].map((m) => ellipse(C.c, C.n, 8 * k, p, m).map(([l, b]) => [wrap(l - (t || p)[6]) * cb * DEG, (b - (t || p)[7]) * DEG])) : []; if (e[0]) h = Math.max(...e[0].flat().map(Math.abs), 0.2) * 1.15; h = Math.min(h, 60);
    const b = { l: 40, t: 6, w: W - 48, h: W - 48 }, ax = axes(g, b, [h, -h].reverse(), [-h, h], "Longitude × cos β (deg)", "Latitude (deg)", { nx: 4, ny: 4, fs: 11, yo: 28 }); el("rect", { x: b.l, y: b.t, width: b.w, height: b.h }, el("clipPath", { id: "clip-z" }, g)); const gg = el("g", { "clip-path": "url(#clip-z)" }, g);
    e.forEach((u, m) => el("path", { d: poly(u.map((v) => v[0]), u.map((v) => v[1]), ax.X, ax.Y) + "Z", fill: c, "fill-opacity": m ? 0.42 : 0.2 }, gg)); if (p) el("circle", { cx: ax.X(t ? wrap(p[6] - t[6]) * cb * DEG : 0), cy: ax.Y(t ? (p[7] - t[7]) * DEG : 0), r: 3.4, fill: c }, gg); if (t) el("path", { d: `M${ax.X(0) - 7} ${ax.Y(0)}H${ax.X(0) + 7}M${ax.X(0)} ${ax.Y(0) - 7}V${ax.Y(0) + 7}`, stroke: INK, "stroke-width": 1.4 }, gg);
    const l1 = document.createElement("div"); l1.className = "legend"; l1.innerHTML = `<span>${icon.dot(c)}Fit, 1σ and 2σ</span>${t ? '<span><svg width="13" height="13" aria-hidden="true"><path d="M6.5 1V12M1 6.5H12" stroke="#1d1d1f" stroke-width="1.4"/></svg>True</span>' : ""}`; A0.appendChild(l1);
    // amplitude in the two channels
    const A1 = document.createElement("div"); A1.innerHTML = `<h3>Amplitude in channels A and E</h3><div></div>`; box.appendChild(A1); const WA = A1.clientWidth > 560 ? 760 : 420, g1 = svg(A1.lastChild, WA, 246, "Amplitude of the signal in channels A and E during the observation"), N = S.N, amp = (v, ch) => { const s = L.signal(S, v); return Array.from({ length: N / 4 + 1 }, (_, u) => { const x = Math.min(N - 1, 4 * u); return Math.hypot(s[2 * N * ch + x], s[2 * N * ch + N + x]); }); }, tt = Array.from({ length: N / 4 + 1 }, (_, u) => 12 * 4 * u / 256), cur4 = [p, t].filter(Boolean).flatMap((v) => [amp(v, 0), amp(v, 1)]), mx = 1.08 * Math.max(...cur4.flat()), a1 = axes(g1, { l: 54, t: 6, w: WA - 64, h: 194 }, [0, 12 * S.years], [0, mx], "Time (months)", "Amplitude (noise = 1)", { nx: 6, yo: 40 });
    [0, 1].forEach((ch) => { if (p) el("path", { d: poly(tt, amp(p, ch), a1.X, a1.Y), fill: "none", stroke: ch ? "#C75B12" : "#1F4E9E", "stroke-width": 2 }, g1); if (t) el("path", { d: poly(tt, amp(t, ch), a1.X, a1.Y), fill: "none", stroke: ch ? "#7A3405" : "#0F2A5C", "stroke-width": 1.3, "stroke-dasharray": "4 3" }, g1); }); const l2 = document.createElement("div"); l2.className = "legend"; l2.innerHTML = `<span>${icon.line("#1F4E9E", "", 2.4)}A</span><span>${icon.line("#C75B12", "", 2.4)}E</span>${t ? `<span>${icon.line(INK, "4 3", 1.3)}True</span>` : ""}`; A1.appendChild(l2);
    // orbit, from the covariance of c+ and cx
    const AP = document.createElement("div"); AP.innerHTML = '<h3>Orientation of the orbit</h3><div id="orbit"></div>'; box.appendChild(AP); const A2 = document.createElement("div"); A2.className = "orb"; box.appendChild(A2); let r = "", smp = [], med = null; const pt = t && L.toPhysical(t);
    if (p) {
      const o = 8 * k, m = [0, 1, 2, 3], ph = L.toPhysical(p), dr = L.orbitSamples(p, m.map((u) => m.map((v) => C.c[(o + u) * C.n + o + v])), L.makeRng(5), 3000), near = (v, per, x0) => x0 + ((v - x0 + per / 2) % per + per) % per - per / 2;
      smp = dr.filter((_, u) => u % 60 === 0).map((x) => [x[1], x[2]]); med = [1, 2].map((q) => { const v = dr.map((x) => (q === 2 ? near(x[2], Math.PI / 2, ph[2]) : x[1])).sort((x, y) => x - y); return v[v.length >> 1]; }); const line = (nm, v, tr, un, d) => { v.sort((x, y) => x - y); const q = (f) => fmt(v[Math.floor(f * v.length)], d); return `<tr><td>${nm}</td><td>${q(0.5)}${un}</td><td>${q(0.16)} to ${q(0.84)}${un}</td><td>${tr === null ? "–" : fmt(tr, d) + un}</td></tr>`; }, psi = ph[2] * DEG, phi = ((ph[3] * DEG) % 180 + 180) % 180;
      r = line("Amplitude", dr.map((x) => x[0]), pt && pt[0], "", 2) + line("Inclination", dr.map((x) => x[1] * DEG), pt && pt[1] * DEG, "°", 0) + line("Polarisation (mod 90°)", dr.map((x) => near(x[2] * DEG, 90, psi)), pt && near(pt[2] * DEG, 90, psi), "°", 0) + line("Phase (mod 180°)", dr.map((x) => near(x[3] * DEG, 180, phi)), pt && near(pt[3] * DEG, 180, phi), "°", 0);
    } else r = `<tr><td>Inclination</td><td class="miss">not found</td><td></td><td>${fmt(pt[1] * DEG, 0)}°</td></tr>`;
    A2.innerHTML = `<h3>Orbit of the binary</h3><div class="scroll"><table class="t"><thead><tr><th></th><th>Median</th><th>68% interval</th><th>True</th></tr></thead><tbody>${r}</tbody></table></div>` + (p ? `<p class="note">The plot shows the orbit as it is seen from LISA. It is a circle if it is seen from above (inclination 0° or 180°) and a line if it is seen from the side (90°). The polarisation angle ψ gives the direction of its long axis.</p><p class="note">Drag the plot to see the orbit from other directions. The arrows in the corner show where north, east and LISA are, and the grey disc is the plane of the sky. The inclination ι is the angle between the axis of the orbit and the direction of LISA.</p><p class="note">The dotted orbits are the same one turned by 90°, 180° and 270° around the direction of LISA. They give the same wave, so the data cannot tell them apart. The size of the orbit is not measured, and the stars only show the direction of the motion.</p><p class="note">When the orbit is seen almost from above, a change of one of the values in the table can be hidden by another one, so the intervals are wide.</p>` : '<p class="note">The plot shows the true orbit. Drag it to see it from other directions.</p>');
    const ps = med, tp = pt && [pt[1], ps ? pt[2] + Math.PI / 2 * Math.round((ps[1] - pt[2]) / (Math.PI / 2)) : pt[2]]; drawOrbit(AP, ps, smp, tp, colOf(j, true));
  }

  function selected() { const r = rows().find((q) => q.key === st.sel) || rows()[0]; if (!r) return null; const { j, k } = r, p = k >= 0 ? cur().P[k] : null, t = j >= 0 ? F.truth[j] : null; return { j, k, p, t, lon: p && (t ? t[6] + wrap(p[6] - t[6]) : p[6]), name: j >= 0 ? `Binary ${j + 1}` : `False binary ${wrongName(k)}` }; }
  function drawCard() {                                  // the selected binary, beside the sky
    const s = selected(), c = $("card"); c.hidden = !s; if (!s) return; const { j, k, p, t } = s, pm = (v, e, d, u) => `${fmt(v, d)} ± ${fmt(e, d)}${u}`, row = (n, v) => `<tr><td>${n}</td><td>${v}</td></tr>`;
    c.innerHTML = `<b style="color:${colOf(j, true)}">${s.name}</b><table>` + (p ? row(`Frequency − ${baseName()}`, pm(uHz(p[4]), errOf(k, 4) * 1e6, 4, " µHz")) + row("Longitude", pm(s.lon * DEG, errOf(k, 6) * DEG, 1, "°")) + row("Latitude", pm(p[7] * DEG, errOf(k, 7) * DEG, 1, "°")) + row("SNR", fmt(info(st.step).snr[k], 1)) : row(st.step ? "Not found" : "Not found yet", "") + row("True longitude", fmt(t[6] * DEG, 1) + "°") + row("True latitude", fmt(t[7] * DEG, 1) + "°")) + '</table><a href="#par">All its parameters</a>';
  }
  function drawPar() {                                   // the eight parameters of the selected binary
    const s = selected(); if (!s) return; const { k, p, t } = s, n = cur().P.length, d2 = (e) => Math.max(0, Math.min(5, 1 - Math.floor(Math.log10(e) + 1e-9)));
    const row = (sy, nm, tx, i, f, g, lon) => { const e = p ? errOf(k, i) * g : 1, q = p ? d2(e) : 4 - (i > 4) * 3; return `<tr><td>${sy}</td><td>${nm}<span class="tv">${tx}</span></td><td>${p ? `${fmt(f(lon && p ? s.lon : p[i]), q)} <span class="pm">± ${fmt(e, q)}</span>` : '<span class="miss">not found</span>'}</td><td>${t ? fmt(f(t[i]), q) : "–"}</td></tr>`; }, I = (x, y = "") => `<i>${x}</i>${y}`, deg = (v) => v * DEG, one = (v) => v;
    $("t-par").innerHTML = `<thead><tr><th></th><th>${s.name}</th><th>Fit</th><th>True</th></tr></thead><tbody>` + row(I("f"), `Frequency − ${baseName()} (µHz)`, "Where the signal is in the spectrum (value in the middle of the observation)", 4, uHz, 1e6) + row(I("ḟ"), "Drift of the frequency (10⁻¹⁶ Hz/s)", "The orbit of the binary shrinks, so the frequency slowly increases", 5, (v) => v * 1e16, 1e16) + row(I("λ"), "Ecliptic longitude (deg)", "When the Doppler shift is positive or negative during the year (0° is the position of LISA at the start)", 6, deg, DEG, true) + row(I("β"), "Ecliptic latitude (deg)", "How large the Doppler shift is (largest on the ecliptic)", 7, deg, DEG)
      + row("Re " + I("c", "<sub>+</sub>"), "Polarisation +, real part", "Strength and phase of the wave with polarisation + (noise = 1)", 0, one, 1) + row("Im " + I("c", "<sub>+</sub>"), "Polarisation +, imaginary part", "", 1, one, 1) + row("Re " + I("c", "<sub>×</sub>"), "Polarisation ×, real part", "The same for the polarisation ×", 2, one, 1) + row("Im " + I("c", "<sub>×</sub>"), "Polarisation ×, imaginary part", "", 3, one, 1) + "</tbody>";
    set("x-npar", n ? `In this step the fit has ${n} ${n === 1 ? "binary" : "binaries"}, so 8 × ${n} = ${8 * n} unknowns, all corrected together.` : ""); set("x-prior", SL.sig(ui.sig));
  }

  /* The orbit on the plane of the sky: o = [inclination, psi]. North is up and east (increasing longitude) is left. The long axis is at psi from west
   * towards north, and with an inclination below 90 deg the stars turn anticlockwise. Angle f along the orbit, from the long axis. */
  const onSky = (o, f) => { const x = Math.cos(f), y = Math.sin(f) * Math.cos(o[0]), c = Math.cos(o[1]), s = Math.sin(o[1]); return [x * c - y * s, x * s + y * c]; };
  let stars = null, ticking = false; const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /* The same orbit in space: x west, y north, z towards LISA. `view` is the rotation of the plot: a around north, then b around the horizontal axis. */
  const inSpace = (o, f) => onSky(o, f).concat(Math.sin(f) * Math.sin(o[0])), view = { a: 0, b: 0 };
  const turn = ([x, y, z]) => { const ca = Math.cos(view.a), sa = Math.sin(view.a), cb = Math.cos(view.b), sb = Math.sin(view.b), u = x * ca + z * sa, v = z * ca - x * sa; return [u, y * cb - v * sb, y * sb + v * cb]; };
  function drawOrbit(box, est, smp, tru, col) {
    const W = 300, R = 94, CX = 146, CY = 142, KL = "#f2b98f", LT = "#dfe6f7", ax = "#aab4cc", card = box.querySelector("#orbit"); card.className = "orbcard";
    const g = svg(card, W, W, "Orbit of the binary, with the orbits within the errors and the true one. Drag or use the arrow keys to rotate it."), at = (v, r = R) => { const q = turn(v); return [CX + r * q[0], CY - r * q[1], q[2]]; }, P = (v, r) => { const q = at(v, r); return q[0].toFixed(1) + "," + q[1].toFixed(1); };
    const ring = (o, a = 0, b = TAU, n = 72) => "M" + Array.from({ length: n + 1 }, (_, k) => P(inSpace(o, a + (b - a) * k / n))).join("L"), many = (n, f, r) => "M" + Array.from({ length: n + 1 }, (_, k) => P(f(k / n), r)).join("L"), ui_ = { style: "font-family:var(--ui)" };
    const df = el("defs", {}, g), rg = (id, st_) => { const q = el("radialGradient", { id }, df); for (const [o, c, a] of st_) el("stop", { offset: o, "stop-color": c, "stop-opacity": a }, q); }; rg("wd", [[0, "#ffffff", 1], [0.45, "#eaf2ff", 1], [1, "#9fc0f5", 1]]); rg("wd-glow", [[0, "#cfe0ff", 0.75], [0.4, "#a9c6ff", 0.22], [1, "#a9c6ff", 0]]);
    const L_ = [], add = (at_, f, par = g) => { const e = el("path", Object.assign({ fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" }, at_), par); L_.push([e, f]); return e; }, txt = (t, o, f) => { const e = el("text", Object.assign({ "text-anchor": "middle", "font-size": 12 }, o), g, t); L_.push([e, f, 1]); return e; };
    let tilt = 0; const m = est || tru, mid = [0, 0, 0], LOS = [0, 0, 1], nor = [Math.sin(m[1]) * Math.sin(m[0]), -Math.cos(m[1]) * Math.sin(m[0]), Math.cos(m[0])];
    // plane of the sky (visible when the plot is rotated), its east-west line, direction of LISA
    add({ stroke: "#8fa3cf", "stroke-width": 0.8, fill: "#8fa3cf" }, (e) => { e.setAttribute("d", many(72, (u) => [Math.cos(TAU * u), Math.sin(TAU * u), 0], 1.26 * R)); e.setAttribute("stroke-opacity", 0.45 * tilt); e.setAttribute("fill-opacity", 0.07 * tilt); });
    add({ stroke: "#8fa3cf", "stroke-width": 0.8, opacity: 0.45 }, (e) => e.setAttribute("d", `M${P([-1, 0, 0], 1.26 * R)}L${P([1, 0, 0], 1.26 * R)}`));
    for (const o of smp) add({ stroke: col, "stroke-width": 1.1, opacity: 0.13 }, (e) => e.setAttribute("d", ring(o)));
    if (est) {
      for (const q of [3, 2, 1]) { const o = [est[0], est[1] + q * Math.PI / 2]; add({ stroke: col, "stroke-width": 1.4, "stroke-dasharray": "1.5 4", opacity: 0.85 }, (e) => { e.setAttribute("d", ring(o)); e.setAttribute("opacity", q === 2 ? 0.55 * tilt : 0.85 - 0.3 * tilt); }); }
      add({ fill: col, "fill-opacity": 0.16, stroke: "none" }, (e) => e.setAttribute("d", ring(est)));
    }
    const half = (o, at_, front) => add(at_, (e) => { // near and far half of the orbit in this view; seen from LISA the two look the same
      const A = at(inSpace(o, 0))[2], B = at(inSpace(o, Math.PI / 2))[2], f0 = Math.atan2(B, A) + (front ? -Math.PI / 2 : Math.PI / 2); e.setAttribute("d", ring(o, f0, f0 + Math.PI, 48)); if (!front) e.setAttribute("opacity", 1 - 0.55 * tilt); });
    if (est) half(est, { stroke: col, "stroke-width": 2.4 }, false);
    if (tru) add({ stroke: "#fff", "stroke-width": 1.4, "stroke-dasharray": "5 4", "stroke-linecap": "butt" }, (e) => e.setAttribute("d", ring(tru)));
    add({ stroke: KL, "stroke-width": 1.4 }, (e) => { const [x, y] = at(LOS, 1.12 * R), l = Math.hypot(x - CX, y - CY) || 1, u = (x - CX) / l, v = (y - CY) / l; e.setAttribute("d", `M${CX} ${CY}L${x} ${y}M${x - 7 * u - 4 * v} ${y - 7 * v + 4 * u}L${x} ${y}L${x - 7 * u + 4 * v} ${y - 7 * v - 4 * u}`); e.setAttribute("opacity", tilt); });
    txt("to LISA", { fill: KL, style: "font-family:var(--ui)" }, (e) => { const [x, y] = at(LOS, 1.12 * R), l = Math.hypot(x - CX, y - CY) || 1; e.setAttribute("x", Math.max(24, Math.min(W - 24, x + 27 * (x - CX) / l))); e.setAttribute("y", y + 4 + 13 * (y - CY) / l); e.setAttribute("opacity", tilt); });
    if (est) {
      // psi, in the plane of the sky; inclination, between the axis of the orbit and the direction of LISA
      const dir = (u) => [Math.cos(u), Math.sin(u), 0]; add({ stroke: LT, "stroke-width": 1 }, (e) => e.setAttribute("d", `M${P(mid)}L${P(dir(est[1]))}`)); add({ stroke: LT, "stroke-width": 1.2 }, (e) => e.setAttribute("d", many(24, (u) => dir(u * est[1]), 32))); txt("ψ", { "font-size": 15, "font-style": "italic", fill: LT, class: "tx" }, (e) => { const q = at(dir(est[1] / 2), 45); e.setAttribute("x", q[0]); e.setAttribute("y", q[1] + 5); });
      const si = Math.sin(m[0]) || 1e-9, arc = (u) => { const t = u * m[0], c = Math.sin(m[0] - t) / si, d = Math.sin(t) / si; return [0, 1, 2].map((k) => c * LOS[k] + d * nor[k]); }; add({ stroke: LT, "stroke-width": 1, "stroke-dasharray": "3 3" }, (e) => { e.setAttribute("d", `M${P(mid)}L${P(nor, 0.8 * R)}`); e.setAttribute("opacity", tilt); }); add({ stroke: LT, "stroke-width": 1.2 }, (e) => { e.setAttribute("d", many(24, arc, 0.45 * R)); e.setAttribute("opacity", tilt); }); txt("ι", { "font-size": 15, "font-style": "italic", fill: LT, class: "tx" }, (e) => { const q = at(arc(0.5), 0.6 * R); e.setAttribute("x", q[0]); e.setAttribute("y", q[1] + 5); e.setAttribute("opacity", tilt); });
      half(est, { stroke: col, "stroke-width": 2.4 }, true);
    }
    for (const f of [1.05, 1.05 + Math.PI]) add({ stroke: est ? col : "#fff", "stroke-width": 2.4 }, (e) => { const a = at(inSpace(m, f - 0.03)), b = at(inSpace(m, f + 0.03)), l = Math.hypot(b[0] - a[0], b[1] - a[1]), x = (b[0] - a[0]) / (l || 1), y = (b[1] - a[1]) / (l || 1); e.setAttribute("d", `M${b[0] - 7 * x - 5 * y} ${b[1] - 7 * y + 5 * x}L${b[0] + 2 * x} ${b[1] + 2 * y}L${b[0] - 7 * x + 5 * y} ${b[1] - 7 * y - 5 * x}`); const A = turn(inSpace(m, 0)), B = turn(inSpace(m, Math.PI / 2)), flat = Math.abs(A[0] * B[1] - A[1] * B[0]); e.setAttribute("opacity", flat > 0.1 ? 1 : 0); });
    // directions: north, east, LISA
    const G = [236, 258], arrow = (v, n, c) => { const w_ = (s) => { const q = turn(v); return [G[0] + s * q[0], G[1] - s * q[1], Math.hypot(q[0], q[1])]; }; add({ stroke: c, "stroke-width": 1.3 }, (e) => { const [x, y, l] = w_(25), u = (x - G[0]) / (25 * l || 1), t = (y - G[1]) / (25 * l || 1); e.setAttribute("d", l < 0.12 ? `M${G[0] - 4.5} ${G[1]}a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0M${G[0] - 0.7} ${G[1]}h1.4` : `M${G[0]} ${G[1]}L${x} ${y}` + (l > 0.3 ? `M${x - 5 * u - 3.6 * t} ${y - 5 * t + 3.6 * u}L${x} ${y}L${x - 5 * u + 3.6 * t} ${y - 5 * t - 3.6 * u}` : "")); });
      txt(n, { "font-size": 11.5, fill: c, style: "font-family:var(--ui)" }, (e) => { const [x, y, l] = w_(25), u = (x - G[0]) / (25 * l || 1), t = (y - G[1]) / (25 * l || 1), z = l < 0.12, wd = n.length > 1 ? 16 : 9; e.setAttribute("x", z ? G[0] + 2 : x + wd * u); e.setAttribute("y", z ? G[1] + 18 : y + 4 + 9 * t); }); };
    arrow([0, 1, 0], "N", ax); arrow([-1, 0, 0], "E", ax); arrow(LOS, "LISA", KL);
    const hint = el("text", { x: 14, y: 286, "font-size": 11.5, fill: ax, style: "font-family:var(--ui)" }, g, "Drag to rotate");
    const s = [0, 1].map(() => { const q = el("g", {}, g); el("circle", { r: 19, fill: "url(#wd-glow)" }, q); el("circle", { r: 6.5, fill: "url(#wd)" }, q); return q; }), back = document.createElement("button"); back.type = "button"; back.textContent = "Seen from LISA"; card.appendChild(back);
    stars = { s, at: (f) => { const q = at(inSpace(m, f)); return [q[0], q[1], 1 + 0.22 * tilt * q[2]]; } };
    const place = () => { const z = turn(LOS)[2]; tilt = Math.min(1, 1.6 * Math.sqrt(Math.max(0, 1 - z * z))); if (z < 0) tilt = 1; for (const [e, f] of L_) f(e); back.hidden = Math.hypot(view.a, view.b) < 0.01; hint.setAttribute("opacity", back.hidden ? 1 : 0); put(still ? 0.35 : performance.now() / 1000); };
    const move = (da, db) => { cancelAnimationFrame(st.vraf); view.a = wrap(view.a + da); view.b = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, view.b + db)); place(); };
    let last = null; g.addEventListener("pointerdown", (e) => { last = [e.clientX, e.clientY]; g.setPointerCapture(e.pointerId); }); g.addEventListener("pointermove", (e) => { if (!last) return; const k = 1 / (R * g.clientWidth / W); move((e.clientX - last[0]) * k, (e.clientY - last[1]) * k); last = [e.clientX, e.clientY]; }); for (const n of ["pointerup", "pointercancel"]) g.addEventListener(n, () => { last = null; });
    g.setAttribute("tabindex", "0"); g.addEventListener("keydown", (e) => { const q = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] }[e.key]; if (q) { e.preventDefault(); move(...q); } });
    back.onclick = () => { const a = view.a, b = view.b, t0 = performance.now(), f = (t) => { const u = still ? 1 : Math.min(1, (t - t0) / 450), k = (1 - u) ** 3; view.a = a * k; view.b = b * k; place(); if (u < 1) st.vraf = requestAnimationFrame(f); }; st.vraf = requestAnimationFrame(f); };
    const lg = document.createElement("div"); lg.className = "legend"; lg.innerHTML = (est ? `<span>${icon.line(col, "", 2.6)}Fit</span><span>${icon.band(col, 0.4)}Within the errors</span><span>${icon.line(col, "1.5 3.5", 1.8)}Also possible (same wave)</span>` : "") + (tru ? `<span>${icon.line("#fff", "5 3", 1.5)}True</span>` : ""); card.appendChild(lg); place(); tickStars();
  }
  function put(t) { if (stars) stars.s.forEach((q, k) => { const [x, y, z] = stars.at(TAU * t / 7 + k * Math.PI); q.setAttribute("transform", `translate(${x.toFixed(2)},${y.toFixed(2)}) scale(${z.toFixed(3)})`); }); }
  let seen = false; function tickStars() { if (ticking || still || !seen) return; ticking = true; const f = (t) => { if (!seen || !stars) { ticking = false; return; } put(t / 1000); requestAnimationFrame(f); }; requestAnimationFrame(f); }
  new IntersectionObserver((x) => { seen = x[0].isIntersecting; tickStars(); }).observe($("detail"));

  // ================================================================ differential correction
  function drawH() {                                     // the eight columns of H of the selected binary, in channel A
    const s = selected(); if (!s) return; const q = s.p || s.t, N = S.N, n4 = 4 * N, H = new Float64Array(8 * n4), a = TAU * (q[4] - S.F0) * L.YR / L.RATE; L.partials(S, q, H, 0, null);
    set("x-hname", s.name.replace("B", "b").replace("F", "f")); set("x-size", `${S.NDATA} × ${8 * F.truth.length}`);
    const W = $("p-h").clientWidth < 560 ? 470 : 720, nc = W < 560 ? 2 : 4, gx = 14, w = (W - 8 - (nc - 1) * gx) / nc, h = 78, gy = 30, nr = 8 / nc, g = svg($("p-h"), W, nr * (h + gy) + 26, "Derivatives of the signal of the selected binary with respect to its eight parameters"), c = colOf(s.j), T = 12 * S.years;
    [[4, "f", "frequency"], [5, "ḟ", "drift"], [6, "λ", "longitude"], [7, "β", "latitude"], [0, "Re ", "+"], [1, "Im ", "+"], [2, "Re ", "×"], [3, "Im ", "×"]].forEach(([i, sy, nm], k) => {
      const x0 = 4 + (k % nc) * (w + gx), y0 = 20 + Math.floor(k / nc) * (h + gy), y = Array.from({ length: N }, (_, u) => H[i * n4 + u] * Math.cos(a * u) + H[i * n4 + N + u] * Math.sin(a * u)), m = 1.08 * Math.max(...y.map(Math.abs)) || 1, last = Math.floor(k / nc) === nr - 1;
      const A = { X: (v) => x0 + v / T * w, Y: (v) => y0 + h / 2 - v / m * h / 2 }; el("rect", { x: x0, y: y0, width: w, height: h, fill: "none", stroke: INK, "stroke-width": 0.8 }, g); el("path", { d: `M${x0} ${y0 + h / 2}H${x0 + w}`, stroke: "#c9ced6", "stroke-width": 0.8 }, g); for (const v of [0, T / 2, T]) { el("path", { d: `M${A.X(v)} ${y0 + h}v-4`, stroke: INK, "stroke-width": 0.8 }, g); if (last) el("text", { x: A.X(v), y: y0 + h + 14, "text-anchor": v ? (v === T ? "end" : "middle") : "start", "font-size": 11, fill: INK }, g, String(v)); }
      const t = el("text", { x: x0, y: y0 - 6, "font-size": 14, fill: INK, class: "tx" }, g); el("tspan", { "font-style": i > 3 ? "italic" : "normal", style: "white-space:pre" }, t, sy); if (i > 3) el("tspan", { "font-size": 12, style: "font-family:var(--ui)", dx: 5 }, t, nm); else { el("tspan", { "font-style": "italic" }, t, "c"); el("tspan", { "font-size": 11, dy: 3 }, t, nm); }
      el("path", { d: poly(y.map((_, u) => T * u / N), y, A.X, A.Y), fill: "none", stroke: c, "stroke-width": 1.4, "stroke-linejoin": "round" }, g);
    }); el("text", { x: W / 2, y: nr * (h + gy) + 20, "text-anchor": "middle", "font-size": 12, fill: INK }, g, "Time (months)");
  }
  function runDC() {                                     // the example: from the true values with errors, all the steps of the correction
    const run = st.run, err = st.dcerr; press("dcerr", err); aux.run({ cmd: "trace", cfg: cfgOf(), d: F.d, truth: F.truth, ef: err * 1e-9, ea: 2 / DEG, seed: 11 }).then((r) => { if (run !== st.run || err !== st.dcerr) return; st.dc = r; st.dcit = Math.min(1, r.steps.length - 1); drawDC(); });
  }
  function drawDC() {
    const D = st.dc; if (!D) return; const K = D.steps.length - 1, k = st.dcit, dof = S.NDATA - 8 * F.truth.length, right = D.count === F.truth.length, c2 = (u) => D.steps[u].chi2 / dof, nm = (u) => (u ? `Correction ${u}` : "First guess");
    set("t-its", `<thead><tr><th>Step</th><th>χ² per degree of freedom</th><th>Largest change (σ)</th></tr></thead><tbody>${D.steps.map((s, u) => `<tr data-u="${u}" tabindex="0" aria-selected="${u === k}"><td>${nm(u)}</td><td>${fmt(c2(u), 2)}</td><td>${u ? fmt(s.z, s.z < 0.095 ? 3 : 1) : "–"}</td></tr>`).join("")}</tbody>`);
    set("x-dc", right ? `The fit reaches the right solution with ${plural(K, "correction")}. What is left is only noise (χ² per degree of freedom ${fmt(c2(K), 2)}).` : `The first guess is too far. After ${plural(K, "correction")} it ends at a wrong solution: ${D.count} of the ${F.truth.length} binaries are right, and χ² per degree of freedom is ${fmt(c2(K), 2)}.`);
    const { lo, hi, cutTo, x } = window_(), y0 = cutTo(specBase().one[0]), y = cutTo(L.spectrum(S, L.residual(S, F.d, D.steps[k].P))), W = $("p-dc").clientWidth < 560 ? 470 : 720, g = svg($("p-dc"), W, 206, "Spectrum of the data and of what is left at this step"), A = axes(g, { l: 46, t: 6, w: W - 56, h: 150 }, [lo, hi], [0, 1.08 * Math.max(3, ...y0)], `Frequency − ${baseName()} (µHz)`, "Amplitude (noise = 1)", { ny: 3, yo: 34 });
    set("h-dcp", k ? `Differences between data and signals after ${plural(k, "correction")}` : "Differences between data and signals with the first guess"); el("path", { d: poly(x, y0, A.X, A.Y), fill: "none", stroke: "#b3b9c4", "stroke-width": 1.2 }, g); area(g, x, y, A, "#C2185B", 0.28, 1.4); el("path", { d: `M${A.X(lo)} ${A.Y(1)}H${A.X(hi)}`, stroke: INK, "stroke-width": 0.8, "stroke-dasharray": "5 4" }, g); legend("lg-dc", [[icon.line("#b3b9c4", "", 1.8), "Data"], [icon.band("#C2185B", 0.45), "Data minus signals"], [icon.line(INK, "5 3", 1), "Noise level"]]);
    drawDCrow();
  }
  function drawDCrow() {                                 // values of the selected binary in the example
    const D = st.dc; if (!D) return; const s = selected(), j = s && s.j >= 0 ? s.j : 0, t = F.truth[j], P = D.steps[st.dcit].P[j], G = D.steps[0].P[j], near = (v) => t[6] + wrap(v - t[6]), row = (nm, f, d) => `<tr><td>${nm}</td><td>${fmt(f(G), d)}</td><td>${fmt(f(P), d)}</td><td>${fmt(f(t), d)}</td></tr>`;
    set("h-dct", `Values of binary ${j + 1}`); set("t-dc", `<thead><tr><th></th><th>First guess</th><th>${st.dcit ? `Correction ${st.dcit}` : "This step"}</th><th>True value</th></tr></thead><tbody>${row(`Frequency − ${baseName()} (µHz)`, (p) => uHz(p[4]), 4)}${row("Longitude (deg)", (p) => near(p[6]) * DEG, 1)}${row("Latitude (deg)", (p) => p[7] * DEG, 1)}</tbody>`);
  }

  // ================================================================ covariance matrix
  const RB = ["#053061", "#2166ac", "#4393c3", "#92c5de", "#d1e5f0", "#f7f7f7", "#fddbc7", "#f4a582", "#d6604d", "#b2182b", "#67001f"].map((h) => [1, 3, 5].map((o) => parseInt(h.slice(o, o + 2), 16)));
  const rb = (v) => { const x = Math.max(0, Math.min(1, (v + 1) / 2)) * 10, i = Math.min(9, Math.floor(x)), f = x - i; return RB[i].map((a, k) => Math.round(a + f * (RB[i + 1][k] - a))); };
  const PN = ["Re c₊", "Im c₊", "Re c×", "Im c×", "f", "ḟ", "λ", "β"], PNL = ["Re c₊", "Im c₊", "Re c×", "Im c×", "frequency", "drift", "longitude", "latitude"];
  $("cbar").style.background = `linear-gradient(to right, ${RB.map((c) => `rgb(${c})`).join(",")})`;
  let covMap = null;
  function drawCov() {
    const C = covOf(st.step), cv = $("c-cov"), x = cv.getContext("2d"), W = cv.width; x.clearRect(0, 0, W, W); covMap = null; if (!C) { for (const e of ["p-pair", "h-pair", "x-wrong"]) $(e).textContent = ""; $("n-cov").textContent = "The matrix appears when the first binary is added."; return; }
    const i = info(st.step), nb = C.n / 8, od = cur().P.map((p, k) => [p[4], k]).sort((a, b) => a[0] - b[0]).map((a) => a[1]), M = 44, s = (W - M - 4) / C.n, name = (k) => (i.match[k] >= 0 ? String(i.match[k] + 1) : wrongName(k)), R = (a, b) => { const u = 8 * od[a >> 3] + (a & 7), v = 8 * od[b >> 3] + (b & 7); return C.c[u * C.n + v] / (C.sd[u] * C.sd[v]); };
    for (let a = 0; a < C.n; a++) for (let b = 0; b < C.n; b++) { x.fillStyle = `rgb(${rb(R(a, b))})`; const x0 = Math.round(M + b * s), y0 = Math.round(M + a * s); x.fillRect(x0, y0, Math.round(M + (b + 1) * s) - x0, Math.round(M + (a + 1) * s) - y0); }
    x.strokeStyle = "#aab0bc"; x.lineWidth = 1; x.beginPath(); for (let k = 0; k <= nb; k++) { const v = Math.round(M + 8 * k * s) + 0.5; x.moveTo(M, v); x.lineTo(M + C.n * s, v); x.moveTo(v, M); x.lineTo(v, M + C.n * s); } x.stroke();
    x.font = `700 ${nb > 16 ? 19 : 23}px -apple-system, "Segoe UI", Arial`; x.textBaseline = "middle"; od.forEach((k, q) => { x.fillStyle = colOf(i.match[k]); x.textAlign = "center"; x.fillText(name(k), M + (8 * q + 4) * s, M - 20); x.textAlign = "right"; x.fillText(name(k), M - 9, M + (8 * q + 4) * s); });
    let [a, b] = st.pair.map((v) => Math.min(v, nb - 1)); const strong = []; for (let u = 0; u < nb; u++) for (let v = 0; v < u; v++) { let m = 0, w = 0; for (let p = 0; p < 8; p++) for (let q = 0; q < 8; q++) { const r = R(8 * u + p, 8 * v + q); if (Math.abs(r) > Math.abs(m)) { m = r; w = [p, q]; } } strong.push([Math.abs(m), m, u, v, w]); } strong.sort((u, v) => v[0] - u[0]);
    if (st.autoPair !== false && strong.length) { const ok = strong.find((q) => i.match[od[q[2]]] >= 0 && i.match[od[q[3]]] >= 0) || strong[0]; a = ok[3]; b = ok[2]; st.pair = [a, b]; }
    x.strokeStyle = INK; x.lineWidth = 3; for (const [u, v] of a === b ? [[a, a]] : [[a, a], [a, b], [b, a], [b, b]]) x.strokeRect(M + 8 * v * s, M + 8 * u * s, 8 * s, 8 * s); covMap = { M, s, n: C.n, od, R, name, nb };
    // zoom on one or two binaries
    const id = a === b ? [a] : [a, b], n = 8 * id.length, G = 430, l = 50, u0 = (G - l - 4) / n, g = svg($("p-pair"), G, G, "Correlations of the selected binaries"), cl = (q) => colOf(i.match[od[q]]); const wr = (q) => i.match[od[q]] < 0; $("h-pair").textContent = id.length === 1 ? (wr(a) ? "False binary " : "Binary ") + name(od[a]) + ", enlarged" : wr(a) && wr(b) ? `False binaries ${name(od[a])} and ${name(od[b])}, enlarged` : `Binaries ${name(od[a])} and ${name(od[b])}, enlarged`;
    for (let p = 0; p < n; p++) { const bp = id[p >> 3], c0 = cl(bp); el("text", { x: l - 6, y: l + (p + 0.5) * u0 + 4, "text-anchor": "end", "font-size": 12.5, fill: c0, class: "tx" }, g, PN[p & 7]); el("text", { transform: `translate(${l + (p + 0.5) * u0 + 4},${l - 6}) rotate(-90)`, "font-size": 12.5, fill: c0, class: "tx" }, g, PN[p & 7]);
      for (let q = 0; q < n; q++) { const bq = id[q >> 3], r = R(8 * bp + (p & 7), 8 * bq + (q & 7)), e = el("rect", { x: l + q * u0, y: l + p * u0, width: u0 + 0.4, height: u0 + 0.4, fill: `rgb(${rb(r)})` }, g); e.onmousemove = (ev) => showTip(ev, `${PNL[p & 7]} of ${name(od[bp])}, ${PNL[q & 7]} of ${name(od[bq])}<br><b>${fmt(r, 2)}</b>`); e.onmouseleave = hideTip; if (n === 8) el("text", { x: l + (q + 0.5) * u0, y: l + (p + 0.5) * u0 + 4, "text-anchor": "middle", "font-size": 12, fill: Math.abs(r) > 0.55 ? "#fff" : INK, "pointer-events": "none" }, g, fmt(r, 2)); } }
    for (let k = 0; k <= id.length; k++) { const v = l + 8 * k * u0; el("path", { d: `M${l} ${v}H${l + n * u0}M${v} ${l}V${l + n * u0}`, stroke: INK, "stroke-width": 1.2 }, g); }
    $("n-cov").innerHTML = 'Select a block of the large matrix to enlarge it here. Move over a square to read its value. The symbols are explained in <a href="#par">The parameters of the fit</a>.'; const nw = i.match.filter((j) => j < 0).length; set("x-wrong", nw > 1 ? `The ${nw} false binaries (×) are strongly correlated with each other, because together they fit the same signals.` : "");
  }
  function covEvent(e, click) {
    if (!covMap) return; const b = $("c-cov").getBoundingClientRect(), k = $("c-cov").width / b.width, q = Math.floor(((e.clientX - b.left) * k - covMap.M) / covMap.s), p = Math.floor(((e.clientY - b.top) * k - covMap.M) / covMap.s); if (p < 0 || q < 0 || p >= covMap.n || q >= covMap.n) { hideTip(); return; }
    if (click) { st.autoPair = false; st.pair = [Math.min(p >> 3, q >> 3), Math.max(p >> 3, q >> 3)]; drawCov(); return; } const { od, name, R } = covMap; showTip(e, `${PNL[p & 7]} of ${name(od[p >> 3])}, ${PNL[q & 7]} of ${name(od[q >> 3])}<br><b>${fmt(R(p, q), 2)}</b>`);
  }

  // ================================================================ tests of the errors
  let errRun = null;
  async function errors() {
    if (errRun) { errRun = null; pool.stop(); bar("prog-err", null); $("go-err").textContent = "Run the test"; return; }
    if (st.running) moves(); const run = (errRun = {}), n = st.nnoise, cfg = cfgOf(), T = F.truth.map((p) => Array.from(p)), m = 8 * T.length, per = Math.ceil(n / POOL / 2); $("go-err").textContent = "Stop"; let dn = 0; bar("prog-err", 0);
    const jobs = []; for (let i = 0, left = n; left > 0; i++) { const c = Math.min(per, left); left -= c; jobs.push(pool.run({ cmd: "noise", cfg, truth: T, count: c, seed: 1000 + i }, { onProgress: (k) => { dn += k; bar("prog-err", dn / n); } })); }
    const R = await Promise.all(jobs); if (run !== errRun) return; errRun = null; bar("prog-err", null); $("go-err").textContent = "Run the test";
    $("err-out").hidden = false; drawErr(R.flatMap((r) => Array.from({ length: r.count }, (_, i) => r.x.subarray(i * m, (i + 1) * m))), L.covariance(L.normalEquations(S, L.model(S, F.truth), F.truth)));
  }
  function drawErr(X, C) {                                // positions found with different noise, against the errors given by the fit
    const nb = F.truth.length, m = 8 * nb; let one = 0, two = 0; for (const x of X) for (let k = 0; k < m; k++) { const z = Math.abs(x[k]) / Math.sqrt(C[k * (m + 1)]); if (z < 1) one++; if (z < 2) two++; } const pc = (v) => (100 * v / X.length / m).toFixed(1);
    set("s-err", `Over all the parameters, <b>${pc(one)}%</b> of the values are within 1σ of the true value (68.3% expected) and <b>${pc(two)}%</b> within 2σ (95.4% expected).`);
    const big = $("p-cloud").clientWidth > 760, nc = Math.min(big ? 6 : 3, Math.max(nb, 3)), W = big ? 1100 : 480, c = W / nc, sz = Math.min(c - 14, 190), g = svg($("p-cloud"), W, Math.ceil(nb / nc) * (sz + 14), "Positions found in the simulations, with the errors given by the fit");
    F.truth.forEach((t, j) => {
      const u = (j % nc) * c + 2, v = Math.floor(j / nc) * (sz + 14) + 2, cb = Math.cos(t[7]), k = 8 * j, e = [2, 1].map((q) => ellipse(C, m, k, [0, 0, 0, 0, 0, 0, 0, 0], q).map(([l, b]) => [l * cb * DEG, b * DEG])), h = 1.55 * Math.max(...e[0].flat().map(Math.abs)), X1 = (a) => u + sz / 2 + a / h * sz / 2, Y1 = (b) => v + sz / 2 - b / h * sz / 2, id = "cl" + j, col = COL[j % 24]; el("rect", { x: u, y: v, width: sz, height: sz }, el("clipPath", { id }, g));
      el("rect", { x: u, y: v, width: sz, height: sz, fill: "#fff", stroke: "#b8bec9", "stroke-width": 1 }, g); const q = el("g", { "clip-path": `url(#${id})` }, g); for (const x of X.slice(0, 400)) el("circle", { cx: X1(x[k + 6] * cb * DEG).toFixed(1), cy: Y1(x[k + 7] * DEG).toFixed(1), r: 1.7, fill: col, opacity: 0.5 }, q);
      for (const w of e) el("path", { d: w.map(([a, b], i) => (i ? "L" : "M") + X1(a).toFixed(1) + "," + Y1(b).toFixed(1)).join("") + "Z", fill: "none", stroke: INK, "stroke-width": 1.5 }, q); title(g, u + 8, v + 19, j + 1, { "font-weight": 700, "font-size": 15, fill: col }); title(g, u + sz - 7, v + sz - 8, `${fmt(2 * h, 2 * h < 3 ? 1 : 0)}° wide`, { "text-anchor": "end", "font-size": 12, fill: "#6e6e73" });
    });
    legend("lg-cloud", [[icon.dot("#2176C7"), "Position found in one of the simulations"], ['<svg width="20" height="13" aria-hidden="true"><ellipse cx="10" cy="6.5" rx="9" ry="5" fill="none" stroke="#1d1d1f" stroke-width="1.5"/></svg>', "Error given by the fit (1σ and 2σ), around the true position"]]);
  }

  // ================================================================ many simulations
  let manyRun = null; const PAPER = { 4: [100, 100, 20, 100, 100, 20, 20], 8: [96, 94, 17, 100, 100, 20, 20], 12: [90, 86, 20, 99, 98, 35, 40], 16: [79, 74, 3, 96, 96, 15, 20], 20: [78, 76, 2, 92, 93, 10, 20] };
  function manyText() {
    const n = ui.src === "paper" ? ui.pn : ui.n; $("n-many").textContent = `Here the program runs on many simulations, each with other binaries and other noise. A simulation is right if all its binaries are found and none is false. ${ui.src === "paper" ? `These are the simulations of the paper with ${n} binaries.` : "They are drawn with the settings above."} With many binaries one simulation can take more than a minute.`; $("s-many").textContent = "";
    const mx = ui.src === "paper" ? (n === 12 ? 40 : 20) : 40; document.querySelectorAll("#nf button").forEach((b) => { b.disabled = +b.dataset.v > mx; b.style.opacity = b.disabled ? 0.35 : 1; }); if (st.nf > mx) { st.nf = mx; press("nf", mx); }
  }
  async function many() {
    if (manyRun) { manyRun = null; pool.stop(); bar("prog-many", null); $("go-many").textContent = "Run them"; return; }
    if (st.running) moves(); const run = (manyRun = {}), K = st.nf, cfg = cfgOf(), isP = ui.src === "paper", n = isP ? ui.pn : ui.n, box = $("fields"), seed0 = ui.seed; $("go-many").textContent = "Stop"; box.hidden = $("lg-many").hidden = false; $("many-out").hidden = false; box.textContent = ""; const t0 = performance.now(), res = [], frac = new Array(K).fill(0); bar("prog-many", 0);
    const bt = Array.from({ length: K }, (_, i) => { const b = document.createElement("button"); b.type = "button"; b.textContent = isP ? i : i + 1; b.className = i < POOL ? "w" : ""; b.onclick = () => { if (isP) { ui.src = "paper"; ui.pn = n; ui.ps = i; } else ui.seed = seed0 + i; if (manyRun) many(); syncUI(); load(); scrollTo({ top: 0, behavior: "smooth" }); }; box.appendChild(b); return b; });
    const table = () => { const k = res.length, s = (f) => res.reduce((a, r) => a + f(r), 0), pc = (a, b) => (b ? (100 * a / b).toFixed(0) + "%" : "–"), ok = (r, q) => r[q][0] === r.n && r[q][1] === r.n, P = isP && PAPER[n];
      const row = (nm, q, o) => `<tr><td>${nm}</td><td>${s((r) => ok(r, q))} of ${k}</td>${P ? `<td>${P[o + 2]} of ${P[6]}</td>` : ""}<td>${s((r) => r[q][1])} of ${s((r) => r.n)}</td><td>${s((r) => r[q][0] - r[q][1])}</td></tr>`;
      $("t-many").innerHTML = `<thead><tr><th></th><th>Simulations<br>completely right</th>${P ? "<th>The same<br>in the paper</th>" : ""}<th>True binaries<br>found</th><th>False<br>binaries</th></tr></thead><tbody>${row("After the first search", "first", 0)}${row("After the second search", "final", 3)}</tbody>`;
      const el1 = (performance.now() - t0) / 1000, done = frac.reduce((q, v) => q + v, 0) / K; $("s-many").textContent = `${k} of ${K} simulations, ${el1.toFixed(0)} s` + (k < K && el1 > 4 && done > 0.02 ? `, about ${Math.ceil(el1 / done * (1 - done))} s left` : ""); };
    table(); const tick = setInterval(() => (run === manyRun ? table() : clearInterval(tick)), 1000);
    await Promise.all(bt.map((b, i) => pool.run({ cmd: "field", cfg, n, field: isP ? paperField(n, i) : null, seed: isP ? 1 : seed0 + i, sim: { snrMin: ui.lo, snrMax: Math.max(ui.hi, ui.lo + 1), mass: ui.mass }, opt: optOf(n) }, { onProgress: ({ x, c }) => { if (run !== manyRun) return; frac[i] = Math.max(frac[i], 0.95 * x); if (c) b.className = "t " + (c[0] === n && c[1] === n ? "a" : "c"); bar("prog-many", frac.reduce((q, v) => q + v, 0) / K); } }).then((r) => {
      if (run !== manyRun) return; res.push(r); frac[i] = 1; const a = r.first[0] === r.n && r.first[1] === r.n, f = r.final[0] === r.n && r.final[1] === r.n; b.className = a && f ? "a" : f ? "b" : "c"; b.title = `First search: ${r.first[1]} of ${r.n} found, ${r.first[0] - r.first[1]} false. Second search: ${r.final[1]} found, ${r.final[0] - r.final[1]} false.`; const nx = bt.find((q) => q.className === ""); if (nx) nx.className = "w"; bar("prog-many", frac.reduce((q, v) => q + v, 0) / K); table();
    }))); if (run === manyRun) { manyRun = null; bar("prog-many", null); $("go-many").textContent = "Run them"; }
  }

  // ================================================================ what the code does, with the selected simulation
  const aux = { w: null, id: 0, cb: {}, run(m) { if (!this.w) { this.w = new Worker("worker.js"); this.w.onmessage = ({ data: r }) => { const f = this.cb[r.id]; delete this.cb[r.id]; if (f) f(r.done); }; } return new Promise((ok) => { const id = ++this.id; this.cb[id] = ok; this.w.postMessage(Object.assign({ id }, m)); }); } };
  const set = (id, t) => { $(id).innerHTML = t; }, plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  function explain() {                                   // called when the first search is finished
    const m = st.firstEnd, mins = 1 / S.F0 / 60; st.rounds = []; st.round = Math.min(6, m); const N = F.truth.length;
    document.querySelectorAll(".x-nb").forEach((e) => (e.textContent = N === 1 ? "one binary" : `${N} binaries`)); set("x-year", S.years === 1 ? "year" : "two years"); set("x-period", mins.toFixed(1)); set("x-grid", S.sky.length.toLocaleString("en-US").replace(",", " ")); set("x-thr", ui.thr.toFixed(1)); set("x-cost", (8 * Math.log(S.NDATA)).toFixed(1));
    const p = st.hist[m].P[0], C = p && covOf(m); set("x-example", p ? `a latitude of ${fmt(p[7] * DEG, 1)}° ± ${fmt(C.sd[7] * DEG, 1)}°` : "a latitude of 20.5° ± 2.5°"); drawTime(); showRound(); drawLeft(); drawSwap(); runDC();
  }
  /* One signal in channel A (real part), drawn finely: without its own frequency it is smooth and can be interpolated. */
  function fine(p, up) {
    const n = S.N, s = L.signal(S, p), a = TAU * (p[4] - S.F0) * L.YR / L.RATE, c = [], o = new Float64Array((n - 1) * up + 1); for (let k = 0; k < n; k++) { const u = Math.cos(a * k), v = Math.sin(a * k); c.push([s[k] * u + s[k + n] * v, s[k + n] * u - s[k] * v]); }
    for (let i = 0; i < o.length; i++) { const k = Math.min(n - 2, Math.floor(i / up)), t = i / up - k, f = [0, 1].map((q) => { const y1 = c[k][q], y2 = c[k + 1][q], y0 = k ? c[k - 1][q] : 2 * y1 - y2, y3 = k < n - 2 ? c[k + 2][q] : 2 * y2 - y1; return y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0))); }); o[i] = f[0] * Math.cos(a * i / up) - f[1] * Math.sin(a * i / up); }
    return o;
  }
  function drawTime() {                                  // one signal, the sum of all, the data
    const up = 5, w = $("p-time").clientWidth, W = w < 560 ? 470 : 720, h = 84, gap = 32, j = F.snr.indexOf(Math.max(...F.snr)), all = F.truth.map((p) => fine(p, up)), sum = new Float64Array(all[0].length); for (const a of all) a.forEach((v, i) => { sum[i] += v; }); const d = Array.from(F.d.slice(0, S.N)), dt = 12 / L.RATE, m = 1.05 * Math.max(...sum.map(Math.abs), ...d.map(Math.abs)), one = F.truth.length === 1;
    const R = [[all[j], up, COL[j % 24], `Signal of ${one ? "the binary" : `one binary (number ${j + 1})`}`]].concat(one ? [] : [[sum, up, CA, `Sum of the ${F.truth.length} signals`]], [[d, 1, INK, `${one ? "Signal" : "Sum"} + noise: the data`]]), g = svg($("p-time"), W, R.length * (h + gap) + 34, "Signal of one binary, sum of all the signals, and data with noise, in channel A");
    R.forEach(([y, u, col, t], r) => { const A = axes(g, { l: 40, t: 22 + r * (h + gap), w: W - 50, h }, [0, 12 * S.years], [-m, m], r === R.length - 1 ? "Time (months)" : null, null, { noX: r < R.length - 1, ny: 2, xt: S.years === 2 ? [0, 6, 12, 18, 24] : [0, 2, 4, 6, 8, 10, 12] }); title(g, 40, 15 + r * (h + gap), t); el("path", { d: poly(Array.from(y, (_, i) => i * dt / u), y, A.X, A.Y), fill: "none", stroke: col, "stroke-width": 1.05, "stroke-linejoin": "round" }, g); });
  }
  const title = (g, x, y, t, o = {}) => el("text", Object.assign({ x, y, "font-size": 13, fill: INK, style: "font-family:var(--ui)" }, o), g, t);
  function roundOf(k) {                                   // round k of the first search, computed once
    const run = st.run; if (!st.rounds[k]) st.rounds[k] = aux.run({ cmd: "round", cfg: cfgOf(), d: F.d, P: st.hist[k - 1].P, opt: { threshold: ui.thr } }).then((r) => (run === st.run ? r : null)); return st.rounds[k];
  }
  function showRound() {
    const k = st.round, m = st.firstEnd; set("x-n", k ? `Binary ${k} of ${m}` : "No binary"); $("x-prev").disabled = k <= 1; $("x-next").disabled = k >= m; if (!k) { for (const i of ["p-peak", "lg-peak", "p-heat", "lg-heat", "x-peak", "h-guess", "t-guess", "x-guess"]) set(i, ""); return; }
    roundOf(k).then((r) => { if (r && k === st.round) drawRound(r, k); });
  }
  const window_ = () => { const B = specBase(), lo = -0.35 * Math.max(1, S.F0 / 3e-3), hi = S.width * 1e6 - lo, k0 = B.f.findIndex((v) => v >= lo), k1 = B.f.findIndex((v) => v > hi), cutTo = (y) => Array.from(y).slice(k0, k1 < 0 ? undefined : k1); return { lo, hi, cutTo, x: cutTo(B.f) }; };
  const area = (g, x, y, A, col, o, w = 1.2) => el("path", { d: `${poly(x, y, A.X, A.Y)}L${A.X(x[x.length - 1])},${A.Y(0)}L${A.X(x[0])},${A.Y(0)}Z`, fill: col, "fill-opacity": o, stroke: col, "stroke-width": w }, g);
  function drawRound(r, k) {
    const { lo, hi, cutTo, x } = window_(), P0 = st.hist[k - 1].P, y = cutTo(L.spectrum(S, L.residual(S, F.d, P0))), p = r.P[k - 1], z = cutTo(L.spectrum(S, L.signal(S, p))), j = info(st.firstEnd).match[k - 1], col = j >= 0 ? COL[j % 24] : "#6b7280", W = $("p-peak").clientWidth < 560 ? 470 : 720, g = svg($("p-peak"), W, 216, "What is left of the data, and the signal found now"), A = axes(g, { l: 46, t: 6, w: W - 56, h: 160 }, [lo, hi], [0, 1.08 * Math.max(3, ...y, ...z)], `Frequency − ${baseName()} (µHz)`, "Amplitude (noise = 1)", { ny: 3, yo: 34 });
    area(g, x, z, A, col, 0.45, 1.6); el("path", { d: poly(x, y, A.X, A.Y), fill: "none", stroke: INK, "stroke-width": 1.2 }, g);
    legend("lg-peak", [[icon.line(INK), k === 1 ? "Spectrum of the data" : `Spectrum of what is left after ${k - 1} ${k === 2 ? "binary" : "binaries"}`], [icon.band(col, 0.55), "Signal found now"]]); set("x-peak", `The best signal found now has SNR ${r.snr.toFixed(1)}. ${j >= 0 ? `It is the true binary ${j + 1}.` : "It is a false one: here the program makes a mistake (see step 5)."}`); heat(r, j);
    const q = r.guess, t = j >= 0 ? F.truth[j] : null, near = (v) => (t || p)[6] + wrap(v - (t || p)[6]), row = (nm, a, b, c, d) => `<tr><td>${nm}</td><td>${fmt(a, d)}</td><td>${fmt(b, d)}</td><td>${c === null ? "–" : fmt(c, d)}</td></tr>`; set("h-guess", `Values of binary number ${k}`);
    set("t-guess", `<thead><tr><th></th><th>First guess</th><th>After the correction</th><th>True value</th></tr></thead><tbody>${row(`Frequency − ${baseName()} (µHz)`, uHz(q[4]), uHz(p[4]), t && uHz(t[4]), 4)}${row("Longitude (deg)", near(q[6]) * DEG, near(p[6]) * DEG, t && t[6] * DEG, 1)}${row("Latitude (deg)", q[7] * DEG, p[7] * DEG, t && t[7] * DEG, 1)}${row("SNR", L.norm(L.signal(S, q)), L.norm(L.signal(S, p)), t && F.snr[j], 1)}</tbody>`); set("x-guess", j < 0 ? "A false binary has no true value." : k < st.firstEnd ? "The values keep improving when the next binaries are added." : "");
  }
  function drawLeft() {                                   // what is left of the data while the binaries are added
    const m = st.firstEnd, ks = [...new Set([0, Math.round(m / 3), Math.round(2 * m / 3), m])], { lo, hi, cutTo, x } = window_(), Y = ks.map((k) => cutTo(L.spectrum(S, info(k).r))), W = $("p-left").clientWidth < 560 ? 470 : 720, h = 66, gap = 28, g = svg($("p-left"), W, ks.length * (h + gap) + 38, "Spectrum of what is left of the data after more and more binaries"), mx = 1.05 * Math.max(3, ...Y[0]);
    ks.forEach((k, r) => { const A = axes(g, { l: 40, t: 22 + r * (h + gap), w: W - 50, h }, [lo, hi], [0, mx], r === ks.length - 1 ? `Frequency − ${baseName()} (µHz)` : null, null, { noX: r < ks.length - 1, ny: 2 }); title(g, 40, 15 + r * (h + gap), k ? `Left after ${k} ${k === 1 ? "binary" : "binaries"}${k === m ? ": only noise, the search stops" : ""}` : "The data"); area(g, x, Y[r], A, "#5b6472", 0.3, 1); });
  }
  function drawSwap() {                                   // the true binaries that are missing against the false ones found in their place
    const m = st.firstEnd, i = info(m), P = st.hist[m].P, bad = P.map((p, k) => [p, k]).filter(([, k]) => i.match[k] < 0).map((a) => a[0]).sort((a, b) => a[4] - b[4]), miss = F.truth.map((p, j) => [p, j]).filter(([, j]) => !i.match.includes(j)), box = $("p-swap"); box.textContent = ""; const names = (a) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : String(a[0]));
    if (!bad.length && !miss.length) { set("x-swap", `In this simulation this does not happen: the first search finds the right binaries.${ui.src === "paper" ? " It happens, for example, in simulation 34 with 12 binaries." : ""}`); return; }
    if (!bad.length || !miss.length) { set("x-swap", bad.length ? `In this simulation the first search finds all the true binaries, but also ${bad.length === 1 ? "a false one" : `${bad.length} false ones`}.` : `In this simulation the first search does not find ${miss.length === 1 ? "binary" : "binaries"} ${names(miss.map((a) => a[1] + 1))}.`); return; }
    const add = (Q) => { const s = new Float64Array(S.NDATA); for (const p of Q) L.signal(S, p).forEach((v, k) => { s[k] += v; }); return s; }, a = add(miss.map((q) => q[0])), b = add(bad), df = L.norm(a.map((v, k) => v - b[k])) / L.norm(a), { lo, hi, cutTo, x } = window_(), sp = (p) => cutTo(L.spectrum(S, p)), f = miss.map((q) => uHz(q[0][4])).concat(bad.map((p) => uHz(p[4]))), x0 = Math.max(lo, Math.min(...f) - 0.55), x1 = Math.min(hi, Math.max(...f) + 0.55), ya = sp(a), yb = sp(b), mx = 1.08 * Math.max(...ya, ...yb), W = box.clientWidth < 560 ? 470 : 720, h = 118, g = svg(box, W, 2 * h + 98, "Above the true binaries that are missing, below the false ones found in their place");
    set("x-swap", `In this simulation the first search does not find ${miss.length === 1 ? "binary" : "binaries"} ${names(miss.map((q) => q[1] + 1))}. In ${miss.length === 1 ? "its" : "their"} place it finds ${bad.length === 1 ? "a false binary" : `${bad.length} false binaries`}. ${i.chi2 / i.dof < 1.1 ? `The two sums (black lines) differ by only ${(100 * df).toFixed(0)}%, so what is left looks like noise in both cases.` : `The two sums (black lines) differ by ${(100 * df).toFixed(0)}%.`}`);
    [[miss.map((q) => [q[0], COL[q[1] % 24]]), ya, `True: ${miss.length === 1 ? "binary" : "binaries"} ${names(miss.map((q) => q[1] + 1))}, and ${miss.length === 1 ? "its signal" : "their sum"}`], [bad.map((p) => [p, "#6b7280"]), yb, `Found instead: ${bad.length === 1 ? "a false binary" : `${bad.length} false binaries, and their sum`}`]].forEach(([Q, y, t], r) => {
      const A = axes(g, { l: 40, t: 22 + r * (h + 30), w: W - 50, h }, [x0, x1], [0, mx], r ? `Frequency − ${baseName()} (µHz)` : null, null, { noX: !r, ny: 3 }), id = "cs" + r; title(g, 40, 15 + r * (h + 30), t); el("rect", { x: 40, y: 22 + r * (h + 30), width: W - 50, height: h }, el("clipPath", { id }, g)); const gg = el("g", { "clip-path": `url(#${id})` }, g); for (const [p, c] of Q) area(gg, x, sp(L.signal(S, p)), A, c, 0.33, 1.2); el("path", { d: poly(x, y, A.X, A.Y), fill: "none", stroke: INK, "stroke-width": 1.6 }, gg);
    });
  }
  const BLUES = [[245, 247, 251], [204, 219, 238], [138, 174, 214], [66, 119, 180], [18, 52, 105]], blue = (v) => { const x = Math.max(0, Math.min(1, v)) * 4, i = Math.min(3, Math.floor(x)); return BLUES[i].map((a, k) => a + (x - i) * (BLUES[i + 1][k] - a)); };
  function heat(r, hit) {                                      // height of the peak for every position of the grid, as a map of the sky
    const box = $("p-heat"); box.innerHTML = '<canvas width="720" height="360"></canvas>'; const cv = box.firstChild, x = cv.getContext("2d"), W = 720, H = 360, R = 172, img = x.createImageData(W, H), nl = S.sky.findIndex((p) => p[1] !== S.sky[0][1]), lat = S.sky.filter((_, i) => i % nl === 0).map((p) => p[1]), top = r.snr;
    for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
      const a = (u - W / 2) / R, b = (H / 2 - v) / R, o = 4 * (v * W + u); if (a * a / 4 + b * b > 1) continue; const zz = Math.sqrt(Math.max(0, 1 - (a * Math.SQRT2 / 4) ** 2 - (b * Math.SQRT2 / 2) ** 2));
      const lam = Math.PI + 2 * Math.atan2(zz * a * Math.SQRT2, 2 * (2 * zz * zz - 1)), be = Math.asin(Math.max(-1, Math.min(1, zz * b * Math.SQRT2))); let q = ((lam / TAU) % 1 + 1) % 1 * nl; const i0 = Math.floor(q) % nl, i1 = (i0 + 1) % nl, fi = q - Math.floor(q); let j = 0; while (j < lat.length - 2 && lat[j + 1] < be) j++; const fj = Math.max(0, Math.min(1, (be - lat[j]) / (lat[j + 1] - lat[j])));
      const s = (jj, ii) => r.sky[jj * nl + ii], val = (s(j, i0) * (1 - fi) + s(j, i1) * fi) * (1 - fj) + (s(j + 1, i0) * (1 - fi) + s(j + 1, i1) * fi) * fj, col = blue(val / top); img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0); x.strokeStyle = "#5b6472"; x.lineWidth = 1.6; x.beginPath(); x.ellipse(W / 2, H / 2, 2 * R, R, 0, 0, TAU); x.stroke(); const px = (l, b) => { const q = ham(l, b); return [W / 2 + R * q[0], H / 2 - R * q[1]]; };
    x.strokeStyle = "rgba(60,70,95,.25)"; x.lineWidth = 1; for (let l = 60; l < 360; l += 60) { x.beginPath(); for (let i = 0; i <= 60; i++) x.lineTo(...px(l / DEG, Math.PI * (i / 60 - 0.5))); x.stroke(); } for (let b = -60; b <= 60; b += 30) { x.beginPath(); for (let i = 0; i <= 90; i++) x.lineTo(...px(1e-6 + (TAU - 2e-6) * i / 90, b / DEG)); x.stroke(); }
    if (hit >= 0) { const [a, b] = px(F.truth[hit][6], F.truth[hit][7]); x.strokeStyle = "#fff"; x.lineWidth = 5; x.beginPath(); x.arc(a, b, 11, 0, TAU); x.stroke(); x.strokeStyle = "#C75B12"; x.lineWidth = 2.6; x.beginPath(); x.arc(a, b, 11, 0, TAU); x.stroke(); }
    const [a, b] = px(r.lam, r.beta); for (const [col, lw] of [["#fff", 6], ["#1d1d1f", 2.6]]) { x.strokeStyle = col; x.lineWidth = lw; x.beginPath(); x.moveTo(a - 9, b); x.lineTo(a + 9, b); x.moveTo(a, b - 9); x.lineTo(a, b + 9); x.stroke(); }
    legend("lg-heat", [[`<i class="ramp" style="background:linear-gradient(to right,${BLUES.map((c) => `rgb(${c})`).join(",")})"></i>`, "Darker: better"], ['<svg width="13" height="13" aria-hidden="true"><path d="M6.5 1V12M1 6.5H12" stroke="#1d1d1f" stroke-width="1.8"/></svg>', "Best position of the grid"]].concat(hit >= 0 ? [[icon.ring("#C75B12"), `True position of binary ${hit + 1}`]] : [[icon.ring("#fff"), ""]].slice(1)));
  }
  function drawAE() {
    const g = svg($("p-ae"), 560, 190, "The three signals X1, X2 and X3 use two arms of the triangle each"), V = [[0, -46], [44, 32], [-44, 32]];
    [0, 1, 2].forEach((k) => {
      const cx = 100 + 180 * k, cy = 82, q = V.map((v) => [cx + v[0], cy + v[1]]), o = [(k + 1) % 3, (k + 2) % 3]; el("path", { d: `M${q[o[0]]}L${q[o[1]]}`, stroke: "#c9ced6", "stroke-width": 1.6, "stroke-dasharray": "4 4" }, g);
      for (const j of o) { const a = q[k], b = q[j], dx = b[0] - a[0], dy = b[1] - a[1], m = Math.hypot(dx, dy), nx = -dy / m * 3.4, ny = dx / m * 3.4, u = (s, w) => [a[0] + dx * s + nx * w, a[1] + dy * s + ny * w], ar = (p, s) => { const ux = s * dx / m, uy = s * dy / m; return `M${p[0] - ux * 8 - uy * 4} ${p[1] - uy * 8 + ux * 4}L${p[0]} ${p[1]}L${p[0] - ux * 8 + uy * 4} ${p[1] - uy * 8 - ux * 4}`; }; for (const [w, s, e] of [[1, 1, 0.82], [-1, -1, 0.18]]) { el("path", { d: `M${u(0.17, w)}L${u(0.83, w)}`, stroke: "#C75B12", "stroke-width": 1.8, fill: "none" }, g); el("path", { d: ar(u(e, w), s), stroke: "#C75B12", "stroke-width": 1.8, fill: "none", "stroke-linecap": "round" }, g); } }
      q.forEach((p, j) => { el("circle", { cx: p[0], cy: p[1], r: 11, fill: j === k ? "#1F4E9E" : "#fff", stroke: "#1F4E9E", "stroke-width": 1.6 }, g); el("text", { x: p[0], y: p[1] + 4.5, "text-anchor": "middle", "font-size": 13, "font-weight": 600, fill: j === k ? "#fff" : "#1F4E9E", style: "font-family:var(--ui)" }, g, j + 1); }); const t = el("text", { x: cx, y: 140, "text-anchor": "middle", "font-size": 17, "font-style": "italic", fill: INK }, g, "X"); el("tspan", { "font-size": 12, dy: 4, "font-style": "normal" }, t, k + 1);
    });
    const f = el("text", { x: 280, y: 178, "text-anchor": "middle", "font-size": 16.5, fill: INK, class: "tx" }, g); f.innerHTML = 'A = (X₃ − X₁)/√2<tspan dx="34">E = (X₁ − 2X₂ + X₃)/√6</tspan>';
  }

  // ================================================================ controls
  function press(id, v) { document.querySelectorAll(`#${id} button`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === String(v)))); }
  const SL = { ps: (v) => `number ${v}`, n: (v) => v, width: (v) => `${v} µHz, ${(ui.width * 1e-6 * L.YR * ui.years / ui.n).toFixed(1)} bins each`, start: (v) => `${v} mHz`, lo: (v) => v, hi: (v) => v, mass: (v) => `${(+v).toFixed(2)} solar masses`, thr: (v) => (+v).toFixed(1), sig: (v) => { const x = 10 ** v, e = Math.floor(Math.log10(x) + 1e-9); return `${(x / 10 ** e).toFixed(1)} × 10${String(e).replace("-", "⁻").replace(/\d/g, (c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[c])} Hz/s`; }, pat: (v) => v };
  const typical = () => (ui.src === "paper" ? L.fdotOf(0.35, 3.002e-3) : L.fdotOf(ui.mass, ui.start * 1e-3 + ui.width * 0.5e-6));      // drift of a typical binary [Hz/s]
  function syncUI() {
    if (!ui.sigSet) ui.sig = Math.log10(2e-16 * typical() / L.fdotOf(0.35, 3.002e-3)); $("h-drift").hidden = ui.src === "paper" || typical() * (ui.years * L.YR) ** 2 < 1;
    press("src", ui.src); $("c-paper").hidden = ui.src !== "paper"; $("c-new").hidden = ui.src === "paper"; press("pn", ui.pn); press("years", ui.years); press("mode", ui.mode); press("nnoise", st.nnoise); press("nf", st.nf); $("ps").max = ui.pn === 12 ? 39 : 19; ui.ps = Math.min(ui.ps, +$("ps").max);
    for (const k in SL) { const e = $(k); e.value = ui[k]; e.style.setProperty("--p", 100 * (e.value - e.min) / (e.max - e.min) + "%"); $("v-" + k).textContent = SL[k](ui[k]); } manyText();
  }
  function setHash() { const h = ui.src === "paper" ? `field=${ui.pn}.${ui.ps}` : `n=${ui.n}&band=${ui.width}&f=${ui.start}&snr=${ui.lo}-${ui.hi}&mass=${ui.mass}&years=${ui.years}&seed=${ui.seed}`; history.replaceState(null, "", "#" + h); }
  function readHash() {
    const q = new URLSearchParams(location.hash.slice(1)), num = (k, lo, hi, d) => { const v = parseFloat(q.get(k)); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; }, f = (q.get("field") || "").split(".").map(Number);
    if ([4, 8, 12, 16, 20].includes(f[0]) && f[1] >= 0) { ui.src = "paper"; ui.pn = f[0]; ui.ps = Math.min(f[0] === 12 ? 39 : 19, Math.round(f[1])); } else if (q.get("n")) { ui.src = "new"; ui.n = Math.round(num("n", 1, 20, 12)); ui.width = num("band", 1, 6, 4); ui.start = num("f", 1, 5, 3); const s = (q.get("snr") || "").split("-").map(Number); if (s[0] >= 5 && s[1] <= 200 && s[1] > s[0]) [ui.lo, ui.hi] = s; ui.mass = num("mass", 0.2, 1.2, 0.35); ui.years = num("years", 1, 2, 1) >= 1.5 ? 2 : 1; ui.seed = Math.round(num("seed", 0, 1e9, 1)); }
  }
  function select(k, fly) { st.sel = k; const j = +k.slice(1); drawSpec(); drawTracks(); drawSky(); document.querySelectorAll("#t-fit tr[data-k]").forEach((r) => r.setAttribute("aria-selected", String(r.dataset.k === k))); drawDetail(); drawCard(); drawPar(); drawH(); drawDCrow(); if (fly !== false && sky && st.skymode === "3d") { const i = info(st.step), q = k[0] === "W" ? cur().P[j] : (cur().P[i.match.indexOf(j)] || F.truth[j]); if (q) sky.face(q[6], q[7]); } }
  let raf = 0; function drawAll() { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!rows().some((r) => r.key === st.sel)) st.sel = "T0"; verdict(); drawSteps(); drawSpec(); drawTracks(); drawSky(); drawTable(); drawDetail(); drawCard(); drawPar(); drawH(); drawDCrow(); drawCov(); }); }
  function seg(id, f) { $(id).addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && !b.disabled) f(b.dataset.v); }); }
  let deb = 0; const later = (f) => { clearTimeout(deb); deb = setTimeout(f, 220); };
  seg("src", (v) => { if (v !== ui.src) { ui.src = v; syncUI(); load(); } }); seg("pn", (v) => { ui.pn = +v; syncUI(); load(); }); seg("years", (v) => { ui.years = +v; syncUI(); load(); }); seg("mode", (v) => { ui.mode = v; syncUI(); if (st.running === "moves") moves(); verdict(); }); seg("nnoise", (v) => { st.nnoise = +v; press("nnoise", v); }); seg("nf", (v) => { st.nf = +v; press("nf", v); }); seg("skymode", setSky); seg("chan", setChan); seg("dcerr", (v) => { st.dcerr = +v; runDC(); }); const pickIt = (e) => { const r = e.target.closest("tr[data-u]"); if (!r) return; st.dcit = +r.dataset.u; drawDC(); }; $("t-its").addEventListener("click", pickIt); $("t-its").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); const u = e.target.closest("tr[data-u]"); pickIt(e); if (u) { const q = document.querySelector(`#t-its tr[data-u="${u.dataset.u}"]`); if (q) q.focus(); } } }); $("x-prev").onclick = () => { st.round--; showRound(); }; $("x-next").onclick = () => { st.round++; showRound(); };
  let wide = 0; addEventListener("resize", () => { clearTimeout(wide); wide = setTimeout(() => { if (st.hist.length && st.firstEnd) { drawAll(); drawTime(); showRound(); drawDC(); } }, 200); });
  for (const k in SL) $(k).addEventListener("input", (e) => { ui[k] = +e.target.value; if (k === "sig") ui.sigSet = true; if (k === "lo" && ui.hi < ui.lo + 5) ui.hi = Math.min(200, 5 * Math.ceil((ui.lo + 5) / 5)); if (k === "hi" && ui.lo > ui.hi - 5) ui.lo = Math.max(5, ui.hi - 5); syncUI(); if (k !== "pat") later(() => load(k === "thr" || k === "sig")); });
  $("again").onclick = () => { ui.seed = 1 + Math.floor(Math.random() * 1e6); load(); }; $("reset").onclick = () => { for (const k of ["thr", "mode", "pat"]) ui[k] = DEF[k]; ui.sigSet = false; syncUI(); load(true); }; $("go").onclick = moves; $("go-err").onclick = errors; $("go-many").onclick = many;
  $("step").addEventListener("input", (e) => { stopPlay(); st.step = +e.target.value; st.follow = st.step === st.hist.length - 1; drawAll(); });
  let playT = 0; const stopPlay = () => { clearInterval(playT); playT = 0; $("play").innerHTML = '<svg width="12" height="14" aria-hidden="true"><path d="M1 1L11 7L1 13Z" fill="currentColor"/></svg>'; $("play").setAttribute("aria-label", "Play the search"); };
  $("play").onclick = () => { if (playT) { stopPlay(); return; } if (st.step >= st.hist.length - 1) st.step = 0; st.follow = false; $("play").innerHTML = '<svg width="12" height="14" aria-hidden="true"><path d="M2 1V13M10 1V13" stroke="currentColor" stroke-width="3"/></svg>'; $("play").setAttribute("aria-label", "Pause"); drawAll(); playT = setInterval(() => { if (st.step >= st.hist.length - 1) { stopPlay(); st.follow = true; return; } st.step++; drawAll(); }, 750); };
  $("t-fit").addEventListener("click", (e) => { const r = e.target.closest("tr[data-k]"); if (r) select(r.dataset.k); }); $("t-fit").addEventListener("keydown", (e) => { const r = e.target.closest("tr[data-k]"); if (r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(r.dataset.k); } });
  $("c-cov").addEventListener("mousemove", (e) => covEvent(e)); $("c-cov").addEventListener("mouseleave", hideTip); $("c-cov").addEventListener("click", (e) => covEvent(e, true));
  $("zoomer").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || !sky) return; if (b.id === "spin") { sky.playing = !sky.playing; spin(); } else if (b.dataset.z === "0") sky.reset(); else sky.zoom(+b.dataset.z); });
  function spin() { const p = sky && sky.playing; $("spin").innerHTML = p ? '<svg width="12" height="12" aria-hidden="true"><path d="M3 1V11M9 1V11" stroke="currentColor" stroke-width="2.6"/></svg>' : '<svg width="12" height="12" aria-hidden="true"><path d="M2 1L11 6L2 11Z" fill="currentColor"/></svg>'; $("spin").setAttribute("aria-label", p ? "Pause LISA" : "Move LISA"); }
  addEventListener("hashchange", () => { if (!location.hash.includes("=")) return; readHash(); syncUI(); load(); });

  // ================================================================ start
  setChan("two");
  legend("lg-track", [[icon.band("#2176C7", 1), "Binaries found (thicker: stronger at that time)"], [icon.line(INK, "2 3", 1), "True ones"], [icon.line("#C75B12", "", 1.6), "Position of LISA in the 3D view"]]);
  legend("lg-sky", [[icon.ring("#dfe6f7"), "True position"], [icon.dot("#4AA8FF"), "Position found, with 1σ and 2σ errors at real size"], [icon.cross("#aeb6c8"), "False binary"]]); $("lg-sky").insertAdjacentHTML("afterbegin", "<span style=\"flex-basis:100%\" id=\"lg-note\"></span>"); $("lg-sky").insertAdjacentHTML("beforeend", `<span id="lg-cross" hidden><svg width="13" height="13" aria-hidden="true"><path d="M6.5 1V12M1 6.5H12" stroke="#fff" stroke-width="1.4"/></svg>True position in the boxes</span>`);
  drawAE(); readHash(); st.skymode = "3d"; syncUI(); setSky("3d");
  Promise.all([fetch("data/fields.json").then((r) => r.json()), fetch("data/fields.bin").then((r) => r.arrayBuffer())]).then(([index, buf]) => { const t = index.reduce((s, f) => s + f.n, 0); paper = { index, T: new Float64Array(buf, 0, 8 * t), D: new Float32Array(buf, 64 * t) }; load(); }).catch((e) => { console.error(e); $("verdict").innerHTML = "The data did not load<small>Reload the page, or serve the folder with a local web server.</small>"; });
  import("./sky3d.js").then(({ Sky3D }) => { sky = new Sky3D($("sky"), { onSelect: (k) => select(k, false), onTime: (u) => moveCursor(u * (S ? 1 : 1)) }); spin(); setSky(st.skymode); }).catch((e) => { console.warn("3D view not available", e); setSky("map"); $("skymode").hidden = true; });
  window.__lisagb = { st, ui, onSky, inSpace, view, get S() { return S; }, get F() { return F; }, info, covOf, get sky() { return sky; } };
})();
