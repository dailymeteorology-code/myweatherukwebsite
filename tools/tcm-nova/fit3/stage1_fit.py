import sys; sys.path[:0]=['..']
import numpy as np, json; from nova import lowcape as L; from datetime import date,timedelta
EX=['gr700','gr600','gr500','w700','gfs_cape_s','gfs_cape_mu']; N=list(L.NAMES)+EX
SQ={'cape','cape_cold','gfs_cape_s','gfs_cape_mu'}; LG={'precip','cprecip','gr700','gr600','gr500'}
def tf(X,names):
    Z=np.empty(X.shape,np.float32)
    for i,n in enumerate(names):
        a=X[...,i]; Z[...,i]=np.sqrt(np.clip(a,0,None)) if n in SQ else np.log(0.02+np.clip(a,0,None)) if n in LG else a
    return Z
def auc(p,o,w=None):
    i=np.argsort(p,kind='stable'); p,o=p[i],o[i]; w=np.ones(len(p)) if w is None else w[i]; u,s=np.unique(p,return_index=True); pos=np.add.reduceat(o*w,s); neg=np.add.reduceat((1-o)*w,s); cn=np.cumsum(neg)-neg; return (pos*(cn+neg/2)).sum()/(pos.sum()*neg.sum())
class Net:
    def __init__(s,nf,h=(16,),seed=0):
        r=np.random.default_rng(seed); z=(nf,)+tuple(h)+(1,); s.W=[r.normal(0,1/np.sqrt(a),(a,b)).astype('f4') for a,b in zip(z,z[1:])]; s.b=[np.zeros(b,'f4') for b in z[1:]]; s.b[-1][:]=-5.5
    def fwd(s,X):
        A=[X]
        for i,(W,b) in enumerate(zip(s.W,s.b)):
            X=X@W+b; X=np.tanh(X) if i<len(s.W)-1 else X; A.append(X)
        return A
    def logit(s,X): return s.fwd(X)[-1][...,0]
    def fit(s,X,y,w,ep=12,lr=3e-3,l2=2e-4,bs=4096,seed=0):
        r=np.random.default_rng(seed); P=s.W+s.b; m=[np.zeros_like(p) for p in P]; v=[np.zeros_like(p) for p in P]; t=0; n=len(X); T=X.shape[1]
        for e in range(ep):
            o=r.permutation(n); l_=lr*(0.5*(1+np.cos(np.pi*e/ep))+.02)
            for i in range(0,n,bs):
                k=o[i:i+bs]; x=X[k].reshape(-1,X.shape[-1]); A=s.fwd(x); S=A[-1][:,0].reshape(-1,T); p=1/(1+np.exp(-S)); Q=np.clip(np.prod(1-p,1),1e-7,1-1e-7)
                g=np.where(y[k][:,None]>0,-(Q/(1-Q))[:,None]*p,p)*w[k][:,None]/w[k].sum(); d=g.reshape(-1,1).astype('f4'); G=[]
                for j in range(len(s.W)-1,-1,-1):
                    gW=A[j].T@d+l2*s.W[j]; gb=d.sum(0); G.append((j,gW,gb))
                    if j: d=(d@s.W[j].T)*(1-A[j]**2)
                t+=1; gr=[None]*len(P)
                for j,gW,gb in G: gr[j]=gW; gr[len(s.W)+j]=gb
                for q in range(len(P)):
                    m[q]=.9*m[q]+.1*gr[q]; v[q]=.999*v[q]+.001*gr[q]**2; P[q]-=(l_*(m[q]/(1-.9**t))/(np.sqrt(v[q]/(1-.999**t))+1e-7)).astype('f4')
        return s
def day(net,Z):
    s=net.logit(Z); p=1/(1+np.exp(-s)); return 1-np.prod(1-p,-1)
def data():
    q=np.load('D:/TCM-NOVA/winter/stage1.npz'); X,Y,D=q['X'].astype('f4'),q['Y'],q['D']
    d=[date(2010,1,1)+timedelta(int(k)) for k in D]; mo=np.array([x.month for x in d]); yr=np.array([x.year+(x.month>=7) for x in d])     # season year: Jul-Jun
    nc=X.shape[2]*X.shape[3]; X=X.transpose(0,2,3,1,4).reshape(len(D)*nc,4,-1); return np.nan_to_num(X,nan=0,posinf=0,neginf=0),(Y>0).reshape(-1).astype('f4'),np.repeat(mo,nc),np.repeat(yr,nc)
def std(Z): lo,hi=np.percentile(Z.reshape(-1,Z.shape[-1])[::37],[0.05,99.95],axis=0); m=Z.reshape(-1,Z.shape[-1])[::37]; return lo,hi,m.mean(0),m.std(0)+1e-6
if __name__=='__main__':
    X,y,mo,yr=data(); print(X.shape,y.mean(),np.unique(yr,return_counts=True)); rng=np.random.default_rng(1)
    core=[n for n in L.NAMES if n not in('cprecip',)]
    sets={'gfs cape only':(['gfs_cape_mu'],()), 'cape+precip':(['gfs_cape_mu','gfs_cape_s','precip'],(8,)), 'core':(core,(16,)), 'core linear':(core,()), 'core+cprecip':(core+['cprecip'],(16,)),'all':(core+['cprecip']+EX,(16,))}
    P={k:np.zeros(len(y)) for k in sets}
    for te in np.unique(yr):
        tr=yr!=te; k=np.where(tr&((y>0)|(rng.random(len(y))<.12)))[0]; w=np.where(y[k]>0,1,1/.12).astype('f4')
        for nm,(cols,h) in sets.items():
            c=[N.index(n) for n in cols]; Z=tf(X[k][...,c],cols); lo,hi,m,s=std(Z); f=lambda Z:((np.clip(Z,lo,hi)-m)/s).astype('f4')
            net=Net(len(c),h).fit(f(Z),y[k],w); P[nm][~tr]=day(net,f(tf(X[~tr][...,c],cols)))
        print('season',te,{nm:round(float(auc(P[nm][~tr],y[~tr])),4) for nm in sets},flush=True)
    mxc=X[:,:,N.index('gfs_cape_mu')].max(1)
    for nm in sets:
        r=[]
        for lab,s in (('all',y>=0),('Nov-Mar',(mo>=11)|(mo<=3)),('Nov-Mar cape<100',((mo>=11)|(mo<=3))&(mxc<100)),('Apr-Oct',(mo>=4)&(mo<=10))):
            p,o=P[nm][s],y[s]; r.append(f'{lab}: AUC {auc(p,o):.3f} BSS {1-((p-o)**2).mean()/(o.mean()*(1-o.mean())):+.3f} ratio {p.mean()/o.mean():.2f}')
        print(f'{nm:15s}',' | '.join(r))
