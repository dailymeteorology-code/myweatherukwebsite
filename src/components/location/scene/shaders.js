/* The picture behind the weather, for the graphics chip (2 Jan 2027, the user: "update any background to make them look more ultra realistic, this
   includes effects and like rain and snow"). Five small programs, run in this order by engine.js over one block of cloud-like
   noise (block.js):

   AIR     when the sun has moved: the colour of the clear air in every direction, from the light the air, its haze and its ozone scatter
           (the sun's own height gives the blue of noon, the gold and red of evening and the blue hour after it).
   CLOUD   the clouds, as a layer with a real thickness that is looked up through: in every direction the light that reaches the eye from
           inside them is added up, each bit of cloud lit by what is left of the sun's or the moon's light on its way in. A few steps a
           picture, each time at other depths, laid over the pictures before.
   LAND    when the light or what lies on it has changed: the place's ridges with their fields, hedges, woods, single trees and, after dark, lamps.
   SCENE   all of it together at full size: air, stars, sun, moon, aurora, clouds, rainbow, land, sea, fog and the veil of what falls.
   FALL    the rain, snow and hail themselves: every drop and flake a small soft streak at its own distance from the eye. */

export const QUAD = `#version 300 es
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}`;

const HEAD = `#version 300 es
precision highp float;precision highp sampler3D;
`;
const HASH = `
float h2(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
`;

export const AIR = `${HEAD}uniform float SUN,HAZE,GAIN;uniform int N1,N2;out vec4 o;
const float RE=6360.,RT=6460.;const vec3 BR=vec3(5.802,13.558,33.1)*1e-3,BO=vec3(.65,1.881,.085)*1e-3;
float top(vec3 p,vec3 d){float b=dot(p,d);return -b+sqrt(max(0.,b*b-dot(p,p)+RT*RT));}
vec3 depth(float h){return vec3(exp(-h/8.),exp(-h/1.2),max(0.,1.-abs(h-25.)/15.));}
vec3 left(vec3 a){return exp(-(BR*a.x+4.4e-3*HAZE*a.y+BO*a.z));}
vec3 from(vec3 p,vec3 s){float b=dot(p,s),near=sqrt(max(0.,dot(p,p)-b*b))-RE,sh=b<0.?smoothstep(-2.,9.,near):1.;if(sh<=0.)return vec3(0.);
  float l=top(p,s),dt=l/8.;vec3 a=vec3(0.);for(int i=0;i<N2;i++)a+=depth(max(0.,length(p+s*dt*(float(i)+.5))-RE))*dt;return left(a)*sh;}
void main(){vec2 u=gl_FragCoord.xy/vec2(128.,64.);float az=u.x*3.14159,el=u.y*u.y*1.5708+.003,se=SUN*.0174533;
  vec3 d=vec3(cos(el)*cos(az),sin(el),cos(el)*sin(az)),s=vec3(cos(se),sin(se),0.),p=vec3(0.,RE+.2,0.);
  float mu=dot(d,s),pr=.0597*(1.+mu*mu),g=.79,pm=.1194*((1.-g*g)*(1.+mu*mu))/((2.+g*g)*pow(1.+g*g-2.*g*mu,1.5)),L=top(p,d),at=0.;
  vec3 a=vec3(0.),c=vec3(0.);
  for(int i=0;i<N1;i++){float f=(float(i)+1.)/28.,t=L*f*f,dt=t-at;vec3 q=p+d*(at+dt*.5);at=t;float h=max(0.,length(q)-RE);vec3 k=depth(h);a+=k*dt*.5;vec3 T=left(a),S=from(q,s);
    vec3 more=from(q+vec3(0.,14.,0.),normalize(vec3(s.x,max(s.y,.02),0.)))*smoothstep(-16.,5.,SUN)*vec3(.55,.75,1.);
    c+=T*((BR*k.x*pr+4.4e-3*HAZE*k.y*pm)*S+(BR*k.x+4.4e-3*HAZE*k.y)*more*.034)*dt;a+=k*dt*.5;}
  c=1.-exp(-c*GAIN);c=max(vec3(0.),mix(vec3(dot(c,vec3(.25,.6,.15))),c,mix(.92,1.3,smoothstep(-3.,12.,SUN))));o=vec4(sqrt(c),1.);}`;

/* what both the clouds and the picture need: the way a place on the picture looks */
const EYE = `
uniform vec2 R;uniform float HZ,ASP;
vec3 eye(vec2 u){return normalize(vec3((u.x-.5)*ASP/(1.-HZ)*1.02,max(.004,(u.y-HZ)/(1.-HZ)*1.06+.014),1.));}
vec3 lin(vec3 c){return pow(max(c,0.),vec3(2.2));}
`;

export const CLOUD = `${HEAD}uniform sampler3D V;uniform sampler2D OLD;${EYE}
uniform float COV,FULL,THICK,LUMP,SIZE,STREAK,TIME,N,KEEP,SEL,NIGHT,MLIT,SOFT;uniform int LS;uniform vec2 DR,ROT;uniform vec3 L,CL,CS,G,H;layout(location=0) out vec4 o;${HASH}
float TH,LUMPY;
vec2 place(vec3 p){vec2 q=p.xz;q=vec2(q.x*ROT.x+q.y*ROT.y,-q.x*ROT.y+q.y*ROT.x)+DR;return vec2(q.x*.83+q.y*.56,q.y*.83-q.x*.56);}
/* how much cloud there is at a place: single heaps with flat bottoms and lumpy tops, or a closed ceiling that hangs in lumps (FULL) */
float cloud(vec3 p,float lod,bool fine){
  float y=(p.y-1.)/TH;if(y<0.||y>1.)return 0.;vec2 w=place(p)*mix(.3,.15,FULL)/SIZE;w.x*=1.-.5*STREAK;
  float wide=textureLod(V,vec3(vec2(w.y,-w.x)*mix(.23,.33,FULL)+.31,.37+TIME*.5),max(0.,lod-2.*(1.-FULL))).b,b=textureLod(V,vec3(w,y*.16*TH*(1.-FULL)+TIME),lod).r;
  float c=clamp(pow(COV,1.25)*1.02+(wide-.52)*mix(.55,.3,COV),.0,1.),few=1.-smoothstep(0.,.05,COV),d=1.15*(1.-exp(-3.6*((b-.2)*1.39-(1.-c))))*(.8+.4*wide)+mix(0.,.35,COV)-y*y*1.05-y*.12-few*1.3;
  float hang=(b*.62+wide*.38)*LUMP,yc=y-(1.-hang)*.42*LUMP;if(mix(min(d,(b-.2)*1.39-1.+c),yc,step(.5,FULL))<=0.)return 0.;
  float e=.55;if(fine){vec3 m=mix(vec3(2.7,7.3,19.),vec3(3.9,11.,27.),FULL);float t=y*TH;e=textureLod(V,vec3(w*m.x+DR*.02,t*.8),lod).g*.56+textureLod(V,vec3(w*m.y+.3,t*2.2+.4),lod).g*.29+textureLod(V,vec3(w*m.z,t*5.7+.7),lod).g*.15;LUMPY=e;}
  float heap=clamp((d-(1.-e)*mix(.5,1.25,smoothstep(0.,.5,y)))*3.2,0.,1.)*smoothstep(0.,.05,y)*mix(.75,1.,y);
  float deck=max(0.,smoothstep(0.,mix(.5,.26,LUMP),yc)*mix(.62,.42+b*.9,LUMP)-(1.-e)*.42*LUMP*(1.-yc*.7));
  return mix(heap,deck,FULL);}
float hg(float m,float g){return (1.-g*g)/pow(1.+g*g-2.*g*m,1.5);}
void main(){vec2 u=gl_FragCoord.xy/R;vec4 was=texelFetch(OLD,ivec2(gl_FragCoord.xy),0);
  if(u.y<HZ-.03){o=vec4(0.,0.,0.,1.);return;}
  vec3 d=eye(u);TH=mix(mix(.42,1.05,COV)*mix(.8,1.15,THICK),mix(.5,.95,LUMP),FULL);
  float a=1./d.y,z=min((1.+TH)/d.y,a+5.5),T=1.;vec3 c=vec3(0.);
  vec3 cl=lin(CL),cs=lin(CS),g=lin(G);float m=dot(d,L),ph=mix(hg(m,.72),hg(m,-.18),.42),sun=smoothstep(-9.,-2.,SEL);
  if(a<46.){
    /* great strides through clear air, a third of one inside a cloud, and back to where it began when one is met */
    float big=(z-a)/(N*.62),ds=big,j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+KEEP),t=a+big*j,thick=mix(15.,7.5,FULL)*mix(.8,1.25,THICK),none=0.;
    for(float i=0.;i<N*1.6;i++){if(t>z)break;vec3 p=d*t;float lod=clamp(log2(t*.34),0.,2.2),k=cloud(p,lod,t<14.);
      if(k>.004&&ds>big*.9&&FULL<.9){ds=big*.3;t-=big*(.55+.4*j);none=0.;continue;}
      if(k<=.004){none++;if(none>4.)ds=big;}else none=0.;
      if(k>.004){float y=clamp((p.y-1.)/TH,0.,1.),tau=0.,st=.05;vec3 q=p;
        float lump=LUMPY;for(int s=0;s<LS;s++){q+=L*st;if(q.y<1.||q.y>1.+TH)break;tau+=cloud(q,lod+.4,s<2&&t<7.)*st;st*=2.1;}
        tau*=thick*1.25;float straight=exp(-tau),round_=.62*exp(-tau*.28)+.24*exp(-tau*.09),beer=max(straight,round_),dust=1.-exp(-k*9.*(1.-.55*max(0.,m)));
        float over=FULL>.5?exp(-(1.-y)*TH*thick*.3*(.2+k+.5*THICK*(1.-lump))):.3+.7*y;round_*=mix(.45,1.35,lump);
        float lit=mix(beer*mix(.55,1.,dust)*1.12+.16*y,mix(over,over*(.62+.55*beer),.75)*1.25,FULL);
        vec3 col=mix(cs,cl,clamp(lit,0.,1.15));col+=(g*.2*sun+NIGHT*MLIT*vec3(.03,.038,.055))*ph*(straight*.75+round_*.3)*(1.-.72*FULL);
        float s=exp(-k*ds*thick);vec3 far=mix(col,lin(H),clamp(1.-exp(-(t-3.)*mix(.055,.075,FULL)),0.,.93));
        c+=T*(1.-s)*far;T*=s;if(T<.02)break;}
      t+=ds;}
    if(T<.02)T=0.;
  }
  /* a closed sky has no gaps: what the strides left open is filled */
  c+=T*FULL*mix(mix(cs,cl,.45),lin(H),clamp(1.-exp(-(a-3.)*.075),0.,.93));T*=1.-FULL;
  float edge=smoothstep(.0,.05,(u.y-HZ)/(1.-HZ));T=mix(mix(1.,T,edge),T,FULL);c*=mix(edge,1.,FULL);
  o=mix(vec4(c,T),was,SOFT);o.rgb=max(o.rgb,0.);}`;

const LOOK = `float LD;
float n2(vec2 p,float z){return textureLod(V,vec3(p,z),LD).b;}
float w1(vec2 p,float z){return textureLod(V,vec3(p,z),LD).r;}
vec3 clear(float h,float x){float e=asin(min(1.,pow(min(1.,max(h,0.)),1.22)))*.63662,az=min(1.,abs(x-SUN.x)*WIDE/180.);vec3 c=textureLod(AIRT,vec2(az,sqrt(e)),0.).rgb;return c*c;}
`;

/* the land by itself, kept as a picture and drawn again only when the light, the view or what lies on it has changed */
export const LAND = `${HEAD}uniform sampler3D V;uniform sampler2D AIRT,RIDGE;uniform vec2 R;
uniform float HZ,ASP,FULL,FOG,LOW,DAY,SEL,RAIN,SNOW,WHITE,SHUT,MLIT,MUP,LEFT,WIDE,SUMMER,HZT;uniform int BANDS;uniform vec2 SUN,DRIFT;uniform vec3 Z,H,G,FT;out vec4 o;${HASH}vec3 lin(vec3 c){return pow(max(c,0.),vec3(2.2));}
${LOOK}void main(){vec2 u=gl_FragCoord.xy/R,q=vec2(u.x*ASP,u.y);vec3 zl=lin(Z),hl=lin(H),gl=lin(G),c=vec3(0.),rim=mix(mix(clear(0.,u.x),hl,SHUT),hl,.25+.4*FULL);float A=0.;rim.g=mix(rim.g,min(rim.g,rim.r*.64),LOW*smoothstep(0.,.06,rim.r-rim.b));rim*=mix(vec3(.46,.6,.86),vec3(1.),smoothstep(-10.,-2.5,SEL));
  float x=(LEFT+u.x*WIDE-90.)/180.,lit=.055+.945*DAY;
  vec3 wood=mix(vec3(.075,.07,.048),vec3(.05,.088,.034),SUMMER),grass=mix(vec3(.16,.155,.075),vec3(.13,.19,.055),SUMMER),soil=vec3(.2,.155,.1);
  vec3 sunny=mix(vec3(1.),gl*1.15,LOW*.85)*lit,shady=mix(hl,zl,.5)*.9+lit*.05;float moonlight=MUP*MLIT*(1.-DAY)*(1.-.85*SHUT)*.085;
  float moist=clamp(.18+RAIN*.35+SNOW*.35+FOG*.5,0.,1.);
  float tall=mix(.5,1.,smoothstep(.45,1.5,ASP)),thin=1./tall;for(int i=0;i<BANDS;i++){int b=3-i;vec2 r=textureLod(RIDGE,vec2(x,(float(b)+.5)/4.),0.).rg;r.r*=r.r>0.?tall:1.;LD=0.;if(r.g>.55&&b>1)continue;
    float near=float(i),k=near/3.,fx=q.x+LEFT*.011+near*5.3,rough=HZ-(.004+.011*near+.0125*near*near)+r.r;
    /* trees along the crest: a ragged line of them far off, single ones and hedges on the near hills */
    float sc=mix(34.,7.,k),wood1=smoothstep(.44,.62,n2(vec2(fx*sc*.05,.2+near*.31),.4)),leaf=w1(vec2(fx*sc*.8,u.y*sc*.9+near*.17),.6)*.55+n2(vec2(fx*sc*3.1,u.y*sc*3.1),.3)*.45;
    float crown=w1(vec2(fx*sc*.33,near*.3),.15),top=wood1*(.25+crown)*(.55+.9*leaf)*mix(.0055,.02,k);
    float lone=0.;if(i>1){float cw=mix(.06,.15,near-2.),id=floor(fx/cw),has=step(.6,h2(vec2(id,near))),at=(id+.35+.3*h2(vec2(id,near+4.)))*cw,rr=mix(.0055,.0125,near-2.)*(.65+.7*h2(vec2(id,near+8.)))*mix(.8,1.,tall);
      if(has>0.&&abs(fx-at)<rr*2.2&&u.y>rough-rr*2.){float gr=textureLod(RIDGE,vec2(x+(at-fx)*WIDE/(180.*ASP),(float(b)+.5)/4.),0.).r;gr*=gr>0.?tall:1.;vec2 td=vec2(fx-at,u.y-(HZ-(.004+.011*near+.0125*near*near)+gr))/rr;float lean=h2(vec2(id,near+12.))-.5;td.x-=lean*.22*max(td.y,0.);
        float cr=1.-min(min(length((td-vec2(0.,1.95))/vec2(.98,.92)),length((td-vec2(-.55-lean*.3,1.42))/vec2(.82,.66))),length((td-vec2(.6-lean*.3,1.36))/vec2(.8,.62))),tw=w1(td*.13+id*.37,.6)*.55+n2(td*.31+id*.7,.3)*.45;
        lone=max(smoothstep(-.06,.12,cr+(tw-.5)*1.15)*mix(smoothstep(.1,.62,cr*.8+tw*.75),1.,SUMMER*.9),smoothstep(.17,.09,abs(td.x)+.03*td.y)*step(-.5,td.y)*step(td.y,1.6));}}
    float y=rough+(w1(vec2(fx*sc*.1,near*.31),.25)-.5)*.004*(.5+near*.5)+top,soft=mix(.0006,.0012,k)+HZT*.8,a=max(smoothstep(y+soft,y-soft,u.y),lone);if(a<=0.)continue;
    /* the slope towards us: fields with their hedges, woods, the furrows of a ploughed one; finer the further up */
    float dn=max(0.,rough-u.y),zz=1./(dn*mix(11.,4.2,k)+.3);vec2 g=vec2((q.x-ASP*.5)*thin*mix(7.,2.6,k)*(.55+.3*zz)+LEFT*.05+near*3.7,zz*mix(3.4,2.6,k)*(.45+.55*tall));
    g+=vec2(n2(g*.06+.3,.3)-.5,n2(g*.07,.8)-.5)*vec2(2.6,1.9);g.x+=h2(vec2(floor(g.y),near))*.7;vec2 cell=floor(g),f=fract(g),fw=vec2(HZT*mix(7.,2.6,k)*(.55+.3*zz),HZT*zz*zz*mix(37.,11.,k));LD=clamp(log2(fw.y*64.),0.,5.);
    float field=h2(cell+near*9.),kind=h2(cell+near*9.+31.),e1=min(f.x,1.-f.x)/max(fw.x,.035),e2=min(f.y,1.-f.y)/max(fw.y,.07),hedge=max(smoothstep(1.3,.2,e1),smoothstep(1.2,.2,e2))*smoothstep(.34,.7,leaf+.2*kind)*smoothstep(.38,.6,n2(g*vec2(.37,.9)+.2,.5))*(1.-.35*WHITE);
    float fin=w1(g*vec2(1.7,1.1),.55),fin2=n2(g*vec2(5.1,2.3),.2),pat=w1(g*.17+.4,.25),copse=smoothstep(.62,.68,pat+(leaf-.5)*.16);
    vec3 m=mix(grass*mix(vec3(.72,.86,.7),vec3(1.25,1.12,.95),field),mix(soil,vec3(.31,.26,.14),step(.5,field)),smoothstep(.7,.72,kind)*(1.-SUMMER*.55));m*=.8+.25*fin+.2*fin2;
    float trees=max(max(max(smoothstep(.0,.0015,u.y-rough+.001)*.95,copse),hedge*.62),lone);m=mix(m,wood*(.55+.95*leaf),trees);
    vec3 white=mix(vec3(.16,.2,.3),vec3(.82,.87,.95),DAY);m=mix(m,white*(.86+.2*fin),WHITE*(1.-.72*trees)*.97);
    float side=.55+.9*(w1(vec2(fx*sc*.035,dn*2.),.5)-.2),shade=mix(mix(.5,1.12,smoothstep(.36,.62,n2(g*vec2(.05,.09)+DRIFT*.02,.1))),.72,max(SHUT,1.-DAY));
    vec3 col=m*(sunny*side*shade*mix(1.25,.5,SHUT)+shady*.6)+m*moonlight*vec3(.55,.72,1.)*(.5+.5*MUP);
    col=mix(vec3(dot(col,vec3(.3,.55,.15)))*vec3(.72,.92,1.28),col,.3+.7*smoothstep(.0,.35,DAY));
    col+=(vec3(dot(m,vec3(.5,.4,.1)))+.03)*gl*gl*exp(-pow((SUN.x-u.x)*WIDE/46.,2.))*LOW*(1.-SHUT)*.34*smoothstep(.09,0.,dn);
    float hz=1.-(1.-mix(.8,.05,pow(k,.85)))*(1.-moist*.55*(1.-near*.17));hz=clamp(hz+smoothstep(.0,.12,dn)*.16*(1.-k),0.,.97);col=mix(col,rim,hz);col=mix(col,lin(FT)*(.9+.16*w1(vec2(fx*.35,near*.3+dn),.4)),FOG*mix(.99,.5,pow(k,1.6)));
    /* windows and street lamps after dark, in the valleys */
    if(i>0&&i<3&&DAY<.42){vec2 lg=vec2((q.x+LEFT*.011)*mix(210.,120.,near-1.),(rough-u.y)*mix(330.,200.,near-1.)),li=floor(lg);float town=smoothstep(.55,.72,w1(vec2(li.x*.0042+near*.3,.3),.2)),on=step(.8,h2(li+near*3.))*town*smoothstep(.055,.012,dn)*step(.004,dn);
      vec2 lf=fract(lg)-.5-vec2(h2(li+1.3)-.5,h2(li+2.9)-.5)*.62;float dd=dot(lf,lf);vec3 lamp=mix(vec3(1.,.62,.25),vec3(1.,.88,.7),h2(li+5.));col+=lamp*on*(exp(-dd*46.)*1.3+exp(-dd*9.)*.1)*(.12+.88*pow(h2(li+8.),2.5))*smoothstep(.42,.12,DAY)*(1.-.8*FOG)*(1.-.5*min(1.,SNOW+RAIN));
      col+=vec3(.55,.33,.14)*town*.03*smoothstep(.07,.0,dn)*smoothstep(.42,.1,DAY);}
    a*=1.-smoothstep(.2,.55,r.g)*step(2.,float(b));c=mix(c,col,a);A=mix(A,1.,a);}
  o=vec4(sqrt(max(c/max(A,.001),0.)),A);}`;

export const SCENE = `${HEAD}uniform sampler3D V;uniform sampler2D AIRT,CLD,LANDT,MOONT,BOLT;${EYE}
uniform float SLOPE,T,COV,FULL,FOG,STARS,AUR,BOW,FLASH,FX,BOLTA,MOOND,LOW,DAY,SEL,HIGH,RAIN,SNOW,WHITE,BLOW,FINE,SHUT,MR,MLIT,MUP,LEFT,WIDE,SEA,SUMMER,THICK,HAZE,HZT,METEOR;
uniform vec2 SUN,MOON,DR,DRIFT,CR;uniform vec3 BC,Z,H,G,CL,CS,FT;out vec4 o;${HASH}
${LOOK}/* the clouds between their own dots, smoothly */
vec4 clouds(vec2 u){vec2 s=CR,p=u*s-.5,i=floor(p),f=p-i;vec2 a=f*f*(3.-2.*f);return textureLod(CLD,(i+.5+mix(f,a,.6))/s,0.);}
float star(vec2 g,float seed,out vec3 tint){vec2 i=floor(g);float r=h2(i+seed);tint=vec3(1.);if(r<.93)return 0.;float m=pow((r-.93)/.07,8.)*1.5+.06,q=h2(i+seed+1.7);
  tint=mix(vec3(1.,.82,.62),vec3(.72,.84,1.),q);return m*(.8+.2*sin(T*(2.+4.*q)+r*400.));}
float dot_(vec2 g,float seed,float px){vec2 i=floor(g),f=fract(g),c=vec2(h2(i+seed+3.1),h2(i+seed+7.7))*.8+.1;float d=length(f-c)/px;return exp(-d*d*1.6);}
vec3 soften(vec3 x){vec3 b=max(x-.72,0.);return min(x,vec3(.72))+.28*(1.-exp(-b/.28));}
void main(){
  vec2 u=gl_FragCoord.xy/R;float e=(u.y-HZ)/(1.-HZ),h=max(e,0.),ground=lin(H).g;vec2 q=vec2(u.x*ASP,u.y);
  vec3 zl=lin(Z),hl=lin(H),gl=lin(G),night=mix(hl*1.05,zl,pow(smoothstep(0.,.95,h),.55));
  vec3 air=clear(h,u.x);air=mix(air,air*.55+hl*.5,HAZE*exp(-h*2.2)*.7);
  vec3 c=max(air,mix(night,vec3(0.),smoothstep(-9.,2.,SEL)));
  c=mix(c,night,SHUT*.94);
  float ds=distance(q,vec2(SUN.x*ASP,SUN.y)),dm=distance(q,vec2(MOON.x*ASP,MOON.y)),inM=MUP>.01?smoothstep(MR,MR*.97,dm):0.;
  vec4 k=clouds(u);float gone=k.a;
  /* thin high cloud: threads drawn out along the wind up there */
  if(HIGH>.02&&e>0.){float z=1./(h+.22);vec2 p=vec2((q.x-ASP*.5)*z*.42,z*.62)+DRIFT*.05;vec2 a=p+vec2(w1(p*.21,.2),w1(p*.19,.7))*.55;
    float s=w1(vec2(a.x*.32+a.y*.1,a.y*1.5-a.x*.35)*.34,.3)*.6+n2(vec2(a.x*.9,a.y*3.4)*.38,.6)*.4,ci=smoothstep(.5,.92,s+HIGH*.22)*HIGH*smoothstep(0.,.16,h)*.72;
    vec3 cc=mix(lin(CL),gl,LOW*.55)*mix(.16,1.,DAY)*.98+gl*exp(-ds*3.)*.35*DAY;c=mix(c,cc,ci*.62);}
  if(STARS>.01&&e>0.){float s=STARS*smoothstep(0.,.3,h)*(1.-.6*MUP*MLIT)*(1.-inM),px=HZT,m1=34.*FINE,m2=78.*FINE;vec3 t1,t2;vec2 g1=q*m1,g2=vec2(q.x+3.7,q.y)*m2;
    float a1=star(g1,0.,t1),a2=star(g2,11.,t2);c+=s*(t1*a1*dot_(g1,0.,px*m1*1.25)+t2*a2*.55*dot_(g2,11.,px*m2));
    vec2 b=vec2((q.x-ASP*.45)*.82+(u.y-HZ-.5)*.57,(u.y-HZ-.5)*.82-(q.x-ASP*.45)*.57),g3=vec2(q.x+9.1,q.y)*180.*FINE;float way=exp(-b.y*b.y*20.),dust=w1(b*vec2(.55,1.)+.2,.45)*.6+n2(b*vec2(1.3,2.6),.7)*.4;
    way*=mix(.2,1.,smoothstep(.34,.66,dust))*(1.-.92*MUP*MLIT);c+=s*way*vec3(.017,.021,.033)*(.5+w1(b*3.1,.15));
    c+=s*(star(g3,23.,t1)*dot_(g3,23.,px*g3.x/(q.x+9.1)*.85)*(.22+1.1*way))*t1;}
  if(METEOR>0.&&e>0.){float id=floor(METEOR),p=fract(METEOR)*1.3;vec2 a=vec2(ASP*(.2+.6*h2(vec2(id,1.))),HZ+(1.-HZ)*(.6+.35*h2(vec2(id,2.)))),v=normalize(vec2(h2(vec2(id,3.))>.5?1.:-1.,-.25-.6*h2(vec2(id,4.)))),r=q-a-v*p*.3;
    float al=dot(r,-v),ac=abs(dot(r,vec2(v.y,-v.x)));c+=vec3(.9,.95,1.)*smoothstep(.0022,0.,ac)*pow(smoothstep(.15,0.,al),2.)*step(0.,al)*smoothstep(1.,.5,p)*smoothstep(0.,.1,p)*STARS*.9;}
  /* the sun's own disc and the glare about it */
  if(SEL>-1.5){float see=1.-SHUT;c+=gl*(smoothstep(.0175,.0135,ds)*6.*gone+exp(-ds*17.)*1.05*DAY+exp(-ds*5.2)*.2)*see;}
  if(MUP>.01){vec2 mu=(q-vec2(MOON.x*ASP,MOON.y))/MR;vec3 disc=vec3(0.);if(inM>0.){vec4 m=textureLod(MOONT,vec2(mu.x,-mu.y)*.5+.5,MOOND+3.*FULL);disc=m.rgb*m.rgb*m.a;}
    float low=1.-smoothstep(0.,.22,MOON.y-HZ);vec3 through=mix(vec3(1.),vec3(1.,.72,.42),low);
    c+=disc*1.25*mix(.45+.55*gone,.16,FULL)*through*MUP*(1.-.45*DAY);c+=vec3(.3,.46,.82)*through*MUP*(1.-DAY)*MLIT*(1.+1.6*FULL)*(exp(-max(0.,dm-MR)*30.)*.1+exp(-max(0.,dm-MR)*9.)*.06+exp(-dm*3.5)*.045);
    /* seen through thin cloud: a pale ring, brown at its edge */
    float thin=(1.-gone)*gone*4.*(1.-DAY),r=dm/MR;c+=thin*MUP*MLIT*(vec3(.55,.62,.74)*exp(-max(0.,r-1.)*.85)*.42+vec3(.5,.3,.16)*exp(-pow((r-2.9)*1.7,2.))*.09+vec3(.16,.26,.36)*exp(-pow((r-2.1)*1.9,2.))*.06);}
  if(AUR>.01&&e>0.){float x=q.x*1.15,bend=n2(vec2(x*.16,T*.0021),.3)*.5+n2(vec2(x*.05+.5,T*.0013),.8)*.5,b=.13+.34*bend,ray=w1(vec2(x*.9+bend*.7,T*.008),.25)*.6+w1(vec2(x*2.6+bend,T*.013),.6)*.4,fold=smoothstep(.25,.8,n2(vec2(x*.24-T*.003,.4),.5));
    float a;ray=ray*.72+.28*w1(vec2(x*7.+bend*3.,T*.02),.85);a=smoothstep(b-.03,b+.022,h)*exp(-(h-b)*mix(8.,2.6,ray))*(.1+1.5*ray*ray)*fold;float b2=b+.17,a2=smoothstep(b2-.05,b2+.05,h)*exp(-(h-b2)*4.)*ray*.35*(1.-fold);
    c+=AUR*(a+a2)*mix(vec3(.05,.62,.27),vec3(.26,.07,.36),smoothstep(b+.16,b+.7,h))*1.15;}
  vec3 bare=c;
  if(e>-.02){c=c*gone+k.rgb;
    /* a flash lights the cloud from inside, its lumps before it dark */
    if(FLASH>.005){float l=dot(k.rgb,vec3(.3,.5,.2))/max(.01,dot(lin(CL),vec3(.3,.5,.2)));vec2 f=vec2((q.x-ASP*FX)*1.7,(h-.6)*1.35);float w=w1(q*.45+.3,.5);c+=vec3(.62,.7,1.)*FLASH*(1.-gone)*(.05+.62*exp(-dot(f,f)*(1.5+w*2.6))*(.12+pow(l,3.)*1.7)*(.4+1.2*w));}}
  if(BOW>.01){float d=distance(q,vec2(BC.x*ASP,BC.y)),kk=(d-BC.z*ASP)/(BC.z*ASP*.06);if(kk>-1.&&kk<2.2){vec3 s=clamp(vec3(1.5-abs(kk-1.05)*2.1,1.25-abs(kk-.55)*2.5,1.4-abs(kk-.05)*2.5),0.,1.);c+=s*s*BOW*.17*smoothstep(-.05,.25,e);}
    float k2=(d-BC.z*ASP*1.22)/(BC.z*ASP*.09);if(k2>-.5&&k2<1.5){vec3 s=clamp(vec3(1.4-abs(k2)*2.1,1.2-abs(k2-.5)*2.5,1.4-abs(k2-1.)*2.5),0.,1.);c+=s*s*BOW*.04*smoothstep(-.05,.3,e);}}
  if(BOLTA>.004){float b=textureLod(BOLT,vec2(u.x,1.-u.y),0.).r;c+=vec3(.72,.8,1.)*b*b*BOLTA*2.4;}
  /* the air thickens towards the ground */
  vec3 rim=mix(mix(air,hl,SHUT),hl,.25+.4*FULL);c=mix(c,rim,exp(-h*mix(15.,8.5,FULL))*mix(.35,.8,max(FULL,COV*.6))*(1.-.6*STARS));
  float veil=0.;
  if(RAIN>.01&&e>0.){float s=w1(vec2(q.x*.42+DRIFT.x*.11-h*.1,.2+h*.06),.35)*.65+n2(vec2(q.x*1.6+DRIFT.x*.3-h*.35,h*.12),.7)*.35;float f=smoothstep(.34,.75,s)*smoothstep(.75,0.,h)*min(1.,RAIN);c=mix(c,mix(hl*.72,lin(CS),.3),f*.62);}
  /* ── the land ── */
  float lit=.055+.945*DAY;
  if(SEA>.5&&e<0.){float dp=-e,z=1./(dp+.012);vec2 p=vec2((q.x-ASP*.5)*z*.9,z);float a=w1(p*.09+vec2(T*.006,T*.01),.2)+n2(p*.31-vec2(T*.011,-T*.016),.6),s=(a-1.)*min(1.,dp*16.);
    vec3 w=mix(mix(bare,hl,.5),zl*.55+lin(vec3(.03,.09,.13))*lit,clamp(.35+dp*3.+s*.5,0.,1.));float gx=exp(-pow((q.x-SUN.x*ASP)*mix(9.,3.,min(1.,dp*6.)),2.)),gm=exp(-pow((q.x-MOON.x*ASP)*mix(11.,4.,min(1.,dp*6.)),2.));
    float sp=smoothstep(.12,.55,s);w+=gl*gx*sp*1.3*(1.-SHUT)*smoothstep(-3.,2.,SEL)+vec3(.6,.68,.8)*gm*sp*.55*MUP*MLIT*(1.-DAY)*(1.-SHUT);w=mix(w,vec3(.75)*lit,smoothstep(.62,.95,s)*BLOW*.55);c=w;}
  float land=0.;{vec4 g=texelFetch(LANDT,ivec2(gl_FragCoord.xy),0);if(g.a>0.){g.rgb*=g.rgb;g.rgb+=g.rgb*vec3(1.6,1.8,2.3)*FLASH*(.24+1.9*(1.-DAY));c=mix(c,g.rgb,g.a);land=g.a;}}
  /* fog, mist and the veil that rain and snow are from afar */
  vec3 ft=lin(FT);float below=smoothstep(.5,-.15,e);
  if(FOG>.01){float w=w1(vec2(q.x*.28+DRIFT.x*.05,q.y*.5-T*.002),.35)*.6+n2(vec2(q.x*.7+DRIFT.x*.09,q.y*1.1),.6)*.4,f=clamp(FOG*(1.22-.5*h+.5*(w-.5))*(1.-.62*land),0.,.985);vec3 fc=ft*(.86+.26*w);if(MUP>.01)fc+=vec3(.3,.36,.45)*exp(-dm*4.5)*MUP*MLIT*(1.-DAY)*.3;if(SEL>-2.)fc+=gl*exp(-ds*2.6)*.2*DAY;c=mix(c,fc,f);}
  if(RAIN>.02){float w=n2(vec2(q.x*.5+DRIFT.x*.22,q.y*.7),.2);c=mix(c,mix(hl,rim,.5)*(.72+.2*w),clamp(RAIN*.34*(.35+.65*below)*(.7+.6*w),0.,.72));
    c+=mix(hl,vec3(.5),.3)*smoothstep(.16,0.,u.y)*max(0.,RAIN-.55)*.22*(.6+.8*w1(vec2(q.x*1.7+T*.11,u.y*3.-T*.19),.5));}
  if(SNOW>.02){vec3 sv=mix(ft,hl,.35)*mix(1.,1.06,DAY);float sh=BLOW,sp=-DRIFT.x*(.1+.16*sh),yy=q.y+q.x*SLOPE,w=w1(vec2(q.x*.2-sp,yy*mix(.6,1.3,sh)+T*.012),.35)*.5+n2(vec2(q.x*.5-sp*1.7,yy*mix(1.2,3.1,sh)+.3),.6)*.3+w1(vec2(q.x*.9-sp*2.9,yy*mix(2.,11.,sh)),.1)*.2;
    float f=SNOW*mix(.42,.8,below)*(.7+.6*w)+sh*SNOW*(.35+.75*smoothstep(.4,.7,w));c=mix(c,sv*mix(.9+.17*w,.74+.4*smoothstep(.2,.8,w),sh),clamp(f-sh*.22*smoothstep(.55,.3,w),0.,.97-sh*.12*below));}
  c=soften(c);c=pow(c,vec3(1./2.2));c+=(h2(gl_FragCoord.xy*.013+fract(T))-.5)/190.;o=vec4(c,1.);}`;

/* one drop, flake or stone each time it is run: where it is now comes from its own number, how far all have fallen and how far the wind has
   carried them, so that nothing has to be counted for each on the processor */
export const FALLV = `#version 300 es
precision highp float;uniform vec2 R;uniform float DOWN,SIDE,TAN,PX,T,KIND,RATE,GUST;out vec2 q;out float a;out float soft;flat out float seed;
uint hu(uint x){x^=x>>16;x*=0x45d9f3bu;x^=x>>16;x*=0x45d9f3bu;x^=x>>16;return x;}
float r(int k){return float(hu(uint(gl_InstanceID*13+k)))/4294967295.;}
void main(){float z=pow(r(3),KIND<.5?1.7:2.2),s;vec2 c=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.,d=normalize(vec2(TAN,-1.)),n=vec2(-d.y,d.x),p;seed=r(7);q=c;
  if(KIND<.5){float v=floor(14.+18.*mix(.55,1.,z)+6.*r(5))/16.;s=mix(.4,1.55,z);p=vec2(fract(r(1)+SIDE*v)*1.16-.08,fract(r(2)-DOWN*v));
    float len=(13.+30.*RATE)*s*(.65+.7*r(4))*PX,wid=mix(.6,1.5,z*z)*(.8+.45*RATE)*PX;
    vec2 at=p*(R+vec2(0.,2.*len))-vec2(0.,len)+d*c.y*len*.5+n*c.x*wid;gl_Position=vec4(at/R*2.-1.,0.,1.);soft=z;a=mix(.34,.5,smoothstep(0.,.55,z))*mix(1.,.5,smoothstep(.55,1.,z))*(.6+.4*r(6));}
  else if(KIND<1.5){float v=floor(9.+15.*mix(.35,1.,z)+5.*r(5))/16.,big=step(.93,z);s=(mix(.9,3.4,z)*mix(.75,1.35,r(4))+big*mix(2.5,11.,r(6)*r(6)))*PX;p=vec2(r(1)+SIDE*v,fract(r(2)-DOWN*v));
    p.x+=sin(T*(.5+r(5)*.9)+r(6)*6.3)*.012*(1.-.6*GUST)+GUST*.02*sin(T*1.7+p.y*9.+r(1)*4.);p.x=fract(p.x)*1.16-.08;p.y+=GUST*.018*sin(T*1.3+r(2)*9.);
    float st=1.+clamp((length(vec2(TAN,1.))-1.)*mix(.35,1.1,GUST),0.,5.5)*mix(.6,1.,z);vec2 at=p*(R+12.*s)-6.*s+(d*c.y*st+n*c.x)*s*1.3;gl_Position=vec4(at/R*2.-1.,0.,1.);soft=big;a=mix(mix(.5,.95,smoothstep(0.,.5,z)),.3-.014*s/PX,big)*(.7+.3*r(6))/sqrt(st);}
  else{float v=floor(30.+14.*r(5))/16.;s=mix(1.1,2.9,z)*PX;p=vec2(fract(r(1)+SIDE*v),fract(r(2)-DOWN*v));vec2 at=p*(R+8.*s)-4.*s+(d*c.y*2.6+n*c.x)*s;gl_Position=vec4(at/R*2.-1.,0.,1.);soft=z;a=.9;}}`;
export const FALLF = `#version 300 es
precision highp float;uniform float KIND;uniform vec3 TINT;uniform float ALPHA;in vec2 q;in float a;in float soft;flat in float seed;out vec4 o;
void main(){float k;
  if(KIND<.5){float x=1.-q.x*q.x,y=(q.y+1.)*.5;k=x*x*smoothstep(0.,.35,y)*smoothstep(1.,.82,y);}
  else if(KIND<1.5){float r=length(q)*(1.+.13*sin(atan(q.y,q.x)*3.+seed*40.)*(1.-soft));k=mix(smoothstep(1.,.35,r),smoothstep(1.,.25,r),soft);}
  else{float r=length(vec2(q.x,q.y));k=smoothstep(1.,.5,r);}
  float g=a*k*ALPHA;o=vec4(TINT*g,g);}`;
