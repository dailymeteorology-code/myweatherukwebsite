"""One look at 12-22 December, then the fit that ships (every day), for the Main Run and for the UKV alone (Hyper-Short)."""
import sys; sys.path[:0]=['.','..']
from final_c import *; import json
MAIN=BASE+['U1a*lead','v5','v5*lead']; UKV=['low','U1n','U3n','nouk','low*nouk','lead','low*lead']; te=~dev
b=full(MAIN,(20.,3.),dev); p=expit(b[0]+X_(MAIN)@b[1:]); bu=full(UKV,(20.,3.),dev&(L<=30)); pu=expit(bu[0]+X_(UKV)@bu[1:])
P={'as issued (2.3)':R['iss'],'raw V5':np.nan_to_num(R['raw']),'NOVA 3':p}
if False: print(' December, never used before ==='); show('ALL',P,o,w,te)
if False:
  for a,c in((0,24),(24,54),(54,99)): show(f'lead {a}-{c} h',P,o,w,te&(L>=a)&(L<c))
if False: show('MUCAPE under 100',P,o,w,te&(R['cape']<100)); show('MUCAPE 100 and over',P,o,w,te&(R['cape']>=100))
if False: show('UKV alone, to 30 h',{**P,'NOVA 3 (UKV alone)':pu},o,w,te&(L<=30))
cu=cvp(UKV,(20.,3.),dev&(L<=30)); 0 and show('UKV alone on the development weeks, to 30 h',{'raw V5':np.nan_to_num(R['raw']),'NOVA 3 (UKV alone)':cu},o,w,dev&(L<=30))
allm=np.ones(len(o),bool); f1=full(MAIN,(20.,3.),allm); f2=full(UKV,(20.,3.),L<=30); nm={'low':'low','U1a':'flash20','U3a':'flash80','U1n':'flash20','U3n':'flash80','nouk':'nouk','lead':'lead','v5':'v5'}; ren=lambda n:'*'.join(nm[q] for q in n.split('*')); eq=lambda v,n:{'const':round(float(v[0]),4),'coef':{ren(k):round(float(c),4) for k,c in zip(n,v[1:])}}
out={'main':eq(f1,MAIN),'ukv':eq(f2,UKV)}; print(json.dumps(out,indent=1)); s=lambda m,q:{k:round(float(v),3) for k,v in score(q[m],o[m],w[m]).items()}; cvm=cvp(MAIN,(20.,3.))
T={'12 to 22 December 2026, never used':{'as issued':s(te,R['iss']),'nova3':s(te,p)},'19 October to 11 December, each week left out in turn':{'as issued':s(dev,R['iss']),'nova3':s(dev,cvm)}}
for a,c in((0,24),(24,54),(54,99)): m=dev&(L>=a)&(L<c); T['19 October to 11 December, each week left out in turn'][f'{a}-{c} h']={'as issued':s(m,R['iss']),'nova3':s(m,cvm)}
json.dump({**out,'tests':T},open(SP+'final_eq.json','w'),indent=1)
