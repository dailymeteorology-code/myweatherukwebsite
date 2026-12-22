"""As final_c, with the cold-air weighting: the UKV's lightning counts less, and the index more, the colder it is at 500 hPa. Weights from 2025 (ukv_2025_cold.py), adjusted on autumn 2026, each week scored by a fit without it."""
import sys; sys.path[:0]=['.','..']
from combo import *
t5=np.load('D:/TCM-NOVA/winter/t5rows.npy'); t5=np.where(np.isfinite(t5),t5,-25.); c5=np.clip((-25-t5)/10,-1.5,1.5); uk=1-z['nouk']
fd=np.clip((t5+40)/15,0,1); z['cf']=((1-fd)*uk).astype('f4')
for q in ('n','a'): z['U1w'+q]=z['U1'+q]*fd; z['U3w'+q]=z['U3'+q]*fd
PO=dict(const=-6.426,low=.963,U1=.275,U3=.221); PN=dict(const=-6.521,low=.845,U1=.292,U3=.341,cold=.618); PL=dict(const=-5.754,low=1.152)
def prior(names):
    new='low*cf' in names; B=PN if new else PO; v={'low':B['low'],'nouk':PL['const']-B['const'],'low*nouk':PL['low']-B['low'],'low*cf':PN['cold']}
    for q in 'na': v.update({'U1'+q:PO['U1'],'U3'+q:PO['U3'],'U1w'+q:PN['U1'],'U3w'+q:PN['U3']})
    return np.r_[B['const'],[v.get(n,0.) for n in names]]
TIGHT=('low','U1a','U3a','U1n','U3n','low*nouk','low*cf','U1wa','U3wa','U1wn','U3wn')
def cvp(names,l2,m=dev):
    X=X_(names); p=np.zeros(len(o)); P0=prior(names); l=np.array([l2[0] if n in TIGHT else l2[1] for n in names])
    for k in np.unique(W[m]): te=m&(W==k); tr=m&(W!=k); b=fit(X[tr],o[tr],l2=l,prior=P0,wt=w[tr],inf=60.); p[te]=expit(b[0]+X[te]@b[1:])
    return p
def full(names,l2,m):
    X=X_(names); l=np.array([l2[0] if n in TIGHT else l2[1] for n in names]); return fit(X[m],o[m],l2=l,prior=prior(names),wt=w[m],inf=60.)
OLD=['low','U1a','U3a','nouk','low*nouk','lead','low*lead','U1a*lead','v5','v5*lead']
NEW=['low','low*cf','U1wa','U3wa','nouk','low*nouk','lead','low*lead','U1wa*lead','v5','v5*lead']
UO=['low','U1n','U3n','nouk','low*nouk','lead','low*lead']; UN=['low','low*cf','U1wn','U3wn','nouk','low*nouk','lead','low*lead']
if __name__=='__main__':
    P={'as issued (2.3)':R['iss'],'NOVA 3 so far':cvp(OLD,(20.,3.)),'with cold air':cvp(NEW,(20.,3.)),'with cold air, loose':cvp(NEW,(4.,2.)),'with cold air, tight':cvp(NEW,(100.,6.))}
    show('ALL (weeks left out)',P,o,w,dev)
    for a,b in((0,24),(24,54),(54,99)): show(f'lead {a}-{b} h',P,o,w,dev&(L>=a)&(L<b))
    mon=np.array([datetime.fromtimestamp(v,timezone.utc).month for v in np.unique(R['vt'])])[np.searchsorted(np.unique(R['vt']),R['vt'])]
    for m in (10,11,12): show(f'month {m}, to 54 h',P,o,w,dev&(mon==m)&(L<54))
    show('500 hPa colder than -30 C, to 54 h',P,o,w,dev&(t5<-30)&(L<54)); show('500 hPa warmer than -20 C, to 54 h',P,o,w,dev&(t5>-20)&(L<54)); show('MUCAPE under 100, to 54 h',P,o,w,dev&(R['cape']<100)&(L<54))
    for k,n in (('old',OLD),('new',NEW)): print(k,dict(zip(['const']+n,full(n,(20.,3.),dev).round(3).tolist())))
