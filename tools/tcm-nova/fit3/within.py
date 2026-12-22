"""How much rarer lightning within 10 km is than within the frame's own neighbourhood, and strikes seen: from the same three-hourly moments."""
import sys; sys.path[:0]=['.','..']
import pairs as Q, numpy as np, json; from scipy import ndimage; SP='D:/TCM-NOVA/winter/work/'
t=np.arange(1792972800,Q.T.max(),10800.); R=[10,15,20,25,30,35,40,44]; H=np.zeros(len(R)); n=0
for v in t:
    s=np.abs(Q.T-v)<=5400; n+=1
    if not s.any(): continue
    e=np.ones((Q.NY,Q.NX),bool); e[Q.IY[s],Q.IX[s]]=False; d=ndimage.distance_transform_edt(e)*2; H+=[(d<=r).mean() for r in R]
share=H[0]/H; print(n,'moments; within 10 km',round(H[0]/n*100,3),'%; share by radius',dict(zip(R,share.round(3)))); lead=[0,12,24,36,48,60,72,84,96]; s=[round(float(np.interp(10+.35*l,R,share)),3) for l in lead]; print(dict(zip(lead,s))); json.dump({'lead_h':lead,'share':s},open(SP+'within.json','w'))
