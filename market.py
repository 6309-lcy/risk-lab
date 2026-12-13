"""Download public market samples and reduce intraday bars to daily risk measures."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd
import requests
from requests.adapters import HTTPAdapter
from urllib3.util import Retry

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / '.cache'
BASE = 'https://data.binance.vision/data/spot/monthly/klines'
INDEX = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?period1=915148800&period2=1546300800&interval=1d'


def get(url):
    with requests.Session() as client:
        retry = Retry(total=3, backoff_factor=1, status_forcelist=[429, 502, 503, 504])
        client.mount('https://', HTTPAdapter(max_retries=retry))
        response = client.get(url, headers={'User-Agent': 'Mozilla/5.0'}, timeout=35)
        response.raise_for_status()
        return response


def index_prices():
    path = CACHE / 'index.csv'
    if not path.exists():
        data = get(INDEX).json()['chart']['result'][0]
        dates = pd.to_datetime(data['timestamp'], unit='s', utc=True).tz_convert('America/New_York')
        prices = pd.Series(data['indicators']['quote'][0]['close'], index=dates.tz_localize(None).normalize())
        if len(prices) != 5031 or not (prices > 0).all() or not prices.index.is_unique:
            raise ValueError('Unexpected index sample')
        CACHE.mkdir(exist_ok=True)
        prices.round(2).rename('close').to_csv(path)
    return pd.read_csv(path, index_col=0, parse_dates=True)['close']


def archive(job):
    symbol, interval, month = job
    filename = f'{symbol}-{interval}-{month}.zip'
    path = CACHE / filename
    url = f'{BASE}/{symbol}/{interval}/{filename}'
    digest = path.with_suffix('.sha256')
    expected = digest.read_text() if digest.exists() else get(url + '.CHECKSUM').text.split()[0]
    raw = path.read_bytes() if path.exists() else get(url).content
    if sha256(raw).hexdigest() != expected:
        raise ValueError(f'Checksum mismatch: {filename}')
    if not path.exists():
        path.write_bytes(raw)
    digest.write_text(expected)
    with ZipFile(BytesIO(raw)) as z:
        bars = pd.read_csv(z.open(z.namelist()[0]), header=None, usecols=[0, 1, 4])
    unit = 'us' if bars.iloc[0, 0] > 10**14 else 'ms'
    bars.index = pd.to_datetime(bars[0], unit=unit)
    if bars.index.has_duplicates or not (bars[[1, 4]] > 0).all().all():
        raise ValueError(f'Invalid bars: {filename}')
    return bars[[1, 4]], expected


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
    return pd.DataFrame({'ret': returns, 'rv': r.pow(2).resample('D').sum(),
                         'rq': 288 / 3 * r.pow(4).resample('D').sum(), 'missing': missing})


def download():
    print('S&P 500 closes:', len(index_prices()), flush=True)
    months = pd.period_range('2022-01', '2026-08', freq='M')
    for symbol, interval in [('BTCUSDT', 1), ('ETHUSDT', 5)]:
        jobs = [(symbol, f'{interval}m', str(month)) for month in months]
        parts, checks = [], []
        with ThreadPoolExecutor(max_workers=5) as pool:
            for job, (frame, checksum) in zip(jobs, pool.map(archive, jobs)):
                parts.append(frame)
                checks.append(checksum)
                if len(parts) % 10 == 0:
                    print(symbol, len(parts), 'months verified', flush=True)
        measures = daily(pd.concat(parts), interval)
        measures.to_csv(CACHE / f'{symbol}.csv')
        print(symbol, sum(map(len, parts)), len(measures), 'days, missing bars:', measures.missing.sum())


if __name__ == '__main__':
    download()
