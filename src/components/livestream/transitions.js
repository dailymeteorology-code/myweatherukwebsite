/* The weather that takes the stream from one scene to the next (30 Dec 2026, the user: "make the transitions epic and weather themed … 2 for each: Thunderstorm,
   Snow, Snow Storm, severe Winds"). Each is drawn by the graphics card over the picture: P goes from 0 to 1, by the middle nothing of the scene is to be seen,
   the scenes change places, and the weather clears. It can be held in the middle (T goes on) while the next scene is still loading. */
const HEAD = `#version 300 es
precision highp float; uniform float P,T,S; uniform vec2 R; in vec2 v; out vec4 o;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec2 h2(vec2 p){float n=h(p);return vec2(n,h(p+n+17.3));}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
const mat2 M=mat2(1.6,1.2,-1.2,1.6);
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<6;i++){s+=a*ns(p);p=M*p;a*=.5;}return s;}
float fb3(vec2 p){float a=.5,s=0.;for(int i=0;i<3;i++){s+=a*ns(p);p=M*p;a*=.5;}return s*1.14;}
float ln(float x,float k){float i=floor(x);return mix(h(vec2(i,k)),h(vec2(i+1.,k)),fract(x));}
float jag(float y,float k){return (ln(y*3.,k)-.5)*.34+(ln(y*9.,k+3.)-.5)*.13+(ln(y*27.,k+7.)-.5)*.05+(ln(y*70.,k+9.)-.5)*.018;}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float ss(float a,float b,float x){return smoothstep(a,b,x);}
/* a lit bank of cloud: x how thick, y how bright */
vec2 bank(vec2 p,float t){vec2 q=vec2(fb3(p+t*.12),fb3(p+vec2(5.2,1.3)-t*.1))-.5;vec2 z=p*1.35+.85*q;float d=fbm(z),l=fbm(z+vec2(-.07,.13));return vec2(d,clamp(.46+(d-l)*3.1+(d-.5)*.5,0.,1.));}
/* lightning from the top down to y1, along x0: how bright here */
float bolt(vec2 p,float x0,float k,float down){float x=x0+jag(p.y,k),d=abs(p.x-x),on=step(down,p.y),b=on*(.0032/(d+.0016)+.018*exp(-d*9.));
 for(int i=0;i<6;i++){float f=float(i),y0=.95-.13*f-.06*h(vec2(f,k)),len=.16+.3*h(vec2(k,f)),s=h(vec2(f*3.,k))>.5?1.:-1.;if(p.y<y0&&p.y>y0-len){float u=(y0-p.y)/len,bx=x0+jag(y0,k)+s*(y0-p.y)*(.5+.7*h(vec2(f,k+4.)))+jag(p.y*1.3,k+f+11.)*.5*u;b+=step(down,p.y)*(1.-u)*(.0016/(abs(p.x-bx)+.0014));}}return b;}
vec4 over(vec4 a,vec4 b){return a+b*(1.-a.a);}
vec4 pre(vec3 c,float a){a=clamp(a,0.,1.);return vec4(c*a,a);}
/* one layer of snow: soft round flakes on a drifting net */
float snow(vec2 p,float n,float r,float k){vec2 g=p*n,i=floor(g),f=fract(g)-.5;vec2 q=h2(i+k)-.5;float d=length(f-q*.6),z=r*(.5+.8*h(i+k+9.));return ss(z,z*.25,d)*step(.28,h(i+k+3.));}
`;
const BODY = [
/* 0 Lightning strike: the sky goes dark, a bolt lands, cloud shuts; a second bolt splits it open along itself */
`vec4 f(vec2 u,vec2 p,float a){float A=ss(0.,.42,P),k=S*50.,x1=a*(.3+.4*h(vec2(S,2.))),x2=a*(.42+.16*h(vec2(S,5.)));
 vec2 c=bank(p*vec2(1.7,2.3)+vec2(T*.25+S*9.,0.),T);float flick=step(.55,ns(vec2(T*11.,S)))*step(.3,P)*step(P,.62);
 vec3 col=mix(vec3(.02,.035,.075),vec3(.21,.27,.4),c.y*c.y)+vec3(.42,.47,.62)*flick*c.y*(.3+.4*ns(p*2.+T*3.));
 float al=ss(-.18,.12,A*1.45-(1.-u.y)*.8-.42+(c.x-.5)*.9)+.0; al=max(al,ss(.3,.42,P)); al=max(al*1.,ss(0.,.16,P)*.45*(1.-step(.99,al)));
 float g=ss(.55,1.,P);float edge=0.;
 if(P>.55){float bx=x2+jag(u.y,k+31.),d=abs(p.x-bx),open=g*g*a*1.15,rag=(fbm(p*5.)-.5)*.16*g;al*=ss(open+rag-.02,open+rag+.02,d);edge=(.012/(abs(d-open-rag)+.01))*(1.-g)*step(.001,g)*al;}
 vec4 r=pre(col,al);
 float d1=1.-ss(.1,.2,P);float b1=step(.1,P)*bolt(vec2(p.x,u.y),x1,k,d1)*(P<.2?1.:exp(-(P-.2)*18.)*(.6+.4*step(.4,ns(vec2(T*40.,1.)))));
 float b2=step(.5,P)*bolt(vec2(p.x,u.y),x2,k+31.,0.)*exp(-max(0.,P-.55)*16.)*ss(.5,.52,P);
 float lum=clamp(b1+b2+edge,0.,1.6);r.rgb+=vec3(.72,.82,1.)*lum;r.a=max(r.a,clamp(lum,0.,1.));
 float fl=exp(-abs(P-.205)*42.)*.95*step(.196,P)+exp(-abs(P-.535)*50.)*.9;return over(pre(vec3(.93,.96,1.),fl),r);}`,
/* 1 Supercell: the storm turns in from the edges, lit from inside, and its eye opens on the next scene */
`vec4 f(vec2 u,vec2 p,float a){vec2 q=p-vec2(a*.5,.5);float r=length(q),R0=length(vec2(a,1.))*.5;float tw=2.4*log(r+.12)-T*1.5-P*2.;vec2 s=rot(tw)*q;
 vec2 c=bank(s*3.1+S*7.,T*.6);float rib=.5+.5*sin(atan(s.y,s.x)*3.+r*7.+c.x*5.);float hole=P<.5?mix(R0*1.25,-.35,ss(0.,.45,P)):mix(-.35,R0*1.3,pow(ss(.55,1.,P),1.5));
 float al=ss(hole-.1,hole+.13,r+(c.x-.5)*.42);vec3 col=mix(vec3(.025,.045,.07),vec3(.3,.38,.43),c.y*(.45+.65*rib));col=mix(col,vec3(.1,.22,.2),.35*ss(.7,.1,r));
 for(int i=0;i<3;i++){float f=float(i),w=floor(T*2.3+f*.37);vec2 at=(h2(vec2(w,f+S))-.5)*vec2(a,.9);float fl=exp(-fract(T*2.3+f*.37)*7.)*step(.35,h(vec2(w,f*7.+S)));col+=vec3(.62,.72,1.)*fl*.32/(1.+22.*dot(q-at,q-at))*(.35+c.y*1.4);}
 float rim=ss(.2,0.,abs(r+(c.x-.5)*.42-hole-.05));col+=vec3(.5,.62,.72)*rim*.35;return over(pre(vec3(.02,.03,.05),ss(0.,.3,P)*(1.-ss(.75,1.,P))*.45*ss(R0*.2,R0,r)),vec4(0.))*(1.-al)+pre(col,al);}`,
/* 2 Snowfall: large soft flakes, closer and closer, until there is only snow; then it thins again */
`vec4 f(vec2 u,vec2 p,float a){float A=ss(0.,.45,P),B=ss(.55,1.,P),am=A*(1.-B);vec4 r=vec4(0.);float m=fbm(p*1.6+vec2(T*.05,T*.22+S*5.));
 float wall=ss(0.,.3,am*1.5-m*.95-.12+(P<.5?(u.y-.5)*.25:(.5-u.y)*.25));wall=max(wall,ss(.9,1.,am));vec3 w=mix(vec3(.76,.84,.94),vec3(.98,.99,1.),ss(.25,.75,fbm(p*2.6+vec2(0.,T*.35))));r=pre(w,wall);
 for(int i=0;i<7;i++){float f=float(i),n=2.6+f*1.9,sp=.62-.045*f;vec2 q=p+vec2(sin(T*.7+f*2.+p.y*2.)*.035+S*3.,T*sp+f*3.7);float s=snow(q,n,.34-.015*f,f*13.);float on=ss(f*.1,f*.1+.22,am*1.15);r=over(pre(mix(vec3(1.),vec3(.8,.88,.97),f/9.),s*on*(.95-.06*f)),r);}
 return r;}`,
/* 3 Frost: ferns of ice grow in from the edges and close over the glass, then melt from the middle */
`float vor(vec2 p,out float id){vec2 i=floor(p),f=fract(p);float a=9.,b=9.;id=0.;for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 g=vec2(x,y),q=h2(i+g);float d=length(g+q-f);if(d<a){b=a;a=d;id=h(i+g+3.);}else b=min(b,d);}return b-a;}
 float fern(vec2 p){float s=0.,a=.55;for(int i=0;i<4;i++){p=abs(fract(p*rot(.6+float(i)*.9))-.5);s+=a*ss(.09,.0,abs(p.x-p.y*.58));p*=2.1;a*=.72;}return s;}
 vec4 f(vec2 u,vec2 p,float a){vec2 q=abs(u-.5)*2.;float e=1.-max(q.x,q.y)*.7-.3*length(q)*.72;float i1,i2,i3;vec2 z=p+S*4.;float v1=vor(z*3.2,i1),v2=vor(z*9.,i2),v3=vor(z*26.,i3);float fe=fern(z*2.2)*.6+fern(z*5.)*.4;
 float n=(1.-ss(0.,.35,v1))*.26+(1.-ss(0.,.3,v2))*.16+i1*.2+fe*.25;float g=ss(0.,.47,P)*1.75;float ice=ss(0.,.16,g-e*1.1-.32+n*.55);ice=max(ice,ss(.42,.48,P));
 float B=ss(.54,1.,P);float hole=B*1.7;float dm=length((u-.5)*vec2(a,1.))*.95;float melt=ss(hole-.03,hole+.09,dm+(fbm(p*6.)-.5)*.22+n*.1+.03);if(P<.54)melt=1.;
 float lit=.5+.5*i1*.5+fe*.42+.2*i2;vec3 col=mix(vec3(.46,.66,.86),vec3(.95,.98,1.),clamp(lit*.62+.12*i3+(1.-ss(0.,.05,v2))*.22+(1.-ss(0.,.03,v1))*.3,0.,1.));
 float wet=ss(.16,0.,abs(dm+(fbm(p*6.)-.5)*.22+n*.1-hole))*step(.54,P)*(1.-B);col+=wet*.25;float glint=pow(h(floor(z*90.)),60.)*(.5+.5*sin(T*6.+i3*20.));
 float tip=ss(.1,0.,abs(g-e*1.1-.32+n*.55))*(1.-ss(.4,.47,P));return pre(col+glint*.6+tip*.2,ice*melt);}`,
/* 4 Whiteout: a wall of driven snow crosses the picture */
`vec4 f(vec2 u,vec2 p,float a){float sl=(u.y-.5)*.35;vec2 q=vec2(p.x-T*2.6,p.y*2.2+p.x*.18);float n=fbm(q*vec2(.9,2.4)+S*8.),n2=fbm(vec2(p.x-T*4.2,p.y*5.+p.x*.4)*vec2(1.3,2.));
 float x=p.x+sl;float in1=mix(-.75,a+.75,ss(0.,.46,P)),out1=mix(-.75,a+.85,ss(.54,1.,P));float al=ss(.35,-.25,x-in1+(n-.5)*1.1)*ss(-.3,.3,x-out1+(n-.5)*1.1);al=max(al,ss(.42,.47,P)*(1.-ss(.53,.58,P)));
 vec3 col=mix(vec3(.62,.72,.84),vec3(.98,.99,1.),clamp(n*.7+n2*.55,0.,1.));vec4 r=pre(col,al);float am=ss(0.,.16,P)*(1.-ss(.84,1.,P));
 for(int i=0;i<6;i++){float f=float(i),n3=3.+f*2.4,sp=3.1-.3*f;vec2 g=vec2((p.x-T*sp+f*4.)*n3*.36,(p.y+p.x*.16+T*.25)*n3);vec2 c=floor(g);g.x+=h(vec2(c.y,f))*5.;c=floor(g);vec2 w=fract(g)-.5;w.y-=(h(c+f)-.5)*.6;float s=ss(.5,.0,abs(w.x))*ss(.075,.01,abs(w.y))*step(.35,h(c+f*3.));r=over(pre(vec3(1.),s*am*(.9-.1*f)),r);}return r;}`,
/* 5 Avalanche: billowing snow comes down over the scene, and drops away under the next one */
`vec4 f(vec2 u,vec2 p,float a){float A=ss(0.,.44,P),B=ss(.56,1.,P);A=A*A*(1.6-.6*A);float edge=mix(1.35,-.4,A),top=mix(1.45,-.45,B*B*(1.5-.5*B));vec2 q=p*2.2+vec2(S*6.,-T*.35+(P<.5?A:-1.+B)*2.6);
 float puff=0.,w=.5;vec2 z=q;for(int i=0;i<4;i++){vec2 c=floor(z),g=fract(z)-.5;float m=0.;for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 k=vec2(x,y),e=(h2(c+k)-.5)*.7;m=max(m,1.-length(g-k-e)*1.05);}puff+=w*max(m,0.);z=z*2.05+3.1;w*=.5;}
 vec2 c=bank(q*1.3,T*.5);float n=puff*.75+c.x*.35;float al=ss(-.04,.07,p.y-edge+(n-.55)*.5)*ss(.07,-.04,p.y-top-(n-.55)*.5);al=max(al,ss(.41,.46,P)*(1.-ss(.54,.58,P)));
 vec3 col=mix(vec3(.5,.62,.78),vec3(1.),clamp(n*1.15-.12+c.y*.25,0.,1.));float rim=ss(.35,0.,abs(p.y-edge))*(1.-A)+ss(.35,0.,abs(p.y-top))*B;vec4 r=pre(col,al);
 float dust=fbm(p*3.+vec2(0.,T*1.3))*ss(.5,0.,abs(p.y-(P<.5?edge:top)))*.75*ss(0.,.08,P)*(1.-ss(.9,1.,P));r=over(r,pre(vec3(.93,.96,1.),dust));
 for(int i=0;i<4;i++){float f=float(i);vec2 g=p+vec2(S+f*2.,T*(1.6-.2*f));float s=snow(g,9.+f*7.,.3,f*5.);r=over(pre(vec3(1.),s*ss(.6,0.,abs(p.y-(P<.5?edge:top)))*ss(0.,.08,P)*(1.-ss(.9,1.,P))),r);}return r;}`,
/* 6 Violent gust: the scene is torn away in bands of wind, spray and leaves */
`vec4 f(vec2 u,vec2 p,float a){float y=p.y+p.x*.13;vec4 r=vec4(0.);float al=0.;vec3 col=vec3(0.);
 for(int i=0;i<3;i++){float f=float(i),n=5.+f*5.;float b=floor(y*n+f*.4),k=h(vec2(b,f+S*9.)),e=fract(y*n+f*.4);float a1=mix(-.9,a+1.1,ss(.02+k*.13,.3+k*.14,P)),a2=mix(-.9,a+1.1,ss(.54+k*.14,.84+k*.16,P));float w=(fbm(vec2(p.x*1.6-T*5.,y*9.+f*5.))-.5)*.7;
 float m=ss(.12,-.2,p.x-a1+w)*ss(-.2,.12,p.x-a2+w);m*=ss(0.,.14,e)*ss(1.,.86,e)*.35+.65;if(m>al)al=m;}
 al=max(al,ss(.41,.46,P)*(1.-ss(.54,.58,P)));float t1=fbm(vec2(p.x*1.1-T*4.6,y*7.)+S*5.),t2=ns(vec2(p.x*2.-T*9.,y*60.)),t3=fbm(vec2(p.x*.7-T*2.4,y*2.6));col=mix(vec3(.13,.19,.24),vec3(.74,.81,.85),clamp(t1*.62+t2*.2+t3*.35-.14,0.,1.));r=pre(col,al);
 float am=ss(0.,.1,P)*(1.-ss(.9,1.,P));for(int i=0;i<4;i++){float f=float(i),n=7.+f*9.;float s=ss(.985-.006*f,1.,ns(vec2(p.x*.8-T*(7.-f),floor(y*n*7.)*1.7+f)))*am;r=over(pre(vec3(.93,.97,1.),s*.75),r);}
 for(int i=0;i<5;i++){float f=float(i),n=3.2+f*1.5;vec2 g=vec2(p.x-T*(3.4-.35*f)+f*3.3,y+sin(p.x*3.+T*5.+f)*.05)*n,c=floor(g),w=fract(g)-.5-(h2(c+f)-.5)*.45;w=rot(T*(6.+6.*h(c))+h(c+2.)*6.)*w;float sc=.12+.07*h(c+5.);w/=sc;w.y*=1.4+1.2*abs(sin(T*7.+h(c)*9.));float lf=ss(1.,.82,length(vec2(w.x,w.y*(1.7+.9*w.x))))*step(.5,h(c+f*2.+7.));vec3 lc=mix(vec3(.36,.2,.08),vec3(.82,.47,.12),h(c+4.));lc*=.75+.35*step(.05,abs(w.y));r=over(pre(lc,lf*am),r);}return r;}`,
/* 7 Tornado: it crosses the picture with the dust of the whole storm round it */
`vec4 f(vec2 u,vec2 p,float a){float fx=mix(-.45,a+.45,P),yy=u.y;float cx=fx+(ns(vec2(yy*1.7-T*.8,S*9.))-.5)*.3*(1.2-yy)+sin(yy*3.+T*2.)*.03;float rad=.035+.05*yy+.42*pow(yy,3.2);float d=(p.x-cx)/rad;
 float wide=(ss(.12,.45,P)-ss(.55,.88,P))*(a+1.1)-.22*(1.-ss(.1,.2,P))-.22*ss(.86,.95,P);vec2 q=vec2(p.x-cx,p.y);float sw=T*(p.x<cx?1.:-1.)*.0;vec2 c=bank(vec2(q.x*2.-T*1.1,q.y*2.4)+S*6.,T*.8);float low=ss(.75,0.,yy)*.22;float al=ss(.14,-.16,abs(q.x)-wide+(c.x-.5)*.95-low*ss(0.,.1,P)*(1.-ss(.9,1.,P)));al=max(al,ss(.41,.47,P)*(1.-ss(.53,.59,P)));
 vec3 col=mix(vec3(.07,.085,.08),vec3(.45,.45,.38),c.y*.8+c.x*.25-.15);col=mix(col,vec3(.36,.3,.21),ss(.45,0.,yy)*.55);vec4 r=pre(col,al);
 float sky=ss(.62,1.,yy+(c.x-.5)*.4)*ss(0.,.14,P)*(1.-ss(.86,1.,P));r=over(r,pre(mix(vec3(.05,.07,.09),vec3(.26,.31,.33),c.y),sky*.95));
 if(abs(d)<1.25){float dd=clamp(d,-1.,1.),an=asin(dd);float sp=fbm(vec2(an*1.6+T*7.+yy*3.,yy*7.-T*1.2)),st=ns(vec2(an*5.+T*14.+yy*9.,yy*26.));float lit=sqrt(max(0.,1.-dd*dd));vec3 fc=mix(vec3(.045,.05,.06),vec3(.5,.52,.5),clamp(sp*.6+st*.28-.1+(dd*-.22),0.,1.)*(.35+.75*lit));float fa=ss(1.12+.12*sp,.86,abs(d));r=over(pre(fc,fa),r);}
 float am=ss(.03,.14,P)*(1.-ss(.88,.98,P));float base=exp(-pow(q.x*3.2,2.))*ss(.3,0.,yy+(c.x-.5)*.3);r=over(pre(mix(vec3(.25,.2,.14),vec3(.6,.53,.41),c.y),base*1.3*am),r);
 for(int i=0;i<4;i++){float f=float(i);for(int j=0;j<5;j++){float g=float(j),k=h(vec2(f,g+S)),t=T*(2.4+k*2.)+k*20.;float hh=fract(t*.13+k)*.8,ra=.1+hh*.32+.1*k;vec2 at=vec2(cx+cos(t)*ra,hh+.03);vec2 w=rot(t*3.)*(p-at)/(.007+.012*k);float s=ss(1.,.7,max(abs(w.x),abs(w.y)*2.2));if(sin(t)>-.5)r=over(pre(vec3(.1,.08,.06),s*am),r);}}return r;}`,
];
const TAIL = 'void main(){float a=R.x/R.y;vec4 c=f(v,vec2(v.x*a,v.y),a);o=vec4(min(c.rgb,vec3(1.)),clamp(c.a,0.,1.));}';
const VERT = '#version 300 es\nin vec2 q;out vec2 v;void main(){v=q*.5+.5;gl_Position=vec4(q,0.,1.);}';

/** The painter for a canvas; null where the browser has no WebGL2 (the stream fades instead). */
export function painter(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  if (!gl) return null;
  /* The card makes a program while the page goes on: asked how it went before it is done, the page stood still until it was, up to five seconds for all of them
     (31 Dec 2026, the user: "fix the lag"). So each is begun, one after the other, and used once the card says that it is there. */
  const made = new Map(), begun = new Map(), line = [], soon = gl.getExtension('KHR_parallel_shader_compile'), part = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }; let t = null;
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  function begin(n) {
    if (begun.has(n) || gl.isContextLost()) return;
    const p = gl.createProgram(), vs = part(gl.VERTEX_SHADER, VERT), fs = part(gl.FRAGMENT_SHADER, HEAD + BODY[n] + TAIL);
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.bindAttribLocation(p, 0, 'q'); gl.linkProgram(p); begun.set(n, { p, fs });
  }
  /* the program of a transition; null: it does not work here; undefined: not there yet */
  function program(n) {
    if (made.has(n)) return made.get(n); begin(n); const { p, fs } = begun.get(n) || {}; if (!p || (soon && !gl.getProgramParameter(p, soon.COMPLETION_STATUS_KHR))) return undefined;
    const ok = gl.getProgramParameter(p, gl.LINK_STATUS);
    if (!ok) console.warn('[live stream] transition', n, gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p));
    const got = ok ? { p, u: Object.fromEntries(['P', 'T', 'S', 'R'].map((k) => [k, gl.getUniformLocation(p, k)])) } : null;
    made.set(n, got); return got;
  }
  const next = () => { t = null; while (line.length && program(line[0]) !== undefined) line.shift(); if (line.length && !gl.isContextLost()) t = setTimeout(next, 90); };
  return {
    /** Made ready while there is time. */
    warm(n) { if (made.has(n) || line.includes(n)) return; line.push(n); if (!t) t = setTimeout(next, 0); },
    /** Whether it can be drawn now. */
    ready: (n) => !!program(n),
    draw(n, P, T, S) { const g = program(n); if (!g) return false; gl.viewport(0, 0, canvas.width, canvas.height); gl.useProgram(g.p); gl.uniform1f(g.u.P, P); gl.uniform1f(g.u.T, T); gl.uniform1f(g.u.S, S); gl.uniform2f(g.u.R, canvas.width, canvas.height); gl.drawArrays(gl.TRIANGLES, 0, 3); return true; },
    clear() { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); },
    lost: () => gl.isContextLost(),
  };
}

const ease = (x) => x * x, clamp = (x) => Math.max(0, Math.min(1, x));
/** What the weather does to the scenes themselves: a transform for the one that goes (P < 0.5) and the one that comes. */
export function sway(id, P, T) {
  const out = P < 0.5, a = clamp(P / 0.45), b = clamp((P - 0.55) / 0.45), shake = (n) => `translate(${(Math.sin(T * 61) * n).toFixed(1)}px,${(Math.cos(T * 47) * n * 0.7).toFixed(1)}px)`;
  if (id === 'strike') return out ? (P > 0.19 && P < 0.4 ? `${shake(16 * (1 - (P - 0.19) / 0.21))} scale(1.02)` : '') : b < 0.4 ? `${shake(9 * (1 - b / 0.4))} scale(1.012)` : '';
  if (id === 'supercell') return out ? `rotate(${(-7 * ease(a)).toFixed(2)}deg) scale(${(1 - 0.16 * ease(a)).toFixed(3)})` : `rotate(${(4 * (1 - b) ** 2).toFixed(2)}deg) scale(${(1 + 0.1 * (1 - b) ** 2).toFixed(3)})`;
  if (id === 'whiteout') return out ? `translateX(${(140 * ease(a)).toFixed(1)}px) skewX(${(-3 * a).toFixed(2)}deg) scale(1.03)` : `translateX(${(-90 * (1 - b) ** 3).toFixed(1)}px)`;
  if (id === 'avalanche') return out ? `${shake(7 * a)} translateY(${(60 * ease(a)).toFixed(1)}px)` : `translateY(${(-40 * (1 - b) ** 3).toFixed(1)}px)`;
  if (id === 'gust') return out ? `translate(${(900 * a ** 3).toFixed(1)}px,${(-70 * ease(a)).toFixed(1)}px) rotate(${(5 * ease(a)).toFixed(2)}deg) skewX(${(-9 * a).toFixed(2)}deg)` : `translateX(${(-170 * (1 - b) ** 3).toFixed(1)}px) skewX(${(-3 * (1 - b) ** 2).toFixed(2)}deg)`;
  if (id === 'tornado') return out ? `${shake(6 * a)} rotate(${(-2.5 * ease(a)).toFixed(2)}deg) scale(1.02)` : `${shake(5 * (1 - b))}`;
  if (id === 'flakes' || id === 'frost') return out ? `scale(${(1 + 0.03 * a).toFixed(4)})` : `scale(${(1 + 0.03 * (1 - b)).toFixed(4)})`;
  return '';
}
