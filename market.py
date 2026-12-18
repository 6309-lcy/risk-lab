"""Download public market samples and reduce intraday bars to daily risk measures."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd
import pandas_market_calendars as mcal
import requests
from requests.adapters import HTTPAdapter
from urllib3.util import Retry

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / '.cache'
BASE = 'https://data.binance.vision/data/spot'
INDEX = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC'
DAY = pd.Timedelta(days=1)


def get(url):
    with requests.Session() as client:
        retry = Retry(total=3, backoff_factor=1, status_forcelist=[429, 502, 503, 504])
        client.mount('https://', HTTPAdapter(max_retries=retry))
        response = client.get(url, headers={'User-Agent': 'Mozilla/5.0'}, timeout=35)
        response.raise_for_status()
        return response


def last_session(now):
    schedule = mcal.get_calendar('NYSE').schedule(now.date() - 14 * DAY, now.date())
    return schedule.index[schedule.market_close <= now - pd.Timedelta(minutes=30)][-1]


def completed_session_close(cutoff):
    """Use the last intraday print at the official close when the daily close is missing."""
    schedule = mcal.get_calendar('NYSE').schedule(cutoff, cutoff)
    if schedule.empty:
        return None
    close_at = schedule.market_close.iloc[0]
    start = schedule.market_open.iloc[0]
    url = (f'{INDEX}?period1={int(start.timestamp())}&period2={int(close_at.timestamp()) + 60}'
           f'&interval=1m')
    data = get(url).json()['chart']['result'][0]
    stamps = pd.to_datetime(data['timestamp'], unit='s', utc=True)
    closes = pd.Series(data['indicators']['quote'][0]['close'], index=stamps)
    closes = closes[(closes.index <= close_at) & np.isfinite(closes) & (closes > 0)]
    if closes.empty or closes.index[-1] < close_at - pd.Timedelta(minutes=5):
        return None
    return float(closes.iloc[-1])


def index_prices(now=None):
    path = CACHE / 'equity.csv'
    if now is None:
        return pd.read_csv(path, index_col=0, parse_dates=True)['close']
    cutoff = last_session(now)
    end = int((cutoff + DAY).tz_localize('UTC').timestamp())
    data = get(f'{INDEX}?period1=915148800&period2={end}&interval=1d').json()['chart']['result'][0]
    dates = pd.to_datetime(data['timestamp'], unit='s', utc=True).tz_convert('America/New_York')
    prices = pd.Series(data['indicators']['quote'][0]['close'], index=dates.tz_localize(None).normalize())
    prices = prices[prices.index <= cutoff]
    # Yahoo sometimes publishes the session row with a null daily close.
    if not prices.empty and prices.index[-1] == cutoff and not np.isfinite(prices.iloc[-1]):
        filled = completed_session_close(cutoff)
        if filled is not None:
            prices.iloc[-1] = filled
    elif prices.empty or prices.index[-1] < cutoff:
        filled = completed_session_close(cutoff)
        if filled is not None:
            prices.loc[cutoff] = filled
            prices = prices.sort_index()
    if (prices.empty or prices.index[-1] != cutoff or prices.index[0] != pd.Timestamp('1999-01-04')
            or not prices.index.is_unique or not prices.index.is_monotonic_increasing
            or not (prices > 0).all() or not np.isfinite(prices).all()
            or prices.index.to_series().diff().max() > 7 * DAY):
        raise ValueError(f'Invalid index history or missing close for {cutoff.date()}')
    prices.round(2).rename('close').to_csv(path)
    return index_prices()


def archive(job):
    symbol, period = job
    frequency = 'daily' if period.freqstr == 'D' else 'monthly'
    filename = f'{symbol}-5m-{period}.zip'
    path = CACHE / filename
    url = f'{BASE}/{frequency}/klines/{symbol}/5m/{filename}'
    digest = path.with_suffix('.sha256')
    try:
        expected = digest.read_text() if digest.exists() else get(url + '.CHECKSUM').text.split()[0]
    except requests.HTTPError as exc:
        if exc.response.status_code != 404:
            raise
        if frequency == 'monthly':
            return pd.concat([archive((symbol, day)) for day in period_days(period)])
        # The daily archive sometimes lags the public bar feed.
        start = int(period.start_time.tz_localize('UTC').timestamp() * 1000)
        url = f'https://data-api.binance.vision/api/v3/klines?symbol={symbol}&interval=5m&startTime={start}&limit=288'
        bars = pd.DataFrame(get(url).json())
        if len(bars) != 288:
            raise ValueError(f'Incomplete {symbol} bars on {period}')
        return normalized(bars, period)
    raw = path.read_bytes() if path.exists() else get(url).content
    if sha256(raw).hexdigest() != expected:
        raise ValueError(f'Checksum mismatch: {filename}')
    if not path.exists():
        path.write_bytes(raw)
    digest.write_text(expected)
    with ZipFile(BytesIO(raw)) as z:
        bars = pd.read_csv(z.open(z.namelist()[0]), header=None, usecols=[0, 1, 4])
    return normalized(bars, period)


def period_days(period):
    return pd.period_range(period.start_time, period.end_time, freq='D')


def normalized(bars, period):
    unit = 'us' if bars.iloc[0, 0] > 10**14 else 'ms'
    bars.index = pd.to_datetime(bars[0], unit=unit)
    bars = bars[[1, 4]].astype(float)
    if (bars.index.has_duplicates or not bars.index.is_monotonic_increasing
            or bars.index[0] != period.start_time or bars.index[-1] != period.end_time.floor('5min')
            or not bars.index.equals(bars.index.floor('5min'))
            or not (bars > 0).all().all() or not np.isfinite(bars).all().all()):
        raise ValueError(f'Invalid bars in {period}')
    return bars


def daily(bars, interval):
    # Exchange maintenance gaps imply a flat last traded price until the next print.
    grid = bars[4].sort_index().asfreq(f'{interval}min')
    missing = grid.isna().resample('D').sum()
    closes = grid.ffill().resample('5min').last()
    lag = closes.shift(1)
    lag.iloc[0] = bars.iloc[0, 0]
    r = np.log(closes / lag) * 100
    end = closes.resample('D').last()
    returns = end.pct_change() * 100
    returns.iloc[0] = (end.iloc[0] / lag.iloc[0] - 1) * 100
    if not r.resample('D').size().eq(288).all() or (missing * interval > 180).any():
        raise ValueError('Incomplete UTC days')
    return pd.DataFrame({'close': end, 'ret': returns, 'rv': r.pow(2).resample('D').sum(),
                         'rq': 288 / 3 * r.pow(4).resample('D').sum(), 'missing': missing})


def download():
    CACHE.mkdir(exist_ok=True)
    now = pd.Timestamp.now(tz='UTC')
    prices = index_prices(now)
    print('S&P 500:', len(prices), prices.index[-1].date(), prices.iloc[-1], flush=True)
    last = now.tz_localize(None).normalize() - DAY
    month = last.to_period('M')
    periods = list(pd.period_range('2022-01', month - 1, freq='M'))
    periods.extend(pd.period_range(month.start_time, last, freq='D'))
    for symbol in ['BTCUSDT', 'ETHUSDT']:
        with ThreadPoolExecutor(max_workers=5) as pool:
            bars = pd.concat(list(pool.map(archive, [(symbol, period) for period in periods])))
        measures = daily(bars, 5)
        if measures.index[-1] != last or measures.missing.iloc[-1] or (measures.rv <= 0).any():
            raise ValueError(f'Incomplete {symbol} series through {last.date()}')
        measures.to_csv(CACHE / f'{symbol}.csv')
        print(symbol, len(bars), last.date(), measures.close.iloc[-1], 'gaps:', measures.missing.sum(), flush=True)


if __name__ == '__main__':
    download()
