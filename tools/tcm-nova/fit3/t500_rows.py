"""T500 (C) from the same GFS run and hour the index came from, for every row of the autumn 2026 set."""
import sys; sys.path[:0]=['.','..']
import numpy as np, os; from datetime import datetime,timedelta,timezone; from combine import *; import fit_c
R=fit_c.load(); out=np.full(len(R['o']),np.nan,'f4'); k5=G.NAMES.index('t500'); miss=0
gi,gj=GI.ravel(),GJ.ravel()
for r in np.unique(R['run']):
    init=datetime.fromtimestamp(r,timezone.utc); q=init-timedelta(hours=4); cyc=q.replace(hour=q.hour//6*6,minute=0,second=0,microsecond=0); f=SP+f'gfs26/{cyc:%Y%m%d%H}.npz'
    if not os.path.exists(f): miss+=1; continue
    g=np.load(f); F=g['f'].astype(float); T=g['a'][:,k5].astype('f4'); m=np.where(R['run']==r)[0]
    for v in np.unique(R['vt'][m]):
        h=np.clip((v-cyc.timestamp())/3600,F[0],F[-1]); k=int(np.clip(np.searchsorted(F,h)-1,0,len(F)-2)); w=(h-F[k])/(F[k+1]-F[k]); a=T[k]*(1-w)+T[k+1]*w; j=m[R['vt'][m]==v]; c=R['cell'][j]; out[j]=ndimage.map_coordinates(a,[gi[c],gj[c]],order=1,mode='nearest')-(273.15 if np.nanmean(a)>100 else 0)
print('runs without GFS',miss,'rows without',np.isnan(out).sum(),'of',len(out),'T500 percentiles',np.nanpercentile(out,[1,10,50,90,99]).round(1)); np.save('D:/TCM-NOVA/winter/t5rows.npy',out)
