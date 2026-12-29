const test=require('node:test'),assert=require('node:assert/strict');
const {currentContextTurn,contextualTheme,extractConcepts,createSourceQuiz,extractPlanTasks,mergePlanTasks,contextProject,reviewProject,normalizeToolbarPreferences,toolbarActions,safeProjectPath}=require('./load-fixture.cjs')('lib/context-actions.ts');
test('context changes with each request, never borrows earlier answers while waiting',()=>{
 for (const [question,expected] of [['Explícame el sistema solar','learning'],['Crea una página web','project'],['Organiza mi semana de trabajo','organization']]) {
  assert.equal(contextualTheme({question,answer:'',key:'x'},false),expected);
 }
 const turn=currentContextTurn({id:'a',messages:[{role:'user',id:'1',content:'Explica fotosíntesis'},{role:'assistant',id:'2',content:'La luz permite fotosintetizar.'},{role:'user',id:'3',content:'Crea una web'},{role:'assistant',id:'4',content:'Respuesta incompleta',isStreaming:true}]});
 assert.equal(turn.answer,'');assert.equal(turn.key,'a:3');assert.equal(contextualTheme(turn,false),'project');
});
test('quiz uses correct words from real source text, map extracts actual concepts',()=>{
 const answer='## Fotosíntesis\nLa clorofila absorbe energía luminosa.\n## Respiración\nLas mitocondrias producen energía química.\n## Transporte\nEl xilema distribuye minerales y nutrientes.';
 const concepts=extractConcepts(answer);assert.equal(concepts[0].label,'Fotosíntesis');assert.match(concepts[0].detail,/clorofila/);
 const questions=createSourceQuiz(answer);assert(questions.length>0&&questions.length<=3);
 for(const q of questions){assert(q.source.includes(q.answer));assert(q.prompt.includes('________'));assert.equal(new Set(q.choices).size,4);assert(q.choices.includes(q.answer));}
});
test('organization task creation preserves prior items and timer, deduplicates on repeat',()=>{
 const labels=extractPlanTasks('- Revisar pendientes\n- Preparar entrega\n- Enviar informe','Organiza mi semana');
 assert.deepEqual(labels,['Revisar pendientes','Preparar entrega','Enviar informe']);
 const old={tasks:[{id:'a',label:'Revisar pendientes',done:true}],end:99,left:20};let i=0;
 const next=mergePlanTasks(old,labels,()=>String(++i));assert.equal(next.tasks.length,3);assert.equal(next.tasks[0].done,true);assert.equal(next.end,99);
 assert.equal(mergePlanTasks(next,labels,()=>String(++i)).tasks.length,3);
});
test('project stays linked to current chat, checks files without execution',()=>{
 const files=[{id:'a',projectKey:'web/a',path:'web/a/index.html',content:'<!doctype html><html><script>const x=1;'},{id:'b',projectKey:'web/a',path:'web/a/config.json',content:'{'},{id:'c',projectKey:'web/b',path:'web/b/index.html',content:'other'},{id:'d',projectKey:'web/a',path:'web/a/.env',content:'secret'}];
 const project=contextProject({id:'only',workspaceFileId:'a'},files);assert.deepEqual(project.map(f=>f.id),['a','b']);
 assert.equal(contextProject({id:'other'},files).length,0);assert.equal(safeProjectPath('../file'),undefined);
 const issues=reviewProject(project);assert(issues.some(x=>x.includes('JSON inválido')));assert(issues.some(x=>x.includes('script sin cerrar')));
});
test('preferences select four actions, reorder, mix, sanitize malformed storage, and auto restores context',()=>{
 assert.deepEqual(toolbarActions('learning',{mode:'auto',ids:[]}),['map','quiz','sources','speak']);
 assert.deepEqual(toolbarActions('project',{mode:'auto',ids:[]}),['preview','review','download','copy']);
 assert.deepEqual(toolbarActions('organization',{mode:'auto',ids:[]}),['tasks','calendar','export','speak']);
 const mixed=normalizeToolbarPreferences({mode:'manual',ids:['speak','map','calendar','download','junk','copy','map']});
 assert.deepEqual(mixed,{mode:'manual',ids:['speak','map','calendar','download']});
 assert.deepEqual(toolbarActions('project',mixed),mixed.ids);
 assert.deepEqual(normalizeToolbarPreferences({mode:'bad'}),{mode:'auto',ids:[]});
});
