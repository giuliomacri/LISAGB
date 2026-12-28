"""Separate overlapping Galactic binaries in simulated LISA data with differential correction.

Signal: circular binary with slowly growing frequency, seen through the time-delay interferometry
(TDI) channels A and E of a LISA with equal arms. The data are complex time series, shifted down in
frequency by F0, with 256 samples a year. Every real and imaginary sample has noise sigma = 1.

A binary has eight parameters: amplitude A, inclination inc, polarisation psi, phase phi0, frequency f
(in the middle of the data), its derivative fdot, ecliptic longitude lam and latitude beta.
The signal is linear in the two complex numbers c+ and cx, which contain A, inc, psi and phi0.
The fit works with p = (Re c+, Im c+, Re cx, Im cx, f, fdot, lam, beta); to_physical() converts c+, cx back.

Run "python lisa_binaries.py" for one simulation with 12 binaries (one or two minutes). Only NumPy is needed.
Left out: unequal arms, gaps, noise of unknown level, faint binaries below the threshold.
"""
import numpy as np

YR = 365.25 * 86400.0
C = 299792458.0
R_C = 499.004784                     # 1 au [light seconds]
L_C = 2.5e9 / C                      # arm length [light seconds]
ECC = L_C / (2*np.sqrt(3)*R_C)       # eccentricity of the orbits for arms of that length
RATE = 256                           # samples in one year
EDGE = 2e-7                          # the search goes this far outside the band [Hz]
SIG_FDOT = 2e-16                     # a priori error of fdot around zero [Hz/s]
PAD = 2                              # padding of the Fourier transform in the search
LINKS = [(0, 1), (0, 2), (1, 0), (1, 2), (2, 0), (2, 1)]                     # (receiver, sender)


def setup(years=1, centre=3.002e-3, width=4e-6):
    """Observation time, centre and width [Hz] of the band. The values of the paper are set when the file is loaded."""
    global TOBS, F0, BAND, N, NDATA, T, TM, AL, CENTRE, SC, NH, QR, MTDI, SKY, FR, OK, BANK
    TOBS, F0, BAND = years*YR, centre, (centre - width/2, centre + width/2)
    N = int(RATE*years)
    NDATA = 4*N                                                              # real numbers in the data
    T = np.arange(N)*YR/RATE
    TM = T - TOBS/2                                                          # time from the middle of the data
    AL = 2*np.pi*T/YR                                                        # orbital angle of the centre of LISA
    CENTRE, SC = orbits()
    nhat = np.array([(SC[r] - SC[s])/L_C for r, s in LINKS])                 # unit vectors, sender to receiver
    qrec = np.array([SC[r] for r, s in LINKS])
    NH, QR = (a.transpose(1, 0, 2).reshape(3, -1) for a in (nhat, qrec))     # (3, 6 links x N)
    MTDI = tdi_matrix()
    nlam, nlat = round(60*F0/3.002e-3), round(11*F0/3.002e-3)                # the grid gets finer with the frequency
    lat = np.arccos(np.linspace(1.0, 0.08, nlat))
    lat = np.concatenate([-lat[:0:-1], lat])
    SKY = np.array([(l, b) for b in lat for l in np.linspace(0, 2*np.pi, nlam, endpoint=False)])
    FR = F0 + np.fft.fftfreq(PAD*N, YR/RATE)
    OK = np.where((FR > BAND[0] - EDGE) & (FR < BAND[1] + EDGE))[0]
    BANK = templates()                   # orthonormal pairs of templates, one pair for each position


def orbits():
    """Centre of LISA (3, N) and spacecraft relative to it (3 spacecraft, 3, N), in light seconds."""
    k = 2*np.pi*np.arange(3)[:, None]/3
    x = 0.5*ECC*R_C*(np.cos(2*AL - k) - 3*np.cos(k))
    y = 0.5*ECC*R_C*(np.sin(2*AL - k) - 3*np.sin(k))
    z = -np.sqrt(3)*ECC*R_C*np.cos(AL - k)
    return R_C*np.array([np.cos(AL), np.sin(AL), 0*AL]), np.stack([x, y, z], axis=1)


def tdi_matrix():
    """A and E as combinations of the six links. The factor common to all of them is left out."""
    D = np.exp(-2j*np.pi*F0*L_C)
    y = {l: np.eye(6)[i] for i, l in enumerate(LINKS)}
    X = [y[a, c] - y[a, b] + D*(y[c, a] - y[b, a]) for a, b, c in ((0, 1, 2), (1, 2, 0), (2, 0, 1))]
    return np.array([(X[2] - X[0])/np.sqrt(2), (X[0] - 2*X[1] + X[2])/np.sqrt(6)])


def response(f, fdot, lam, beta, deriv=True):
    """Signals for c+ = 1 and cx = 1 in A and E, shape (2 polarisations, 2 channels, N),
    and their derivatives with respect to f, fdot, lam, beta, shape (4, 2, 2, N)."""
    sl, cl, sb, cb = np.sin(lam), np.cos(lam), np.sin(beta), np.cos(beta)
    k = -np.array([cb*cl, cb*sl, sb])                                        # direction of propagation
    u, v = np.array([sl, -cl, 0.0]), np.array([-sb*cl, -sb*sl, cb])          # axes of the polarisation
    on = lambda a, W: (a @ W).reshape(6, N)                                  # projection of a vector on the links
    w = 2*np.pi*(f + fdot*TM)
    kR, kn, kq, nu, nv = k @ CENTRE, on(k, NH), on(k, QR), on(u, NH), on(v, NH)
    F = np.array([nu**2 - nv**2, 2*nu*nv])
    x = w*L_C*(1 - kn)
    g = 1j*np.exp(-0.5j*x)*np.sinc(x/(2*np.pi))                              # (1 - exp(-ix))/x
    car = np.exp(1j*(2*np.pi*((f - F0)*TM + 0.5*fdot*TM**2) - w*kR))         # carrier with the Doppler shift
    link = -0.5*w*L_C*np.exp(-1j*w*kq); lg = link*g
    B = (MTDI @ (F*lg))*car
    if not deriv: return B
    dB = [B*(2j*np.pi*(TM - kR)), B*(2j*np.pi*TM*(0.5*TM - kR))]
    small = np.abs(x) < 1e-4; xs = np.where(small, 1.0, x)
    dg = np.where(small, 0.5 - 1j*x/3, (1j*np.exp(-1j*xs) - g)/xs)           # derivative of g
    dk = [-np.array([-cb*sl, cb*cl, 0.0]), -np.array([-sb*cl, -sb*sl, cb])]
    du = [np.array([cl, sl, 0.0]), np.zeros(3)]
    dv = [np.array([sb*sl, -sb*cl, 0.0]), np.array([-cb*cl, -cb*sl, -sb])]
    for a in (0, 1):
        dnu, dnv, dkn, dkq = on(du[a], NH), on(dv[a], NH), on(dk[a], NH), on(dk[a], QR)
        dF = np.array([2*nu*dnu - 2*nv*dnv, 2*(dnu*nv + nu*dnv)])
        slow = dF*lg + F*(link*(-1j*w*dkq*g - dg*w*L_C*dkn))
        dB.append((MTDI @ slow)*car - 1j*w*(dk[a] @ CENTRE)*B)
    return B, np.array(dB)


def signal(p):
    B = response(*p[4:], deriv=False)
    return (p[0] + 1j*p[1])*B[0] + (p[2] + 1j*p[3])*B[1]


def model(P):
    return sum((signal(p) for p in P), np.zeros((2, N), complex))


def split(z):                        # complex channels -> vector of real observations
    z = z.reshape(-1); return np.concatenate([z.real, z.imag])


def signal_and_partials(p):
    B, dB = response(*p[4:])
    cp, cx = p[0] + 1j*p[1], p[2] + 1j*p[3]
    H = [B[0], 1j*B[0], B[1], 1j*B[1]] + [cp*d[0] + cx*d[1] for d in dB]
    return cp*B[0] + cx*B[1], np.stack([split(h) for h in H], axis=1)


def cost(d, P, fdot0=0.0):
    """Sum of the squared residuals plus the a priori term of fdot."""
    return np.sum(np.abs(d - model(P))**2) + np.sum(((P[:, 5] - fdot0)/SIG_FDOT)**2)


def score(d, P):
    """Bayesian information criterion."""
    return cost(d, P) + P.size*np.log(NDATA)


def normal_equations(d, P, fdot0=0.0):
    """Normal matrix, right-hand side and column scales of the correction of all the binaries together."""
    parts = [signal_and_partials(p) for p in P]
    H = np.concatenate([h for _, h in parts], axis=1)
    res = split(d - sum(s for s, _ in parts))
    prior, off = np.zeros(P.size), np.zeros(P.size)
    prior[5::8], off[5::8] = 1/SIG_FDOT**2, P[:, 5] - fdot0
    scale = np.sqrt(np.sum(H**2, axis=0) + prior)
    Hs = H/scale
    return Hs.T @ Hs + np.diag(prior/scale**2), Hs.T @ res - prior*off/scale, scale


def differential_correction(d, P, itmax=40, tol=1e-3, fdot0=0.0):
    """Correct all the binaries together. Returns the estimate, its covariance and the number of corrections.
    fdot has the a priori value fdot0 with error SIG_FDOT. A damping (Levenberg-Marquardt) is switched on
    only when a full step makes the fit worse."""
    P = np.array(P, float)
    if len(P) == 0: return P, None, 0
    c, mu, done = cost(d, P, fdot0), 0.0, False
    for it in range(itmax + 1):
        M, b, scale = normal_equations(d, P, fdot0)
        if done or it == itmax: break
        while mu < 1e4:
            dx = np.linalg.solve(M + (mu + 1e-11)*np.eye(len(M)), b)
            Q = P + (dx/scale).reshape(P.shape)
            cq = cost(d, Q, fdot0)
            if cq <= c + 1e-9: break
            mu = max(4*mu, 1e-3)
        else:
            break                                                            # no step improves the fit
        gain, P, c, mu = c - cq, Q, cq, (mu/8 if mu > 1e-5 else 0.0)
        done = gain < tol and mu < 1e-2
    cov = np.linalg.pinv(M, hermitian=True)/np.outer(scale, scale)
    P[:, 6] %= 2*np.pi
    return P, cov, it


# --- search: F-statistic on a grid of sky positions, with a Fourier transform for the frequency ---


def templates():
    out = np.empty((len(SKY), 2, 2, N), np.complex64)
    for j, (l, b) in enumerate(SKY):
        B = response(F0, 0.0, l, b, deriv=False).reshape(2, -1)
        G = B.conj() @ B.T                                                   # 2 x 2 matrix of products
        out[j] = (np.linalg.inv(np.linalg.cholesky(G.conj())).conj() @ B).reshape(2, 2, N).conj()
    return out


def search(r):
    """Highest peak of the F-statistic in r. Returns the first guess of the 8 fit parameters and sqrt(2F)."""
    r32, S, j, i = r.astype(np.complex64), -1.0, 0, 0
    for a in range(0, len(SKY), 60):                                         # in blocks, to stay in the cache
        z = BANK[a:a+60, :, 0]*r32[0] + BANK[a:a+60, :, 1]*r32[1]
        Z = np.fft.fft(z, PAD*N, axis=2)[:, :, OK]
        F2 = (Z.real**2 + Z.imag**2).sum(axis=1); m = int(F2.argmax())
        if F2.flat[m] > S: S, j, i = float(F2.flat[m]), a + m//F2.shape[1], m % F2.shape[1]
    f, (lam, beta) = FR[OK[i]], SKY[j]
    return linear_fit(r, f, 0.0, lam, beta), np.sqrt(S)


def linear_fit(r, f, fdot, lam, beta):
    B = response(f, fdot, lam, beta, deriv=False).reshape(2, -1)
    c = np.linalg.solve(B.conj() @ B.T, B.conj() @ r.ravel())
    return np.array([c[0].real, c[0].imag, c[1].real, c[1].imag, f, fdot, lam, beta])


def add_binaries(d, P, cov, threshold, nmax, log=None, kick=None):
    """Add the strongest remaining binary, correct all of them together, repeat until only noise is left."""
    while len(P) < nmax:
        r = d - model(P)
        p, snr = search(r)
        if snr < threshold: break
        if kick is not None: p, _ = search(r + kick()); p = linear_fit(r, *p[4:])
        p = differential_correction(r, p[None], itmax=10)[0]                 # this binary alone first
        P, cov, it = differential_correction(d, np.vstack([P, p]))
        if log is not None: log.append((P.copy(), snr, it))
    return P, cov


def solve(d, threshold=7.0, nmax=28, patience=100, rng=None, log=None, one_by_one=False):
    """First pass, then random group moves until `patience` attempts in a row bring no improvement."""
    rng = rng or np.random.default_rng(0)
    P, cov = add_binaries(d, np.empty((0, 8)), None, threshold, nmax, log)
    first, best, fails, tries = P.copy(), score(d, P), 0, 0
    while fails < patience and len(P):
        k = rng.integers(1, len(P) + 1)
        if one_by_one: k = 1
        centre = P[rng.integers(len(P)), 4]
        Q = np.delete(P, np.argsort(np.abs(P[:, 4] - centre))[:k], axis=0)
        size = rng.uniform(0, 3)
        kick = lambda: size*(rng.standard_normal((2, N)) + 1j*rng.standard_normal((2, N)))
        Q, CQ = add_binaries(d, Q, None, threshold, nmax, kick=kick)
        tries += 1
        if CQ is not None and score(d, Q) < best - 0.1:
            P, cov, best, fails = Q, CQ, score(d, Q), 0
            if log is not None: log.append((P.copy(), None, None))
        else:
            fails += 1
    return P, cov, first, tries


# --- physical parameters ---
def to_linear(A, inc, psi, phi0):
    ap, ax = -A*(1 + np.cos(inc)**2), -2*A*np.cos(inc)
    cp = np.exp(-1j*phi0)*(ap*np.cos(2*psi) + 1j*ax*np.sin(2*psi))
    cx = np.exp(-1j*phi0)*(ap*np.sin(2*psi) - 1j*ax*np.cos(2*psi))
    return np.array([cp.real, cp.imag, cx.real, cx.imag])


def to_physical(p):
    """(A, inc, psi, phi0) with psi in [0, pi/2); (psi + pi/2, phi0 + pi) is the same signal."""
    cp, cx = p[0] + 1j*p[1], p[2] + 1j*p[3]
    l, r = cp + 1j*cx, cp - 1j*cx
    a, b = np.sqrt(abs(l)), np.sqrt(abs(r))
    pl, pr = np.angle(-l), np.angle(-r)
    psi, phi = (pl - pr)/4, -(pl + pr)/2
    m = np.floor(psi/(np.pi/2)); psi -= m*np.pi/2; phi -= m*np.pi
    return np.array([((a + b)/2)**2, np.arccos(np.clip((a - b)/(a + b), -1, 1)), psi, phi % (2*np.pi)])


def simulate(n, rng, snr=(12, 60), mass=0.35):
    """n binaries with random parameters, and data with noise. fdot follows from the chirp mass."""
    P = np.empty((n, 8))
    for i in range(n):
        f = rng.uniform(*BAND)
        mc = mass*10**(0.2*rng.standard_normal())                            # chirp mass [solar masses]
        fdot = 96/5*np.pi**(8/3)*(4.925491e-6*mc)**(5/3)*f**(11/3)
        lin = to_linear(1.0, np.arccos(rng.uniform(-1, 1)), rng.uniform(0, np.pi), rng.uniform(0, 2*np.pi))
        P[i] = [*lin, f, fdot, rng.uniform(0, 2*np.pi), np.arcsin(rng.uniform(-1, 1))]
        P[i, :4] *= np.exp(rng.uniform(*np.log(snr)))/np.linalg.norm(signal(P[i]))
    noise = rng.standard_normal((2, N)) + 1j*rng.standard_normal((2, N))
    return P, model(P) + noise


def overlap(p, q):
    """Normalised product of two signals over both channels."""
    a, b = signal(p), signal(q)
    return np.real(np.vdot(a, b))/(np.linalg.norm(a)*np.linalg.norm(b))


def recovered(Q, truth, level=0.9):
    """Pairs {true: found} whose overlap exceeds `level`, one to one."""
    sq, st = [signal(q).ravel() for q in Q], [signal(t).ravel() for t in truth]
    pairs, best = {}, {}
    for i, a in enumerate(sq):
        o = [np.real(np.vdot(a, b))/(np.linalg.norm(a)*np.linalg.norm(b)) for b in st]
        j = int(np.argmax(o))
        if o[j] > level and o[j] > best.get(j, 0): pairs[j], best[j] = i, o[j]
    return pairs


setup()

if __name__ == "__main__":
    truth, d = simulate(12, np.random.default_rng([12, 34]))                 # simulation 34 of the paper
    truth = truth[np.argsort(truth[:, 4])]
    P, cov, first, tries = solve(d)
    print("first pass: %d binaries, %d right" % (len(first), len(recovered(first, truth))))
    print("after %d group moves: %d binaries, %d right" % (tries, len(P), len(recovered(P, truth))))
    print("chi2 per degree of freedom: %.2f" % (np.sum(np.abs(d - model(P))**2)/(NDATA - P.size)))
    err = np.sqrt(np.diag(cov)).reshape(P.shape)
    print("  true f - 3 mHz    found +- error [uHz]    longitude [deg]     latitude [deg]     SNR")
    for i, j in sorted(recovered(P, truth).items()):
        p, e = P[j], err[j]
        print("  %10.4f    %10.4f +- %.4f    %6.1f +- %4.1f    %6.1f +- %4.1f    %5.1f" % (
            (truth[i, 4] - 3e-3)*1e6, (p[4] - 3e-3)*1e6, e[4]*1e6, *np.degrees([p[6], e[6], p[7], e[7]]),
            np.linalg.norm(signal(p))))
