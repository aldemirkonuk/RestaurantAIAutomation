# Arithmetic only, every input an assumption (EST). No data.
from statistics import NormalDist as N
nd=N()
# H1 soft-day: base rate of "soft" (8% below weekday mean) at daily log-sd 0.25
p_soft = nd.cdf(-0.0834/0.25); print("H1 base P(soft) =", round(p_soft,3))
days=26; fires=p_soft*days; print("H1 shipped fires/month ~", round(fires,1))
for R in (500,1500,4000):
    for u in (0.0,0.02):
        for dprec in (0.04,0.07,0.12):
            v = fires*dprec*u*0.85*R
            print(f"H1 R=${R} u={u} dprec={dprec}: VoI ${v:.1f}/house/month")
# H2 staffing newsvendor, cost at optimum = (cu+co)*phi(z*)*sigma_servers
cu,co=40.0,110.0; z=nd.inv_cdf(cu/(cu+co)); phi=nd.pdf(z)
for covers in (60,80,150):
    sig_srv = 0.25*covers/25
    daily = (cu+co)*phi*sig_srv
    for g in (0.0127,0.0362):
        print(f"H2 covers={covers} daily mismatch cost ${daily:.1f}; RMSE gain {g}: VoI ${daily*g*days:.1f}/house/month (continuous upper bound)")
# H3 calendar-aware lead-time demand
for ev,items,dp,cost in ((6,2,0.10,18),(8,3,0.15,18),(10,5,0.20,50)):
    print(f"H3 events/yr={ev} items={items} dP={dp} cost=${cost}: VoI ${ev/12*items*dp*cost:.1f}/house/month")
