"""Autumn 2026: every archived NOVA run (03Z and 15Z) with, at the same thinned cells, the low-CAPE index (GFS), the UKV's own lightning and hail
from its last five 3-hourly runs, and the Met Office strikes. One npz a run -> scratch C:, for the combination fit."""
import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os, time, multiprocessing as mp; from datetime import datetime,timedelta,timezone
from scipy import ndimage
SP='D:/TCM-NOVA/winter/work/'
OUT=SP+'c/'; EX=10; SIG=(1.,2.5,5.,10.)        # smoothing in 8 km blocks: 8, 20, 40, 80 km
_Z={}
def ukv(c):
    if c not in _Z:
        f=f'D:/TCM-NOVA/winter/ukvC/{c:%Y%m%d%H}.npz'
        if len(_Z)>14: _Z.pop(next(iter(_Z)))
        try:
            z=np.load(f); _Z[c]={k:z[k].astype('f4') for k in ('fa','hs','fl')}
        except Exception: _Z[c]=None
    return _Z[c]
def window(z,k,lead):       # hours around the frame: the accumulation ending an hour before counts half, at it and an hour after in full, two after half
    a=0;w=0
    for dh,q in ((-1,.5),(0,1.),(1,1.),(2,.5)):
        i=int(round(lead))+dh-1
        if 0<=i<54 and np.isfinite(z[k][i]).any(): a=a+q*np.nan_to_num(z[k][i]); w+=q
    return a/w if w>=1.5 else None
def one(f):
    import gfs_get as G; from nova import calibrate as C; from combine import gfs_index
    o=OUT+os.path.basename(f)
    if os.path.exists(o): return 'have '+o[-24:]
    z=np.load(f); init=datetime.fromisoformat(str(z['init'])).astimezone(timezone.utc)
    if init.hour not in (2,3,14,15) or not str(z['engine']).startswith('nova-v5'): return 'skip'
    q=init-timedelta(hours=4); cyc=q.replace(hour=q.hour//6*6); gf=SP+f'gfs26/{cyc:%Y%m%d%H}.npz'
    if not os.path.exists(gf): return 'no gfs '+gf[-16:]
    g=np.load(gf); F=g['f']; S=gfs_index(g['a'],F); sp=C._era_file(C.SHIPPED_FILE)['p_thunder']
    u0=(init-timedelta(hours=3)).replace(tzinfo=None); u0=u0.replace(hour=u0.hour//3*3,minute=0); R={k:[] for k in ('o','raw','iss','low','cape','rain','v1','lead','vt','U','H','D')}
    for i,l in enumerate(z['lead']):
        fh=(z['vt'][i]-cyc.timestamp())/3600; k=int(np.argmin(abs(F-fh)))
        if abs(F[k]-fh)>1.51: continue
        s=(slice(i%2,None,2),slice(i%2,None,2)); sh=(79,59); pad=lambda a:np.pad(a[s].astype('f4'),((0,sh[0]-a[s].shape[0]),(0,sh[1]-a[s].shape[1])),constant_values=np.nan)
        u=z['p_thunder_uncal'][i].astype('f4'); p=z['p_thunder'][i].astype('f4'); cal=str(z['cal'][i]); r=u if np.isfinite(u).any() else (p if ('uncal' in cal or not cal) else np.full_like(p,np.nan))
        cp=z['mu_cape'][i].astype('f4'); U=np.full((5,4)+sh,np.nan,'f4'); H=U.copy(); Dn=U.copy()
        for a in range(5):
            c=u0-timedelta(hours=3*a); y=ukv(c)
            if y is None: continue
            L=(z['vt'][i]-c.replace(tzinfo=timezone.utc).timestamp())/3600
            if L>53.5 or L<0.5: continue
            for A,key in ((U,'fa'),(H,'hs'),(Dn,'fl')):
                w=window(y,key,L)
                if w is None: continue
                for m,sg in enumerate(SIG): A[a,m]=pad(ndimage.gaussian_filter(w,sg,mode='nearest')[EX:-EX,EX:-EX])
        for n,v in (('o',pad(z['o'][i].astype('f4'))),('raw',pad(r)),('iss',pad(C.apply_lightning(r,float(l),cp,sp))),('low',pad(S[k])),('cape',pad(cp)),('rain',pad(ndimage.gaussian_filter(np.clip(np.nan_to_num(z['precip'][i].astype('f4')),0,None),1.5,mode='nearest'))),('v1',pad(z['flash_density'][i].astype('f4'))),('lead',float(l)),('vt',float(z['vt'][i])),('U',U),('H',H),('D',Dn)): R[n].append(v)
    np.savez(o,init=str(z['init']),**{k:np.asarray(v,np.float64 if k=='vt' else np.float16 if k in('U','H','D','cape','rain') else np.float32) for k,v in R.items()}); return o[-24:]+f' {len(R["lead"])}'
if __name__=='__main__':
    os.makedirs(OUT,exist_ok=True); t=time.time(); fs=sorted(glob.glob(SP+'pairs/*.npz'))
    with mp.Pool(5) as p:
        for i,r in enumerate(p.imap(one,fs)):
            if i%12==0 or 'no' in r: print(i,r,round(time.time()-t),'s',flush=True)
    print('finished',len(glob.glob(OUT+'*.npz')),round(time.time()-t),'s')
