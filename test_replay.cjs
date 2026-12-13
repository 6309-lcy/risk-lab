const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./site/sample.js');
const replay = require('./site/replay.js');
const {equity, BTC, ETH} = window.sample;

test('packaged equity study matches reference', () => {
  const series = equity.models.Historical[95];
  assert.equal(series.threshold.length, equity.loss.length - 250);
  assert.equal(series.report.pairs, 33);
  assert.equal(series.report.hits, 259);
  assert.equal(equity.tail[99].ratio.toFixed(2), '1.47');
});
for (const data of [BTC, ETH]) {
  for (const name of Object.keys(data.models)) {
    test(`${data === BTC ? 'BTC' : 'ETH'} ${name}: limits and outage`, () => {
      const rows = replay(data, name, 1, 0, 'normal');
      assert.equal(rows.length, 365);
      assert.ok(rows.every(r => r.held <= 30 && r.held > 0 && r.risk <= 1 + 1e-10));
      const t = data.dates.indexOf('2026-03-10');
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
