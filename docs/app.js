/* Page of LISAGB: settings, runs in web workers, plots. The physics and the fit are in lisagb.js. */
(function () {
  "use strict";
  const L = window.LISAGB, DEG = 180 / Math.PI, TAU = 2 * Math.PI, $ = (id) => document.getElementById(id), NS = "http://www.w3.org/2000/svg", INK = "#1d1d1f";
  // colours of the binaries, in order of frequency: on white, and brighter for the dark sky
  const COL = ["#1F4E9E", "#D1495B", "#00798C", "#C77C02", "#6A3D9A", "#2E8B57", "#8F5A00", "#2176C7", "#E4572E", "#0F8B8D", "#C2185B", "#5A31D6", "#6B84B8", "#8E2F42", "#4C9FAA", "#A8690A", "#9470B8", "#5FA67C", "#5F3D05", "#5D9BD3", "#A83A18", "#3F6F70", "#D85F92", "#8B72E8"];
  const COLD = ["#5B8DEF", "#FF6B7F", "#25C2D1", "#FFB23E", "#B07BEA", "#4CC98A", "#D9A35B", "#4AA8FF", "#FF8156", "#2FD3C0", "#FF5FA2", "#9A7BFF", "#9FB6E8", "#E08296", "#7FD3DD", "#F2C67A", "#CFA9F0", "#93DDB3", "#C9A774", "#9ACBF5", "#F0A184", "#8CC9C9", "#F59BC2", "#BFAEFA"];
  const WRONG = "#8b909b", fmt = (v, d) => (isFinite(v) ? v.toFixed(d).replace(/^-(?=[0.]*$)/, "").replace("-", "−") : "–"), wrap = (x) => ((x + Math.PI) % TAU + TAU) % TAU - Math.PI;
  const DEF = { src: "paper", pn: 12, ps: 34, n: 12, width: 4, start: 3, lo: 12, hi: 60, mass: 0.35, years: 1, thr: 7, sig: Math.log10(2e-16), mode: "group", pat: 100, seed: 1 };
  const ui = Object.assign({}, DEF), st = { hist: [], step: 0, sel: "T0", pair: [0, 1], running: null, follow: true, nnoise: 300, nf: 20, time: 0.12 };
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

  // ================================================================ the field and its fit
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
  function load(keepSel) {                              // new data or new settings: first pass from the start
    pool.stop(); st.running = null; bases = null; const cfg = cfgOf(); S = L.setup(cfg);
    F = ui.src === "paper" ? paperField(ui.pn, ui.ps) : L.simulate(S, ui.n, L.makeRng(ui.seed), { snrMin: ui.lo, snrMax: Math.max(ui.hi, ui.lo + 1), mass: ui.mass });
    F.snr = F.truth.map((p) => L.norm(L.signal(S, p))); st.hist = []; st.follow = true; st.done = false; st.tries = st.fails = 0; if (!keepSel || +st.sel.slice(1) >= F.truth.length) { st.sel = "T0"; st.pair = [0, 1]; }
    $("err-out").hidden = true; $("s-err").textContent = ""; bar("prog-err", null); setHash(); st.t0 = performance.now(); st.running = "first"; const run = (st.run = {});
    pushStep({ P: [], kind: "start" });
    pool.run({ cmd: "first", cfg, d: F.d, opt: optOf(F.truth.length) }, { onStep: (s) => run === st.run && pushStep({ P: s.P, kind: "add", snr: s.snr, it: s.it }) })
      .then(() => { if (run !== st.run) return; st.firstEnd = st.hist.length - 1; st.running = null; st.ms = performance.now() - st.t0; drawAll(); });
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
    const i = info(st.step), n = cur().P.length, N = F.truth.length, w = n - i.count; let t, s;
    if (cur().kind === "start") { t = `${N} binaries to find`; s = "Only the data, before the search"; }
    else { t = `${i.count} of ${N} binaries found${w ? `, ${w} wrong` : ""}`; s = st.running === "first" ? "First pass: adding the strongest binary that is left" : st.running === "moves" ? `Group moves: ${st.tries} attempts, ${st.fails} in a row without gain` : st.done ? `Finished after ${st.tries} attempts, ${(st.ms / 1000).toFixed(0)} s` : st.tries && st.step === st.hist.length - 1 ? `Stopped after ${st.tries} attempts` : st.step === st.hist.length - 1 ? `First pass finished in ${(st.ms / 1000).toFixed(1)} s` : "Step of the search"; }
    $("verdict").innerHTML = `${t}<small>${s}</small>`; const b = $("go"); b.textContent = st.running === "moves" ? "Stop" : st.done ? "Search again" : ui.mode === "one" ? "Run the single moves" : "Run the group moves"; b.disabled = st.running === "first"; if (st.running !== "moves") bar("prog", null);
  }
  function drawSteps() {
    const r = $("step"); r.max = st.hist.length - 1; r.value = st.step; r.style.setProperty("--p", (st.hist.length > 1 ? 100 * st.step / (st.hist.length - 1) : 0) + "%"); const h = cur(), i = info(st.step);
    const k = h.kind === "start" ? "Data only" : h.kind === "add" ? `Binary ${st.step} added (signal-to-noise ratio ${h.snr.toFixed(1)}), all corrected together in ${h.it} step${h.it === 1 ? "" : "s"}` : `${h.removed} binar${h.removed === 1 ? "y" : "ies"} taken out and found again (attempt ${h.tries})`;
    $("v-step").textContent = `Step ${st.step} of ${st.hist.length - 1}. ${k}. χ² per degree of freedom ${(i.chi2 / i.dof).toFixed(2)}`;
  }
  function specBase() {                                 // spectra that do not change with the step
    if (!bases) bases = { f: Array.from(L.spectrumFreq(S), uHz), d: L.spectrum(S, F.d) }; return bases;
  }
  const colOf = (j, dark) => (j < 0 ? (dark ? "#aeb6c8" : WRONG) : (dark ? COLD : COL)[j % 24]);
  const keyOf = (i) => { const j = info(st.step).match[i]; return j >= 0 ? "T" + j : "W" + i; };
  function drawSpec() {
    const B = specBase(), nar = $("p-spec").clientWidth < 560, W = nar ? 470 : 860, H = 330, i = info(st.step), P = cur().P, g = svg($("p-spec"), W, H, "Spectrum of the data, of each fitted binary and of what is left"), lo = -0.35 * Math.max(1, S.F0 / 3e-3), hi = S.width * 1e6 - lo, a = { l: 48, t: 8, w: W - 58, h: 190 }, c = { l: 48, t: 214, w: W - 58, h: 74 };
    const k0 = B.f.findIndex((v) => v >= lo), k1 = B.f.findIndex((v) => v > hi), rng = (y) => Array.from(y).slice(k0, k1 < 0 ? undefined : k1), x = rng(B.f), y = rng(B.d), mx = 1.08 * Math.max(3, ...y); const A = axes(g, a, [lo, hi], [0, mx], null, "Amplitude (noise = 1)", { noX: true });
    const sp = P.map((p) => rng(L.spectrum(S, L.signal(S, p)))), od = P.map((_, k) => k).sort((u, v) => Math.max(...sp[v]) - Math.max(...sp[u]));
    for (const k of od) {
      const s = sp[k], c0 = colOf(i.match[k]), key = keyOf(k), on = key === st.sel; let u = s.findIndex((v) => v > 0.12), v = s.length - 1; while (v > u && s[v] <= 0.12) v--; if (u < 0) continue; const q = poly(x.slice(u, v + 1), s.slice(u, v + 1), A.X, A.Y);
      const e = el("path", { d: `${q}L${A.X(x[v])},${A.Y(0)}L${A.X(x[u])},${A.Y(0)}Z`, fill: c0, "fill-opacity": on ? 0.62 : 0.34, stroke: c0, "stroke-width": on ? 2.2 : 1.1, style: "cursor:pointer" }, g); e.onclick = () => select(key); e.onmousemove = (ev) => showTip(ev, tipOf(k)); e.onmouseleave = hideTip;
    }
    el("path", { d: poly(x, y, A.X, A.Y), fill: "none", stroke: INK, "stroke-width": 1.1, "pointer-events": "none" }, g);
    const z = rng(L.spectrum(S, i.r)), m2 = Math.max(3.2, 1.08 * Math.max(...z)), R = axes(g, c, [lo, hi], [0, m2], `Frequency − ${baseName()} (µHz)`, "Left", { ny: 2 }); el("path", { d: `${poly(x, z, R.X, R.Y)}L${R.X(x[x.length - 1])},${R.Y(0)}L${R.X(x[0])},${R.Y(0)}Z`, fill: "#8A93A3", "fill-opacity": 0.3, stroke: "#5b6472", "stroke-width": 1 }, g); el("line", { x1: R.X(lo), x2: R.X(hi), y1: R.Y(1), y2: R.Y(1), stroke: INK, "stroke-width": 0.8, "stroke-dasharray": "5 3" }, g);
  }
  function tipOf(k) { const i = info(st.step), p = cur().P[k], j = i.match[k]; return `<b>${j >= 0 ? "Binary " + (j + 1) : "Wrong binary"}</b><br>${fmt(uHz(p[4]), 3)} µHz above ${baseName()}, SNR ${i.snr[k].toFixed(0)}`; }
  let cursor = null;
  function drawTracks() {
    const W = 520, H = 440, b = { l: 52, t: 8, w: W - 84, h: H - 60 }, g = svg($("p-track"), W, H, "Frequency received from each binary during the observation"), P = cur().P, i = info(st.step), Y0 = S.years, n = 160, t = Array.from({ length: n + 1 }, (_, k) => Y0 * k / n), w = S.width * 1e6, m = 0.35 * Math.max(1, S.F0 / 3e-3), A = axes(g, b, [0, 12 * Y0], [-m, w + m], "Time (months)", `Frequency − ${baseName()} (µHz)`, { xt: Y0 === 2 ? [0, 6, 12, 18, 24] : [0, 2, 4, 6, 8, 10, 12] });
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
    const box = $("map"), W = 520, H = Math.max(480, Math.round(W * (box.clientHeight || 440) / (box.clientWidth || 390))), g = svg(box, W, H, "Map of the whole sky with the true and the fitted positions, and one enlargement for each binary"), R = 86, cy0 = 60 + R * Math.SQRT2, X = (v) => W / 2 + v * R * 1.0, Y = (v) => cy0 - v * R; g.style.height = "100%";
    const line = (pts, a) => el("path", Object.assign({ d: pts.map(([l, b], k) => { const q = ham(l, b); return (k ? "L" : "M") + X(q[0]).toFixed(1) + "," + Y(q[1]).toFixed(1); }).join(""), fill: "none" }, a), g), e = 1e-6, seq = (f) => Array.from({ length: 91 }, (_, k) => f(k / 90));
    line(seq((t) => [e, Math.PI * (t - 0.5)]).concat(seq((t) => [TAU - e, Math.PI * (0.5 - t)])), { stroke: "#7f8fb8", "stroke-width": 1.3, fill: "rgba(110,140,220,.07)" });
    for (let b = -60; b <= 60; b += 30) line(seq((t) => [e + (TAU - 2 * e) * t, b / DEG]), { stroke: "#8fa3cf", "stroke-width": b ? 0.6 : 1.1, opacity: b ? 0.4 : 0.8 });
    for (let l = 60; l < 360; l += 60) line(seq((t) => [l / DEG, Math.PI * (t - 0.5)]), { stroke: "#8fa3cf", "stroke-width": 0.6, opacity: 0.4 });
    for (const [l, a] of [[0, "end"], [180, "middle"], [360, "start"]]) { const q = ham(l ? (l === 360 ? TAU - e : Math.PI) : e, 0); el("text", { x: X(q[0]) + (l === 180 ? 0 : l ? 6 : -6), y: l === 180 ? Y(-Math.SQRT1_2 * 1.42) + 14 : Y(0) + 4, "text-anchor": l === 180 ? "middle" : a, "font-size": 12, fill: "#8d99b8" }, g, l + "°"); }
    for (const b of [-60, -30, 30, 60]) { const q = ham(e, b / DEG); el("text", { x: X(q[0]) - 5, y: Y(q[1]) + 4, "text-anchor": "end", "font-size": 12, fill: "#8d99b8" }, g, (b + "°").replace("-", "−")); }
    const contour = (q, X1, Y1) => q.map(([l, b], k) => (k ? "L" : "M") + X1(l, b).toFixed(2) + "," + Y1(l, b).toFixed(2)).join("") + "Z", mark = (it, x, y, on, r) => {
      if (it.kind === "true") return el("circle", { cx: x, cy: y, r: on ? r + 2 : r, fill: "transparent", stroke: on ? "#fff" : "#dfe6f7", "stroke-width": on ? 1.8 : 1.1 }, g); if (it.kind === "wrong") return el("path", { d: `M${x - 4} ${y - 4}L${x + 4} ${y + 4}M${x + 4} ${y - 4}L${x - 4} ${y + 4}`, stroke: on ? "#fff" : "#aeb6c8", "stroke-width": 2, "stroke-linecap": "round" }, g); return el("circle", { cx: x, cy: y, r: 1.8, fill: it.color }, g); };
    for (const it of items) {
      const [x, y] = ham(it.lam, it.beta).map((v, k) => (k ? Y(v) : X(v))), on = it.key === st.sel, pick = (m) => { m.style.cursor = "pointer"; m.onclick = () => select(it.key); }, lim = (b) => Math.max(-1.57, Math.min(1.57, b));
      if (it.kind === "found") for (const [q, o] of [[it.e2, 0.4], [it.e1, 0.9]]) el("path", { d: contour(q, (l, b) => X(ham(l, lim(b))[0]), (l, b) => Y(ham(l, lim(b))[1])), fill: it.color, opacity: o }, g); pick(mark(it, x, y, on, 5)); if (it.kind === "found") pick(el("text", { x: x + 8, y: y - 7, "font-size": on ? 16 : 13, "font-weight": 600, fill: it.color }, g, it.label));
    }
    // enlargements around the true positions, all with the same width in degrees
    const n = F.truth.length, nc = n <= 6 ? Math.max(3, n) : n <= 12 ? 6 : 8, nr = Math.ceil(n / nc), y0 = cy0 + R * Math.SQRT2 + 48, c = Math.min((W - 32) / nc, (H - y0 - 6) / nr), x0 = (W - c * nc) / 2, sz = c - 6, by = {}; for (const it of items) if (it.kind === "found") by[it.key] = it;
    const ext = Object.values(by).map((it) => { const t = F.truth[+it.key.slice(1)]; return Math.max(...it.e2.map(([l, b]) => Math.max(Math.abs(wrap(l - t[6]) * Math.cos(t[7])), Math.abs(b - t[7])))) * DEG; }).sort((a, b) => a - b), h = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15].find((v) => v >= 1.05 * (ext.length ? ext[ext.length - 1] : 5)) || 20;
    el("text", { x: x0 + 3, y: y0 - 10, "font-size": 12.5, fill: "#aab4cc" }, g, `Each binary, in a box ${2 * h}° wide`);
    F.truth.forEach((t, j) => {
      const u = x0 + (j % nc) * c + 3, v = y0 + Math.floor(j / nc) * c, it = by["T" + j], on = st.sel === "T" + j, k = sz / (2 * h), X1 = (l) => u + sz / 2 + wrap(l - t[6]) * Math.cos(t[7]) * DEG * k, Y1 = (l, b) => v + sz / 2 - (b - t[7]) * DEG * k, id = "zc" + j; el("rect", { x: u, y: v, width: sz, height: sz }, el("clipPath", { id }, g));
      const q = el("g", { "clip-path": `url(#${id})`, style: "cursor:pointer" }, g); q.onclick = () => select("T" + j); el("rect", { x: u, y: v, width: sz, height: sz, rx: 5, fill: "rgba(140,165,230,.08)", stroke: on ? "#fff" : "rgba(143,163,207,.45)", "stroke-width": on ? 2.4 : 1 }, q);
      if (it) for (const [w, o] of [[it.e2, 0.35], [it.e1, 0.75]]) el("path", { d: contour(w, X1, Y1), fill: it.color, opacity: o }, q); const a = u + sz / 2, b = v + sz / 2; el("path", { d: `M${a - 5} ${b}H${a + 5}M${a} ${b - 5}V${b + 5}`, stroke: "#fff", "stroke-width": 1.3 }, q); if (it) el("circle", { cx: X1(it.lam), cy: Y1(0, it.beta), r: 1.8, fill: it.color, stroke: "#0b1020", "stroke-width": 0.5 }, q);
      el("text", { x: u + 5, y: v + 14, "font-size": 12, "font-weight": 600, fill: it ? it.color : "#8d99b8" }, q, j + 1); if (!it) el("text", { x: a, y: v + sz - 7, "text-anchor": "middle", "font-size": 10.5, fill: "#8d99b8" }, q, sz > 64 ? "not found" : "–");
    });
  }
  function drawSky() { const it = skyItems(); $("lg-cross").hidden = st.skymode !== "map"; if (st.skymode === "3d" && sky) sky.update(it, st.sel); if (st.skymode === "map") drawMap(it); }
  function setSky(m) { st.skymode = m; press("skymode", m); $("sky").hidden = m !== "3d"; $("map").hidden = m !== "map"; $("zoomer").hidden = m !== "3d"; if (sky) { sky.hidden = m !== "3d"; sky.size(); } if (S) drawSky(); }

  // ================================================================ table and details
  const errOf = (k, c) => covOf(st.step).sd[8 * k + c];
  function rows() { const i = info(st.step), a = F.truth.map((_, j) => ({ j, k: i.match.indexOf(j), key: "T" + j })); i.match.forEach((j, k) => { if (j < 0) a.push({ j: -1, k, key: "W" + k }); }); return a; }
  function drawTable() {
    const P = cur().P, i = info(st.step), z = [], f8 = 8 * Math.log(S.NDATA);
    const cell = (v, e, t, d) => `${v === null ? '<span class="miss">–</span>' : `${fmt(v, d)} <span class="pm">± ${fmt(e, d)}</span>`}<span class="tv">${t === null ? "&nbsp;" : fmt(t, d)}</span>`;
    const body = rows().map(({ j, k, key }) => {
      const p = k >= 0 ? P[k] : null, t = j >= 0 ? F.truth[j] : null, C = p && covOf(st.step); if (p && t) for (let c = 0; c < 8; c++) z.push(Math.abs((c === 6 ? wrap(p[c] - t[c]) : p[c] - t[c]) / C.sd[8 * k + c])); const dl = p && t ? t[6] + wrap(p[6] - t[6]) : p && p[6];
      return `<tr data-k="${key}" tabindex="0" aria-selected="${key === st.sel}"><td><i class="dot" style="background:${colOf(j)}"></i>${j >= 0 ? j + 1 : "Wrong"}<span class="tv">&nbsp;</span></td>` + `<td>${cell(p && uHz(p[4]), p && errOf(k, 4) * 1e6, t && uHz(t[4]), 4)}</td><td>${cell(p && dl * DEG, p && errOf(k, 6) * DEG, t && t[6] * DEG, 1)}</td><td>${cell(p && p[7] * DEG, p && errOf(k, 7) * DEG, t && t[7] * DEG, 1)}</td><td>${cell(p && p[5] * 1e16, p && errOf(k, 5) * 1e16, t && t[5] * 1e16, 1)}</td>` + `<td>${p ? i.snr[k].toFixed(1) : '<span class="miss">–</span>'}<span class="tv">${t ? F.snr[j].toFixed(1) : "&nbsp;"}</span></td><td>${p ? `<span class="${j < 0 ? "bad" : ""}">${i.overlap[k].toFixed(3)}</span>` : '<span class="miss">not found</span>'}<span class="tv">&nbsp;</span></td></tr>`;
    }).join("");
    $("t-fit").innerHTML = `<thead><tr><th>Binary</th><th>Frequency − ${baseName()}<br>(µHz)</th><th>Longitude<br>(deg)</th><th>Latitude<br>(deg)</th><th>Drift ḟ<br>(10⁻¹⁶ Hz/s)</th><th>Signal-to-noise<br>ratio</th><th>Overlap with<br>the true signal</th></tr></thead><tbody>${body}</tbody>`;
    const n = P.length; $("facts").innerHTML = [[`${i.count} of ${F.truth.length}`, "binaries found"], [n - i.count, "wrong binaries"], [i.chi2.toFixed(0), `χ² with ${i.dof} degrees of freedom`], [(i.chi2 / i.dof).toFixed(3), "χ² per degree of freedom"], [i.score.toFixed(1), `score (${f8.toFixed(1)} per binary)`], [8 * n, `parameters, ${S.NDATA} data`], [z.length ? Math.max(...z).toFixed(1) + "σ" : "–", "largest difference from the truth"]].map(([a, b]) => `<div><b>${a}</b>${b}</div>`).join("");
    $("s-fit").textContent = `Step ${st.step} of ${st.hist.length - 1}`;
  }
  function drawDetail() {
    const box = $("detail"), row = rows().find((r) => r.key === st.sel) || rows()[0]; box.textContent = ""; if (!row) return; const { j, k } = row, p = k >= 0 ? cur().P[k] : null, t = j >= 0 ? F.truth[j] : null, c = colOf(j), C = covOf(st.step), q = p || t, name = j >= 0 ? `Binary ${j + 1}` : "Wrong binary";
    // position, at real scale
    const A0 = document.createElement("div"); A0.innerHTML = `<h3>${name}: position</h3><div id="zoom"></div>`; box.appendChild(A0); const W = 230, g = svg(A0.lastChild, W, W + 16, "Position error of the selected binary"), cb = Math.cos(q[7]); let h = 2; const e = p ? [2, 1].map((m) => ellipse(C.c, C.n, 8 * k, p, m).map(([l, b]) => [wrap(l - (t || p)[6]) * cb * DEG, (b - (t || p)[7]) * DEG])) : []; if (e[0]) h = Math.max(...e[0].flat().map(Math.abs), 0.2) * 1.15; h = Math.min(h, 60);
    const b = { l: 40, t: 6, w: W - 48, h: W - 48 }, ax = axes(g, b, [h, -h].reverse(), [-h, h], "Longitude × cos β (deg)", "Latitude (deg)", { nx: 4, ny: 4, fs: 11, yo: 28 }); el("rect", { x: b.l, y: b.t, width: b.w, height: b.h }, el("clipPath", { id: "clip-z" }, g)); const gg = el("g", { "clip-path": "url(#clip-z)" }, g);
    e.forEach((u, m) => el("path", { d: poly(u.map((v) => v[0]), u.map((v) => v[1]), ax.X, ax.Y) + "Z", fill: c, "fill-opacity": m ? 0.42 : 0.2 }, gg)); if (p) el("circle", { cx: ax.X(t ? wrap(p[6] - t[6]) * cb * DEG : 0), cy: ax.Y(t ? (p[7] - t[7]) * DEG : 0), r: 3.4, fill: c }, gg); if (t) el("path", { d: `M${ax.X(0) - 7} ${ax.Y(0)}H${ax.X(0) + 7}M${ax.X(0)} ${ax.Y(0) - 7}V${ax.Y(0) + 7}`, stroke: INK, "stroke-width": 1.4 }, gg);
    const l1 = document.createElement("div"); l1.className = "legend"; l1.innerHTML = `<span>${icon.dot(c)}Fit, 1σ and 2σ</span>${t ? '<span><svg width="13" height="13" aria-hidden="true"><path d="M6.5 1V12M1 6.5H12" stroke="#1d1d1f" stroke-width="1.4"/></svg>True</span>' : ""}`; A0.appendChild(l1);
    // amplitude in the two channels
    const A1 = document.createElement("div"); A1.innerHTML = `<h3>Amplitude in channels A and E</h3><div></div>`; box.appendChild(A1); const g1 = svg(A1.lastChild, 420, 246, "Amplitude of the signal in channels A and E during the observation"), N = S.N, amp = (v, ch) => { const s = L.signal(S, v); return Array.from({ length: N / 4 + 1 }, (_, u) => { const x = Math.min(N - 1, 4 * u); return Math.hypot(s[2 * N * ch + x], s[2 * N * ch + N + x]); }); }, tt = Array.from({ length: N / 4 + 1 }, (_, u) => 12 * 4 * u / 256), cur4 = [p, t].filter(Boolean).flatMap((v) => [amp(v, 0), amp(v, 1)]), mx = 1.08 * Math.max(...cur4.flat()), a1 = axes(g1, { l: 54, t: 6, w: 356, h: 194 }, [0, 12 * S.years], [0, mx], "Time (months)", "Amplitude (noise = 1)", { nx: 6, yo: 40 });
    [0, 1].forEach((ch) => { if (p) el("path", { d: poly(tt, amp(p, ch), a1.X, a1.Y), fill: "none", stroke: ch ? "#C75B12" : "#1F4E9E", "stroke-width": 2 }, g1); if (t) el("path", { d: poly(tt, amp(t, ch), a1.X, a1.Y), fill: "none", stroke: ch ? "#7A3405" : "#0F2A5C", "stroke-width": 1.3, "stroke-dasharray": "4 3" }, g1); }); const l2 = document.createElement("div"); l2.className = "legend"; l2.innerHTML = `<span>${icon.line("#1F4E9E", "", 2.4)}A</span><span>${icon.line("#C75B12", "", 2.4)}E</span>${t ? `<span>${icon.line(INK, "4 3", 1.3)}True</span>` : ""}`; A1.appendChild(l2);
    // orbit, from the covariance of c+ and cx
    const A2 = document.createElement("div"); box.appendChild(A2); let r = ""; const pt = t && L.toPhysical(t);
    if (p) {
      const o = 8 * k, m = [0, 1, 2, 3], ph = L.toPhysical(p), dr = L.orbitSamples(p, m.map((u) => m.map((v) => C.c[(o + u) * C.n + o + v])), L.makeRng(5), 3000), near = (v, per, x0) => x0 + ((v - x0 + per / 2) % per + per) % per - per / 2;
      const line = (nm, v, tr, un, d) => { v.sort((x, y) => x - y); const q = (f) => fmt(v[Math.floor(f * v.length)], d); return `<tr><td>${nm}</td><td>${q(0.5)}${un}</td><td>${q(0.16)} to ${q(0.84)}${un}</td><td>${tr === null ? "–" : fmt(tr, d) + un}</td></tr>`; }, psi = ph[2] * DEG, phi = ((ph[3] * DEG) % 180 + 180) % 180;
      r = line("Amplitude", dr.map((x) => x[0]), pt && pt[0], "", 2) + line("Inclination", dr.map((x) => x[1] * DEG), pt && pt[1] * DEG, "°", 0) + line("Polarisation (mod 90°)", dr.map((x) => near(x[2] * DEG, 90, psi)), pt && near(pt[2] * DEG, 90, psi), "°", 0) + line("Phase (mod 180°)", dr.map((x) => near(x[3] * DEG, 180, phi)), pt && near(pt[3] * DEG, 180, phi), "°", 0);
    } else r = `<tr><td>Inclination</td><td class="miss">not found</td><td></td><td>${fmt(pt[1] * DEG, 0)}°</td></tr>`;
    A2.innerHTML = `<h3>Orbit of the binary</h3><div class="scroll"><table class="t"><thead><tr><th></th><th>Median</th><th>68% interval</th><th>True</th></tr></thead><tbody>${r}</tbody></table></div><p class="note">Computed from <span class="math">c<sub>+</sub></span>, <span class="math">c<sub>×</sub></span> and their covariance, with every orientation equally likely. When an orbit is seen nearly from its pole, a change of inclination can be compensated by the amplitude, and a change of polarisation by the phase, so these intervals get wide.</p>`;
  }

  // ================================================================ covariance matrix
  const RB = ["#053061", "#2166ac", "#4393c3", "#92c5de", "#d1e5f0", "#f7f7f7", "#fddbc7", "#f4a582", "#d6604d", "#b2182b", "#67001f"].map((h) => [1, 3, 5].map((o) => parseInt(h.slice(o, o + 2), 16)));
  const rb = (v) => { const x = Math.max(0, Math.min(1, (v + 1) / 2)) * 10, i = Math.min(9, Math.floor(x)), f = x - i; return RB[i].map((a, k) => Math.round(a + f * (RB[i + 1][k] - a))); };
  const PN = ["Re c₊", "Im c₊", "Re c×", "Im c×", "f", "ḟ", "λ", "β"], PNL = ["Re c₊", "Im c₊", "Re c×", "Im c×", "frequency", "drift", "longitude", "latitude"];
  $("cbar").style.background = `linear-gradient(to right, ${RB.map((c) => `rgb(${c})`).join(",")})`;
  let covMap = null;
  function drawCov() {
    const C = covOf(st.step), cv = $("c-cov"), x = cv.getContext("2d"), W = cv.width; x.clearRect(0, 0, W, W); covMap = null; if (!C) { $("p-pair").textContent = ""; $("h-pair").textContent = ""; $("n-cov").textContent = "The matrix appears when the first binary is added."; return; }
    const i = info(st.step), nb = C.n / 8, od = cur().P.map((p, k) => [p[4], k]).sort((a, b) => a[0] - b[0]).map((a) => a[1]), M = 44, s = (W - M - 4) / C.n, name = (k) => (i.match[k] >= 0 ? String(i.match[k] + 1) : "×"), R = (a, b) => { const u = 8 * od[a >> 3] + (a & 7), v = 8 * od[b >> 3] + (b & 7); return C.c[u * C.n + v] / (C.sd[u] * C.sd[v]); };
    for (let a = 0; a < C.n; a++) for (let b = 0; b < C.n; b++) { x.fillStyle = `rgb(${rb(R(a, b))})`; const x0 = Math.round(M + b * s), y0 = Math.round(M + a * s); x.fillRect(x0, y0, Math.round(M + (b + 1) * s) - x0, Math.round(M + (a + 1) * s) - y0); }
    x.strokeStyle = "#aab0bc"; x.lineWidth = 1; x.beginPath(); for (let k = 0; k <= nb; k++) { const v = Math.round(M + 8 * k * s) + 0.5; x.moveTo(M, v); x.lineTo(M + C.n * s, v); x.moveTo(v, M); x.lineTo(v, M + C.n * s); } x.stroke();
    x.font = `700 ${nb > 16 ? 19 : 23}px -apple-system, "Segoe UI", Arial`; x.textBaseline = "middle"; od.forEach((k, q) => { x.fillStyle = colOf(i.match[k]); x.textAlign = "center"; x.fillText(name(k), M + (8 * q + 4) * s, M - 20); x.textAlign = "right"; x.fillText(name(k), M - 9, M + (8 * q + 4) * s); });
    let [a, b] = st.pair.map((v) => Math.min(v, nb - 1)); const strong = []; for (let u = 0; u < nb; u++) for (let v = 0; v < u; v++) { let m = 0, w = 0; for (let p = 0; p < 8; p++) for (let q = 0; q < 8; q++) { const r = R(8 * u + p, 8 * v + q); if (Math.abs(r) > Math.abs(m)) { m = r; w = [p, q]; } } strong.push([Math.abs(m), m, u, v, w]); } strong.sort((u, v) => v[0] - u[0]);
    if (st.autoPair !== false && strong.length) { a = strong[0][3]; b = strong[0][2]; st.pair = [a, b]; }
    x.strokeStyle = INK; x.lineWidth = 3; for (const [u, v] of a === b ? [[a, a]] : [[a, a], [a, b], [b, a], [b, b]]) x.strokeRect(M + 8 * v * s, M + 8 * u * s, 8 * s, 8 * s); covMap = { M, s, n: C.n, od, R, name, nb };
    // zoom on one or two binaries
    const id = a === b ? [a] : [a, b], n = 8 * id.length, G = 430, l = 50, u0 = (G - l - 4) / n, g = svg($("p-pair"), G, G, "Correlations of the selected binaries"), cl = (q) => colOf(i.match[od[q]]); const wr = (q) => i.match[od[q]] < 0, called = (q) => (wr(q) ? "a wrong binary" : name(od[q])); $("h-pair").textContent = id.length === 1 ? (wr(a) ? "Wrong binary" : `Binary ${name(od[a])}`) : wr(a) && wr(b) ? "Two wrong binaries" : wr(a) || wr(b) ? `Binary ${name(od[wr(a) ? b : a])} and a wrong one` : `Binaries ${name(od[a])} and ${name(od[b])}`;
    for (let p = 0; p < n; p++) { const bp = id[p >> 3], c0 = cl(bp); el("text", { x: l - 6, y: l + (p + 0.5) * u0 + 4, "text-anchor": "end", "font-size": 12.5, fill: c0, class: "tx" }, g, PN[p & 7]); el("text", { transform: `translate(${l + (p + 0.5) * u0 + 4},${l - 6}) rotate(-90)`, "font-size": 12.5, fill: c0, class: "tx" }, g, PN[p & 7]);
      for (let q = 0; q < n; q++) { const bq = id[q >> 3], r = R(8 * bp + (p & 7), 8 * bq + (q & 7)), e = el("rect", { x: l + q * u0, y: l + p * u0, width: u0 + 0.4, height: u0 + 0.4, fill: `rgb(${rb(r)})` }, g); e.onmousemove = (ev) => showTip(ev, `${PNL[p & 7]} of ${name(od[bp])}, ${PNL[q & 7]} of ${name(od[bq])}<br><b>${fmt(r, 2)}</b>`); e.onmouseleave = hideTip; if (n === 8) el("text", { x: l + (q + 0.5) * u0, y: l + (p + 0.5) * u0 + 4, "text-anchor": "middle", "font-size": 12, fill: Math.abs(r) > 0.55 ? "#fff" : INK, "pointer-events": "none" }, g, fmt(r, 2)); } }
    for (let k = 0; k <= id.length; k++) { const v = l + 8 * k * u0; el("path", { d: `M${l} ${v}H${l + n * u0}M${v} ${l}V${l + n * u0}`, stroke: INK, "stroke-width": 1.2 }, g); }
    const off = strong.length ? strong[0] : null; $("n-cov").innerHTML = off ? `Strongest correlation between two different binaries: <b>${fmt(off[1], 2)}</b>, between ${PNL[off[4][1]]} of ${called(off[3])} and ${PNL[off[4][0]]} of ${called(off[2])}. Select a block of the matrix to see it here. Errors of binaries that overlap in frequency are correlated. For the others the matrix is close to zero.` : "Add a second binary to see how the errors of two binaries depend on each other.";
  }
  function covEvent(e, click) {
    if (!covMap) return; const b = $("c-cov").getBoundingClientRect(), k = $("c-cov").width / b.width, q = Math.floor(((e.clientX - b.left) * k - covMap.M) / covMap.s), p = Math.floor(((e.clientY - b.top) * k - covMap.M) / covMap.s); if (p < 0 || q < 0 || p >= covMap.n || q >= covMap.n) { hideTip(); return; }
    if (click) { st.autoPair = false; st.pair = [Math.min(p >> 3, q >> 3), Math.max(p >> 3, q >> 3)]; drawCov(); return; } const { od, name, R } = covMap; showTip(e, `${PNL[p & 7]} of ${name(od[p >> 3])}, ${PNL[q & 7]} of ${name(od[q >> 3])}<br><b>${fmt(R(p, q), 2)}</b>`);
  }

  // ================================================================ tests of the errors
  let errRun = null;
  async function errors() {
    if (errRun) { errRun.stop = true; errRun = null; pool.stop(); bar("prog-err", null); $("go-err").textContent = "Run the test"; return; }
    if (st.running) moves(); const run = (errRun = {}), n = st.nnoise, cfg = cfgOf(), T = F.truth.map((p) => Array.from(p)), nb = T.length, per = Math.ceil(n / POOL / 2); $("go-err").textContent = "Stop"; let dn = 0; const tot = n + nb * 4; bar("prog-err", 0);
    const jobs = []; for (let i = 0, left = n; left > 0; i++) { const c = Math.min(per, left); left -= c; jobs.push(pool.run({ cmd: "noise", cfg, truth: T, count: c, seed: 1000 + i }, { onProgress: (k) => { dn += k; bar("prog-err", dn / tot); } })); }
    const lin = T.map((p, j) => pool.run({ cmd: "linear", cfg, p, j, seed: 50 + j }).then((r) => { dn += 4; bar("prog-err", dn / tot); return r; })); const R = await Promise.all(jobs), Q = await Promise.all(lin); if (run !== errRun) return; errRun = null; bar("prog-err", null); $("go-err").textContent = "Run the test";
    const C = L.covariance(L.normalEquations(S, L.model(S, F.truth), F.truth)), m = 8 * nb, sd = Array.from({ length: m }, (_, k) => Math.sqrt(C[k * m + k])), X = R.flatMap((r) => Array.from({ length: r.count }, (_, i) => r.x.subarray(i * m, (i + 1) * m))); $("err-out").hidden = false; drawErr(X, sd, Q);
  }
  function drawErr(X, sd, Q) {
    const m = sd.length, n = X.length, groups = [["c₊, c×", [0, 1, 2, 3], "#8F5A00"], ["f", [4], "#00798C"], ["ḟ", [5], "#C2185B"], ["λ", [6], "#6A3D9A"], ["β", [7], "#2176C7"]], g = svg($("p-hist"), 460, 330, "Histograms of the normalised errors"), b = { l: 58, t: 6, w: 392, h: 276 }, nb = 40, lo = -4, hi = 4, rowH = b.h / 5; let inside = 0, all = 0;
    const X0 = (v) => b.l + (v - lo) / (hi - lo) * b.w; el("rect", { x: X0(-1), y: b.t, width: X0(1) - X0(-1), height: b.h, fill: "#8A93A3", opacity: 0.13 }, g);
    groups.forEach(([nm, cs, col], r) => {
      const h = new Float64Array(nb); let tot = 0; for (const x of X) for (let j = 0; j < m; j += 8) for (const c of cs) { const z = x[j + c] / sd[j + c]; tot++; all++; if (Math.abs(z) < 1) inside++; const k = Math.floor((z - lo) / (hi - lo) * nb); if (k >= 0 && k < nb) h[k]++; }
      const y0 = b.t + (r + 1) * rowH, sc = (rowH * 0.86) / 0.42, w = (hi - lo) / nb; let d = `M${X0(lo)} ${y0}`; h.forEach((v, k) => { const y = y0 - sc * v / tot / w; d += `L${X0(lo + k * w).toFixed(1)} ${y.toFixed(1)}L${X0(lo + (k + 1) * w).toFixed(1)} ${y.toFixed(1)}`; }); el("path", { d: d + `L${X0(hi)} ${y0}Z`, fill: col, "fill-opacity": 0.5, stroke: col, "stroke-width": 1 }, g);
      let e = ""; for (let k = 0; k <= 100; k++) { const v = lo + (hi - lo) * k / 100; e += (k ? "L" : "M") + X0(v).toFixed(1) + " " + (y0 - sc * Math.exp(-v * v / 2) / Math.sqrt(TAU)).toFixed(1); } el("path", { d: e, fill: "none", stroke: INK, "stroke-width": 1.4 }, g); el("line", { x1: b.l, x2: b.l + b.w, y1: y0, y2: y0, stroke: "#c9ced6", "stroke-width": 0.8 }, g); el("text", { x: b.l - 8, y: y0 - 5, "text-anchor": "end", "font-size": 15, fill: col, class: "tx" }, g, nm);
    });
    for (let v = lo; v <= hi; v++) el("text", { x: X0(v), y: b.t + b.h + 17, "text-anchor": "middle", "font-size": 12, fill: INK }, g, String(v).replace("-", "−")); el("text", { x: b.l + b.w / 2, y: b.t + b.h + 38, "text-anchor": "middle", "font-size": 13, fill: INK }, g, "(estimate − truth) / predicted error");
    const ratio = sd.map((s, k) => { let a = 0, q = 0; for (const x of X) { a += x[k]; q += x[k] ** 2; } a /= n; return Math.sqrt((q / n - a * a) * n / (n - 1)) / s; }), mean = ratio.reduce((a, v) => a + v, 0) / m, band = 2 / Math.sqrt(2 * n), top = Math.max(1.3, Math.max(...ratio) + 0.05), bot = Math.min(0.7, Math.min(...ratio) - 0.05), g2 = svg($("p-ratio"), 460, 330, "Real scatter of each parameter over its predicted error"), B = { l: 48, t: 6, w: 402, h: 276 }, N = m / 8, A = axes(g2, B, [0.3, N + 0.7], [bot, top], "Binary", "Scatter / prediction", { xt: Array.from({ length: N }, (_, k) => k + 1).filter((k) => N < 14 || k % 2), yo: 36 });
    el("rect", { x: B.l, y: A.Y(1 + band), width: B.w, height: A.Y(1 - band) - A.Y(1 + band), fill: "#8A93A3", opacity: 0.2 }, g2); el("line", { x1: B.l, x2: B.l + B.w, y1: A.Y(1), y2: A.Y(1), stroke: INK, "stroke-width": 1 }, g2);
    ratio.forEach((r, k) => { const c = groups.find((q) => q[1].includes(k & 7)), e = el("circle", { cx: A.X((k >> 3) + 1 + ((k & 7) - 3.5) * 0.075), cy: A.Y(r), r: 3.2, fill: c[2] }, g2); e.onmousemove = (ev) => showTip(ev, `Binary ${(k >> 3) + 1}, ${PNL[k & 7]}<br><b>${r.toFixed(2)}</b>`); e.onmouseleave = hideTip; });
    // linear approximation
    const g3 = svg($("p-lin"), 460, 300, "Test of the linear approximation against the inclination"), inc = F.truth.map((p) => { const i = L.toPhysical(p)[1] * DEG; return Math.min(i, 180 - i); }), v = Q.flatMap((q) => [q.lin, q.phys]).map((x) => Math.log10(Math.max(x, 1e-9))), y0 = Math.min(-4.3, Math.min(...v) - 0.4), y1 = Math.max(1.3, Math.max(...v) + 0.4), yt = []; for (let k = Math.ceil(y0); k <= y1; k += y1 - y0 > 9 ? 2 : 1) yt.push(k); const sup = (k) => "10" + String(k).replace("-", "⁻").replace(/\d/g, (c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[c]);
    const A3 = axes(g3, { l: 52, t: 6, w: 398, h: 246 }, [-2, 92], [y0, y1], "Inclination (deg; 0 = seen from the pole)", "|ln r| for 90% of directions", { xt: [0, 30, 60, 90], yt, yf: sup, yo: 40 }); el("line", { x1: A3.X(-2), x2: A3.X(92), y1: A3.Y(-1), y2: A3.Y(-1), stroke: INK, "stroke-width": 1.1, "stroke-dasharray": "5 3" }, g3);
    Q.forEach((q) => { for (const [x, c, sq, t] of [[q.phys, "#C75B12", 0, "amplitude, inclination, polarisation, phase"], [q.lin, "#1F4E9E", 1, "c₊ and c×"]]) { const X1 = A3.X(inc[q.j]), Y1 = A3.Y(Math.log10(Math.max(x, 1e-9))), e = sq ? el("rect", { x: X1 - 3.5, y: Y1 - 3.5, width: 7, height: 7, fill: c }, g3) : el("circle", { cx: X1, cy: Y1, r: 4, fill: c }, g3); e.onmousemove = (ev) => showTip(ev, `Binary ${q.j + 1} with ${t}<br><b>${x.toPrecision(2)}</b>`); e.onmouseleave = hideTip; } }); el("text", { x: 442, y: 26, "text-anchor": "end", "font-size": 13, fill: "#B24A08" }, g3, "● amplitude, inclination, polarisation, phase"); el("text", { x: 442, y: 44, "text-anchor": "end", "font-size": 13, fill: "#1F4E9E" }, g3, "■ c₊ and c×");
    $("s-err").textContent = `${n} realisations: ${(100 * inside / all).toFixed(1)}% of the errors within 1σ (68.3% expected), scatter over prediction ${mean.toFixed(3)} on average`;
  }

  // ================================================================ many fields
  let manyRun = null; const PAPER = { 4: [100, 100, 20, 100, 100, 20, 20], 8: [96, 94, 17, 100, 100, 20, 20], 12: [90, 86, 20, 99, 98, 35, 40], 16: [79, 74, 3, 96, 96, 15, 20], 20: [78, 76, 2, 92, 93, 10, 20] };
  function manyText() {
    const n = ui.src === "paper" ? ui.pn : ui.n; $("n-many").textContent = `Runs the whole search on several fields and counts how often it finds the right answer. ${ui.src === "paper" ? `It uses the tested fields with ${n} binaries` : "It draws new fields with the settings above"} and the fit settings above. A field is right when all its binaries are found and none is wrong. With many binaries one field can take more than a minute.`; $("s-many").textContent = "";
    const mx = ui.src === "paper" ? (n === 12 ? 40 : 20) : 40; document.querySelectorAll("#nf button").forEach((b) => { b.disabled = +b.dataset.v > mx; b.style.opacity = b.disabled ? 0.35 : 1; }); if (st.nf > mx) { st.nf = mx; press("nf", mx); }
  }
  async function many() {
    if (manyRun) { manyRun = null; pool.stop(); bar("prog-many", null); $("go-many").textContent = "Run the fields"; return; }
    if (st.running) moves(); const run = (manyRun = {}), K = st.nf, cfg = cfgOf(), isP = ui.src === "paper", n = isP ? ui.pn : ui.n, box = $("fields"), seed0 = ui.seed; $("go-many").textContent = "Stop"; box.hidden = $("lg-many").hidden = false; $("many-out").hidden = false; box.textContent = ""; const t0 = performance.now(), res = [], frac = new Array(K).fill(0); bar("prog-many", 0);
    const bt = Array.from({ length: K }, (_, i) => { const b = document.createElement("button"); b.type = "button"; b.textContent = isP ? i : i + 1; b.className = i < POOL ? "w" : ""; b.onclick = () => { if (isP) { ui.src = "paper"; ui.pn = n; ui.ps = i; } else ui.seed = seed0 + i; if (manyRun) many(); syncUI(); load(); scrollTo({ top: 0, behavior: "smooth" }); }; box.appendChild(b); return b; });
    const table = () => { const k = res.length, s = (f) => res.reduce((a, r) => a + f(r), 0), pc = (a, b) => (b ? (100 * a / b).toFixed(0) + "%" : "–"), ok = (r, q) => r[q][0] === r.n && r[q][1] === r.n, P = isP && PAPER[n];
      const row = (nm, q, o) => `<tr><td>${nm}</td><td>${pc(s((r) => r[q][1]), s((r) => r.n))}</td><td>${pc(s((r) => r[q][1]), s((r) => r[q][0]))}</td><td>${s((r) => ok(r, q))} of ${k}</td>${P ? `<td>${P[o]}%</td><td>${P[o + 1]}%</td><td>${P[o + 2]} of ${P[6]}</td>` : ""}</tr>`; const stuck = res.filter((r) => !ok(r, "final"));
      $("t-many").innerHTML = `<thead>${P ? '<tr><th></th><th colspan="3" style="text-align:center">This run</th><th colspan="3" style="text-align:center">Python program</th></tr>' : ""}<tr><th></th><th>True binaries found</th><th>Fitted binaries that are real</th><th>Fields right</th>${P ? "<th>Found</th><th>Real</th><th>Fields right</th>" : ""}</tr></thead><tbody>${row("First pass", "first", 0)}${row(ui.mode === "one" ? "After the single moves" : "After the group moves", "final", 3)}</tbody>`;
      const el1 = (performance.now() - t0) / 1000, done = frac.reduce((q, v) => q + v, 0) / K; $("s-many").textContent = `${k} of ${K} fields, ${el1.toFixed(0)} s` + (k < K && el1 > 4 && done > 0.02 ? `, about ${Math.ceil(el1 / done * (1 - done))} s left` : "") + (k === K && stuck.length ? `. In ${stuck.filter((r) => r.excess > 1).length} of the ${stuck.length} wrong fields the true solution has a better score: the search got stuck` : ""); };
    table(); const tick = setInterval(() => (run === manyRun ? table() : clearInterval(tick)), 1000);
    await Promise.all(bt.map((b, i) => pool.run({ cmd: "field", cfg, n, field: isP ? paperField(n, i) : null, seed: isP ? 1 : seed0 + i, sim: { snrMin: ui.lo, snrMax: Math.max(ui.hi, ui.lo + 1), mass: ui.mass }, opt: optOf(n) }, { onProgress: ({ x, c }) => { if (run !== manyRun) return; frac[i] = Math.max(frac[i], 0.95 * x); if (c) b.className = "t " + (c[0] === n && c[1] === n ? "a" : "c"); bar("prog-many", frac.reduce((q, v) => q + v, 0) / K); } }).then((r) => {
      if (run !== manyRun) return; res.push(r); frac[i] = 1; const a = r.first[0] === r.n && r.first[1] === r.n, f = r.final[0] === r.n && r.final[1] === r.n; b.className = a && f ? "a" : f ? "b" : "c"; b.title = `First pass: ${r.first[1]} of ${r.n} found, ${r.first[0] - r.first[1]} wrong. End: ${r.final[1]} found, ${r.final[0] - r.final[1]} wrong.`; const nx = bt.find((q) => q.className === ""); if (nx) nx.className = "w"; bar("prog-many", frac.reduce((q, v) => q + v, 0) / K); table();
    }))); if (run === manyRun) { manyRun = null; bar("prog-many", null); $("go-many").textContent = "Run the fields"; }
  }

  // ================================================================ what A and E are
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
  function select(k, fly) { st.sel = k; const j = +k.slice(1); drawSpec(); drawTracks(); drawSky(); document.querySelectorAll("#t-fit tr[data-k]").forEach((r) => r.setAttribute("aria-selected", String(r.dataset.k === k))); drawDetail(); if (fly !== false && sky && st.skymode === "3d") { const i = info(st.step), q = k[0] === "W" ? cur().P[j] : (cur().P[i.match.indexOf(j)] || F.truth[j]); if (q) sky.face(q[6], q[7]); } }
  let raf = 0; function drawAll() { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!rows().some((r) => r.key === st.sel)) st.sel = "T0"; verdict(); drawSteps(); drawSpec(); drawTracks(); drawSky(); drawTable(); drawDetail(); drawCov(); }); }
  function seg(id, f) { $(id).addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && !b.disabled) f(b.dataset.v); }); }
  let deb = 0; const later = (f) => { clearTimeout(deb); deb = setTimeout(f, 220); };
  seg("src", (v) => { if (v !== ui.src) { ui.src = v; syncUI(); load(); } }); seg("pn", (v) => { ui.pn = +v; syncUI(); load(); }); seg("years", (v) => { ui.years = +v; syncUI(); load(); }); seg("mode", (v) => { ui.mode = v; syncUI(); if (st.running === "moves") moves(); verdict(); }); seg("nnoise", (v) => { st.nnoise = +v; press("nnoise", v); }); seg("nf", (v) => { st.nf = +v; press("nf", v); }); seg("skymode", setSky);
  for (const k in SL) $(k).addEventListener("input", (e) => { ui[k] = +e.target.value; if (k === "sig") ui.sigSet = true; if (k === "lo" && ui.hi < ui.lo + 5) ui.hi = Math.min(200, 5 * Math.ceil((ui.lo + 5) / 5)); if (k === "hi" && ui.lo > ui.hi - 5) ui.lo = Math.max(5, ui.hi - 5); syncUI(); if (k !== "pat") later(() => load(k === "thr" || k === "sig")); });
  $("again").onclick = () => { ui.seed = 1 + Math.floor(Math.random() * 1e6); load(); }; $("reset").onclick = () => { for (const k of ["thr", "mode", "pat"]) ui[k] = DEF[k]; ui.sigSet = false; syncUI(); load(true); }; $("go").onclick = moves; $("go-err").onclick = errors; $("go-many").onclick = many;
  $("step").addEventListener("input", (e) => { stopPlay(); st.step = +e.target.value; st.follow = st.step === st.hist.length - 1; drawAll(); });
  let playT = 0; const stopPlay = () => { clearInterval(playT); playT = 0; $("play").innerHTML = '<svg width="12" height="14" aria-hidden="true"><path d="M1 1L11 7L1 13Z" fill="currentColor"/></svg>'; $("play").setAttribute("aria-label", "Play the search"); };
  $("play").onclick = () => { if (playT) { stopPlay(); return; } if (st.step >= st.hist.length - 1) st.step = 0; st.follow = false; $("play").innerHTML = '<svg width="12" height="14" aria-hidden="true"><path d="M2 1V13M10 1V13" stroke="currentColor" stroke-width="3"/></svg>'; $("play").setAttribute("aria-label", "Pause"); drawAll(); playT = setInterval(() => { if (st.step >= st.hist.length - 1) { stopPlay(); st.follow = true; return; } st.step++; drawAll(); }, 750); };
  $("t-fit").addEventListener("click", (e) => { const r = e.target.closest("tr[data-k]"); if (r) select(r.dataset.k); }); $("t-fit").addEventListener("keydown", (e) => { const r = e.target.closest("tr[data-k]"); if (r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(r.dataset.k); } });
  $("c-cov").addEventListener("mousemove", (e) => covEvent(e)); $("c-cov").addEventListener("mouseleave", hideTip); $("c-cov").addEventListener("click", (e) => covEvent(e, true));
  $("zoomer").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || !sky) return; if (b.id === "spin") { sky.playing = !sky.playing; spin(); } else if (b.dataset.z === "0") sky.reset(); else sky.zoom(+b.dataset.z); });
  function spin() { const p = sky && sky.playing; $("spin").innerHTML = p ? '<svg width="12" height="12" aria-hidden="true"><path d="M3 1V11M9 1V11" stroke="currentColor" stroke-width="2.6"/></svg>' : '<svg width="12" height="12" aria-hidden="true"><path d="M2 1L11 6L2 11Z" fill="currentColor"/></svg>'; $("spin").setAttribute("aria-label", p ? "Pause LISA" : "Move LISA"); }
  addEventListener("hashchange", () => { readHash(); syncUI(); load(); });

  // ================================================================ start
  legend("lg-spec", [[icon.line(INK), "Data"], [icon.band("#2176C7"), "Each binary of the fit"], [icon.band(WRONG), "Wrong binary"], [icon.line("#5b6472"), "What is left after the fit"], [icon.line(INK, "5 3", 1), "Noise level"]]);
  legend("lg-track", [[icon.band("#2176C7", 1), "Fit, thicker when the signal is stronger"], [icon.line(INK, "2 3", 1), "True"], [icon.line("#C75B12", "", 1.6), "Position of LISA in the 3D view"]]);
  legend("lg-sky", [[icon.ring("#dfe6f7"), "True position"], [icon.dot("#4AA8FF"), "Fit, with 1σ and 2σ errors at real size"], [icon.cross("#aeb6c8"), "Wrong binary"]]); $("lg-sky").insertAdjacentHTML("beforeend", `<span id="lg-cross" hidden><svg width="13" height="13" aria-hidden="true"><path d="M6.5 1V12M1 6.5H12" stroke="#fff" stroke-width="1.4"/></svg>True position in the boxes</span>`);
  drawAE(); readHash(); st.skymode = "3d"; syncUI(); setSky("3d");
  Promise.all([fetch("data/fields.json").then((r) => r.json()), fetch("data/fields.bin").then((r) => r.arrayBuffer())]).then(([index, buf]) => { const t = index.reduce((s, f) => s + f.n, 0); paper = { index, T: new Float64Array(buf, 0, 8 * t), D: new Float32Array(buf, 64 * t) }; load(); }).catch((e) => { console.error(e); $("verdict").innerHTML = "The data did not load<small>Reload the page, or serve the folder with a local web server.</small>"; });
  import("./sky3d.js").then(({ Sky3D }) => { sky = new Sky3D($("sky"), { onSelect: (k) => select(k, false), onTime: (u) => moveCursor(u * (S ? 1 : 1)) }); spin(); setSky(st.skymode); }).catch((e) => { console.warn("3D view not available", e); setSky("map"); $("skymode").hidden = true; });
  window.__lisagb = { st, ui, get S() { return S; }, get F() { return F; }, info, covOf, get sky() { return sky; } };
})();
