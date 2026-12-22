"""The index's test on seasons it never saw -> tests.json, and its logits for 2025 -> b_low.npz (for the year-round combination)."""
import sys; sys.path[:0]=['.','..']
from s1v2_tune import *; import json; SN='D:/TCM-NOVA/winter/work/'
X,y,yr,mo=table(); cm=X[...,0].max(1).astype('f4'); S=np.full((len(y),4),np.nan,'f4')
for te in (2022,2023,2024,2025,2026): z=np.load(SN+f'ship/test_{te}.npz'); S[z['j']]=z['S']
ok=np.isfinite(S[:,0]); P=1-np.exp(-np.logaddexp(0,S.astype('f8')).sum(1)); w=(mo>=11)|(mo<=3); T={'days':len(y)//816}
for lab,q in (('all',ok),('Nov-Mar',ok&w),('Nov-Mar, CAPE under 100 J/kg',ok&w&(cm<100)),('Apr-Oct',ok&~w)):
    p,o=P[q],y[q].astype('f8'); a=o.mean(); l0=-(a*np.log(a)+(1-a)*np.log(1-a)); c=np.clip(p,1e-7,1-1e-7)
    T[lab]=dict(cell_days=int(q.sum()),with_lightning=int(o.sum()),auc=round(auc(p,o),3),auc_cape_alone=round(auc(cm[q],o),3),brier_skill=round(float(1-((p-o)**2).mean()/(a*(1-a))),3),log_skill=round(float(1+(o*np.log(c)+(1-o)*np.log(1-c)).mean()/l0),3),forecast_over_observed=round(float(p.mean()/a),2)); print(lab,T[lab])
json.dump(T,open(SN+'ship/tests.json','w'))
fs=sorted(glob.glob(SP+'2*.npy')); d=[date(int(b[:4]),int(b[4:6]),int(b[6:8])) for b in (os.path.basename(f) for f in fs)]; d=[x for x in d if x<=date(2025,12,31)]; k=[i for i,x in enumerate(d) if x>=date(2024,12,17)]
L_=S.reshape(len(d),24,34,4).transpose(0,3,1,2)[k]; np.savez(SN+'b_low.npz',D=[(d[i]-date(2010,1,1)).days for i in k],L=L_); print('2025 logits',L_.shape,float(np.isfinite(L_).mean()))
