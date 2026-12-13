"""Build the browser dataset. Returns, losses and volatilities are in percent."""
import json

import numpy as np
import pandas as pd
from arch import arch_model
from scipy.special import xlogy
from scipy.stats import chi2, norm

from market import CACHE, ROOT, index_prices


def likelihood(hits, n, prob=None):
    if not n:
        return 0.0
    p = hits / n if prob is None else prob
    return xlogy(hits, p) + xlogy(n - hits, 1 - p)


def score(b, target):
    n, hits = len(b), int(b.sum())
    coverage = likelihood(hits, n) - likelihood(hits, n, target)
    prev = int(b[:-1].sum())
    pairs = int((b[:-1] & b[1:]).sum())
    following = int(b[1:].sum())
    separate = likelihood(pairs, prev) + likelihood(following - pairs, n - 1 - prev)
    pooled = likelihood(following, n - 1)
    return dict(days=n, hits=hits, rate=100 * hits / n, pairs=pairs, prev=prev,
                repeat=100 * pairs / prev if prev else None,
                kupiec=chi2.sf(max(0, 2 * coverage), 1),
                independence=chi2.sf(max(0, 2 * (separate - pooled)), 1) if 0 < prev < n-1 else None)


def ewma(returns):
    return returns.pow(2).ewm(alpha=.06, adjust=False).mean().shift()


def numbers(series):
    return np.asarray(series, dtype=float).round(9).tolist()


def backtest(loss, name, level):
    p = level / 100
    z = norm.ppf(p)
    if name == 'Historical':
        # Nearest rank: the 238th sorted loss for a 250-day 95% forecast.
        sample = np.lib.stride_tricks.sliding_window_view(loss.values, 250)
        threshold = np.sort(sample, axis=1)[:, int(np.ceil(p * 250)) - 1]
        shortfall = np.array([row[row >= v].mean() for row, v in zip(sample, threshold)])
    else:
        sigma = np.sqrt(loss.pow(2).ewm(alpha=.06, adjust=False).mean().values[249:])
        threshold, shortfall = z * sigma, sigma * norm.pdf(z) / (1 - p)
    hits = loss.values[250:] > threshold[:-1]
    return dict(threshold=numbers(threshold[:-1]), es=numbers(shortfall[:-1]),
                nextVar=threshold[-1], nextES=shortfall[-1],
                exceptions=np.flatnonzero(hits).tolist(), report=score(hits, 1 - p))


def equity():
    prices = index_prices()
    dd = 100 * (prices / prices.cummax() - 1)
    trough = dd.idxmin()
    peak = prices.loc[:trough].idxmax()
    recovery = prices.loc[trough:][prices.loc[trough:] >= prices[peak]].index
    loss = -100 * prices.pct_change().dropna()
    mu, sigma = loss.mean(), loss.std()
    tails = {}
    for level in (95, 99):
        p = level / 100
        var = loss.quantile(p)
        es = loss[loss >= var].mean()
        normal = mu + sigma * norm.pdf(norm.ppf(p)) / (1 - p)
        tails[str(level)] = dict(var=var, es=es, normal=normal, ratio=es / normal)
    bound = max(12, int(np.ceil(loss.abs().max())))
    edges = np.arange(-bound, bound + .25, .25)
    expected = np.diff(norm.cdf(edges, mu, sigma)) * len(loss)
    histogram = dict(x=numbers(edges[:-1] + .125), observed=np.histogram(loss, edges)[0].tolist(),
                     normal=numbers(expected))
    return dict(close=prices.iloc[-1], dates=loss.index.strftime('%Y-%m-%d').tolist(), loss=numbers(loss), dd=numbers(dd.iloc[1:]),
                drawdown=dict(depth=-dd.min(), peak=str(peak.date()), trough=str(trough.date()),
                              recovery=str(recovery[0].date()) if len(recovery) else None), histogram=histogram, tail=tails,
                models={name: {str(p): backtest(loss, name, p) for p in [95, 99]}
                        for name in ['Historical', 'EWMA']})


def forecasts(obs):
    rv, r = obs.rv, obs.ret
    features = pd.DataFrame({'intercept': 1., 'day': rv, 'week': rv.rolling(7).mean(),
                             'month': rv.rolling(30).mean(), 'noise': rv * np.sqrt(obs.rq)}).shift()
    out = pd.DataFrame({'EWMA': ewma(r), 'RV30': features.month}, index=r.index)
    out[['GARCH', 'HAR', 'HARQ']] = np.nan
    # Fit on the expanding history every 30 days. Update the features daily.
    for t in range(365, len(r), 30):
        stop = min(t + 30, len(r))
        g = arch_model(r.iloc[:t], mean='Zero', vol='GARCH', p=1, q=1, rescale=False).fit(disp='off')
        if g.convergence_flag:
            raise RuntimeError(f'GARCH failed at {r.index[t]}')
        omega, alpha, beta = g.params.values
        v = g.conditional_volatility.iloc[-1] ** 2
        for j in range(t, stop):
            v = omega + alpha * r.iloc[j-1] ** 2 + beta * v
            out.loc[r.index[j], 'GARCH'] = v
        for name, count in [('HAR', 4), ('HARQ', 5)]:
            x = features.iloc[:, :count].values
            params = np.linalg.lstsq(x[30:t], rv.values[30:t], rcond=None)[0]
            out.loc[r.index[t:stop], name] = np.maximum(x[t:stop] @ params, .01)
    return out


def filtered_tail(returns, sigma):
    residuals = (-returns / sigma).shift().rolling(365)
    var = residuals.quantile(.975, interpolation='higher')
    es = residuals.apply(lambda xs: np.sort(xs)[-10:].mean(), raw=True)
    return var * sigma, es * sigma


def crypto(symbol):
    frame = pd.read_csv(CACHE / f'{symbol}USDT.csv', index_col=0, parse_dates=True)
    # The extra row contains no observations. Only lagged inputs can enter its forecast.
    future = frame.reindex(frame.index.union([frame.index[-1] + pd.DateOffset(days=1)]))
    fc = forecasts(future)
    ratio = fc.iloc[:-1].rdiv(frame.rv, axis=0)
    qlike = ratio - np.log(ratio) - 1
    start = len(frame) - 365
    models = {}
    for name in fc:
        sigma = np.sqrt(fc[name])
        if name == 'EWMA':
            z = norm.ppf(.975)
            var, es = z * sigma, norm.pdf(z) * sigma / .025
        else:
            var, es = filtered_tail(future.ret, sigma)
        hits = (-frame.ret > var.iloc[:-1]).iloc[start:]
        replay = slice(start, -1)
        models[name] = dict(dev=qlike[name].iloc[365:start].mean(),
                            replay=qlike[name].iloc[start:].mean(), sigma=numbers(sigma.iloc[replay]),
                            var=numbers(var.iloc[replay]), es=numbers(es.iloc[replay]),
                            nextSigma=sigma.iloc[-1], nextVar=var.iloc[-1], nextES=es.iloc[-1],
                            hits=int(hits.sum()), realizedTail=-frame.ret.iloc[start:][hits].mean() if hits.any() else None,
                            predictedTail=es.iloc[replay][hits].mean() if hits.any() else None)
    return dict(close=frame.close.iloc[-1], nextDate=str(future.index[-1].date()),
                dates=frame.index[start:].strftime('%Y-%m-%d').tolist(),
                returns=numbers(frame.ret.iloc[start:]), realized=numbers(np.sqrt(frame.rv.iloc[start:])),
                models=models, missing=int(frame.missing.sum()))


if __name__ == '__main__':
    data = dict(equity=equity(), BTC=crypto('BTC'), ETH=crypto('ETH'),
                updated=pd.Timestamp.now(tz='UTC').strftime('%Y-%m-%d %H:%M UTC'))
    text = json.dumps(data, allow_nan=False, separators=(',', ':'))
    (ROOT / 'site' / 'sample.js').write_text('window.sample=' + text + ';\n', encoding='utf-8')
    print(data['equity']['models']['Historical']['95']['report'])
    for symbol in ['BTC', 'ETH']:
        print(symbol, [(key, round(v['dev'], 4), round(v['replay'], 4), v['hits'])
                       for key, v in data[symbol]['models'].items()])
