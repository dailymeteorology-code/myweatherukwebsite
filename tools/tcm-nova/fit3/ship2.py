"""python ship2.py test A B ..   score seasons A, B with networks that never saw them, keeping the logits
   python ship2.py final S          one shipped network (seed S) trained on every season
   python ship2.py write            put them together -> nova/nova3_index.json"""
import sys; args=sys.argv[1:]; sys.argv=[sys.argv[0]]; sys.path[:0]=['.','..']
from s1v2_tune import *; import json; OUT='D:/TCM-NOVA/winter/work/ship/'; os.makedirs(OUT,exist_ok=True)
H,EP,LR,L2_=(48,),60,6e-3,5e-5
def prep(sel,seed): rng=np.random.default_rng(10+seed); k=np.where(sel&((y>0)|(rng.random(len(y))<.08)))[0]; Z=tr_(X[k],DER); lo,hi,m,s=std(Z); return k,Z,(lo,hi,m,s)
if args[0]=='write':
    q=lambda a:np.asarray(a,float).round(5).tolist(); N_=[np.load(f,allow_pickle=True) for f in sorted(glob.glob(OUT+'final_*.npz'))]; T=json.load(open(OUT+'tests.json')); nets=[{'lo':q(n['lo']),'hi':q(n['hi']),'mean':q(n['m']),'std':q(n['s']),'W':[q(n['W0']),q(n['W1'])],'b':[q(n['b0']),q(n['b1'])]} for n in N_]
    json.dump({'what':'TCM NOVA 3 low-CAPE lightning index','truth':'WGLC daily lightning, WWLLN (Kaplan & Lau 2021, CC BY 4.0, zenodo 20277101), 0.5 deg cells 49-61N 13W-4E','inputs':'GFS 0.5 deg, leads 6-12 h, four times a day','days':T.pop('days'),'seasons':'April 2021 to December 2025','test_each_season_unseen':T,'names':DER,'nets':nets},open(N3.INDEX_FILE,'w')); print(len(nets),'networks written'); sys.exit()
X,y,yr,mo=table(); wt=lambda k:np.where(y[k]>0,1,1/.08).astype('f4'); nd=len(y)//816; print(nd,'days',flush=True)
if args[0]=='test':
    for te in map(int,args[1:]):
        t=time.time(); j=np.where(yr==te)[0]; S=0.
        for sd in (0,1):
            k,Z,(lo,hi,m,s)=prep(yr!=te,sd); f=lambda q:((np.clip(q,lo,hi)-m)/s).astype('f4'); net=Net(len(DER),H,seed=sd).fit(f(Z),y[k],wt(k),ep=EP,lr=LR,l2=L2_,bs=2048,seed=sd); S=S+np.concatenate([net.logit(f(tr_(X[j[i:i+60000]],DER))) for i in range(0,len(j),60000)])/2
        np.savez(OUT+f'test_{te}.npz',j=j,S=S.astype('f4')); print(te,'done',round(time.time()-t),'s',flush=True)
else:
    sd=int(args[1]); k,Z,(lo,hi,m,s)=prep(np.ones(len(y),bool),sd); net=Net(len(DER),H,seed=sd).fit(((np.clip(Z,lo,hi)-m)/s).astype('f4'),y[k],wt(k),ep=EP,lr=LR,l2=L2_,bs=2048,seed=sd); np.savez(OUT+f'final_{sd}.npz',lo=lo,hi=hi,m=m,s=s,W0=net.W[0],W1=net.W[1],b0=net.b[0],b1=net.b[1]); print('final',sd,'done')
