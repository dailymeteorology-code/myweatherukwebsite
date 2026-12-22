"""The shipped combination: weights learned on all of 2025 (fit_b3) as the starting point, adjusted on autumn 2026 NOVA runs, each week scored by a fit without it; then once on 12-22 December."""
import sys; sys.path[:0]=['.','..']
from combo import *
# from 2025: with the UKV, and without it
PB=dict(const=-6.426,low=.963,U1a=.275,U3a=.221); PL=dict(const=-5.754,low=1.152)
def prior(names,extra={}):
    v={'low':PB['low'],'U1a':PB['U1a'],'U3a':PB['U3a'],'U1n':PB['U1a'],'U3n':PB['U3a'],'nouk':PL['const']-PB['const'],'low*nouk':PL['low']-PB['low'],**extra}; return np.r_[PB['const'],[v.get(n,0.) for n in names]]
def cvp(names,l2,m=dev,pr=None,extra={}):
    X=X_(names); p=np.zeros(len(o)); P0=prior(names,extra) if pr is None else pr; l=np.array([l2[0] if n in ('low','U1a','U3a','U1n','U3n','low*nouk') else l2[1] for n in names])
    for k in np.unique(W[m]): te=m&(W==k); tr=m&(W!=k); b=fit(X[tr],o[tr],l2=l,prior=P0,wt=w[tr],inf=60.); p[te]=expit(b[0]+X[te]@b[1:])
    return p
def full(names,l2,m,extra={}):
    X=X_(names); l=np.array([l2[0] if n in ('low','U1a','U3a','U1n','U3n','low*nouk') else l2[1] for n in names]); return fit(X[m],o[m],l2=l,prior=prior(names,extra),wt=w[m],inf=60.)
BASE=['low','U1a','U3a','nouk','low*nouk','lead','low*lead']
SETS={'base':BASE,'+ U x lead':BASE+['U1a*lead'],'+ V5':BASE+['U1a*lead','v5'],'+ V5, V5 x lead':BASE+['U1a*lead','v5','v5*lead'],'+ V5 + CAPE':BASE+['U1a*lead','v5','v5*lead','cape'],'+ hail':BASE+['U1a*lead','v5','v5*lead','H1a','H3a']}
if __name__=='__main__':
    P={'as issued (2.3)':R['iss']}
    for k,n in SETS.items():
        for tag,l2 in (('',(20.,3.)),(' loose',(4.,2.)),(' tight',(100.,6.))):
            if tag and k not in ('+ V5, V5 x lead',): continue
            P[k+tag]=cvp(n,l2)
    show('ALL (dev, weeks left out)',P,o,w,dev)
    for a,b in((0,24),(24,54),(54,99)): show(f'lead {a}-{b} h',P,o,w,dev&(L>=a)&(L<b))
    show('MUCAPE under 100',P,o,w,dev&(R['cape']<100)); show('MUCAPE 100 and over',P,o,w,dev&(R['cape']>=100))
    for k in ('base','+ V5, V5 x lead','+ V5 + CAPE'): print(k,dict(zip(['const']+SETS[k],full(SETS[k],(20.,3.),dev).round(3))))
