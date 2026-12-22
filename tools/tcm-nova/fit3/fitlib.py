"""A logistic fit that cannot run away: Newton steps halved until the penalised loss falls."""
import numpy as np
def expit(x): return 1/(1+np.exp(-np.clip(x,-35,35)))
def loss(X,o,w,wt,D,P0,inf): z=X@w; return float((wt*(np.logaddexp(0,z)-o*z)).sum()/inf+.5*(D*(w-P0)**2).sum())
def fit(X,o,l2=1.0,prior=None,wt=None,inf=60.,it=60,b0l2=1e-3,off=None):
    """X (n,k) without the constant. prior (k+1,) the coefficients it is pulled to (constant first). inf: neighbouring cells are not independent."""
    X1=np.c_[np.ones(len(X),np.float32),X].astype(np.float64); o=o.astype(np.float64); wt=np.ones(len(o)) if wt is None else wt.astype(np.float64); k=X1.shape[1]
    P0=np.zeros(k) if prior is None else np.asarray(prior,float); w=P0.copy(); 
    if prior is None: m=(wt*o).sum()/wt.sum(); w[0]=np.log(max(m,1e-7)/(1-m)); P0=w*0; P0[0]=w[0]
    D=np.broadcast_to(np.asarray(l2,float),(k-1,)); D=np.r_[b0l2,D]; f=loss(X1,o,w,wt,D,P0,inf)
    for _ in range(it):
        p=expit(X1@w); g=X1.T@(wt*(p-o))/inf+D*(w-P0); H=(X1*(wt*p*(1-p))[:,None]).T@X1/inf+np.diag(D+1e-9); s=np.linalg.solve(H,g); a=1.
        while a>1e-6:
            f2=loss(X1,o,w-a*s,wt,D,P0,inf)
            if f2<=f+1e-12: break
            a/=2
        w=w-a*s
        if f-f2<1e-7*max(1,abs(f)): break
        f=f2
    return w
def pred(X,w): return expit(w[0]+X@w[1:])
def auc(p,o):
    i=np.argsort(p,kind='stable'); p,o=p[i].astype(float),o[i].astype(float); u,s=np.unique(p,return_index=True); n=np.diff(np.r_[s,len(p)]); pos=np.add.reduceat(o,s); neg=n-pos; cn=np.cumsum(neg)-neg
    return float((pos*(cn+neg/2)).sum()/max(pos.sum()*neg.sum(),1))
def logloss(p,o): q=np.clip(p,1e-6,1-1e-6); return float(-(o*np.log(q)+(1-o)*np.log(1-q)).mean())
def line(lab,ps,o):
    if o.sum()<40: print(f'  {lab:22s} too little lightning ({int(o.sum())})'); return
    r=o.mean(); v=r*(1-r); base=logloss(np.full(len(o),r),o); print(f'  {lab:22s} rate {r*100:5.2f}%  '+'  '.join(f'{k}: AUC {auc(p,o):.3f} BSS {1-((p-o)**2).mean()/v:+.3f} LSS {1-logloss(p,o)/base:+.3f} x{p.mean()/r:.2f}' for k,p in ps.items()))
