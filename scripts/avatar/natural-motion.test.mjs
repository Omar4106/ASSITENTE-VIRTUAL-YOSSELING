import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blinkAt,speechMouth,armGesture,smoothAudioLevel} from './natural-motion.mjs';
import {model,pose} from './model.mjs';
test('blink timing is irregular and always bounded',()=>{
 const peaks=[];let previous=0;
 for(let i=0;i<3200;i++){const t=i/100,v=blinkAt(t);assert.ok(v>=0&&v<=1);if(v>.8&&previous<=.8)peaks.push(t);previous=v;}
 assert.ok(peaks.length>=6);assert.ok(new Set(peaks.slice(1).map((t,i)=>Math.round((t-peaks[i])*10))).size>3);assert.equal(blinkAt(2.6,true),0);
});
test('speech intensity follows signal and closes in silence',()=>{
 assert.equal(speechMouth(1,1,0),0);assert.equal(speechMouth(1,0,1),0);assert.ok(speechMouth(1,1,.8)>speechMouth(1,1,.2));
 assert.ok(smoothAudioLevel(0,1,.033)>0);assert.ok(smoothAudioLevel(.8,0,.033)<.8);
});
test('presentation pose uses one forearm and respects reduced motion',()=>{
 assert.equal(armGesture(1,1,0,0,1,true),0);assert.equal(armGesture(1,0,0,0,1),0);assert.ok(armGesture(1,1,0,0,1)>.7);
});
test('real model mouth morph and presentation rotation',()=>{
 const m=model();pose(m,1,{talk:1,level:.85});assert.ok(m.links.Sonrisa.children[0].morphTargetInfluences[0]>.4);
 pose(m,1,{talk:1,level:0});assert.equal(m.links.Sonrisa.children[0].morphTargetInfluences[0],0);
 const before=m.arms[1].fore.rotation.x;pose(m,1,{present:1});assert.ok(Math.abs(before-m.arms[1].fore.rotation.x)>.8);
});
