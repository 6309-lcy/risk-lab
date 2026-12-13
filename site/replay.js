'use strict';

// Inputs are percentage losses per unit exposure. Dollar limits are in millions.
function replay(data, name, budget, band, fallback) {
  const model = data.models[name];
  const outage = data.dates.indexOf('2026-03-10');
  let held = 0;
  return data.dates.map((date, i) => {
    const gap = i - outage;
    const stale = outage >= 1 && gap >= 0 && gap < 3;
    const es = model.es[i] / 100;
    const limit = Math.min(30, budget / es);
    if (stale && fallback === 'suspend') held = 0;
    else if (!(stale && fallback === 'freeze')) {
      if (!held || Math.abs(limit / held - 1) >= band || band === 0) held = limit;
    }
    const loss = -data.returns[i] / 100;
    const ewma = Math.min(30, budget * 100 / data.models.EWMA.es[i]);
    return {date, limit, held, loss: loss * held, risk: held * es, fixedLoss: loss * 30,
      ewmaLoss: loss * ewma, ewma, sigma: model.sigma[i], realized: data.realized[i],
      var: model.var[i], es: model.es[i], returnPct: data.returns[i],
      feed: stale ? fallback : 'normal'};
  });
}

if (typeof module !== 'undefined') module.exports = replay;
