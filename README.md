# Risk Lab

[Open the daily dashboard](https://6309-lcy.github.io/risk-lab/)

Risk Lab estimates the next trading session's downside risk for the S&P 500 and the next UTC day's exposure limit for BTC and ETH. Every forecast is evaluated against subsequent observations once the day closes.

## Equity risk

[Tail risk](https://6309-lcy.github.io/risk-lab/#tails) shows the next session's value at risk (VaR), expected shortfall (ES), and the historical frequency of losses above the threshold. Start with the latest 252 sessions and compare the crisis window and full history. The backtest always uses the full evaluation period.

- The price index starts in January 1999 and excludes dividends. Loss is the negative simple return. The latest eligible session is the most recent exchange close at least 30 minutes before refresh.
- Historical VaR uses rank `ceil(250 * confidence)` among the previous 250 losses. Historical ES averages the losses at or above that rank. The exponentially weighted moving average (EWMA) model uses 94% previous variance, 6% squared return and a zero-mean normal distribution. Both use a 250-session warmup.
- Kupiec tests the breach rate. Christoffersen tests independence across consecutive sessions. Both use a chi-square reference with one degree of freedom at 5% significance. Rare transitions limit power. A breach means a loss strictly above VaR.
- The distribution compares empirical tail losses with a matched normal using full-sample mean and sample standard deviation. The drawdown is measured from the running closing high. CSV exports contain completed backtest sessions only.

## Exposure limits

[Risk limits](https://6309-lcy.github.io/risk-lab/#limits) shows a daily target based on forecast 97.5% ES and a rolling 365-day simulation of a hypothetical long position. The target equals the budget divided by ES as a fraction of exposure, capped at $30 million. A rebalance occurs when the relative change from the last position reaches the selected band. The outage drill disrupts three decisions starting 14 days from the end, with full history restored on recovery.

- Five-minute UTC data starts in January 2022. Realized variance sums squared five-minute log returns in percent. Quarticity equals 288/3 times the sum of fourth powers. Historical gaps carry forward the last price, which can concentrate changes in the following interval.
- The five models are EWMA, trailing 30-day realized variance, zero-mean Gaussian GARCH(1,1), HAR with lagged 1/7/30-day variance means, and HARQ with an additional lagged daily variance times square-root quarticity term. Regression forecasts have a floor of 0.01 squared percentage points. Regression and GARCH parameters refit on expanding data every 30 days after 365 warmup days.
- For realized variance divided by forecast variance `x`, QLIKE is `x - log(x) - 1`. The earlier period starts in January 2023 and ends before the rolling evaluation year. ETH follows the same protocol with separately estimated parameters. Rankings are retrospective.
- Filtered historical simulation uses the last 365 daily losses scaled by their respective ex-ante volatilities. Today's forecast volatility rescales rank 356 and the highest ten observations' average to estimate VaR and ES. EWMA uses a normal tail. The simulation assumes daily resizing with no fees or slippage and one USDT per dollar. Model limits cannot guarantee a maximum loss.

## Daily refresh

GitHub Actions schedules a refresh at 03:37 and 22:37 UTC, and also runs on pushes to `main` and manual dispatch. Only completed days enter the model. The site displays observation dates and the UTC build time. A failed download, validation or test stops deployment, preserving the previous release. The footer flags a build older than 36 hours. These estimates use daily data; prices may change between updates.

## Local run

Open `site/index.html` for the bundled snapshot. The live build updates its copy separately. To generate current data locally, use Python 3.13 and Node 24:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe market.py
.\.venv\Scripts\python.exe test_studies.py -v
.\.venv\Scripts\python.exe studies.py
node --test test_replay.cjs
```

The downloader verifies monthly and daily ZIP checksums and falls back to public five-minute bars for pending daily archives. Raw files remain in `.cache/`. `studies.py` generates `site/sample.js`. Only `site/` is published. Bundled software and font licenses are in `site/vendor`.
