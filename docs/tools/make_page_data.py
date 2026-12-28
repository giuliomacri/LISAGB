"""Writes the simulated fields of the paper for the page: docs/data/fields.bin and docs/data/fields.json.

fields.bin holds first the true parameters of all the fields (Float64, 8 per binary, sorted by frequency),
then their data (Float32, [Re A, Im A, Re E, Im E], 256 samples each). fields.json lists the fields in the same
order. With --reference it also writes the first pass of the 40 fields with 12 binaries, computed with
lisa_binaries.py, for check_against_python.mjs.

    python docs/tools/make_page_data.py [--reference]
"""
import json, pathlib, sys
import numpy as np
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import lisa_binaries as G

FIELDS = [(4, 20), (8, 20), (12, 40), (16, 20), (20, 20)]                    # binaries, number of fields
truths, data, index, ref = [], [], [], []
for n, count in FIELDS:
    for seed in range(count):
        truth, d = G.simulate(n, np.random.default_rng([n, seed]))
        truth = truth[np.argsort(truth[:, 4])]
        truths.append(truth); index.append({"n": n, "seed": seed})
        data.append(np.stack([d[0].real, d[0].imag, d[1].real, d[1].imag]).astype("<f4"))
        if n == 12 and "--reference" in sys.argv:
            P, cov = G.add_binaries(d, np.empty((0, 8)), None, 7.0, 28)
            Q, C, _ = G.differential_correction(d, truth)
            ref.append({"seed": seed, "first": P.tolist(), "score": G.score(d, P), "right": len(G.recovered(P, truth)),
                        "fit": Q.tolist(), "errors": np.sqrt(np.diag(C)).tolist(), "fit_score": G.score(d, Q)})
out = ROOT/"docs/data"; out.mkdir(exist_ok=True)
with open(out/"fields.bin", "wb") as f:
    for t in truths: f.write(t.astype("<f8").tobytes())
    for x in data: f.write(x.tobytes())
json.dump(index, open(out/"fields.json", "w"), separators=(",", ":"))
if ref: json.dump(ref, open(ROOT/"docs/tools/reference.json", "w"), separators=(",", ":"))
print(len(index), "fields,", sum(len(t) for t in truths), "binaries,", (out/"fields.bin").stat().st_size, "bytes")
