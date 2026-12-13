# Risk Lab

Two independent replications of the market risk studies in [@selfmadequant's Threads post](https://www.threads.com/@selfmadequant/post/Dg2WoXZGzj6). The public [Q5](https://selfmadequant.com/projects/q5-drawdown-tail-risk) and [VR](https://selfmadequant.com/projects/vr-volatility-risk-limits) summaries define the questions and benchmarks. Code, charts and estimates here were produced independently. The author's member-only notebooks and parameter choices were unavailable.

Open `site/index.html` directly. All data, charts, fonts and icons are bundled locally. The site replays historical observations. New market data requires a separate Python rebuild.

## 1. Does a good breach count mean a good model?

Start with Historical, 95%. The S&P 500 price index fell 56.78% between 2007-10-09 and 2009-03-09, regaining its peak on 2013-03-28. Its worst 1% of daily losses averaged 4.69% versus 3.19% for a matched normal distribution (1.47x).

The rolling model recorded 259 breaches over 4,780 forecasts (5.42%). The Kupiec likelihood-ratio test leaves the 5% target plausible (p = 0.190). Yet another breach followed 33 times on the next session (12.74%); a Christoffersen independence test rejects independent hits (p < 0.001). Switch to EWMA at 95%: the next-day rate falls to 6.72%. At 99% both models underestimate the overall breach rate.

- Yahoo Finance `^GSPC`, 5,031 daily closes rounded to cents, January 1999 to December 2018. Loss = negative simple price return. Dividends excluded.
- Full-sample value at risk (VaR) uses a linear sample quantile. Expected shortfall (ES) averages losses at or above it. The comparison normal uses sample mean and standard deviation.
- Forecasts use data through yesterday. Historical VaR uses rank `ceil(250 * confidence)` in the prior 250 losses. A breach means strictly greater. This quantile convention reproduces the public benchmark; linear interpolation changes the counts. EWMA variance weights the previous estimate 94% and yesterday's squared return 6%, seeded with the first squared return. The warmup is identical.
- The tests use asymptotic chi-square references with one degree of freedom. Sparse transitions reduce power. Annual bars cover full years 2000-2018; the overall backtest starts 1999-12-31. The crisis toggle changes only the daily plot. CSV covers all backtest dates.

## 2. How much exposure fits the loss budget?

Use Risk limits to compare the hypothetical long position with a fixed $30m exposure and a daily EWMA-normal reset. The BTC replay (September 2025 through August 2026) gives HARQ variance loss of 0.286 versus GARCH 0.333. The public study reports 0.290 and 0.330. The default $1m ES budget and 10% rebalance band produced 4 realized losses over budget and 100 days with modeled ES above budget. The reference reports 190 modeled overruns. Differences in sizing, calibration, and replay dates can materially change those counts.

- [Binance public spot archives](https://data.binance.vision/): 56 months each of BTCUSDT one-minute and ETHUSDT five-minute bars from January 2022 through August 2026. Monthly ZIPs verified against provider SHA-256 checksums. UTC last trades carried through 80 missing BTC minutes and 16 missing ETH bars. This treatment can concentrate price changes in the next interval.
- Daily realized variance sums squared five-minute log returns in percent. Quarticity is 288/3 times the sum of fourth powers. The next-day HAR regression uses an intercept and lagged 1/7/30-day variance means. HARQ adds the preceding day's variance times the square root of its quarticity. Regression forecasts have a 0.01 variance floor in squared percent units. GARCH(1,1) uses zero-mean daily simple returns and Gaussian likelihood. Regression and GARCH parameters refit on expanding history every 30 days after 365 warmup days. EWMA and trailing 30-day realized variance update daily. ETH uses the same protocol with its own estimated coefficients.
- QLIKE = `x - log(x) - 1`, where x is realized variance / forecast variance. The development score covers 2023-01-01 through 2025-08-31. HARQ performed poorly there, including unstable low forecasts. The replay ranking is descriptive; selecting a winner based on the replay creates hindsight bias.
- Filtered historical simulation scales the prior 365 daily losses by their respective ex-ante daily sigma, then multiplies rank 356 and the top-ten mean by today's forecast sigma for 97.5% VaR and ES. EWMA uses the normal quantile and normal tail mean. Mean loss vs. ES on VaR exceptions is a diagnostic, not a formal ES test.
- Daily target = min($30m, budget / ES fraction). Resize when the relative change from prior exposure reaches the chosen band. Loss = exposure times negative daily simple return. No slippage, funding, compounding or trading fees; USDT treated at dollar parity. Exposure differs across policies, so breach counts alone cannot establish superiority.
- The outage drill masks only the selected sizing signal on 10-12 March 2026. Freeze holds the previous exposure; suspend goes flat and resets on recovery. The uninterrupted target provides a counterfactual. The drill assumes full history available again on recovery.

## Reproduce

Python 3.13 and Node 24 were used. Node is only needed to run the JavaScript tests. First download requires internet access. Check applicable data provider terms before publishing or redistributing results.

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe market.py
.\.venv\Scripts\python.exe test_studies.py -v
.\.venv\Scripts\python.exe studies.py
node --test test_replay.cjs
```

`market.py` caches the source files in ignored `.cache/`. `studies.py` builds `site/sample.js` with derived observations and forecasts. `site/replay.js` runs the selected exposure policy locally. The website requires no server, authentication or API keys. Third-party asset licenses are in `site/vendor`.

## GitHub Pages

Use a standalone repository, select **Settings > Pages > Source > GitHub Actions**, then run **Publish Risk Lab**. On subsequent pushes to `main`, the workflow tests the packaged sample and publishes only `site/`. Relative asset URLs and hash navigation support project pages under `/risk-lab/`.
