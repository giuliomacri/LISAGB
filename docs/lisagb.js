/* LISAGB engine: simulation and joint fit of overlapping Galactic binaries in LISA data.
 * JavaScript version of lisa_binaries.py, with the same equations, grid, thresholds and stopping rules.
 * It runs in the page, in a web worker and in Node. All times are in seconds, distances in light seconds.
 *
 * Data and signals are real vectors of length 4N: [Re A, Im A, Re E, Im E], N samples each,
 * in units of the noise (every real number has noise sigma = 1).
 * Fit parameters of one binary: Re c+, Im c+, Re cx, Im cx, f, fdot, lam, beta.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LISAGB = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const YR = 365.25 * 86400, C = 299792458, R_C = 499.004784, L_C = 2.5e9 / C;
  const ECC = L_C / (2 * Math.sqrt(3) * R_C), RATE = 256, EDGE = 2e-7, PAD = 2, TAU = 2 * Math.PI;
  const { sin, cos, sqrt, abs, floor, PI } = Math;

  // ---------------------------------------------------------------- random numbers
  function makeRng(seed) {                              // xoshiro128**, seeded with splitmix32
    let z = seed >>> 0;
    const next = () => { z = (z + 0x9e3779b9) >>> 0; let t = z ^ (z >>> 16); t = Math.imul(t, 0x21f0aaad); t ^= t >>> 15; t = Math.imul(t, 0x735a2d97); return (t ^ (t >>> 15)) >>> 0; };
    let a = next(), b = next(), c = next(), d = next(), spare = null;
    const u32 = () => {
      const t0 = Math.imul(b, 5), r = Math.imul((t0 << 7) | (t0 >>> 25), 9) >>> 0, t = b << 9;
      c ^= a; d ^= b; b ^= c; a ^= d; c ^= t; d = (d << 11) | (d >>> 21); return r;
    };
    const uniform = (lo = 0, hi = 1) => lo + (hi - lo) * ((u32() >>> 5) * 67108864 + (u32() >>> 6)) / 9007199254740992;
    const normal = () => {
      if (spare !== null) { const s = spare; spare = null; return s; }
      const r = sqrt(-2 * Math.log(1 - uniform())), t = TAU * uniform(); spare = r * sin(t); return r * cos(t);
    };
    return { uniform, normal, integer: (lo, hi) => lo + floor(uniform() * (hi - lo)) };
  }

  // ---------------------------------------------------------------- observation time, band, orbit, search grid
  function setup(opt = {}) {
    const years = opt.years || 1, F0 = opt.centre || 3.002e-3, width = opt.width || 4e-6;
    const N = Math.round(RATE * years), S = { years, F0, width, N, NDATA: 4 * N, sigFdot: opt.sigFdot || 2e-16 };
    S.band = [F0 - width / 2, F0 + width / 2]; S.TOBS = years * YR;
    S.tm = new Float64Array(N); S.cx = new Float64Array(N); S.cy = new Float64Array(N);
    S.sc = [0, 1, 2].map(() => [0, 1, 2].map(() => new Float64Array(N)));
    for (let k = 0; k < N; k++) {
      const t = k * YR / RATE, al = TAU * t / YR;
      S.tm[k] = t - S.TOBS / 2; S.cx[k] = R_C * cos(al); S.cy[k] = R_C * sin(al);
      for (let i = 0; i < 3; i++) {
        const q = TAU * i / 3;
        S.sc[i][0][k] = 0.5 * ECC * R_C * (cos(2 * al - q) - 3 * cos(q));
        S.sc[i][1][k] = 0.5 * ECC * R_C * (sin(2 * al - q) - 3 * sin(q));
        S.sc[i][2][k] = -sqrt(3) * ECC * R_C * cos(al - q);
      }
    }
    const nlam = Math.round(60 * F0 / 3.002e-3), nlat = Math.round(11 * F0 / 3.002e-3), up = [];
    for (let i = 0; i < nlat; i++) up.push(Math.acos(1 + (0.08 - 1) * i / (nlat - 1)));
    const lat = up.slice(1).reverse().map((b) => -b).concat(up);
    S.sky = []; for (const b of lat) for (let l = 0; l < nlam; l++) S.sky.push([TAU * l / nlam, b]);
    const M = PAD * N; S.M = M; S.fft = makeFFT(M); S.bins = [];
    for (let i = 0; i < M; i++) {
      const f = F0 + (i < M / 2 ? i : i - M) * RATE / (YR * M) * 1;
      if (f > S.band[0] - EDGE && f < S.band[1] + EDGE) S.bins.push(i);
    }
    S.freq = (i) => F0 + (i < M / 2 ? i : i - M) * RATE / (YR * M);
    S.work = { B: new Float64Array(8 * N), dB: new Float64Array(32 * N), s: new Float64Array(4 * N) };
    S.bank = null;                                      // built at the first search
    return S;
  }

  // ---------------------------------------------------------------- signal
  /* Responses for c+ = 1 and cx = 1 in B (2 x 4N) and, if dB is given, their derivatives with respect to
   * f, fdot, lam, beta in dB (4 x 2 x 4N). */
  const LINKS = [[0, 1], [0, 2], [1, 0], [1, 2], [2, 0], [2, 1]];
  function response(S, f, fdot, lam, beta, B, dB) {
    const N = S.N, sl = sin(lam), cl = cos(lam), sb = sin(beta), cb = cos(beta);
    const kx = -cb * cl, ky = -cb * sl, kz = -sb, ux = sl, uy = -cl, vx = -sb * cl, vy = -sb * sl, vz = cb;
    const dk = [[cb * sl, -cb * cl, 0], [sb * cl, sb * sl, -cb]], du = [[cl, sl], [0, 0]];
    const dv = [[sb * sl, -sb * cl, 0], [-cb * cl, -cb * sl, -sb]];
    const wl = TAU * f * L_C, elr = cos(wl), eli = -sin(wl), Dr = cos(TAU * S.F0 * L_C), Di = -sin(TAU * S.F0 * L_C);
    const r2 = 1 / sqrt(2), r6 = 1 / sqrt(6), er = [0, 0, 0], ei = [0, 0, 0];
    const nq = dB ? 3 : 1;                              // value, d/dlam, d/dbeta
    const yr = new Float64Array(36), yi = new Float64Array(36);   // [q][pol][link]
    for (let k = 0; k < N; k++) {
      const tm = S.tm[k], w = TAU * (f + fdot * tm), kR = kx * S.cx[k] + ky * S.cy[k];
      for (let i = 0; i < 3; i++) {
        const s = S.sc[i], ph = -w * (kx * s[0][k] + ky * s[1][k] + kz * s[2][k]); er[i] = cos(ph); ei[i] = sin(ph);
      }
      const ph = TAU * ((f - S.F0) * tm + 0.5 * fdot * tm * tm) - w * kR, cr = cos(ph), ci = sin(ph);
      for (let l = 0; l < 6; l++) {
        const r = LINKS[l][0], q = LINKS[l][1], sr = S.sc[r], sq = S.sc[q];
        const nx = (sr[0][k] - sq[0][k]) / L_C, ny = (sr[1][k] - sq[1][k]) / L_C, nz = (sr[2][k] - sq[2][k]) / L_C;
        const d = Math.max(1 - (kx * nx + ky * ny + kz * nz), 1e-12), un = ux * nx + uy * ny, vn = vx * nx + vy * ny + vz * nz;
        const qr = er[q] * elr - ei[q] * eli, qi = er[q] * eli + ei[q] * elr;   // wave at the emission
        const zr = er[r] - qr, zi = ei[r] - qi, g = -0.5 / d, Fp = un * un - vn * vn, Fx = 2 * un * vn;
        yr[l] = g * Fp * zr; yi[l] = g * Fp * zi; yr[6 + l] = g * Fx * zr; yi[6 + l] = g * Fx * zi;
        if (dB) for (let a = 0; a < 2; a++) {
          const D = dk[a], dun = du[a][0] * nx + du[a][1] * ny, dvn = dv[a][0] * nx + dv[a][1] * ny + dv[a][2] * nz;
          const dkn = D[0] * nx + D[1] * ny + D[2] * nz, dg = g * dkn / d;
          const pr = w * (D[0] * sr[0][k] + D[1] * sr[1][k] + D[2] * sr[2][k]), pq = w * (D[0] * sq[0][k] + D[1] * sq[1][k] + D[2] * sq[2][k]);
          const dzr = pr * ei[r] - pq * qi, dzi = -pr * er[r] + pq * qr;        // d/dx of exp(-i w k.s)
          const dFp = 2 * (un * dun - vn * dvn), dFx = 2 * (dun * vn + un * dvn), o = 12 * (a + 1) + l;
          const hp = g * dFp + dg * Fp, hx = g * dFx + dg * Fx;
          yr[o] = hp * zr + g * Fp * dzr; yi[o] = hp * zi + g * Fp * dzi; yr[o + 6] = hx * zr + g * Fx * dzr; yi[o + 6] = hx * zi + g * Fx * dzi;
        }
      }
      for (let q = 0; q < nq; q++) for (let p = 0; p < 2; p++) {
        const o = 12 * q + 6 * p;                       // links: 0:12 1:13 2:21 3:23 4:31 5:32
        let a = yr[o + 4] - yr[o + 2], b = yi[o + 4] - yi[o + 2]; const x1r = yr[o + 1] - yr[o] + Dr * a - Di * b, x1i = yi[o + 1] - yi[o] + Dr * b + Di * a;
        a = yr[o] - yr[o + 5]; b = yi[o] - yi[o + 5]; const x2r = yr[o + 2] - yr[o + 3] + Dr * a - Di * b, x2i = yi[o + 2] - yi[o + 3] + Dr * b + Di * a;
        a = yr[o + 3] - yr[o + 1]; b = yi[o + 3] - yi[o + 1]; const x3r = yr[o + 5] - yr[o + 4] + Dr * a - Di * b, x3i = yi[o + 5] - yi[o + 4] + Dr * b + Di * a;
        const Ar = (x3r - x1r) * r2, Ai = (x3i - x1i) * r2, Er = (x1r - 2 * x2r + x3r) * r6, Ei = (x1i - 2 * x2i + x3i) * r6;
        let vAr = Ar * cr - Ai * ci, vAi = Ar * ci + Ai * cr, vEr = Er * cr - Ei * ci, vEi = Er * ci + Ei * cr;
        if (q === 0) {
          const j = 4 * N * p + k; B[j] = vAr; B[j + N] = vAi; B[j + 2 * N] = vEr; B[j + 3 * N] = vEi;
          if (dB) for (let a = 0; a < 2; a++) {
            const m = a === 0 ? TAU * (tm - kR) : TAU * tm * (0.5 * tm - kR), i = 8 * N * a + j;
            dB[i] = -m * vAi; dB[i + N] = m * vAr; dB[i + 2 * N] = -m * vEi; dB[i + 3 * N] = m * vEr;
          }
        } else {
          const j = 4 * N * p + k, D = dk[q - 1], m = -w * (D[0] * S.cx[k] + D[1] * S.cy[k]), i = 8 * N * (q + 1) + j;
          dB[i] = vAr - m * B[j + N]; dB[i + N] = vAi + m * B[j]; dB[i + 2 * N] = vEr - m * B[j + 3 * N]; dB[i + 3 * N] = vEi + m * B[j + 2 * N];
        }
      }
    }
  }
  // out += (cr + i ci) * V, for vectors [Re A, Im A, Re E, Im E]
  function addScaled(N, out, cr, ci, V, o) {
    for (let c = 0; c < 2; c++) for (let k = 2 * N * c, e = k + N; k < e; k++) {
      const a = V[o + k], b = V[o + k + N]; out[k] += cr * a - ci * b; out[k + N] += cr * b + ci * a;
    }
  }
  function addSignal(S, p, out) {
    const B = S.work.B; response(S, p[4], p[5], p[6], p[7], B, null);
    addScaled(S.N, out, p[0], p[1], B, 0); addScaled(S.N, out, p[2], p[3], B, 4 * S.N); return out;
  }
  const signal = (S, p) => addSignal(S, p, new Float64Array(4 * S.N));
  function model(S, P) { const m = new Float64Array(4 * S.N); for (const p of P) addSignal(S, p, m); return m; }
  function residual(S, d, P) { const m = model(S, P), r = new Float64Array(d.length); for (let i = 0; i < r.length; i++) r[i] = d[i] - m[i]; return r; }
  function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
  const norm = (a) => sqrt(dot(a, a));
  function chi2(S, d, P) { const r = residual(S, d, P); return dot(r, r); }
  function cost(S, d, P, f0) {
    let c = chi2(S, d, P); for (let i = 0; i < P.length; i++) c += ((P[i][5] - (f0 ? f0[i] : 0)) / S.sigFdot) ** 2; return c;
  }
  const score = (S, d, P) => cost(S, d, P) + 8 * P.length * Math.log(S.NDATA);

  // ---------------------------------------------------------------- differential correction
  function partials(S, p, H, col, sig) {                // 8 columns of H (column-major, 4N rows), signal added to sig
    const N = S.N, n4 = 4 * N, { B, dB } = S.work; response(S, p[4], p[5], p[6], p[7], B, dB);
    for (let q = 0; q < 2; q++) for (let c = 0; c < 2; c++) for (let k = 0; k < N; k++) {
      const j = n4 * q + 2 * N * c + k, a = B[j], b = B[j + N], o0 = (col + 2 * q) * n4 + 2 * N * c + k, o1 = o0 + n4;
      H[o0] = a; H[o0 + N] = b; H[o1] = -b; H[o1 + N] = a;
    }
    for (let a = 0; a < 4; a++) {
      const h = H.subarray((col + 4 + a) * n4, (col + 5 + a) * n4); h.fill(0);
      addScaled(N, h, p[0], p[1], dB, 2 * a * n4); addScaled(N, h, p[2], p[3], dB, (2 * a + 1) * n4);
    }
    if (sig) { addScaled(N, sig, p[0], p[1], B, 0); addScaled(N, sig, p[2], p[3], B, n4); }
  }
  let Hbuf = new Float64Array(0);
  function normalEquations(S, d, P, f0) {
    const n = 8 * P.length, m = 4 * S.N; if (Hbuf.length < n * m) Hbuf = new Float64Array(n * m);
    const H = Hbuf, r = new Float64Array(m); for (let i = 0; i < P.length; i++) partials(S, P[i], H, 8 * i, r);
    for (let i = 0; i < m; i++) r[i] = d[i] - r[i];
    const scale = new Float64Array(n), M = new Float64Array(n * n), b = new Float64Array(n), w = 1 / (S.sigFdot * S.sigFdot);
    for (let i = 0; i < n; i++) {
      let s = 0; const o = i * m; for (let k = 0; k < m; k++) s += H[o + k] * H[o + k];
      const pr = i % 8 === 5 ? w : 0, q = 1 / sqrt(s + pr); scale[i] = 1 / q; let t = 0;
      for (let k = 0; k < m; k++) { H[o + k] *= q; t += H[o + k] * r[k]; }
      b[i] = t - (pr ? pr * (P[(i - 5) / 8][5] - (f0 ? f0[(i - 5) / 8] : 0)) * q : 0); M[i * n + i] = pr * q * q;
    }
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      const a = i * m, c = j * m; let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
      for (let k = 0; k < m; k += 4) { s0 += H[a + k] * H[c + k]; s1 += H[a + k + 1] * H[c + k + 1]; s2 += H[a + k + 2] * H[c + k + 2]; s3 += H[a + k + 3] * H[c + k + 3]; }
      M[i * n + j] += s0 + s1 + s2 + s3; M[j * n + i] = M[i * n + j];
    }
    return { M, b, scale, n };
  }
  function cholesky(M, n, add) {
    const L = new Float64Array(n * n);
    for (let j = 0; j < n; j++) {
      let s = M[j * n + j] + add; for (let k = 0; k < j; k++) s -= L[j * n + k] ** 2;
      if (!(s > 0)) return null; const q = sqrt(s); L[j * n + j] = q;
      for (let i = j + 1; i < n; i++) { let t = M[i * n + j]; for (let k = 0; k < j; k++) t -= L[i * n + k] * L[j * n + k]; L[i * n + j] = t / q; }
    }
    return L;
  }
  function cholSolve(L, n, b) {
    const x = Float64Array.from(b);
    for (let i = 0; i < n; i++) { let t = x[i]; for (let k = 0; k < i; k++) t -= L[i * n + k] * x[k]; x[i] = t / L[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { let t = x[i]; for (let k = i + 1; k < n; k++) t -= L[k * n + i] * x[k]; x[i] = t / L[i * n + i]; }
    return x;
  }
  function covariance({ M, n, scale }) {
    const L = cholesky(M, n, 1e-13) || cholesky(M, n, 1e-9), C_ = new Float64Array(n * n), e = new Float64Array(n);
    for (let j = 0; j < n; j++) { e.fill(0); e[j] = 1; const x = cholSolve(L, n, e); for (let i = 0; i < n; i++) C_[i * n + j] = x[i] / (scale[i] * scale[j]); }
    return C_;
  }
  /* Corrects all the binaries together. fdot has the a priori value f0 (0 if not given) with error S.sigFdot.
   * Damping (Levenberg-Marquardt) is used only when a full step makes the fit worse. */
  function differentialCorrection(S, d, P0, opt = {}) {
    let P = P0.map((p) => Float64Array.from(p)); if (!P.length) return { P, cov: null, it: 0 };
    const itmax = opt.itmax || 40, tol = opt.tol || 1e-3, f0 = opt.f0; let c = cost(S, d, P, f0), mu = 0, done = false, it, E; if (opt.trace) opt.trace.push({ P, cost: c });
    for (it = 0; ; it++) {
      const last = done || it === itmax; if (last && opt.noCov) break;
      E = normalEquations(S, d, P, f0); if (last) break;
      let ok = false, Q, cq;
      while (mu < 1e4) {
        const L = cholesky(E.M, E.n, mu + 1e-11);
        if (L) {
          const x = cholSolve(L, E.n, E.b); Q = P.map((p, i) => p.map((v, k) => v + x[8 * i + k] / E.scale[8 * i + k])); cq = cost(S, d, Q, f0);
          if (cq <= c + 1e-9) { ok = true; break; }
        }
        mu = Math.max(4 * mu, 1e-3);
      }
      if (!ok) break;
      const gain = c - cq; P = Q; c = cq; if (opt.trace) opt.trace.push({ P, cost: c }); mu = mu > 1e-5 ? mu / 8 : 0; done = gain < tol && mu < 1e-2;
    }
    for (const p of P) p[6] = ((p[6] % TAU) + TAU) % TAU;
    return { P, cov: opt.noCov ? null : covariance(E), it, cost: c, eq: E };
  }

  // ---------------------------------------------------------------- search: F-statistic on a grid of positions
  function makeFFT(M) {                                 // forward FFT, radix 2, in place, input already bit-reversed
    const bits = Math.log2(M), rev = new Uint16Array(M), wr = new Float64Array(M / 2), wi = new Float64Array(M / 2);
    for (let i = 0; i < M; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
    for (let i = 0; i < M / 2; i++) { wr[i] = cos(TAU * i / M); wi[i] = -sin(TAU * i / M); }
    return {
      rev, run(re, im) {
        for (let i = 0; i < M; i += 4) {                // first two stages together
          const ar = re[i] + re[i + 1], ai = im[i] + im[i + 1], br = re[i] - re[i + 1], bi = im[i] - im[i + 1];
          const cr = re[i + 2] + re[i + 3], ci = im[i + 2] + im[i + 3], dr = im[i + 2] - im[i + 3], di = re[i + 3] - re[i + 2];
          re[i] = ar + cr; im[i] = ai + ci; re[i + 2] = ar - cr; im[i + 2] = ai - ci; re[i + 1] = br + dr; im[i + 1] = bi + di; re[i + 3] = br - dr; im[i + 3] = bi - di;
        }
        for (let h = 4, st = M >> 3; h < M; h <<= 1, st >>= 1) for (let i = 0; i < M; i += 2 * h) for (let j = 0, t = 0; j < h; j++, t += st) {
          const a = i + j, b = a + h, xr = re[b] * wr[t] - im[b] * wi[t], xi = re[b] * wi[t] + im[b] * wr[t];
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        }
      },
    };
  }
  function buildBank(S) {                               // two orthonormal templates for each position, conjugated
    const N = S.N, B = new Float64Array(8 * N), bank = new Float32Array(S.sky.length * 8 * N);
    S.sky.forEach(([l, b], j) => {
      response(S, S.F0, 0, l, b, B, null); let g11 = 0, g22 = 0, gr = 0, gi = 0;
      for (let c = 0; c < 2; c++) for (let k = 0; k < N; k++) {
        const o = 2 * N * c + k, ar = B[o], ai = B[o + N], br = B[4 * N + o], bi = B[5 * N + o];
        g11 += ar * ar + ai * ai; g22 += br * br + bi * bi; gr += ar * br + ai * bi; gi += ar * bi - ai * br;   // <a, b>
      }
      const q1 = 1 / sqrt(g11), hr = gr / g11, hi = gi / g11, q2 = 1 / sqrt(g22 - (gr * gr + gi * gi) / g11), O = j * 8 * N;
      for (let c = 0; c < 2; c++) for (let k = 0; k < N; k++) {
        const o = 2 * N * c + k, ar = B[o], ai = B[o + N];
        bank[O + o] = ar * q1; bank[O + o + N] = -ai * q1;
        bank[O + 4 * N + o] = (B[4 * N + o] - (hr * ar - hi * ai)) * q2; bank[O + 5 * N + o] = -(B[5 * N + o] - (hr * ai + hi * ar)) * q2;
      }
    });
    S.bank = bank;
  }
  function peak(S, r, all) {                            // highest sqrt(2F), with its frequency and position (all: also the values behind it)
    if (!S.bank) buildBank(S);
    const N = S.N, M = S.M, { rev, run } = S.fft, T = S.bank, bins = S.bins, nb = bins.length, pw = new Float64Array(nb);
    const re = new Float64Array(M), im = new Float64Array(M); let best = -1, bj = 0, bi = 0; const every = all ? S.sky.map(() => new Float32Array(nb)) : null;
    for (let j = 0; j < S.sky.length; j++) {
      pw.fill(0);
      for (let q = 0; q < 2; q++) {
        const o = (2 * j + q) * 4 * N; re.fill(0); im.fill(0);
        for (let k = 0; k < N; k++) {
          const a = T[o + k], b = T[o + k + N], c = T[o + k + 2 * N], e = T[o + k + 3 * N], ar = r[k], ai = r[k + N], er = r[k + 2 * N], ei = r[k + 3 * N], i = rev[k];
          re[i] = a * ar - b * ai + c * er - e * ei; im[i] = a * ai + b * ar + c * ei + e * er;
        }
        run(re, im); for (let i = 0; i < nb; i++) { const u = re[bins[i]], v = im[bins[i]]; pw[i] += u * u + v * v; }
      }
      if (all) every[j].set(pw); for (let i = 0; i < nb; i++) if (pw[i] > best) { best = pw[i]; bj = j; bi = i; }
    }
    const out = { f: S.freq(bins[bi]), lam: S.sky[bj][0], beta: S.sky[bj][1], snr: sqrt(best) }; if (!all) return out;
    const o = bins.map((b, i) => [S.freq(b), i]).sort((a, b) => a[0] - b[0]), reach = 1.15 * TAU / YR * R_C * out.f;    // the other positions can shift the peak by up to the Doppler amplitude
    out.freqs = Float64Array.from(o, (x) => x[0]); out.curve = Float64Array.from(o, (x) => sqrt(every[bj][x[1]])); out.near = o.filter((x) => abs(x[0] - out.f) < reach).map((x) => x[1]);
    out.sky = Float32Array.from(every, (v) => sqrt(Math.max(...out.near.map((i) => v[i])))); return out;
  }
  /* One round of the first pass with everything that happens in it, to explain it: the search in what is left after
   * the binaries P, the correction of the new binary alone and that of all of them together. */
  function oneRound(S, d, P, threshold) {
    const r = residual(S, d, P), s = peak(S, r, true), out = { snr: s.snr, f: s.f, lam: s.lam, beta: s.beta, freqs: s.freqs, curve: s.curve, sky: s.sky, found: s.snr >= threshold }; if (!out.found) return out;
    const t1 = [], t2 = [], p0 = linearFit(S, r, s.f, 0, s.lam, s.beta), p1 = differentialCorrection(S, r, [p0], { itmax: 10, noCov: true, trace: t1 }).P[0], E = differentialCorrection(S, d, P.concat([p1]), { trace: t2 }), n = 8 * E.P.length;
    const far = (Q) => { let m = 0; Q.forEach((q, i) => q.forEach((v, k) => { let x = v - E.P[i][k]; if (k === 6) x = ((x + PI) % TAU + TAU) % TAU - PI; m = Math.max(m, abs(x) / sqrt(E.cov[(8 * i + k) * (n + 1)])); })); return m; };
    out.alone = t1.map((q) => far(P.concat(q.P))); out.together = t2.map((q) => far(q.P)); out.chi2 = [chi2(S, d, P), chi2(S, d, P.concat([p0])), chi2(S, d, P.concat([p1])), chi2(S, d, E.P)]; out.P = E.P; return out;
  }
  function linearFit(S, r, f, fdot, lam, beta) {        // best c+ and cx for given f, fdot and position
    const N = S.N, B = S.work.B; response(S, f, fdot, lam, beta, B, null);
    let g11 = 0, g22 = 0, gr = 0, gi = 0, xr = 0, xi = 0, yr = 0, yi = 0;
    for (let c = 0; c < 2; c++) for (let k = 0; k < N; k++) {
      const o = 2 * N * c + k, ar = B[o], ai = B[o + N], br = B[4 * N + o], bi = B[5 * N + o], dr = r[o], di = r[o + N];
      g11 += ar * ar + ai * ai; g22 += br * br + bi * bi; gr += ar * br + ai * bi; gi += ar * bi - ai * br;
      xr += ar * dr + ai * di; xi += ar * di - ai * dr; yr += br * dr + bi * di; yi += br * di - bi * dr;
    }
    const det = g11 * g22 - gr * gr - gi * gi;
    return Float64Array.of((g22 * xr - (gr * yr - gi * yi)) / det, (g22 * xi - (gr * yi + gi * yr)) / det,
      (g11 * yr - (gr * xr + gi * xi)) / det, (g11 * yi - (gr * xi - gi * xr)) / det, f, fdot, lam, beta);
  }
  function search(S, r) { const q = peak(S, r); return { p: linearFit(S, r, q.f, 0, q.lam, q.beta), snr: q.snr }; }

  /* Adds the strongest remaining binary, corrects all of them together, repeats until only noise is left. */
  function addBinaries(S, d, P, opt) {
    let out = { P: P.map((p) => Float64Array.from(p)), cov: null, it: 0 };
    while (out.P.length < opt.nmax) {
      const r = residual(S, d, out.P); let { p, snr } = search(S, r); if (snr < opt.threshold) break;
      if (opt.kick) {                                   // extra noise only for the choice of the peak
        const z = opt.kick(), q = new Float64Array(r.length); for (let i = 0; i < q.length; i++) q[i] = r[i] + z * opt.rng.normal();
        const c = search(S, q).p; p = linearFit(S, r, c[4], c[5], c[6], c[7]);
      }
      p = differentialCorrection(S, r, [p], { itmax: 10, noCov: true }).P[0];   // this binary alone first
      out = differentialCorrection(S, d, out.P.concat([p]), { noCov: true });
      if (opt.onStep) opt.onStep(out.P, snr, out.it);
    }
    return out.P;
  }
  /* One group move: takes out neighbours in frequency and finds them again as in the first pass. */
  function groupMove(S, d, P, rng, opt) {
    const k = opt.oneByOne ? 1 : rng.integer(1, P.length + 1), centre = P[rng.integer(0, P.length)][4], size = rng.uniform(0, 3);
    const out = new Set(P.map((p, i) => [abs(p[4] - centre), i]).sort((a, b) => a[0] - b[0]).slice(0, k).map((x) => x[1]));
    const Q = addBinaries(S, d, P.filter((_, i) => !out.has(i)), { threshold: opt.threshold, nmax: opt.nmax, rng, kick: () => size });
    return { P: Q, removed: k };
  }
  /* First pass, then group moves until `patience` attempts in a row bring no improvement. */
  function solve(S, d, opt) {
    const rng = opt.rng || makeRng(1); let P = addBinaries(S, d, [], opt); const first = P;
    let best = score(S, d, P), fails = 0, tries = 0; if (opt.onTry) opt.onTry(P, 0);
    while (P.length && fails < opt.patience) {
      const { P: Q } = groupMove(S, d, P, rng, opt); tries++; const s = Q.length ? score(S, d, Q) : Infinity;
      if (s < best - 0.1) { P = Q; best = s; fails = 0; } else fails++;
      if (opt.onTry) opt.onTry(P, fails / opt.patience);
    }
    return { P, first, tries, score: best };
  }

  // ---------------------------------------------------------------- physical parameters, simulation, comparison
  function toLinear(A, inc, psi, phi0) {
    const ap = -A * (1 + cos(inc) ** 2), ax = -2 * A * cos(inc), c = cos(phi0), s = -sin(phi0), a = ap * cos(2 * psi), b = ax * sin(2 * psi), e = ap * sin(2 * psi), g = -ax * cos(2 * psi);
    return [c * a - s * b, c * b + s * a, c * e - s * g, c * g + s * e];
  }
  function toPhysical(p) {                              // A, inc, psi in [0, pi/2), phi0
    const lr = p[0] - p[3], li = p[1] + p[2], rr = p[0] + p[3], ri = p[1] - p[2], a = Math.pow(lr * lr + li * li, 0.25), b = Math.pow(rr * rr + ri * ri, 0.25);
    const pl = Math.atan2(-li, -lr), pr = Math.atan2(-ri, -rr); let psi = (pl - pr) / 4, phi = -(pl + pr) / 2; const m = floor(psi / (PI / 2));
    psi -= m * PI / 2; phi -= m * PI;
    return [((a + b) / 2) ** 2, Math.acos(Math.max(-1, Math.min(1, (a - b) / (a + b)))), psi, ((phi % TAU) + TAU) % TAU];
  }
  /* Amplitude, inclination, polarisation and phase that agree with the estimate of c+ and cx (first four values of p)
   * and its covariance C4: samples of the posterior with every orientation equally likely and a flat prior on the
   * amplitude. For given inclination and polarisation the signal is linear in A exp(i phi0), so only these two need a
   * grid, which shrinks around the region that matters. (Samples of the covariance alone would never fall near the
   * poles, where a small volume of c+ and cx holds many orientations.) */
  function orbitSamples(p, C4, rng, count = 4000) {
    const W = invert4(C4), q0 = toPhysical(p), M = 72; let x0 = -1, x1 = 1, s0 = q0[2] - PI / 4, s1 = q0[2] + PI / 4, cells = [];
    const dotW = (a, b) => { let s = 0; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) s += a[i] * W[i][j] * b[j]; return s; }, c = p.slice(0, 4), cc = dotW(c, c);
    const cell = (x, psi) => {
      const u = toLinear(1, Math.acos(x), psi, 0), v = toLinear(1, Math.acos(x), psi, PI / 2), a = dotW(u, u), b = dotW(u, v), d = dotW(v, v), g = dotW(u, c), h = dotW(v, c), D = a * d - b * b, m = (d * g - b * h) / D, n = (a * h - b * g) / D;
      return { x, psi, m, n, a, b, d, D, k: cc - m * g - n * h };          // k: chi^2 at the best amplitude and phase
    };
    for (let r = 0; r < 6; r++) {
      const dx = (x1 - x0) / M, ds = (s1 - s0) / M; cells = [cell(Math.max(-1, Math.min(1, Math.cos(q0[1]))), q0[2])]; for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) cells.push(cell(x0 + (i + rng.uniform(0, 1)) * dx, s0 + (j + rng.uniform(0, 1)) * ds));
      const lo = Math.min(...cells.map((e) => e.k)), ok = cells.filter((e) => e.k < lo + 18), X = ok.map((e) => e.x), Y = ok.map((e) => e.psi), a0 = Math.max(-1, Math.min(...X) - 2 * dx), a1 = Math.min(1, Math.max(...X) + 2 * dx), b0 = Math.max(q0[2] - PI / 4, Math.min(...Y) - 2 * ds), b1 = Math.min(q0[2] + PI / 4, Math.max(...Y) + 2 * ds);
      cells.shift(); const shrink = (a1 - a0) * (b1 - b0) / ((x1 - x0) * (s1 - s0)); if (shrink > 0.7) break; [x0, x1, s0, s1] = [a0, a1, b0, b1];
    }
    const lo = Math.min(...cells.map((e) => e.k)), cum = []; let t = 0; for (const e of cells) { t += Math.exp(-(e.k - lo) / 2) / Math.sqrt(e.D); cum.push(t); }
    const out = [], floorA = 0.25 * q0[0]; for (let tries = 0; out.length < count && tries < 40 * count; tries++) {
      const u = rng.uniform(0, t); let i = 0, j = cum.length - 1; while (i < j) { const k = (i + j) >> 1; if (cum[k] < u) i = k + 1; else j = k; } const e = cells[i], z1 = rng.normal(), z2 = rng.normal(), y = z2 / Math.sqrt(e.D / e.a), x = z1 / Math.sqrt(e.a) - e.b / e.a * y, re = e.m + x, im = e.n + y, A = Math.hypot(re, im);
      if (rng.uniform(0, 1) * A < floorA) out.push([A, Math.acos(e.x), e.psi, Math.atan2(im, re)]);       // flat in A
    }
    return out;
  }
  function invert4(A) {
    const n = 4, M = A.map((r, i) => [...r, ...[0, 1, 2, 3].map((j) => +(i === j))]);
    for (let i = 0; i < n; i++) { let q = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[q][i])) q = r; [M[i], M[q]] = [M[q], M[i]]; const v = M[i][i]; for (let k = 0; k < 2 * n; k++) M[i][k] /= v; for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i]; for (let k = 0; k < 2 * n; k++) M[r][k] -= f * M[i][k]; } }
    return M.map((r) => r.slice(n));
  }
  const fdotOf = (mc, f) => 96 / 5 * Math.pow(PI, 8 / 3) * Math.pow(4.925491e-6 * mc, 5 / 3) * Math.pow(f, 11 / 3);
  const chirpMass = (f, fd) => (fd > 0 ? Math.pow(fd / (96 / 5 * Math.pow(PI, 8 / 3) * Math.pow(f, 11 / 3)), 3 / 5) / 4.925491e-6 : NaN);
  function simulate(S, n, rng, opt = {}) {
    const lo = Math.log(opt.snrMin || 12), hi = Math.log(opt.snrMax || 60), truth = [], d = new Float64Array(4 * S.N);
    for (let i = 0; i < n; i++) {
      const f = rng.uniform(S.band[0], S.band[1]), mc = (opt.mass || 0.35) * Math.pow(10, 0.2 * rng.normal());
      const lin = toLinear(1, Math.acos(rng.uniform(-1, 1)), rng.uniform(0, PI), rng.uniform(0, TAU));
      const p = Float64Array.of(...lin, f, fdotOf(mc, f), rng.uniform(0, TAU), Math.asin(rng.uniform(-1, 1)));
      const q = Math.exp(rng.uniform(lo, hi)) / norm(signal(S, p)); for (let k = 0; k < 4; k++) p[k] *= q;
      truth.push(p); addSignal(S, p, d);
    }
    truth.sort((a, b) => a[4] - b[4]); for (let i = 0; i < d.length; i++) d[i] += rng.normal();
    return { truth, d };
  }
  function overlapMatrix(S, P, Q) {
    const a = P.map((p) => signal(S, p)), b = Q.map((q) => signal(S, q)), na = a.map(norm), nb = b.map(norm);
    return a.map((x, i) => b.map((y, j) => dot(x, y) / (na[i] * nb[j])));
  }
  function recovered(S, P, truth, level = 0.9) {        // match[i] = index of the true binary that P[i] recovers, or -1
    const M = overlapMatrix(S, P, truth), match = P.map(() => -1), best = {}, O = P.map(() => 0);
    M.forEach((row, i) => {
      let j = 0; row.forEach((v, k) => { if (v > row[j]) j = k; }); O[i] = row.length ? row[j] : 0;
      if (O[i] > level && !(best[j] && best[j][0] >= O[i])) { if (best[j]) match[best[j][1]] = -1; best[j] = [O[i], i]; match[i] = j; }
    });
    return { match, overlap: O, count: match.filter((j) => j >= 0).length };
  }
  /* Test of the linear approximation (Vallisneri 2008): value of |ln r| below which 90% of the 1 sigma surface lies.
   * physical = true uses A, inclination, polarisation and phase in place of c+ and cx (one binary only). */
  function linearity(S, P, rng, npts = 200, physical = false) {
    const m = 4 * S.N, y0 = model(S, P), E = normalEquations(S, y0, P), n = E.n, H = Float64Array.from(Hbuf.subarray(0, n * m)); let J = null, q0 = null;
    if (physical) {
      q0 = [...toPhysical(P[0]), ...P[0].slice(4)]; J = [0, 1, 2, 3].map((k) => { const h = k ? 1e-6 : 1e-6 * q0[0], a = q0.slice(0, 4), b = q0.slice(0, 4); a[k] += h; b[k] -= h; const u = toLinear(...a), v = toLinear(...b); return u.map((x, i) => (x - v[i]) / (2 * h)); });
      const G = new Float64Array(4 * m); for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) for (let t = 0; t < m; t++) G[k * m + t] += H[i * m + t] * E.scale[i] * J[k][i];
      for (let k = 0; k < 4; k++) { let s = 0; for (let t = 0; t < m; t++) s += G[k * m + t] ** 2; s = sqrt(s); E.scale[k] = s; for (let t = 0; t < m; t++) H[k * m + t] = G[k * m + t] / s; }
      const pr = E.M[5 * n + 5]; let h5 = 0; for (let t = 0; t < m; t++) h5 += H[5 * m + t] ** 2;
      for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = 0; for (let t = 0; t < m; t++) s += H[i * m + t] * H[j * m + t]; E.M[i * n + j] = E.M[j * n + i] = s; }
      E.M[5 * n + 5] += pr - h5;
    }
    const L = cholesky(E.M, n, 1e-13) || cholesky(E.M, n, 1e-9), out = [];
    for (let t = 0; t < npts; t++) {
      const c = Array.from({ length: n }, () => rng.normal()), q = sqrt(c.reduce((s, v) => s + v * v, 0)), x = new Float64Array(n);
      for (let i = n - 1; i >= 0; i--) { let s = c[i] / q; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k]; x[i] = s / L[i * n + i]; }   // x' M x = 1
      let Q; if (physical) { const u = q0.map((v, i) => v + x[i] / E.scale[i]); Q = [[...toLinear(u[0], u[1], u[2], u[3]), ...u.slice(4)]]; }
      else Q = P.map((p, i) => Array.from(p, (v, k) => v + x[8 * i + k] / E.scale[8 * i + k]));
      const y = model(S, Q); let s = 0; for (let k = 0; k < m; k++) { let h = 0; for (let i = 0; i < n; i++) h += H[i * m + k] * x[i]; s += (h - (y[k] - y0[k])) ** 2; }
      out.push(s / 2);
    }
    out.sort((a, b) => a - b); return out[floor(0.9 * (npts - 1))];
  }
  // rms spectrum of A and E with a Hann window (1 = rms noise), on a fine grid, for the plots
  /* Spectrum with a Hann window: rms of A and E, or one channel (0 for A, 1 for E). The noise is 1 in both cases. */
  function spectrum(S, z, pad = 8, channel) {
    const N = S.N, M = pad * N, F = S.fftPlot || (S.fftPlot = makeFFT(M)), out = new Float64Array(M), re = new Float64Array(M), im = new Float64Array(M); let h2 = 0;
    for (let k = 0; k < N; k++) h2 += (0.5 - 0.5 * cos(TAU * k / N)) ** 2;
    const list = channel === undefined ? [0, 1] : [channel];
    for (const c of list) {
      re.fill(0); im.fill(0); for (let k = 0; k < N; k++) { const h = 0.5 - 0.5 * cos(TAU * k / N), i = F.rev[k]; re[i] = h * z[2 * N * c + k]; im[i] = h * z[2 * N * c + N + k]; }
      F.run(re, im); for (let i = 0; i < M; i++) out[(i + M / 2) % M] += (re[i] * re[i] + im[i] * im[i]) / (2 * list.length * h2);
    }
    return out.map(sqrt);
  }
  const spectrumFreq = (S, pad = 8) => Float64Array.from({ length: pad * S.N }, (_, i) => S.F0 + (i - pad * S.N / 2) * RATE / (YR * pad * S.N));
  function receivedFrequency(S, p, tYear) {             // Doppler-shifted frequency at time t [years]
    const f = p[4] + p[5] * (tYear * YR - S.TOBS / 2); return f * (1 - TAU / YR * R_C * cos(p[7]) * sin(TAU * tYear - p[6]));
  }

  return { YR, R_C, L_C, RATE, makeRng, setup, response, signal, model, residual, dot, norm, chi2, cost, score, normalEquations, covariance,
    differentialCorrection, peak, oneRound, search, linearFit, addBinaries, groupMove, solve, toLinear, toPhysical, orbitSamples, fdotOf, chirpMass, simulate,
    overlapMatrix, recovered, linearity, spectrum, spectrumFreq, receivedFrequency };
});
