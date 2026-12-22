"""Archived Main Runs against Met Office strikes: thinned cells, one npz per run."""
import sys, json, glob, zlib, numpy as np
from pathlib import Path
from datetime import datetime
from scipy import ndimage
from pyproj import Transformer
W=Path('D:/TCM-NOVA/winter'); OUT=Path('D:/TCM-NOVA/winter/work/pairs'); OUT.mkdir(exist_ok=True)
NY,NX,DX,X0,Y0,TH=625,465,2000.,-230000.,0.,4
tr=Transformer.from_crs('EPSG:4326','EPSG:27700',always_xy=True)
def strikes():
    rows=[]; covered=set()
    for root in (Path('D:/TCM-NOVA/winter/work/mo'), Path('D:/MyWeatherUK-data/lightning/mo')):
        for f in root.glob('*/*.csv'):
            k=(f.parent.name,f.stem)
            if k in covered: continue
            try: a=np.loadtxt(f,delimiter=',',ndmin=2,usecols=(0,1,2))
            except Exception: continue
            covered.add(k)
            if a.size: rows.append(a)
    for f in Path('D:/TCM-NOVA/data/lightning').glob('20*.json'):
        a=np.asarray(json.loads(f.read_text())['strikes'],float)
        if a.size: rows.append(a[:,:3])
    a=np.unique(np.concatenate(rows),axis=0); a[:,0]/=1000
    a=a[(a[:,1]>49)&(a[:,1]<61.5)&(a[:,2]>-11.5)&(a[:,2]<3.5)]
    x,y=tr.transform(a[:,2],a[:,1]); ix=((x-X0)//DX).astype(int); iy=((y-Y0)//DX).astype(int)
    ok=(ix>=0)&(ix<NX)&(iy>=0)&(iy<NY)
    return a[ok,0],ix[ok],iy[ok]
T,IX,IY=strikes()
def event(vt,r):
    s=np.abs(T-vt)<=5400
    if not s.any(): return np.zeros((NY,NX),bool)
    e=np.ones((NY,NX),bool); e[IY[s],IX[s]]=False
    return ndimage.distance_transform_edt(e)<=r
F=['p_thunder','p_thunder_uncal','mu_cape','flash_density','precip','p_initiation','shear_0_6km','p_lightning']
def rd(d,m,k):
    f=d/'frames'/str(m)/f'{k}.bin'
    if not f.exists(): return None
    return np.frombuffer(zlib.decompress(f.read_bytes()),np.float16).reshape(NY,NX)
def main():
    print(len(T),'strikes',datetime.utcfromtimestamp(T.min()),datetime.utcfromtimestamp(T.max()),flush=True)
    last=T.max()
    roots={}; SPD=Path('D:/TCM-NOVA/winter/work')
    for root in (Path('D:/MyWeatherUK-data/tcm-archive/main'),W/'arch',Path('D:/TCM-NOVA/data/main'),SPD):
        for d in root.glob('main-2*Z'):
            if (d/'manifest.json').exists(): roots[d.name]=d      # later roots (all fields) win
    for n,d in sorted(roots.items(),reverse=True):
        o=OUT/f'{n}.npz'
        if o.exists() or int(n[14:16]) not in (2,3,14,15): continue
        m=json.loads((d/'manifest.json').read_text()); R={k:[] for k in F}; L=[];V=[];E=[];C=[]
        for fr in m['frames']:
            vt=datetime.fromisoformat(fr['valid']).timestamp()
            if vt>last: continue
            lead=fr['lead_min']/60
            for k in F:
                a=rd(d,fr['lead_min'],k); R[k].append(np.full((157,117),np.nan,np.float16) if a is None else a[::TH,::TH])
            E.append(event(vt,max(1,(10+.35*lead)/2))[::TH,::TH]); L.append(lead); V.append(vt); C.append(str(fr.get('calibrated',fr.get('meta',{}).get('calibrated',''))))
        if not L: continue
        np.savez_compressed(o,lead=L,vt=V,o=np.array(E),cal=C,init=m['init_utc'],engine=str(m['engine_version']),**{k:np.array(v,np.float16) for k,v in R.items()})
        print(n,m['engine_version'],len(L),round(float(np.mean(E))*100,3),flush=True)
if __name__=='__main__': main()
