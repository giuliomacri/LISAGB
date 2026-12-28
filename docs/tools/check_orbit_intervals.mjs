// How often the 68% intervals of amplitude, inclination, polarisation and phase contain the true value.
// node docs/tools/check_orbit_intervals.mjs [number of binaries]
import { createRequire } from "node:module";
const L = createRequire(import.meta.url)("../lisagb.js"), count = +process.argv[2] || 500, S = L.setup({ years: 1, centre: 3.002e-3, width: 4e-6, sigFdot: 2e-16 }), rng = L.makeRng(7), four = [0, 1, 2, 3];
const near = (v, period, x0) => x0 + ((v - x0 + period / 2) % period + period) % period - period / 2, inside = (v, t) => { v.sort((a, b) => a - b); return t >= v[Math.floor(0.16 * v.length)] && t <= v[Math.floor(0.84 * v.length)]; };
const ok = [0, 0, 0, 0];
for (let i = 0; i < count; i++) {
  const { truth: [t], d } = L.simulate(S, 1, rng, { snrMin: 12, snrMax: 60, mass: 0.35 }), { P: [p], cov } = L.differentialCorrection(S, d, [t], {}), x = L.toPhysical(p), y = L.toPhysical(t);
  const q = L.orbitSamples(p, four.map((a) => four.map((b) => cov[8 * a + b])), rng, 3000);
  ok[0] += inside(q.map((s) => s[0]), y[0]); ok[1] += inside(q.map((s) => s[1]), y[1]); ok[2] += inside(q.map((s) => near(s[2], Math.PI / 2, x[2])), near(y[2], Math.PI / 2, x[2])); ok[3] += inside(q.map((s) => near(s[3], Math.PI, x[3])), near(y[3], Math.PI, x[3]));
}
["amplitude", "inclination", "polarisation (mod 90 deg)", "phase (mod 180 deg)"].forEach((n, k) => console.log(n.padEnd(28), (100 * ok[k] / count).toFixed(1) + "% (68% expected)"));
