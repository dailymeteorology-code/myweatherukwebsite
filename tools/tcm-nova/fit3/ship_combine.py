"""Fits and writes the shipped equation with the cold-air weighting."""
import sys; sys.path[:0]=['.','..']
from combine_autumn_cold import *; import json
F='../nova/nova3_combine.json'; j=json.load(open(F,encoding='utf-8')); te=~dev; allm=np.ones(len(o),bool)
nm={'low':'low','cf':'cold','U1wa':'flash20warm','U3wa':'flash80warm','U1wn':'flash20warm','U3wn':'flash80warm','nouk':'nouk','lead':'lead','v5':'v5'}; ren=lambda n:'*'.join(nm[q] for q in n.split('*'))
eq=lambda b,n:{'const':round(float(b[0]),4),'coef':{ren(k):round(float(c),4) for k,c in zip(n,b[1:])}}
f1=full(NEW,(20.,3.),allm); f2=full(UN,(20.,3.),L<=30); old={k:j[k] for k in ('main','ukv')}
j['main'],j['ukv']=eq(f1,NEW),eq(f2,UN)
j['cold_air']={'t500':[-40,-25],'what':'the UKV\'s lightning ("flash..warm") counts in full where it is -25 C or warmer at 500 hPa, fading to nothing at -40 C, and the index then counts for more ("cold"): its scheme makes too few flashes in shallow cold showers. Found on 2025: each two months unseen, log skill 0.435 to 0.441 over the year, 0.366 to 0.379 from November to March (98% likely to be a real gain)'}
s=lambda m,q:{k:round(float(v),3) for k,v in score(q[m],o[m],w[m]).items()}; cvm=cvp(NEW,(20.,3.)); b=full(NEW,(20.,3.),dev); pt=expit(b[0]+X_(NEW)@b[1:])
T={'19 October to 11 December, each week left out in turn':{'as issued':s(dev,R['iss']),'nova3':s(dev,cvm)},'12 to 22 December 2026, not used in this fit (but looked at before the cold-air weighting was added)':{'as issued':s(te,R['iss']),'nova3':s(te,pt)}}
for k,m0,q in ((list(T)[0],dev,cvm),(list(T)[1],te,pt)):
    for a,c in((0,24),(24,54),(54,99)): m=m0&(L>=a)&(L<c); T[k][f'{a}-{c} h']={'as issued':s(m,R['iss']),'nova3':s(m,q)}
j['tests']=T; j['fitted']={'on':'93 Main Runs, 19 October to 22 December 2026, against the Met Office lightning network; starting from weights learned on every day of 2025 (UKV lightning and the index against WWLLN)','utc':'2026-12-22'}
json.dump(j,open(F,'w',encoding='utf-8',newline='\n'),indent=1); print('was',json.dumps(old)); print('now',json.dumps({k:j[k] for k in ('main','ukv')})); print(json.dumps(T,indent=0)[:1800])
