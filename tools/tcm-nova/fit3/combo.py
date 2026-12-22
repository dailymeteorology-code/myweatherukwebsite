"""The combination: candidate sets of signals, each fitted without the week it is tested on. DEV = up to 11 Dec; TEST = 12-22 Dec, never used to choose."""
import sys; sys.path[:0]=['.','..']
from fit_c import *; from fitlib import fit,expit
R=load(); t0=datetime(2026,12,12,tzinfo=timezone.utc).timestamp(); dev=R['vt']<t0; o,w=R['o'],R['w']; L=R['lead']; ld=L/48; print('rows',len(o),'events',int(o.sum()),'dev',int(o[dev].sum()),'test',int(o[~dev].sum()))
z=dict(v5=logit(R['raw'])+5,low=np.clip(R['low'],-9.21,6)+5,cape=np.sqrt(np.clip(np.nan_to_num(R['cape']),0,None))/10,rain=np.log(.02+np.nan_to_num(R['rain']))+2)
has=np.isfinite(R['U'][:,0,0])|np.isfinite(R['U'][:,1,0])|np.isfinite(R['U'][:,2,0])|np.isfinite(R['U'][:,3,0])|np.isfinite(R['U'][:,4,0])
E_=(3e-3,1e-3,5e-4,3e-4)
for q in 'UH':
    for m in ('new','all',12.):
        A=lag(R[q],m)
        for s in range(4): z[f'{q}{s}{"n" if m=="new" else "a" if m=="all" else "h"}']=lg(A[:,s],E_[s])
z['nouk']=(~has).astype('f4'); z['lead']=ld
def X_(names):
    c=[]
    for n in names:
        a=1.
        for p in n.split('*'): a=a*z[p]
        c.append(a)
    return np.stack(c,1).astype('f4')
W=weeks(R)
def cv(names,l2=2.,m=dev):
    X=X_(names); p=np.zeros(len(o))
    for k in np.unique(W[m]): te=m&(W==k); tr=m&(W!=k); b=fit(X[tr],o[tr],l2=l2,wt=w[tr],inf=60.); p[te]=expit(b[0]+X[te]@b[1:])
    return p
if __name__=='__main__':
    P={'as issued (2.3)':R['iss'],'raw V5':np.nan_to_num(R['raw'])}
    S={'V5 only':['v5','lead','v5*lead'],'low':['low','lead','low*lead'],'low+rain':['low','rain','lead','low*lead'],'UK newest':['U1n','U3n','nouk','lead','U1n*lead'],'UK 5 runs':['U1a','U3a','nouk','lead','U1a*lead'],
       'low+UK newest':['low','U1n','U3n','nouk','lead','low*lead','U1n*lead'],'low+UK 5 runs':['low','U1a','U3a','nouk','lead','low*lead','U1a*lead'],'low+UK5+hail':['low','U1a','U3a','H1a','H3a','nouk','lead','low*lead','U1a*lead'],
       'low+UK5+rain':['low','rain','U1a','U3a','nouk','lead','low*lead','U1a*lead'],'low+UK5+rain+V5':['low','rain','v5','U1a','U3a','nouk','lead','low*lead','U1a*lead'],'everything':['low','rain','v5','cape','U1a','U3a','H1a','H3a','nouk','lead','low*lead','U1a*lead','v5*lead']}
    for k,n in S.items(): P[k]=cv(n)
    show('ALL (dev, weeks left out)',P,o,w,dev)
    mon=np.array([datetime.fromtimestamp(v,timezone.utc).month for v in np.unique(R['vt'])])[np.searchsorted(np.unique(R['vt']),R['vt'])]; K=['as issued (2.3)','low','UK 5 runs','low+UK 5 runs','low+UK5+rain','everything']; Q={k:P[k] for k in K}
    for a,b in((0,24),(24,54),(54,99)): show(f'lead {a}-{b} h',P,o,w,dev&(L>=a)&(L<b))
    for a,b in((0,100),(100,300),(300,9e9)): show(f'MUCAPE {a}-{b}',Q,o,w,dev&(R['cape']>=a)&(R['cape']<b))
    for m in (10,11): show(f'month {m}',Q,o,w,dev&(mon==m))
