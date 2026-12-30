const test=require('node:test'),assert=require('node:assert/strict'),load=require('./load-fixture.cjs');
const {canvasPhotoIntent}=load('lib/canvas-intent.ts',{'./visual-project':{originals:new WeakMap()}});
const {mask}=load('components/canvas-advanced/engine/pixels.ts');
test('detecta modelado con foto y no intercepta preguntas',()=>{
 assert.equal(canvasPhotoIntent('de esta imagen generame un modelo 3d',true),2);
 assert.equal(canvasPhotoIntent('Transforma esta foto en ilustración 2D',true),1);
 assert.equal(canvasPhotoIntent('haz un modelo 3D',false),null);
 assert.equal(canvasPhotoIntent('qué es un modelo 3D',true),null);
 assert.equal(canvasPhotoIntent('no quiero crear un modelo 3D',true),null);
});
test('elimina fondo con gradiente sin borrar sujeto ni detalle blanco interior',()=>{
 const w=160,h=160,data=new Uint8ClampedArray(w*h*4);
 let bg=0,subject=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const inside=((x-80)/49)**2+((y-75)/59)**2<1, light=inside&&x>65&&x<95&&y>60&&y<78;
  const i=4*(y*w+x),v=140+Math.round(x*.35+y*.18);
  data.set(inside?(light?[235,235,235,255]:[50,20,90,255]):[v,v,v,255],i);
  if(inside)subject++;else bg++;
 }
 mask({width:w,height:h,data},{cut:true,tolerance:26,strokes:[]});
 let removed=0,kept=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const inside=((x-80)/49)**2+((y-75)/59)**2<1;
  if(inside && data[4*(y*w+x)+3]>=128)kept++;
  if(!inside && data[4*(y*w+x)+3]===0)removed++;
 }
 assert(removed/bg>.99);assert(kept/subject>.99);
});

test('la sensibilidad neuronal modifica el borde y permite restaurar con el pincel',()=>{
 const ref={cut:true,tolerance:26,strokes:[]},alpha=new Uint8ClampedArray([0,128,255]);
 const a={width:3,height:1,data:new Uint8ClampedArray([100,100,100,255,100,100,100,255,100,100,100,255])};
 const b={...a,data:a.data.slice()};
 mask(a,ref,alpha);mask(b,{...ref,tolerance:80},alpha);
 assert.equal(a.data[3],0);assert.equal(a.data[11],255);assert(b.data[7]<a.data[7]);
});

test('el retocador valida y limita parámetros de visión, sin ejecutar texto',()=>{
 const {parseRetouch}=load('components/canvas-advanced/engine/retouch.ts')
 const val=parseRetouch('{"brightness":500,"contrast":108,"saturation":97,"detail":500,"depth":1,"colors":9,"sharpen":10,"explanation":"Prueba"}')
 assert.equal(val.brightness,125);assert.equal(val.detail,96);assert.equal(val.depth,30);assert.equal(val.sharpen,.35);
 assert.throws(()=>parseRetouch('no hay JSON'));assert.throws(()=>parseRetouch('{"brightness":100}'));
});
test('una sola vista no proyecta la cara frontal a zonas ocultas',()=>{
 const {hull}=load('components/canvas-advanced/engine/hull.ts')
 const w=90,h=120,data=new Uint8ClampedArray(w*h*4)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(((x-45)/35)**2+((y-60)/50)**2<1)data[4*(y*w+x)+3]=255}
 const mesh=hull([{width:w,height:h,data}],{detail:40,depth:74,colors:12,resolution:384})
 let known=0,unknown=0,rear=0
 for(let i=0;i<mesh.positions.length/3;i++){const nz=mesh.normals[3*i+2],u=mesh.uv[2*i];if(u<.5)known++;else unknown++; if(nz<-.9){rear++;assert(u>=.5,'back samples the neutral tile')}}
 assert(known>0&&unknown>0&&rear>0)
});


test('distingue descripcion de modelo y preguntas o documentos',()=>{
 const {canvasTextIntent}=load('lib/canvas-intent.ts',{'./visual-project':{originals:new WeakMap()}});
 const history=[{role:'user',content:'Me ayudas a crear mi avatar o modelo 3D'},{role:'assistant',content:'Para crear tu modelo 3D, describe el sujeto y sus rasgos'}];
 assert.equal(canvasTextIntent(history[0].content).description,null);
 assert.equal(canvasTextIntent('Soy alta, cabello rizado y ropa azul',history).view,2);
 assert.equal(canvasTextIntent('3D soy alta con cabello rizado').view,2);
 assert.equal(canvasTextIntent('Crea un modelo 3D de un robot').view,2);
 assert.equal(canvasTextIntent('Crea un modelo 2D de un gato').view,1);
 for(const prompt of ['Como funciona un modelo 3D','No quiero crear un modelo 3D','Crea un documento PDF sobre modelos 3D','Cambia de tema','Que es 3D','Crea una imagen de una flor'])assert.equal(canvasTextIntent(prompt,history),null,prompt);
});
