const {test}=require('node:test');
const assert=require('node:assert/strict');
const load=require('./load-fixture.cjs');
const {contextWindow}=load('lib/chat-session.ts');
const {buildSystemPrompt}=load('lib/personality.ts');
const {modelOrder,isSimpleConversation}=load('lib/model-routing.ts');
const u=content=>({role:'user',content}); const a=content=>({role:'assistant',content});
test('a topic switch does not transfer old tasks or introduce unrelated turns',()=>{
 const history=[u('Prepara un plan para aprender japonés'),a('Hiragana y katakana'),u('¿Cuánto espacio tiene el disco duro?'),a('Disco de 1 TB'),u('Otra cosa: explica cómo funciona la fotosíntesis')];
 const context=contextWindow(history);
 assert.equal(context.at(-1),history.at(-1));
 assert.equal(context.length,1);
});
test('returning to a previous topic retrieves the paired question and answer, not an isolated answer',()=>{
 const history=[u('Proyecto Acuario: el presupuesto es 90 dólares'),a('Acuario costará 90 dólares'),...Array.from({length:12},(_,i)=>[u('Tema independiente '+i),a('Respuesta sobre historia '+i)]).flat(),u('Vuelve al proyecto Acuario y dime el presupuesto')];
 const context=contextWindow(history);
 assert(context.some(m=>m.content==='Proyecto Acuario: el presupuesto es 90 dólares'));
 assert(context.some(m=>m.content==='Acuario costará 90 dólares'));
 assert(context.length<10);
 assert.equal(context.at(-1),history.at(-1));
});
test('follow-up and corrections retain the preceding exchange and chronological order',()=>{
 const history=[u('Describe los océanos'),a('Pacífico, Atlántico'),u('¿Cuánto cuesta el boleto al museo?'),a('Doce dólares'),u('¿Y eso incluye el acceso a las exposiciones?')];
 const context=contextWindow(history);
 assert(context.some(m=>m.content==='Doce dólares'));
 assert.equal(context.at(-1),history.at(-1));
 assert(context.indexOf(context.find(m=>m.content==='¿Cuánto cuesta el boleto al museo?'))<context.indexOf(context.find(m=>m.content==='Doce dólares')));
});
test('several requested items survive as a complete current message within the budget',()=>{
 const current=u('1. Calcula 4+4*5.\n2. Resume la fotosíntesis.\n3. Traduce buenos días a coreano.');
 const history=Array.from({length:25},(_,i)=>[u('Consulta ajena '+i),a('Detalle irrelevante '.repeat(1000))]).flat().concat(current);
 const context=contextWindow(history);
 assert.equal(context.at(-1),current);
 assert(context.reduce((n,m)=>n+m.content.length,0)<=10000);
 assert(context.length<12);
});
test('multipart and complex requests do not default to instant mode; simple messages remain fast',()=>{
 assert.equal(modelOrder('Hola',4,'auto:fast',true,{})[0],'auto:fast');
 assert.equal(modelOrder('Calcula 4+4*5 y explica la fotosíntesis',42,'auto:fast',true,{})[0],'auto');
 assert.equal(modelOrder('Dime el precio y además compara las opciones',43,'auto:fast',false,{})[0],'auto');
 assert.equal(modelOrder('Hazlo',35,'quality-model',false,{FREELLMAPI_FAST_MODEL:'fast'})[0],'quality-model');
 assert(isSimpleConversation('¡Hola Yosseling!'));
 assert(!isSimpleConversation('Hola, ¿cómo funciona React?'));
});
test('quality rules apply to full, concise and custom prompts without requesting private thinking',()=>{
 for(const prompt of [buildSystemPrompt('amigable'),buildSystemPrompt('profesional',undefined,undefined,undefined,true),buildSystemPrompt('amigable',undefined,undefined,'Responde como tutor con ejemplos')]){
  assert.match(prompt,/último mensaje/);
  assert.match(prompt,/resuélvelas en el orden solicitado/);
  assert.match(prompt,/No omitas la última petición/);
  assert.doesNotMatch(prompt,/incluye tu proceso de razonamiento paso a paso dentro de etiquetas/);
 }
 assert(buildSystemPrompt('amigable',undefined,undefined,undefined,true).length<buildSystemPrompt('amigable').length/2);
});
