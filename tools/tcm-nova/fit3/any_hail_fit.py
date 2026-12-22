import sys; sys.path[:0]=['.','..']; import numpy as np, json; from fitlib import fit,expit,auc,logloss
z=np.load('D:/TCM-NOVA/winter/hail_xy.npz'); X,Y,M=z['X'],z['Y'],z['M']; lg=lambda a:np.log(1e-3+a)-np.log(1e-3); F=lg(X[:,1])[:,None]; P=np.zeros(len(Y))
for g in range(4): te=(M%4)==g; b=fit(F[~te],Y[~te],l2=.1,inf=1.); P[te]=expit(b[0]+F[te]@b[1:])
r=Y.mean(); base=logloss(np.full(len(Y),r),Y); print('months unseen: AUC %.3f  log skill %.3f  forecast/observed %.2f'%(auc(P,Y),1-logloss(P,Y)/base,P.mean()/r))
for a,c in ((0,.001),(.001,.004),(.004,.012),(.012,.03),(.03,.06),(.06,1)): m=(P>=a)&(P<c); print(f'  forecast {100*P[m].mean():.2f}% -> hail {100*Y[m].mean():.2f}% of {m.sum()}')
w=np.isin(M,(11,12,1,2,3)); print('Nov-Mar',int(Y[w].sum()),'AUC %.3f x%.2f'%(auc(P[w],Y[w]),P[w].mean()/Y[w].mean()),' Apr-Oct',int(Y[~w].sum()),'AUC %.3f x%.2f'%(auc(P[~w],Y[~w]),P[~w].mean()/Y[~w].mean()))
b=fit(F,Y,l2=.1,inf=1.); print(b.round(4)); json.dump({'const':round(float(b[0]),4),'slope':round(float(b[1]),4)},open('D:/TCM-NOVA/winter/hail_eq.json','w'))
