"""Synthetic only. 8: weekly_demand_slide (recommendations.service.ts:290-296) fire rate:
last-7-day sum vs previous-7-day sum < -10%, iid lognormal daily noise, no trend."""
import numpy as np
rng = np.random.default_rng(11)
for sigma in (0.15, 0.25, 0.40):
    x = np.exp(rng.normal(0, sigma, (200000, 14)))
    r = x[:, 7:].sum(1) / x[:, :7].sum(1) - 1
    print(f"sigma={sigma:.2f}: P(fire)={(r < -0.10).mean():.3f}")
