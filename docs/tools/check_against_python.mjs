// Compares the page's fit (docs/lisagb.js) with lisa_binaries.py on the 40 fields of the paper with 12 binaries.
//     python docs/tools/make_page_data.py --reference && node docs/tools/check_against_python.mjs
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), L = createRequire(import.meta.url)("../lisagb.js");
const index = JSON.parse(fs.readFileSync(path.join(here, "../data/fields.json"))), ref = JSON.parse(fs.readFileSync(path.join(here, "reference.json")));
const buf = fs.readFileSync(path.join(here, "../data/fields.bin")), ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
const total = index.reduce((s, f) => s + f.n, 0), T = new Float64Array(ab, 0, 8 * total), D = new Float32Array(ab, 64 * total);
const S = L.setup(); let o = 0, same = 0, worst = 0, worstErr = 0, worstScore = 0, t0 = Date.now();
index.forEach((f, i) => {
  const truth = Array.from({ length: f.n }, (_, k) => T.slice(8 * (o + k), 8 * (o + k) + 8)); o += f.n; if (f.n !== 12) return;
  const d = Float64Array.from(D.subarray(1024 * i, 1024 * (i + 1))), r = ref.find((x) => x.seed === f.seed);
  const P = L.addBinaries(S, d, [], { threshold: 7, nmax: 28 }), right = L.recovered(S, P, truth).count;
  const ok = P.length === r.first.length && right === r.right && Math.abs(L.score(S, d, P) - r.score) < 0.05; if (ok) same++;
  else console.log("field", f.seed, "page", P.length, right, L.score(S, d, P).toFixed(2), "python", r.first.length, r.right, r.score.toFixed(2));
  const q = L.differentialCorrection(S, d, truth); worstScore = Math.max(worstScore, Math.abs(q.cost + 96 * Math.log(1024) - r.fit_score));
  q.P.forEach((p, k) => p.forEach((v, j) => { const s = r.errors[8 * k + j], x = Math.abs(v - r.fit[k][j]); worst = Math.max(worst, (j === 6 ? Math.min(x, 2 * Math.PI - x) : x) / s); worstErr = Math.max(worstErr, Math.abs(Math.sqrt(q.cov[(8 * k + j) * 97]) / s - 1)); }));
});
console.log(`first pass: ${same} of ${ref.length} simulations end with the same solution`);
console.log(`joint fit from the true values: largest difference ${worst.toExponential(1)} sigma, errors within ${worstErr.toExponential(1)}, score within ${worstScore.toExponential(1)}`);
console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s`);
