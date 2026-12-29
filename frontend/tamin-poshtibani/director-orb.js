// The volume is sampled on rotating shells in object space. Its projected
// depth, rim light and the voice envelope all change independently.
(()=>{
"use strict";
window.TP ||= {};
const c=document.getElementById("plasma"),w=document.getElementById("wave");
const motion=matchMedia("(prefers-reduced-motion: reduce)");
let target=0,level=0,state="idle",theta=0;
window.directorLight=(s,v=0)=>{state=s;target=Math.min(1,Math.max(0,v));};
const gl=c.getContext("webgl",{alpha:true,antialias:false,premultipliedAlpha:false});
function makeVolume(){
  if(!gl)return;
  const program=gl.createProgram();
  function compile(type,src){
    const sh=gl.createShader(type);
    gl.shaderSource(sh,src);gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
    gl.attachShader(program,sh);
  }
  compile(gl.VERTEX_SHADER,"attribute vec2 p;varying vec2 uv;void main(){uv=p*1.38;gl_Position=vec4(p,0.,1.);}");
  compile(gl.FRAGMENT_SHADER,`
  precision highp float;
  varying vec2 uv;
  uniform float t;
  uniform float voice;
  uniform float px;
  mat2 rot(float a){float x=cos(a),y=sin(a);return mat2(x,y,-y,x);}
  float cloud(vec3 p){
    vec3 b=sin(p.yzx*1.94+t*.21);
    p+=.39*b;
    return dot(sin(p),cos(p.zxy))*.39+.155*dot(sin(2.4*p),cos(2.4*p.yzx))+.066*dot(sin(5.3*p),cos(5.3*p.zxy));
  }
  void main(){
    float r=length(uv);
    float e=1.-r;
    float rim=exp(-abs(e)*24.);
    vec3 blue=vec3(.06,.32,1.);
    vec3 aqua=vec3(.08,.98,1.);
    vec3 violet=vec3(.47,.19,1.);
    vec3 n=vec3(uv,sqrt(max(.0,1.-r*r)));
    vec3 hue=mix(aqua,violet,smoothstep(-.86,.8,uv.x+uv.y*.42));
    // Resolve the silhouette analytically, including pixels on both sides
    // of the sphere. Multisampling alone cannot smooth an edge inside a quad.
    float aa=max(px*1.35,.0024);
    vec3 glow=hue+vec3(.36,.44,.55)*rim;
    float halo=.65*rim+.18*exp(-abs(e)*8.);
    if(e < -aa){gl_FragColor=vec4(glow,halo);return;}
    float edge=smoothstep(-aa,aa,e);
    vec3 col=vec3(.016,.04,.16)+.11*blue*(1.-n.z);
    vec3 p;
    for(int k=0;k<8;k++){
      float z=1.-float(k)*.25;
      p=vec3(uv,z*n.z);
      p.xz*=rot(t*.18);
      p.xy*=rot(.61+t*.12+.5*p.z);
      p.yz*=rot(-.26+t*.13);
      float u=cloud(p*(2.45+.32*voice)+vec3(.22*t,-.13*t,.17*t));
      float a=p.y+.33*sin(3.2*p.x+t*.28+1.6*p.z)+.49*u;
      float v=.23/(1.+8.*abs(a))+.45*exp(-42.*abs(a))+.11*exp(-9.*abs(u));
      vec3 h=mix(aqua,violet,smoothstep(-.7,.75,p.z*.7+p.x-u*.2));
      h=mix(h,blue,.45+.25*sin(p.x*3.+t));
      col+=v*(.65+.35*z)*h*(1.12+voice*.45);
      col+=exp(-abs(a-.13)*95.)*vec3(.24,.43,.65);
    }
    float g=cloud(3.3*n+vec3(t*.23,.21*t,0.));
    col+=.28*hue*abs(g)+hue*(pow(1.-n.z,2.)*.9+rim*.93);
    col+=.24*exp(-abs(g-.17)*29.)*mix(hue,vec3(1.),.52);
    col+=vec3(.54,.87,1.)*pow(max(0.,dot(n,normalize(vec3(-.57,.79,.27)))),24.);
    col+=vec3(.47,.1,.77)*pow(max(0.,dot(n,normalize(vec3(.71,-.6,.24)))),14.);
    col+=vec3(.72,.92,1.)*exp(-abs(e-.017)*83.);
    vec3 body=1.-exp(-col*1.11);
    body=mix(min(glow,vec3(1.)),body,smoothstep(0.,.042,e));
    gl_FragColor=vec4(mix(glow,body,edge),mix(halo,1.,edge));
  }`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const p=gl.getAttribLocation(program,"p");
  gl.enableVertexAttribArray(p);gl.vertexAttribPointer(p,2,gl.FLOAT,false,0,0);
  const pixel=gl.getUniformLocation(program,"px");
  const time=gl.getUniformLocation(program,"t"),voice=gl.getUniformLocation(program,"voice");
  return ()=>{
    gl.viewport(0,0,c.width,c.height);gl.uniform1f(pixel,2.76/c.width);
    gl.uniform1f(time,theta);gl.uniform1f(voice,level);gl.drawArrays(gl.TRIANGLES,0,3);
  };
}
let render;
try{render=makeVolume();}catch{}
if(!render){
  c.style.cssText="width:100%;height:100%;border-radius:50%;background:radial-gradient(circle at 30% 18%,#abfffe,transparent 36%),radial-gradient(circle at 76% 75%,#c47eff,transparent 45%),conic-gradient(#2ae9fa,#2345a5,#9b56ff,#0b2754,#2ae9fa);box-shadow:inset 0 0 26px #aff,0 0 58px #6a7afa88";
}
const ctx=w.getContext("2d"),tau=Math.PI*2;
let W,H,g,prior=0;
function resize(){
  const ratio=Math.min(3,Math.max(1.5,devicePixelRatio||1));
  const size=Math.min(1320,Math.max(210,Math.ceil(c.clientWidth*ratio*1.16)));
  if(c.width!==size||c.height!==size)c.width=c.height=size;
  W=w.clientWidth;H=w.clientHeight;w.width=W*ratio;w.height=H*ratio;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  g=ctx.createLinearGradient(0,0,W,0);
  ["#378cec","#6df6ff","#8aaaff","#997cff","#5799ff"].forEach((v,i)=>g.addColorStop(i/4,v));
}
const observeSize=new ResizeObserver(resize);
observeSize.observe(w);observeSize.observe(c);
window.addEventListener("resize",resize);resize();
function wave(){
  ctx.clearRect(0,0,W,H);ctx.strokeStyle=g;
  const amp=H*(.118+.066*level),t=theta*.7;
  const scale=W<650?.82:1;
  for(let k=0;k<2;k++){
    const sign=k?-1:1;
    function y(u,s){
      const warp=u*(9.6*scale)+t*sign*.85+.58*sign;
      return H*.5+amp*sign*(Math.sin(warp+1.4*s)*(.56+.36*Math.cos(4*u-.5*t))+.37*Math.sin(1.63*warp+s*1.3)+s*.45);
    }
    for(let i=-16;i<=17;i++){
      const s=i/17;
      ctx.globalAlpha=i===0?.74:.016+.072*Math.pow(1-Math.abs(s),2);
      ctx.lineWidth=i===0?1.35:.75;
      ctx.beginPath();
      for(let x=0;x<=W+4;x+=4)ctx.lineTo(x,y(x/W,s));
      ctx.stroke();
    }
    ctx.fillStyle=g;
    for(let i=0;i<190;i++){
      const u=(i*.618034+theta*.012)%1;
      ctx.globalAlpha=.24+.36*Math.pow(Math.sin(i+t),2);
      ctx.beginPath();ctx.arc(W*u,y(u,Math.sin(i*31.94)*1.12)+7*Math.sin(i+theta),.44+(i%17===2?.95:0),0,tau);ctx.fill();
    }
  }
  // Two fine elliptical paths rendered in physical pixels instead of
  // rotating a rasterized dashed CSS border around the sphere.
  if(!document.body.classList.contains("reporting")){
    const r=c.clientWidth/2.76*(1+level*.084);
    ctx.save();ctx.translate(W/2,H/2);
    for(let j=0;j<2;j++){
      const radius=r*(1.115+j*.115),a=t*(j?-.38:.6)+j*2.7;
      ctx.globalAlpha=.16;ctx.lineWidth=.85;ctx.strokeStyle=j?"#82aaff":"#8aeaff";
      ctx.beginPath();ctx.arc(0,0,radius,0,tau);ctx.stroke();
      for(let i=0;i<32;i++){
        const angle=a-(j?-1:1)*i*.016;
        ctx.globalAlpha=.7*(1-i/32);ctx.lineWidth=1.3;
        ctx.beginPath();ctx.arc(0,0,radius,angle-.009,angle+.009);ctx.stroke();
      }
      ctx.fillStyle=j?"#bbaeff":"#85ffff";ctx.shadowColor=ctx.fillStyle;ctx.shadowBlur=10;
      ctx.globalAlpha=.94;ctx.beginPath();ctx.arc(radius*Math.cos(a),radius*Math.sin(a),j?2:2.7,0,tau);ctx.fill();
      ctx.shadowBlur=0;
    }
    ctx.restore();
  }
  ctx.globalAlpha=1;
}
function draw(ms){
  requestAnimationFrame(draw);
  if(document.hidden||ms-prior<(motion.matches?180:32))return;
  const delta=Math.min(.09,(ms-prior)*.001);prior=ms;
  level+=(target-level)*.24;
  if(!motion.matches)theta+=delta*((state==="think"?2.45:state==="listen"?1.3:.66)+level*1.6);
  c.style.transform="scale("+(1+(motion.matches?0:.016*Math.sin(theta*2)+level*.098))+")"+(render?"":" rotate("+theta*18+"deg)");
  wave();render?.();
}
requestAnimationFrame(draw);
})();
