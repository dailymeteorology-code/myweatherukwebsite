"""Does the UKV's own lightning deserve less say in cold air? 2025, each two months unseen, exact day likelihood."""
import sys; which=int(sys.argv[1]); sys.path[:0]=['.','..']
from fit_b4 import *; import time
fd=np.clip((-10*z['t5']*-1-25+40)/15,0,1); z['cf']=1-fd; z['Ua80f']=z['Ua80']*fd; z['Ua20f']=z['Ua20']*fd
G=[{'A: U80 fades':['low','Ua20','Ua80f','low*cf']},{'B: both fade':['low','Ua20f','Ua80f','low*cf']},{'C: index only':['low','Ua20','Ua80','low*cf']},{'D: both + cf':['low','Ua20f','Ua80f','cf','low*cf']},{'E: fade, no index':['low','Ua20f','Ua80f','cf']}
   ]
t0=time.time(); out={}
for k,n in G[which].items():
    X=X_(n); p=np.zeros(len(y))
    for g in range(6): tr=(B!=g)&samp; w=fit(X[tr],y[tr],wt[tr]); te=B==g; p[te]=day(w,X[te])
    out[k]=p; print(k,n,fit(X[samp],y[samp],wt[samp]).round(3),round(time.time()-t0),'s',flush=True)
np.savez(f'D:/TCM-NOVA/winter/b9_{which}.npz',**{k.replace(' ','_'):p for k,p in out.items()},y=y,MO=MO)
