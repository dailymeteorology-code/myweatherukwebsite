"""python s1v2_tune.py CONFIG [CONFIG..]: the index on every day of 2021-2025, each season scored by networks that never saw it."""
import sys; which=sys.argv[1:]; sys.argv=[sys.argv[0]]; sys.path[:0]=['.','..']
import numpy as np, glob, os, time; from datetime import date; from nova import nova3 as N3, lowcape as L; from stage1_fit import Net,auc
SP='D:/TCM-NOVA/winter/work/s1v2/'
DER=[n for n in L.NAMES if n!='cprecip']; RAW=[n for n in N3.INPUTS[:18] if n not in ('t850','t500','t1000','rh1000')]
def table():
    fs=sorted(glob.glob(SP+'2*.npy')); d=[date(int(b[:4]),int(b[4:6]),int(b[6:8])) for b in (os.path.basename(f) for f in fs)]; z=np.load('D:/TCM-NOVA/winter/wglc/uk_daily.npz'); la=z['lat']; dens=z['density'][:,la<61]; k=[i for i,x in enumerate(d) if x<=date(2025,12,31)]
    X=np.stack([np.load(fs[i]) for i in k]); X=X.transpose(0,3,4,2,1).reshape(-1,4,X.shape[1]); y=np.concatenate([(dens[(d[i]-date(2010,1,1)).days]>0).ravel() for i in k]).astype('f4'); n=816; yr=np.repeat([d[i].year+(d[i].month>=7) for i in k],n); mo=np.repeat([d[i].month for i in k],n); return X,y,yr,mo
def tr_(X,names):
    out=np.empty(X.shape[:-1]+(len(names),),np.float32)
    for j,n in enumerate(names): a=np.nan_to_num(X[...,N3.NAMES_ALL.index(n)].astype('f4')); out[...,j]=np.sqrt(np.clip(a,0,None)) if n in N3.SQRT else np.log(.02+np.clip(a,0,None)) if n in N3.LOG else a
    return out
def std(Z): q=Z.reshape(-1,Z.shape[-1])[::23]; lo,hi=np.percentile(q,[0.05,99.95],axis=0); return lo,hi,q.mean(0),q.std(0)+1e-6
def day(nets,Z): s=np.mean([n.logit(Z) for n in nets],0); return 1-np.exp(-np.logaddexp(0,s).sum(-1))
CF={'derived 32':(DER,(32,),40,5e-5,1),'all 48':(DER+RAW,(48,),50,5e-5,1),'all 48 firm':(DER+RAW,(48,),50,3e-4,1),'all 48-24':(DER+RAW,(48,24),50,1e-4,1),'derived 48':(DER,(48,),60,5e-5,1),'derived 32-16':(DER,(32,16),50,1e-4,1)}
if __name__=='__main__':
    X,y,yr,mo=table(); rng=np.random.default_rng(1); samp=(y>0)|(rng.random(len(y))<.07); wt=np.where(y>0,1,1/.07).astype('f4'); cm=X[...,0].max(1); print(len(y)//816,'days; seasons',dict(zip(*[a.tolist() for a in np.unique(yr,return_counts=True)])),flush=True)
    for nm in which:
        names,h,ep,l2,ns=CF[nm]; P=np.full(len(y),np.nan,'f4'); t=time.time()
        for te in (2022,2023,2024,2025,2026):
            k=np.where((yr!=te)&samp)[0]; Z=tr_(X[k],names); lo,hi,m,s=std(Z); f=lambda q:((np.clip(q,lo,hi)-m)/s).astype('f4'); nets=[Net(len(names),h,seed=q).fit(f(Z),y[k],wt[k],ep=ep,lr=6e-3,l2=l2,bs=2048,seed=q) for q in range(ns)]; j=np.where(yr==te)[0]
            for i in range(0,len(j),60000): P[j[i:i+60000]]=day(nets,f(tr_(X[j[i:i+60000]],names)))
        ok=np.isfinite(P); r=[]; w=(mo>=11)|(mo<=3)
        for lab,q in (('all',ok),('Nov-Mar',ok&w),('Nov-Mar weak CAPE',ok&w&(cm<100)),('Apr-Oct',ok&~w)):
            p,o=P[q].astype('f8'),y[q]; a=o.mean(); l0=-(a*np.log(a)+(1-a)*np.log(1-a)); c=np.clip(p,1e-7,1-1e-7); r.append(f'{lab}: AUC {auc(p,o):.3f} log {1+(o*np.log(c)+(1-o)*np.log(1-c)).mean()/l0:+.4f} x{p.mean()/a:.2f}')
        print(f'{nm:14s}',' | '.join(r),round(time.time()-t),'s',flush=True)
