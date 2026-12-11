import { describe, expect, it } from 'vitest'
import { dashboardTip, dashboardTour } from './dashboard'

// The dashboard tour runs for every role. Staff have no "Paid to vendors"
// tiles (DASH-W22, KpiRow.tsx: they read Deliveries and Bottles in), so no
// step may tell them about money they cannot see.
describe('dashboard tour copy is true for staff', () => {
  const words = [dashboardTip.body, ...dashboardTour.steps.flatMap((s) => [s.title, s.description])].join(' ')

  it('never mentions paying vendors', () => {
    expect(words).not.toMatch(/\bpaid\b|\bpay\b|\bspend|\bspent\b/i)
  })

  it('still names the vendor tiles every role has', () => {
    expect(dashboardTour.steps[0].description).toMatch(/vendor figures for today and the month/)
  })
})
