import unittest
import numpy as np
import pandas as pd

from studies import backtest, equity, forecasts, filtered_tail, score


class ResearchTests(unittest.TestCase):
    def test_public_sp500_targets(self):
        study = equity()
        self.assertEqual(len(study['dates']), 5030)
        self.assertAlmostEqual(study['tail']['99']['ratio'], 1.47, places=2)
        self.assertAlmostEqual(study['drawdown']['depth'], 56.8, places=1)
        report = study['models']['Historical']['95']['report']
        self.assertEqual((report['hits'], report['pairs']), (259, 33))
        self.assertAlmostEqual(report['repeat'], 12.7, places=1)
        self.assertGreater(report['kupiec'], .05)
        self.assertLess(report['independence'], .05)

    def test_observation_does_not_enter_own_forecast(self):
        x = pd.Series(np.random.default_rng(42).normal(size=300))
        for name in ['Historical', 'EWMA']:
            base = backtest(x, name, 95)['threshold']
            moved = backtest(x.mask(x.index == 264, 100), name, 95)['threshold']
            np.testing.assert_array_equal(base[:15], moved[:15])

    def test_last_breach_has_no_next_day(self):
        self.assertEqual(score(np.array([True, True, False, True]), .05)['repeat'], 50)
        self.assertIsNone(score(np.array([False, False, True]), .05)['repeat'])

    def test_forecast_alignment(self):
        rng = np.random.default_rng(3)
        obs = pd.DataFrame({'rv': rng.uniform(1, 5, 470), 'ret': rng.normal(size=470),
                            'rq': rng.uniform(2, 8, 470)}, index=pd.date_range('2022-01-01', periods=470))
        changed = obs.copy()
        changed.iloc[430:] *= 2
        pd.testing.assert_frame_equal(forecasts(obs).iloc[:431], forecasts(changed).iloc[:431])

    def test_filtered_tail(self):
        sigma = pd.Series(np.ones(400))
        returns = pd.Series(np.random.default_rng(8).normal(size=400))
        var, es = filtered_tail(returns, sigma)
        self.assertGreater(es.iloc[-1], var.iloc[-1])
        self.assertEqual(es.iloc[-1], filtered_tail(returns.mask(returns.index == 399, -200), sigma)[1].iloc[-1])


if __name__ == '__main__':
    unittest.main()
