import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os, json, pairs as Q; from datetime import datetime,timezone; from scipy import ndimage; from nova import calibrate as C
SP='D:/TCM-NOVA/winter/work/'
KN=np.array([0,.0025,.005,.01,.015,.02,.03,.04,.055,.075,.1,.14,.2,.3,1.0]); land=np.load('D:/TCM-NOVA/data/terrain/gb2km-terrain-1.1.0.npz')['land_frac'][::4,::4]>.5; OLD={'x':[0,.0017,.007,.0139,.0244,.0347,.0447,.0589,.0823,.1359,1],'y':[0,.0008,.0032,.0103,.0246,.0514,.0795,.0937,.1033,.1464,.1464]}
day=lambda v:datetime.fromtimestamp(float(v),timezone.utc).strftime('%Y-%m-%d'); bl=lambda g:ndimage.uniform_filter(ndimage.uniform_filter(g,3,mode='nearest'),3,mode='nearest'); OB={}
def obs(d):
    if d not in OB:
        t=datetime.fromisoformat(d).replace(tzinfo=timezone.utc).timestamp(); s=(Q.T>=t)&(Q.T<t+86400); e=np.ones((Q.NY,Q.NX),bool); e[Q.IY[s],Q.IX[s]]=False; OB[d]=((ndimage.distance_transform_edt(e)*2<=10)[::4,::4] if s.any() else np.zeros(land.shape,bool),int(s.sum()))
    return OB[d]
last=day(Q.T.max()-7200); rows=[]
for f in sorted(glob.glob(SP+'p3b/*.npz')):
    z=np.load(f); by={}
    for i,v in enumerate(z['vt']): by.setdefault(day(v),[]).append(i)
    for d,ix in by.items():
        if len(ix)<8 or d>=last: continue
        o,n=obs(d); rows.append((d,float(np.mean(z['lead'][ix])),np.nan_to_num(z['p'][ix]).max(0),np.nan_to_num(z['iss'][ix]).max(0),o,n))
print(len(rows),'run-days',len({r[0] for r in rows}),'days, with lightning on the map',len({r[0] for r in rows if r[5]}))
def curve(R):
    h=np.zeros((3,len(KN)-1))
    for _,_,p,_,o,_ in R: x=bl(p).ravel(); k=np.clip(np.searchsorted(KN,x,side='right')-1,0,len(KN)-2); m=len(KN)-1; h+=[np.bincount(k,minlength=m),np.bincount(k,x,minlength=m),np.bincount(k,o.ravel().astype(float),minlength=m)]
    ok=h[0]>=400; xs,ys=C.pav(h[1][ok]/h[0][ok],h[2][ok]/h[0][ok],h[0][ok]); return np.r_[0,xs,1],np.r_[0,ys,ys[-1]],h
dv=[r for r in rows if r[0]<'2026-12-12']; te=[r for r in rows if r[0]>='2026-12-12']; x,y,h=curve(dv); print('reliability of the day peak (all days): '+'  '.join(f'{a*100:.1f}%->{b*100:.1f}% ({int(n):,})' for a,b,n in zip(*[(lambda g:(g[1]/np.maximum(g[0],1),g[2]/np.maximum(g[0],1),g[0]))(curve(rows)[2])][0]) if n))
def judge(R,lab):
    for nm,k,cx,cy in (('current',3,np.array(OLD['x']),np.array(OLD['y'])),('NOVA 3',2,x,y)):
        c=hit=miss=0; b=0.;m=0
        for r in R:
            q=np.interp(bl(r[k]),cx,cy); yes=((q>=.05)&land).sum()*64>=2000; lit=(r[4]&land).any(); c+=yes; hit+=yes and lit; miss+=(not yes) and lit; b+=((q-r[4])**2).mean(); m+=1
        print(f'  {lab} {nm:8s} outlook days {c} of {len(R)}, {hit} with lightning over land, {c-hit} without; {miss} lightning days with no outlook; day Brier {b/m:.5f}')
judge(dv,'up to 11 Dec'); judge(te,'12-21 Dec (unseen)')
L=[(0.02,'TSTM'),(0.05,'MRGL'),(0.15,'SLGT'),(0.30,'ENH')]
for nm,k in (('current',3),('NOVA 3',2)):
    for lab,R in (('quiet days',[r for r in rows if r[5]==0]),('lightning days',[r for r in rows if r[5]>=5])):
        print(f'  {nm:8s}{lab}: '+'  '.join(f'{w}+ covers {np.mean([(r[k]>=t).mean() for r in R])*100:.1f}% of the map, lightning in {100*np.sum([((r[k]>=t)&r[4]).sum() for r in R])/max(1,np.sum([(r[k]>=t).sum() for r in R])):.0f}% of it' for t,w in L[:3]),' of the lightning area inside TSTM+: %.0f%%'%(100*np.sum([((r[k]>=.02)&r[4]).sum() for r in R])/max(1,np.sum([r[4].sum() for r in R]))) if 'light' in lab else '')
X,Y,_=curve(rows); print('DAY CURVE x',X.round(4).tolist(),'\n          y',Y.round(4).tolist()); json.dump({'x':X.round(4).tolist(),'y':Y.round(4).tolist(),'run_days':len(rows)},open(SP+'daycurve.json','w')); print({d:OB[d][1] for d in sorted(OB) if OB[d][1]>=20})
