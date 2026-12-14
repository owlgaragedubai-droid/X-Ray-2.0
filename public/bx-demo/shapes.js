// Rotating parametric wire sculptures for the four workspaces.
const T=2*Math.PI,{sin,cos,pow,abs}=Math
function turn(x,y,z,a,b,c) {
 let u=y*cos(a)-z*sin(a), v=y*sin(a)+z*cos(a), p=x*cos(b)-v*sin(b)
 return [p*cos(c)-u*sin(c),p*sin(c)+u*cos(c),x*sin(b)+v*cos(b)]
}
const hues=[['#7841ff','#bb84ff','#efdfff'],['#226fff','#53b0ff','#c6edff'],['#079e7c','#2ceac0','#c4ffee'],['#ff5124','#ff9049','#ffe0c0']]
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
