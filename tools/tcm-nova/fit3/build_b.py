"""All of 2025: the UKV's own lightning (runs of 03, 06, 09 and 12 UTC the day before) and the low-CAPE index, at each 0.5 deg cell and 3-hour window, with that day's WWLLN lightning."""
import sys; sys.path[:0]=['.','..']
import numpy as np, os, time; from datetime import datetime,timedelta,date; from scipy import ndimage; from pyproj import Transformer
from nova import ukv_flash as UF
OUT='D:/TCM-NOVA/winter/work/b_ukv.npz'
z=np.load('D:/TCM-NOVA/winter/wglc/uk_daily.npz'); la,lo=z['lat'],z['lon']; dens=np.where(z['density']>0,z['density'],0)
LA,LO=np.meshgrid(la,lo,indexing='ij'); tr=Transformer.from_crs('EPSG:4326','EPSG:27700',always_xy=True); e,n=tr.transform(LO,LA); fy,fx=(n-UF.Y0)/8000-.5,(e-UF.X0)/8000-.5
ok=(fy>6)&(fy<UF.NY-7)&(fx>6)&(fx<UF.NX-7)&(LA<61); iy,ix=np.where(ok); P=np.stack([fy[ok],fx[ok]])
# the share inside each cell itself: every block whose centre lies in it
jj,ii=np.meshgrid(np.arange(UF.NY),np.arange(UF.NX),indexing='ij'); bl,bb=Transformer.from_crs('EPSG:27700','EPSG:4326',always_xy=True).transform(UF.X0+8000*(ii+.5),UF.Y0+8000*(jj+.5))
cell=np.full(bl.shape,-1); 
for k,(a,b) in enumerate(zip(iy,ix)): cell[(abs(bb-la[a])<=.25)&(abs(bl-lo[b])<=.25)]=k
K=len(iy); cnt=np.maximum(np.bincount(cell[cell>=0],minlength=K),1); inside=lambda a:np.bincount(cell[cell>=0],a[cell>=0],minlength=K)/cnt
def rd(d,h,key):
    f=f'D:/TCM-NOVA/winter/{"ukvB12" if h==12 else "ukvB"}/{d:%Y%m%d}{h:02d}.npz'
    if not os.path.exists(f): return None
    q=np.load(f); return (q[key].astype('f4'),int(q['lead'][0])) if key in q.files else None
D,U,H,Y=[],[],[],[]; t=time.time(); d=datetime(2024,12,18)
while d<=datetime(2025,12,31):
    p=d-timedelta(days=1); got=[(h,rd(p,h,'fa')) for h in (12,9,6,3)]; hl=rd(p,12,'hs')
    if got[0][1] is not None:
        u=np.full((8,5,4,K),np.nan,'f4'); hh=np.full((8,3,K),np.nan,'f4')      # window, (in cell, 20, 40, 80 km), run
        for w in range(8):
            for r,(h,g) in enumerate(got):
                if g is None: continue
                a,l0=g; L=[24-h+3*w+q for q in (1,2,3)]; x=[a[l-l0] for l in L if 0<=l-l0<len(a) and np.isfinite(a[l-l0]).any()]
                if len(x)<2: continue
                m=np.nan_to_num(np.mean(x,0)); u[w,0,r]=inside(m)
                for s,sg in enumerate((1.,2.5,5.,10.)): u[w,s+1,r]=ndimage.map_coordinates(ndimage.gaussian_filter(m,sg,mode='nearest'),P,order=1)
            if hl is not None:
                a,l0=hl; x=[a[12+3*w+q-l0] for q in (1,2,3) if 12+3*w+q-l0<len(a)]; m=np.nan_to_num(np.mean(x,0)); hh[w,0]=inside(m); hh[w,1]=ndimage.map_coordinates(ndimage.gaussian_filter(m,2.5,mode='nearest'),P,order=1); hh[w,2]=ndimage.map_coordinates(ndimage.gaussian_filter(m,10.,mode='nearest'),P,order=1)
        D.append((d.date()-date(2010,1,1)).days); U.append(u.astype('f2')); H.append(hh.astype('f2')); Y.append(dens[D[-1]][iy,ix])
    d+=timedelta(days=1)
np.savez(OUT,D=D,U=U,H=H,Y=Y,iy=iy,ix=ix); print(np.shape(U),'cells',K,'rate %.2f%%'%(np.mean(np.array(Y)>0)*100),round(time.time()-t),'s')
