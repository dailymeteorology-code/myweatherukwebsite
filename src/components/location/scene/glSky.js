/* The sky itself, on the graphics chip: the light, the sun or the moon, the stars, and clouds that are really a layer overhead (they grow
   small towards the horizon and are lit from the side the sun is on). Two kinds of cloud: single ones with the sky between them, as many
   as the cover says, and a closed ceiling from edge to edge (FULL) for grey days and for anything that falls (30 Dec 2026, the user: "if
   there is a preip falling, the clouds should be fully filled in, not random spots"). Numbers from look.js. */
const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const FRAG = `precision highp float;
uniform vec2 R;uniform float T,HZ,ASP,PAN,COV,HIGH,THICK,FOG,STARS,AUR,BOW,FLASH,FX,LOW,DAY,RAIN,LIT,SEL,FULL,LUMP,SIZE,STREAK,HAZE;
uniform vec2 SUN,MOON,DR;uniform vec3 BC;uniform vec3 Z,H,G,CL,CS,FT;uniform sampler2D N;
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return texture2D(N,(i+f+.5)/256.).r;}
float f3(vec2 p){return .55*n(p)+.29*n(p*2.03+17.3)+.16*n(p*4.1+31.7);}
float f5(vec2 p){return .5*n(p)+.25*n(p*2.03+17.3)+.13*n(p*4.07+31.7)+.075*n(p*8.2+5.1)+.045*n(p*16.3+9.7);}
float h1(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
void main(){
  vec2 u=gl_FragCoord.xy/R;float e=(u.y-HZ)/(1.-HZ),h=max(e,0.);
  vec2 q=vec2(u.x*ASP,u.y);
  vec3 c=mix(H,Z,pow(smoothstep(0.,1.02,h),.62));
  float ds=distance(q,vec2(SUN.x*ASP,SUN.y));
  float up=smoothstep(-8.,-1.,SEL);
  c=mix(c,mix(H,G,.35),HAZE*exp(-h*2.4)*.8);
  c+=(G-c)*up*(1.-FULL)*(exp(-ds*mix(2.6,1.5,HAZE))*.62+LOW*exp(-abs(e)*5.5)*exp(-abs(q.x-SUN.x*ASP)*1.1)*.75)*(1.-THICK*.75*smoothstep(.6,1.,COV));
  if(STARS>.01&&e>0.){vec2 g=vec2(q.x+PAN*.4,q.y)*46.;vec2 id=floor(g);float r=h1(id);if(r>.86){vec2 o=vec2(h1(id+3.1),h1(id+7.7))*.7+.15;float d=length(fract(g)-o);c+=STARS*(r-.86)*6.*smoothstep(.085,.0,d)*(.65+.35*sin(T*1.4+r*90.))*smoothstep(0.,.25,h);}
    float mw=exp(-pow((q.y-HZ-.18-(q.x-ASP*.5)*.35)*4.2,2.));c+=STARS*mw*f3(q*7.+3.)*vec3(.055,.062,.095);}
  vec3 bare=c;
  if(SEL>-1.5){c+=G*smoothstep(.034,.026,ds)*.9*(1.-smoothstep(.6,.98,COV))*(1.-FULL);c+=G*exp(-ds*13.)*.42*(1.-.8*smoothstep(.6,1.,COV))*(1.-FULL);}
  float dm=distance(q,vec2(MOON.x*ASP,MOON.y));
  if(MOON.y>HZ&&DAY<.6){vec2 m=(q-vec2(MOON.x*ASP,MOON.y))/.034;float r2=dot(m,m);float k=(1.-smoothstep(.5,.98,COV))*(1.-FULL);
    if(r2<1.05){float z=sqrt(max(0.,1.-r2));vec3 nn=vec3(m,z);float a=LIT;vec3 l=vec3(sin(a),.12,cos(a));float lit=smoothstep(-.06,.16,dot(nn,normalize(l)));
      float sp=f3(m*2.6+8.);vec3 mc=vec3(.94,.95,.98)*(.72+.32*sp);c=mix(c,mc*(.05+.95*lit)+bare*.35*(1.-lit),smoothstep(1.05,.9,r2)*(1.-DAY)*k);}
    c+=vec3(.55,.63,.85)*exp(-dm*7.)*.2*(1.-DAY)*(1.-abs(LIT)/3.1416*.8)*k;}
  if(AUR>.01&&e>0.){float w=n(vec2(q.x*3.+T*.05,T*.045)),w2=n(vec2(q.x*11.-T*.08,2.+T*.06));float b=.2+.16*n(vec2(q.x*1.6,T*.03));
    float a=smoothstep(b-.03,b+.05,h)*exp(-(h-b)*4.2)*(.25+w*.9)*(.6+.5*w2);c+=AUR*a*mix(vec3(.18,.95,.55),vec3(.55,.3,.95),smoothstep(b+.1,b+.5,h))*.62;}
  if(BOW>.01){float d=distance(q,vec2(BC.x*ASP,BC.y)),k=(d-BC.z*ASP)/(BC.z*ASP*.07);if(k>-1.&&k<2.){vec3 s=clamp(vec3(1.5-abs(k-1.)*2.,1.2-abs(k-.52)*2.6,1.4-abs(k-.05)*2.6),0.,1.);c+=s*BOW*.3*smoothstep(-.1,.2,e);}}
  if(e>0.){
    float z=1./(h+.17);vec2 p=vec2((q.x-ASP*.5+PAN)*z,z*1.25);
    vec2 toS=normalize(vec2((SUN.x-u.x)*ASP,(u.y-SUN.y)*1.6)+1e-4);
    if(HIGH>.02){vec2 a=vec2(p.x*.42+DR.x*.35,p.y*1.15+p.x*.18);float w=f3(a*1.3+f3(a*.7)*1.8);float ci=smoothstep(.42,.86,w+HIGH*.22-.06)*HIGH;c=mix(c,mix(CL,c,.25),ci*.55*smoothstep(0.,.2,h));}
    if(COV>.015&&FULL<.99){
      vec2 a=vec2(p.x*(1.-.62*STREAK),p.y*(1.+.25*STREAK))*1.55*SIZE+DR;float f=f5(a),thr=mix(.735,.2,pow(COV,.8)),soft=mix(.11,.26,COV);
      float d=smoothstep(thr,thr+soft,f);
      if(d>.004){float g=f3(a-toS*.42),lit=clamp(.55+(f-g)*2.5,0.,1.);
        lit=mix(lit,lit*.5+.16+.5*f,smoothstep(.75,1.,COV));
        vec3 k=mix(CS,CL,lit);k*=1.-.3*THICK*smoothstep(thr,thr+.45,f);
        k+=G*up*exp(-ds*3.4)*(1.-d)*.5*(1.-THICK*.7);
        k+=vec3(.8,.86,1.)*FLASH*(.06+(.2+1.3*f*f)*exp(-pow((q.x-ASP*FX)*2.1,2.)));
        c=mix(c,k,d*mix(1.,.62,smoothstep(.16,0.,h)));}
    }
    if(FULL>.01){
      vec2 a=vec2(p.x*(1.-.4*STREAK),p.y*.86)*SIZE*1.75+DR;vec2 w=vec2(f3(a*.6+3.1),f3(a*.6+19.2))*.85;float f=f5(a+w),g=f3(a+w-toS*.5);
      float v=clamp((f-.27)*2.15,0.,1.)*.55+clamp(.5+(f-g)*3.1,0.,1.)*.45;v=mix(.56,v,LUMP);
      vec3 k=mix(CS,CL,v);
      k*=1.-.16*THICK*smoothstep(.2,1.,h);
      float sc=smoothstep(.47,.74,f5(vec2(p.x*1.1,p.y*1.5)*SIZE+DR*1.9+7.));k=mix(k,CS*.86,sc*.55*RAIN*LUMP);
      k+=(CL*1.12-k)*up*exp(-ds*2.4)*.42*(1.-THICK*.8);
      k+=G*LOW*up*exp(-h*4.)*exp(-abs(q.x-SUN.x*ASP)*.9)*.3*(1.-THICK*.6);
      k+=vec3(.8,.86,1.)*FLASH*(.07+(.16+1.5*f*f)*exp(-pow((q.x-ASP*FX)*2.,2.)-pow((h-.62)*1.5,2.)));
      c=mix(c,k,FULL);
    }
    c=mix(c,H,smoothstep(mix(.2,.34,FULL),0.,h)*mix(.5,.72,FULL));
    if(RAIN>.02){float s=f3(vec2((q.x-h*DR.x*.02)*5.+DR.x*1.2,h*.6+3.));c=mix(c,mix(H,CS,.55),RAIN*smoothstep(.62,.0,h)*smoothstep(.34,.7,s)*.6);}
  }
  if(FOG>.01){float w=f3(vec2(q.x*2.4+DR.x*.6,q.y*5.-T*.01));c=mix(c,FT*(.93+.12*w),clamp(FOG*(1.15-.6*h+.3*(w-.5)),0.,.97));}
  c+=(h1(gl_FragCoord.xy+fract(T))-.5)/160.;
  gl_FragColor=vec4(c,1.);
}`;
const NAMES = ['R', 'T', 'HZ', 'ASP', 'PAN', 'COV', 'HIGH', 'THICK', 'FOG', 'STARS', 'AUR', 'BOW', 'FLASH', 'FX', 'LOW', 'DAY', 'RAIN', 'LIT', 'SEL', 'FULL', 'LUMP', 'SIZE', 'STREAK', 'HAZE', 'SUN', 'MOON', 'DR', 'BC', 'Z', 'H', 'G', 'CL', 'CS', 'FT', 'N'];

/** draws on `canvas`; null where there is no graphics chip to do it */
export function makeSky(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const part = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : (console.warn('[sky]', gl.getShaderInfoLog(s)), null); };
  const v = part(gl.VERTEX_SHADER, VERT), f = part(gl.FRAGMENT_SHADER, FRAG);
  if (!v || !f) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, v); gl.attachShader(prog, f); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'a'); gl.vertexAttribPointer(gl.getAttribLocation(prog, 'a'), 2, gl.FLOAT, false, 0, 0);
  const noise = new Uint8Array(256 * 256);
  let s = 90210;
  for (let i = 0; i < noise.length; i += 1) { s = (s * 1664525 + 1013904223) >>> 0; noise[i] = s >>> 24; }
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 256, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, noise);
  for (const [k, q] of [[gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, q);
  const at = Object.fromEntries(NAMES.map((k) => [k, gl.getUniformLocation(prog, k)]));
  const lost = { is: false };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost.is = true; });
  return {
    lost,
    draw(u) {
      if (lost.is) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      for (const [k, q] of Object.entries(u)) {
        if (k === 'BC') gl.uniform3f(at[k], q[0], q[1], q[2]); else if (q.length === 3) gl.uniform3f(at[k], q[0] / 255, q[1] / 255, q[2] / 255); else if (q.length === 2) gl.uniform2f(at[k], q[0], q[1]); else gl.uniform1f(at[k], q);
      }
      gl.uniform2f(at.R, canvas.width, canvas.height); gl.uniform1i(at.N, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    end() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
