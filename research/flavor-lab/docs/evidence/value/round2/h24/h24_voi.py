"""H24 VoI, ESTIMATE only (parameters, no data). Net per fire for buying H months of cover
ahead of a linear rise g over 3 months: benefit = phi*spend*sum_{h=1..H} g*h/3 ; carry = c*spend*H(H+1)/2
(cadence-value.ts triangular carry); interruption = 8 USD (plan 9f parameter)."""
import itertools
rows=[]
for spend,g,phi,c,H in itertools.product((200,400,600),(0.10,0.30),(0.16,0.53,1.0),(0.0025,0.01),(1,3)):
    ben=phi*spend*sum(g*h/3 for h in range(1,H+1))
    carry=c*spend*H*(H+1)/2
    net=ben-carry-8
    rows.append((spend,g,phi,c,H,net,net*2/12))
def show(filt,label):
    sel=[r for r in rows if filt(r)]
    lo=min(sel,key=lambda r:r[6]); hi=max(sel,key=lambda r:r[6])
    print(f"{label}: per-house-month range {lo[6]:+.2f} .. {hi[6]:+.2f} USD  (n={len(sel)})")
show(lambda r: r[2]<1 and r[4]==3, "candidate frame (phi ERS 0.16-0.53, H=3, CONDITIONAL on the move happening)")
show(lambda r: r[2]==1.0 and r[4]==3, "plan 5e frame (phi~1, H=3, conditional)")
show(lambda r: r[2]==1.0 and r[4]==1, "shelf-life-feasible frame (phi~1, H=1 month, conditional)")
show(lambda r: r[0]==400 and r[2]==1.0 and r[4]==1, "median-ish house 400/mo, phi~1, H=1")
# the gate actually ruled: the spend floor. Arming it only suppresses fires whose net < 0;
# the most it can save is the interruption cost of below-floor fires.
print("spend-floor gate VoI ceiling: 2 fires/yr x 8 USD = 16 USD/yr = %.2f USD per below-floor item per month; 0 today (dark run reaches nobody)" % (16/12))
