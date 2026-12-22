"""UK + sea window of the WGLC daily lightning record (Kaplan & Lau, CC-BY 4.0, zenodo 20277101), read by byte range."""
import h5py, urllib.request as ur, numpy as np, io, time
class R:
    def __init__(s,q): s.status_code=q.status; s.headers=q.headers; s.content=q.read()
class S:
    def get(s,u,headers={},timeout=60): return R(ur.urlopen(ur.Request(u,headers={**headers,'User-Agent':'research-client'}),timeout=timeout))
U='https://zenodo.org/api/records/20277101/files/wglc_timeseries_30m_daily.nc/content'
s=S(); r=s.get(U,headers={'Range':'bytes=0-7'}); print(r.status_code,r.headers.get('Content-Range'))
size=int(r.headers['Content-Range'].split('/')[1])
class F(io.RawIOBase):
    B=1<<20
    def __init__(s_): s_.p=0; s_.c={}; s_.n=0
    def seekable(s_): return True
    def readable(s_): return True
    def seek(s_,o,w=0): s_.p=o if w==0 else (s_.p+o if w==1 else size+o); return s_.p
    def tell(s_): return s_.p
    def blk(s_,b):
        if b not in s_.c:
            if len(s_.c)>300: s_.c.pop(next(iter(s_.c)))
            for t in range(6):
                try:
                    q=s.get(U,headers={'Range':f'bytes={b*s_.B}-{min(size,(b+1)*s_.B)-1}'},timeout=60)
                    if q.status_code==206: break
                    print('http',q.status_code); time.sleep(10*(t+1))
                except Exception as e: print(e); time.sleep(5)
            s_.c[b]=q.content; s_.n+=1
        return s_.c[b]
    def readinto(s_,buf):
        n=min(len(buf),size-s_.p); o=0
        while o<n:
            b,i=divmod(s_.p,s_.B); d=s_.blk(b)[i:i+n-o]; buf[o:o+len(d)]=d; o+=len(d); s_.p+=len(d)
        return n
f=F(); h=h5py.File(f,'r')
for k,v in h.items(): print(k,v.shape,v.chunks,v.dtype,v.compression,{a:str(v.attrs[a])[:60] for a in list(v.attrs)[:5]})
print('blocks',f.n)
