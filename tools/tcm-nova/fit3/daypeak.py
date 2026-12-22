"""NOVA 3 on every archived run, on the whole map -> p3/<run>.npz; then the whole-day curve for the 3-day outlook."""
import sys; sys.path[:0]=['.','..']
import numpy as np, glob, os, json, time, multiprocessing as mp; from datetime import datetime,timedelta,timezone; from scipy import ndimage
SP='D:/TCM-NOVA/winter/work/'
def one(f):
    from nova import nova3 as N3, ukv_flash as UF, calibrate as C; b=os.path.basename(f); o=SP+'p3b/'+b
    if os.path.exists(o): return b
    spec=json.load(open(SP+'spec.json')); z=np.load(f); q=np.load(SP+'c_all33/'+b); lo,ix=q['full'],q['idx']; L=z['lead'][ix]; init=datetime.fromisoformat(str(z['init'])).astimezone(timezone.utc); lag=UF.Lagged(init); Z={}
    def hour(kind,run,lead):
        k=run.strftime('%Y%m%d%H')
        if k not in Z:
            try: Z[k]=np.load(f'D:/TCM-NOVA/winter/ukvC/{k}.npz')['fa'].astype('f4')
            except Exception: Z[k]=None
        a=Z[k]; return a[lead-1] if a is not None and 1<=lead<=54 and np.isfinite(a[lead-1]).any() else None
    lag.hour=hour; P=[]; I=[]; l0=list(z['lead']); sp=C._era_file(C.SHIPPED_FILE)['p_thunder']; cr=slice(UF.EX,-UF.EX)
    for n,l in enumerate(L):
        i=l0.index(float(l)); vt=datetime.fromtimestamp(float(z['vt'][i]),timezone.utc); u=z['p_thunder_uncal'][i].astype('f4'); p=z['p_thunder'][i].astype('f4'); cal=str(z['cal'][i]); r=u if np.isfinite(u).any() else (p if ('uncal' in cal or not cal) else np.full_like(p,np.nan))
        s=lag.at('flash',vt); fl={g:UF.spread(s,g)[cr,cr] for g in (20,80)} if any(a is not None for a in s) else None
        P.append(N3.thunder(N3.signals(spec,lead_h=float(l),low=lo[n],v5=r,flash=fl),spec)); I.append(C.apply_lightning(r,float(l),z['mu_cape'][i].astype('f4'),sp))
    np.savez_compressed(o,p=np.array(P,'f4'),iss=np.array(I,'f4'),lead=L,vt=z['vt'][ix],init=str(z['init'])); return b
if __name__=='__main__':
    os.makedirs(SP+'p3b',exist_ok=True); e=json.load(open(SP+'final_eq.json')); w=json.load(open(SP+'within.json'))
    json.dump({'form':'nova3-1','runs':5,'floors':{'20':1e-3,'80':3e-4},'sigmas_km':{'flash':[20,80],'hail':[]},'within_10km':w,'main':e['main'],'ukv':e['ukv']},open(SP+'spec.json','w'))
    t=time.time(); fs=[f for f in sorted(glob.glob(SP+'pairs/*.npz')) if os.path.exists(SP+'c_all33/'+os.path.basename(f))]
    with mp.Pool(4) as p: n=len(list(p.imap_unordered(one,fs)))
    print(n,'runs',round(time.time()-t),'s')
