const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./site/sample.js');
const replay = require('./site/replay.js');
const {equity, BTC, ETH} = window.sample;

test('equity forecasts and counts reconcile with realized outcomes', () => {
  for (const model of Object.values(equity.models)) for (const series of Object.values(model)) {
    assert.equal(series.threshold.length, equity.loss.length - 250);
    const flags = series.threshold.map((v,i)=>equity.loss[i+250]>v);
    assert.equal(series.report.hits,flags.filter(Boolean).length);
    assert.equal(series.report.pairs,flags.filter((v,i)=>v && flags[i+1]).length);
    assert.ok(series.nextES >= series.nextVar && series.nextVar > 0);
  }
  assert.equal(equity.histogram.observed.reduce((a,b)=>a+b),equity.loss.length);
  assert.deepEqual(BTC.dates, ETH.dates);
});
for (const data of [BTC, ETH]) {
  for (const name of Object.keys(data.models)) {
    test(`${data === BTC ? 'BTC' : 'ETH'} ${name}: limits and outage`, () => {
      const rows = replay(data, name, 1, 0, 'normal');
      assert.equal(rows.length, 365);
      assert.ok(rows.every(r => r.held <= 30 && r.held > 0 && r.risk <= 1 + 1e-10));
      const m = data.models[name];
      assert.ok(m.nextES >= m.nextVar && m.nextVar > 0 && m.nextSigma > 0);
      const t = data.dates.length - 14;
      const halted = replay(data, name, 1, .1, 'suspend');
      const frozen = replay(data, name, 1, .1, 'freeze');
      for (let i = t; i < t + 3; i++) {
        assert.equal(halted[i].held, 0);
        assert.equal(frozen[i].held, frozen[t-1].held);
      }
      assert.equal(halted[t+3].held, rows[t+3].limit);
    });
  }
}
