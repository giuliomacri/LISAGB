# LISAGB: overlapping Galactic binaries in simulated LISA data

LISA will record the signals of thousands of binaries of our Galaxy at the same time, and many of them overlap in frequency. This code simulates a small band of the data, finds the binaries in it and corrects all their parameters together with differential correction, the least-squares method used in orbit determination. The method and the results are described in a short paper, [`paper/lisa_binaries.pdf`](paper/lisa_binaries.pdf).

**[Open the page](https://giuliomacri.github.io/LISAGB/)**: it runs the simulation, the search and the fit in the browser, with settings that can be changed. It shows the positions in the sky, the spectra of the channels A and E, what the code does step by step, how differential correction works, the covariance matrix, a test of the errors, the success rate on many simulations, and the parameters and equations of the fit.

<p align="center">
  <a href="https://giuliomacri.github.io/LISAGB/"><img src="images/page.png" width="760" alt="The page with a simulation of 12 binaries: 3D view of the sky, settings, spectra of the channels A and E with the fitted binaries, and received frequencies"></a>
</p>

## The signal

<p align="center">
  <img src="images/lisa.png" width="820" alt="Orbit of LISA around the Sun, and the frequency and amplitude received from one binary during the year">
  <br>
  <em>The orbit of LISA changes the frequency and the amplitude of each binary during the year.</em>
</p>

Each binary sends an almost constant frequency. The motion of LISA around the Sun shifts it by up to 298 nHz at 3 mHz, and the rotation of the triangle changes the amplitude. Both effects depend on the position of the binary.

At each of the three spacecraft the light that comes back from two arms is compared, as in a Michelson interferometer. This gives three signals, X₁, X₂ and X₃. They share the arms, so their noise is correlated. The channels A = (X₃ − X₁)/√2 and E = (X₁ − 2X₂ + X₃)/√6 have independent noise, and work like two detectors in the same place, turned by 45° with respect to each other.

Every binary has eight parameters: the frequency f, its drift ḟ, the ecliptic longitude λ and latitude β, and the real and imaginary parts of two complex numbers c₊ and c×, one for each polarisation of the wave. Amplitude, inclination, polarisation angle and initial phase are computed from c₊ and c× after the fit.

## The fit

<p align="center">
  <img src="images/fit.png" width="820" alt="Spectrum of the data after removing the fitted binaries one by one, and map of the sky with true and estimated positions">
  <br>
  <em>A simulation with 12 binaries. Left: spectrum after removing the fitted binaries one by one. Right: true and estimated positions, with the 1σ and 2σ errors.</em>
</p>

1. The F-statistic finds the strongest signal on a grid of positions and frequencies. The new binary is added to the model and all the binaries are corrected together. This is repeated until nothing is left above a signal-to-noise ratio of 7. The scheme is that of Slice & Dice (Rubbo et al. 2006).
2. This first pass often stops at a wrong combination of binaries. To correct it, random groups of neighbours in frequency are taken out and found again, and the change is kept if the Bayesian information criterion improves.

| Binaries in 4 µHz | Simulations right after step 1 | Simulations right after step 2 |
|---:|---:|---:|
| 4 | 20 of 20 | 20 of 20 |
| 8 | 17 of 20 | 20 of 20 |
| 12 | 20 of 40 | 35 of 40 |
| 16 | 3 of 20 | 15 of 20 |
| 20 | 2 of 20 | 10 of 20 |

A simulation is right when all its binaries are found and none is false.

## Covariance matrix and errors

<p align="center">
  <img src="images/covariance.png" width="760" alt="Correlation matrix of the 96 parameters of the 12 binaries, with a zoom on binaries 1 and 2">
  <br>
  <em>Covariance matrix of the same fit, shown as correlations.</em>
</p>

The fit gives the errors of all the parameters and the correlations between different binaries. When all the binaries are found, the errors agree with the real differences from the true values.

<p align="center">
  <img src="images/tests.png" width="820" alt="Percentage of right simulations against the number of binaries, and histograms of the errors for each parameter">
  <br>
  <em>Left: simulations completely right, against the number of binaries. Right: estimate minus true value, divided by the error given by the fit. If the errors are correct, 68% of the values are within ±1σ.</em>
</p>

## Contents

| Path | What it is |
|---|---|
| `lisa_binaries.py` | Simulation, search and fit in Python |
| `paper/lisa_binaries.pdf` | The paper |
| `images/` | Figures shown in this README |
| `docs/` | The page, served by GitHub Pages |
| `docs/lisagb.js` | The same simulation, search and fit in JavaScript |
| `docs/worker.js`, `docs/app.js`, `docs/sky3d.js` | Computations in the background, plots and settings, 3D view |
| `docs/data/` | The 120 simulations of the paper |
| `docs/tools/make_page_data.py` | Writes `docs/data` with the Python program |
| `docs/tools/check_against_python.mjs` | Compares the JavaScript fits with the Python ones |
| `docs/tools/check_orbit_intervals.mjs` | Tests the 68% intervals of amplitude, inclination, polarisation and phase |

## Usage

The program needs Python 3 and NumPy.

```
python lisa_binaries.py
```

This runs simulation 34 of the paper, with 12 binaries, and fits it in one or two minutes. From Python:

```python
import numpy as np
import lisa_binaries as lb

lb.setup(years=1, centre=3.002e-3, width=4e-6)      # settings of the paper
truth, d = lb.simulate(8, np.random.default_rng(1), snr=(12, 60))
P, cov, first, tries = lb.solve(d, nmax=20)      # estimates, covariance, end of the first pass, attempts
```

To open the page on your computer, serve the folder with `python -m http.server -d docs` and go to `http://localhost:8000`.

## Checks

- The signals were compared with those of [JAXGB](https://doi.org/10.5281/zenodo.18343478) for 500 random binaries. The overlap differs from 1 by less than 2 × 10⁻⁹ with the same orbit of LISA, and by less than 10⁻⁷ with the equal-arm orbits of LISA Orbits.
- With the signals of JAXGB in place of ours, the first search finds the same binaries in all the 40 simulations with 12 binaries, and the fit gives the same values and errors (frequency, drift and position within 0.02 σ).
- Started from the true parameters, the JavaScript and the Python fits of the 40 simulations with 12 binaries agree within 3 × 10⁻⁵ σ. The first pass ends with the same solution in 37 of them. In the other three both programs stop at a wrong combination, but not the same one.

## What is left out

The noise is white and its level is known, the arms are equal, and there are no gaps and no faint binaries below the threshold. The search assumes that the frequency does not drift during the observation, so it can miss signals at high frequency, with large chirp masses or with long observations.

## References

- Cornish & Rubbo 2003, [LISA response function](https://doi.org/10.1103/PhysRevD.67.022001)
- Cutler 1998, [Angular resolution of the LISA gravitational wave detector](https://doi.org/10.1103/PhysRevD.57.7089)
- Jaranowski, Królak & Schutz 1998, [Data analysis of gravitational-wave signals from spinning neutron stars](https://doi.org/10.1103/PhysRevD.58.063001)
- Prince et al. 2002, [LISA optimal sensitivity](https://doi.org/10.1103/PhysRevD.66.122002)
- Rubbo, Cornish & Hellings 2006, [Slice & Dice](https://doi.org/10.1063/1.2405089)

The page uses [three.js](https://threejs.org) (MIT licence). The code is under the [MIT licence](LICENSE).
