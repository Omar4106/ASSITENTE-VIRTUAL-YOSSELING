const test=require('node:test'),assert=require('node:assert/strict');
const {localCalendarDay,normalizeProjectShortcuts,updateProjectShortcut,visibleProjectShortcuts}=require('./load-fixture.cjs')('lib/project-shortcuts.ts');
const created=(id,day,updatedDay=day)=>({id,createdAt:new Date(2026,11,day,12).getTime(),updatedAt:new Date(2026,11,updatedDay,13).getTime()});
const day28=localCalendarDay(new Date(2026,11,28,23,59).getTime()),day29=localCalendarDay(new Date(2026,11,29,0,1).getTime());
const projects=[created('old-edited-today',27,28),created('today-a',28),created('today-b',28),created('pinned-old',1)];
test('only local creation day, not recent updates, and persistent pins; no mutation and no truncation',()=>{
 const prefs={pinned:['pinned-old'],hidden:[]};
 assert.deepEqual(visibleProjectShortcuts(projects,prefs,day28).map(p=>p.id),['pinned-old','today-a','today-b']);
 assert.deepEqual(visibleProjectShortcuts(projects,prefs,day29).map(p=>p.id),['pinned-old']);
 const all=Array.from({length:20},(_,i)=>created('date-'+i,28));assert.equal(visibleProjectShortcuts(all,prefs,day28).length,20);
 assert.equal(projects.length,4);
});
test('hide removes pin but not underlying project; show or pin restores without deletion',()=>{
 let prefs=normalizeProjectShortcuts({pinned:['today-a','today-a',null],hidden:['today-a','today-b']});
 assert.deepEqual(prefs,{pinned:['today-a'],hidden:['today-b']});
 prefs=updateProjectShortcut(prefs,'today-a','hide');assert.deepEqual(prefs,{pinned:[],hidden:['today-b','today-a']});
 assert.equal(visibleProjectShortcuts(projects,prefs,day28).length,0);assert.equal(projects.length,4);
 prefs=updateProjectShortcut(prefs,'today-b','show');assert.deepEqual(visibleProjectShortcuts(projects,prefs,day28).map(p=>p.id),['today-b']);
 prefs=updateProjectShortcut(prefs,'today-a','pin');assert.deepEqual(visibleProjectShortcuts(projects,prefs,day29).map(p=>p.id),['today-a']);
 prefs=updateProjectShortcut(prefs,'today-a','unpin');assert.deepEqual(visibleProjectShortcuts(projects,prefs,day29),[]);
});
