/* Web worker of the page: one job at a time, with the engine in lisagb.js. */
importScripts("lisagb.js");
const L = self.LISAGB; let key = "", S = null;
self.onmessage = ({ data: m }) => {
  const k = JSON.stringify(m.cfg); if (k !== key) { S = L.setup(m.cfg); key = k; }
  const post = (x) => self.postMessage(Object.assign({ id: m.id }, x)), opt = m.opt || {};
  if (m.cmd === "first") {
    let it = 0; const P = L.addBinaries(S, m.d, [], { threshold: opt.threshold, nmax: opt.nmax, onStep: (Q, snr, n) => { it += n; post({ step: { P: Q, snr, it: n } }); } });
    post({ done: { P, score: L.score(S, m.d, P) } });
  } else if (m.cmd === "move") {
    const { P, removed } = L.groupMove(S, m.d, m.P, L.makeRng(m.seed), opt); post({ done: { P, removed, score: P.length ? L.score(S, m.d, P) : Infinity } });
  } else if (m.cmd === "field") {
    let f = m.field; if (!f) f = L.simulate(S, m.n, L.makeRng(m.seed), m.sim); const t0 = performance.now(), o = Object.assign({ rng: L.makeRng(m.seed + 1), onTry: (P, x) => { let c; if (P !== last) { c = [P.length, L.recovered(S, P, f.truth).count]; last = P; } self.postMessage({ id: m.id, progress: { x, c } }); } }, opt); let last = null;
    const r = L.solve(S, f.d, o), A = L.recovered(S, r.first, f.truth).count, B = L.recovered(S, r.P, f.truth).count, t = L.differentialCorrection(S, f.d, f.truth, { noCov: true });
    post({ done: { first: [r.first.length, A], final: [r.P.length, B], n: f.truth.length, excess: r.score - L.score(S, f.d, t.P), tries: r.tries, ms: performance.now() - t0 } });
  } else if (m.cmd === "noise") {
    const y = L.model(S, m.truth), rng = L.makeRng(m.seed), n = 8 * m.truth.length, out = new Float64Array(m.count * n);
    for (let i = 0; i < m.count; i++) {
      const d = y.map((v) => v + rng.normal()), f0 = m.truth.map((p) => p[5] + S.sigFdot * rng.normal()), q = L.differentialCorrection(S, d, m.truth, { f0, noCov: true });
      q.P.forEach((p, j) => p.forEach((v, c) => { let x = v - m.truth[j][c]; if (c === 6) x = ((x + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; out[i * n + 8 * j + c] = x; }));
      if (i % 5 === 4) post({ progress: 5 });
    }
    post({ done: { x: out, count: m.count } });
  } else if (m.cmd === "round") {
    post({ done: L.oneRound(S, m.d, m.P, m.opt.threshold) });
  } else if (m.cmd === "truth") {
    post({ done: { score: L.score(S, m.d, L.differentialCorrection(S, m.d, m.truth, { noCov: true }).P) } });
  } else if (m.cmd === "linear") {
    const rng = L.makeRng(m.seed); post({ done: { j: m.j, lin: L.linearity(S, [m.p], rng, 300), phys: L.linearity(S, [m.p], rng, 300, true) } });
  }
};
