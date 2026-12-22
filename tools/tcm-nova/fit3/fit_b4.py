"""As fit_b2, with an exact solver (L-BFGS on the full likelihood of a day's lightning) and signals that let the UKV's weight change with the season."""
import sys; sys.argv=[sys.argv[0]]; sys.path[:0]=['.','..']
import numpy as np; from scipy.optimize import minimize; from datetime import date,timedelta; from stage1_fit import auc
SP='D:/TCM-NOVA/winter/work/'
b=np.load(SP+'b_ukv.npz'); q=np.load(SP+'b_low.npz'); s1=np.load('D:/TCM-NOVA/winter/stage1.npz'); DL={int(d):i for i,d in enumerate(q['D'])}; S1={int(d):i for i,d in enumerate(s1['D'])}; keep=[i for i,d in enumerate(b['D']) if int(d) in DL and int(d) in S1]; D=b['D'][keep]; U=b['U'][keep].astype('f4'); H=b['H'][keep].astype('f4'); Y=(b['Y'][keep]>0); iy,ix=b['iy'],b['ix']; nd,K=len(D),len(iy)
from nova import lowcape as L; NM=list(L.NAMES)
def six(a): nxt=np.stack([a[i+1][0] if i+1<nd and D[i+1]==D[i]+1 else a[i][3] for i in range(nd)]); return np.concatenate([a,nxt[:,None]],1)
t=(np.arange(8)*3+1.5)/6; i0=t.astype(int); f=(t-i0)[None,:,None]; lin=lambda a5:a5[:,i0]*(1-f)+a5[:,i0+1]*f
low=lin(six(np.stack([q['L'][DL[int(d)]][:,iy,ix] for d in D]))); X1=s1['X']; get=lambda n:lin(six(np.stack([X1[S1[int(d)]][:,iy,ix,NM.index(n)].astype('f4') for d in D])))
E_=[3e-3,3e-3,1e-3,5e-4,3e-4]; lg=lambda a,e:np.log(e+np.nan_to_num(a))-np.log(e)
with np.errstate(all='ignore'): Ua=np.nanmean(U,3)
z={'low':np.clip(low,-9.21,6)+5,'cape':np.sqrt(np.clip(get('cape'),0,None))/10,'t5':(get('t500')+25)/10,'skt':(get('skt')-10)/10}
for s,n in enumerate(('in','8','20','40','80')): z['Ua'+n]=lg(Ua[:,:,s],E_[s]); z['Un'+n]=lg(U[:,:,s,0],E_[s])
z['Hin'],z['H20'],z['H80']=lg(H[:,:,0],3e-3),lg(H[:,:,1],1e-3),lg(H[:,:,2],3e-4)
mo=np.array([(date(2010,1,1)+timedelta(int(d))).month for d in D]); o_=np.array([(date(2010,1,1)+timedelta(int(d))).toordinal() for d in D]); blk=(o_//30)%6; y=Y.reshape(-1); MO=np.repeat(mo,K); B=np.repeat(blk,K)
def X_(n):
    c=[]
    for k in n:
        a=1.
        for p in k.split('*'): a=a*z[p]
        c.append(a)
    return np.stack(c,-1).transpose(0,2,1,3).reshape(nd*K,8,len(n)).astype('f8')
def nll(w,X,y,wt,l2,sd):
    s=np.clip(w[0]+X@w[1:],-30,30); p=1/(1+np.exp(-s)); lq=-np.logaddexp(0,s); Q=np.exp(lq.sum(1)); Q=np.clip(Q,1e-12,1-1e-9); L_=np.where(y,-np.log(1-Q),-np.log(Q)); g=np.where(y[:,None],-(Q/(1-Q))[:,None]*p,p)*wt[:,None]; r=l2*(w[1:]*sd)**2/2
    return (L_*wt).sum()/60+r.sum(), np.r_[g.sum(),np.einsum('ij,ijk->k',g,X)]/60+np.r_[0,l2*w[1:]*sd**2]
def fit(X,y,wt,l2=1.):
    sd=X.reshape(-1,X.shape[-1])[::11].std(0)+1e-6; w0=np.r_[-6.5,np.zeros(X.shape[-1])]; return minimize(nll,w0,args=(X,y,wt,l2,sd),jac=True,method='L-BFGS-B',options=dict(maxiter=200)).x
def day(w,X): s=w[0]+X@w[1:]; return 1-np.exp(-np.logaddexp(0,s).sum(1))
rng=np.random.default_rng(0); samp=y|(rng.random(len(y))<.12); wt=np.where(y,1,1/.12)
S={'low':['low'],'low+UK 4 (20,80)':['low','Ua20','Ua80'],'low+UK 4 (8,80)':['low','Ua8','Ua80'],'low+UK newest (20,80)':['low','Un20','Un80'],'+cape':['low','Ua20','Ua80','cape'],'+UK x index':['low','Ua20','Ua80','Ua80*low']}
P={}
def show(lab,m):
    o=y[m].astype(float); r=o.mean(); v=r*(1-r); l0=-(r*np.log(r)+(1-r)*np.log(1-r)); print(f'{lab} (lightning in {int(o.sum())}, {r*100:.2f}%)')
    for k,p in P.items(): a=p[m]; c=np.clip(a,1e-7,1-1e-7); print(f'   {k:20s} AUC {auc(a,o):.3f}  Brier skill {1-((a-o)**2).mean()/v:+.3f}  log skill {1+(o*np.log(c)+(1-o)*np.log(1-c)).mean()/l0:+.3f}  forecast/observed {a.mean()/r:.2f}')
if __name__=='__main__':
    for k,n in S.items():
        X=X_(n); p=np.zeros(len(y))
        for g in range(6): tr=(B!=g)&samp; w=fit(X[tr],y[tr],wt[tr]); te=B==g; p[te]=day(w,X[te])
        P[k]=p
    show('ALL OF 2025',y>=0)
    for nm,m in (('Dec-Feb',(12,1,2)),('Mar-May',(3,4,5)),('Jun-Aug',(6,7,8)),('Sep-Nov',(9,10,11))): show(nm,np.isin(MO,m))
    for k in S: print(k,S[k],fit(X_(S[k])[samp],y[samp],wt[samp]).round(3))
