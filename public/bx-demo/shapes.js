// Rotating parametric wire sculptures for the workspaces.
const T=2*Math.PI,{sin,cos,pow,abs}=Math
function turn(x,y,z,a,b,c) {
 let u=y*cos(a)-z*sin(a), v=y*sin(a)+z*cos(a), p=x*cos(b)-v*sin(b)
 return [p*cos(c)-u*sin(c),p*sin(c)+u*cos(c),x*sin(b)+v*cos(b)]
}
const hues=[['#7841ff','#bb84ff','#efdfff'],['#226fff','#53b0ff','#c6edff'],['#079e7c','#2ceac0','#c4ffee'],['#ff5124','#ff9049','#ffe0c0']]
hues.push(...[['#2056ed','#57ddfe','#c5fcff'],['#e32c73','#ff77ac','#ffe6f4'],['#e37312','#ffc05c','#fff0bc'],['#5553fe','#9184ff','#f2dfff'],['#b33ccd','#ed8cff','#ffebfd'],['#33935e','#8bf5a5','#dbffb9'],['#2264ea','#74a9ff','#e1e9ff']])
export function draw(canvas,id,time=0) {
 const ctx=canvas.getContext('2d'),colors=hues[id],t=time*.28
 ctx.setTransform(canvas.width/236,0,0,canvas.height/140,canvas.width/2,canvas.height/2)
 ctx.clearRect(-120,-72,240,144)
 let haze=ctx.createRadialGradient(0,0,8,0,0,88)
 haze.addColorStop(0,colors[0]+'34')
 haze.addColorStop(1,colors[0]+'00')
 ctx.fillStyle=haze
 ctx.fillRect(-120,-72,240,144)
 const grad=ctx.createLinearGradient(-53,42,41,-52)
 grad.addColorStop(0,colors[0]);grad.addColorStop(.52,colors[1]);grad.addColorStop(1,colors[2])
 ctx.lineCap='round'
 ctx.lineJoin='round'
 ctx.globalCompositeOperation='lighter'
 function path(fn,count,alpha,width,col=grad,fill=null) {
   ctx.beginPath()
   ctx.strokeStyle=col
   ctx.globalAlpha=alpha
   ctx.lineWidth=width
   for(let j=0;j<=count;j++) {
     const [x,y]=fn(T*j/count)
     ctx.lineTo(x,y)
   }
   if(fill){ctx.fillStyle=fill;ctx.fill()}
   ctx.stroke()
 }
 if(id===0){
   // Folded, twisted elliptical tube.
   const knot=(u,v)=>{
     const q=2*u+.6+t
     const r=39+(25*cos(v)*cos(q)-10*sin(v)*sin(q))
     const z=25*cos(v)*sin(q)+10*sin(v)*cos(q)+8*sin(2*u)
     return turn(r*cos(u),r*sin(u),z,.75,-.24,-.58+t*.35)
   }
   for(let i=0;i<136;i++){let u=T*i/136;path(v=>knot(u,v),64,.39+.22*sin(u*3+.4),.77)}
   for(let i=0;i<44;i++)path(u=>knot(u,T*i/44),160,.12,.43)
 }
 if(id===1){
   const f=x=>Math.sign(x)*pow(abs(x),.22)
   const sheet=(u,i)=>turn(44*f(cos(u)),44*f(sin(u)),i*1.08,-1.03,0,0)
   for(let i=-30;i<=30;i++) {
     let angle=.69+i*.004+t*.9
     let s=u=>{let [x,y,z]=turn(44*f(cos(u)),44*f(sin(u)),i*1.09,0,0,angle);return turn(x,y,z,-1.04,-.03,-.05)}
     const rim=(i+30)%15===0
     path(s,128,rim?.94:.28,rim?1.06:.68,grad,rim?colors[0]+'13':null)
   }
 }
 if(id===2) {
   const orb=(u,v)=>{
     let r=54+3*cos(3*u+4*v+t)*cos(v)
     return turn(r*cos(v)*cos(u),r*cos(v)*sin(u),r*sin(v)+4*cos(3*u+6*v+t)*cos(v),1.25,0,-.55+t*.45)
   }
   for(let i=0;i<=55;i++){
     let v=T*(i/55-.5)/2
     path(u=>orb(u,v),140,.34,.55)
     for(let j=0;j<115;j++){
       let u=T*j/115
       const [x,y,z]=orb(u,v)
       ctx.globalAlpha=.43+.36*cos(3*u+5*v)
       ctx.fillStyle=grad
       ctx.beginPath();ctx.arc(x,y,.38+.39*(z+58)/116,0,T);ctx.fill()
     }
   }
   for(let i=0;i<38;i++)path(v=>orb(T*i/38,v),90,.165,.42)
 }
 if(id===3){
   for(let i=0;i<110;i++){
     let k=i/109
     path(u=>{
       let r=44+12*sin(5*u+.1+t)+3.5*sin(2*u+1.4)
       let a=u+k*1.05
       return turn(r*cos(a),r*sin(a),(k-.5)*49+6*cos(5*u),.88,.15,-.4+t*.6)
     },210,.23+.24*Math.cos(k*T),.72)
   }
 }
 if(id===4){
   function ribbon(u,v){
     let a=2*u+.68+t*.55,q=3*u+.4
     let r=39+(12+9*cos(v))*cos(q)-4*sin(v)*sin(q)
     return turn(r*cos(a),r*sin(a),(17+10*cos(v))*sin(q)+6*sin(v)*cos(q),.58,.26,-.33+t*.22)
   }
   for(let j=0;j<68;j++)path(u=>ribbon(u,T*j/68),248,.26,.56)
   for(let j=0;j<164;j++)path(v=>ribbon(T*j/164,v),48,.25,.58)
 }
 if(id===5){
   for(let j=0;j<103;j++){
     let h=j/102,v=.92*h+.1+t*.3, r=38+13*sin(3.14*h)
     path(u=>turn(r*cos(u),r*sin(u),26*(h-.5)+13*cos(u*3+v*5),.66+v*.31,.31,-.8+t*.6),163,.23+.24*cos(T*h),j%17===0?1.54:.64)
   }
 }
 if(id===6){
   for(let j=0;j<=96;j++){
     let k=j/96,a=1.35*k+t*.4,r=34+10*cos(T*k)
     const f=x=>Math.sign(x)*pow(abs(x),.41)
     path(u=>{
       let [x,y,z]=turn(r*f(cos(u)),r*f(sin(u)),(k-.5)*68,0,0,a)
       return turn(x,y,z,-.92,.1,-.38)
     },128,.245+.22*cos(T*k),j%24===0?1.52:.68)
   }
 }
 if(id===7){
   for(let j=0;j<5;j++)for(let i=0;i<24;i++){
     let r=19+j*9+i*.192
     path(u=>turn(r*cos(u),r*sin(u),.28*i-3.1,.5+j*.48+t*.67,.21+j*.2,.2+j*.45),144,.38,i===23?.83:.44)
   }
 }
 if(id===8){
   for(let j=0;j<108;j++){
     let k=j/107, a=k*1.35+.32+t*.23
     path(u=>{
       let r=43+5*cos(6*u)+10*cos(k*T+.3)
       return turn(r*cos(u+a),r*sin(u+a),(k-.5)*52+10*cos(3*u+t),.91,.2,.05+t*.3)
     },204,.27+.19*cos(k*T),j%21===0?.97:.66)
   }
 }
 if(id===9){
   for(let j=0;j<68;j++){
     let k=j/67,r=4+55*k
     path(u=>turn(r*cos(u),r*sin(u),8*sin(10*k+t*1.3)+2*cos(u*3)*k,-.65,.18,-.34),144,j%16===3?.94:.33,j%16===3?1.13:.61)
   }
   for(let j=0;j<56;j++){
     const a=t*3.1-1.6-j*.021
     path(u=>{let k=u/T;return turn(59*k*cos(a),59*k*sin(a),8*sin(10*k+t*1.3)+2*cos(a*3)*k,-.65,.18,-.34)},70,.88*(1-j/56),.8)
   }
   for(let j=0;j<4;j++){
     let a=j*1.87+kPi(j),r=25+j*9
     function kPi(k){return k*.08+.34}
     path(u=>turn(r*cos(a)+2.6*cos(u),r*sin(a)+2.6*sin(u),8*sin(10*r/59+t*1.3),-.65,.18,-.34),36,.96,1.3,colors[2],colors[1])
   }
 }
 if(id===10){
   for(let j=0;j<3;j++)for(let i=0;i<45;i++){
     let v=i*T/45,a=T*j/3+t*.52
     path(u=>{
       let x=20+(33+7*cos(v))*cos(u),y=(24+8*cos(v))*sin(u)
       return turn(x*cos(a)-y*sin(a),x*sin(a)+y*cos(a),12*sin(v)+11*sin(u*2),.52,-.22,.28)
     },140,.33,.62)
   }
 }
 ctx.globalAlpha=1
 ctx.globalCompositeOperation='source-over'
}
export function paint(){
 document.querySelectorAll('canvas[data-shape]').forEach(cv=>{
   const id=+cv.dataset.shape
   draw(cv,id)
   if(matchMedia('(prefers-reduced-motion: reduce)').matches)return
   let request
   cv.parentElement.addEventListener('pointerenter',()=>{
     const start=performance.now()
     function frame(now){
       const d=(now-start)/820
       draw(cv,id,Math.sin(d*Math.PI)*.74)
       if(d<1&&cv.isConnected)request=requestAnimationFrame(frame)
       else draw(cv,id)
     }
     cancelAnimationFrame(request)
     request=requestAnimationFrame(frame)
   })
 })
}
