import test from 'node:test';
import assert from 'node:assert/strict';
import {plan} from './src/revision.js';
import {outlines} from './src/notes.js';

const sections=[{id:'a'},{id:'b'}];
const attempt=(day,score,id='a')=>({course_id:'c',created_at:'2026-01-0'+day+' 00:00:00',results:[{section_id:id,score}]});
const now=Date.UTC(2026,0,3);
test('revision respects current topic, course and pending grades',()=>{
  assert.deepEqual(plan([attempt(1,null),attempt(2,1,'old'),{...attempt(1,0),course_id:'other'}],'c',sections,now),[]);
});
test('strong results increase spacing and misses reset it',()=>{
  const good=[attempt(1,1),attempt(3,1)];
  assert.equal(plan(good,'c',sections,now)[0].days,3);
  const [first,second]=plan([...good,attempt(3,0,'b')],'c',sections,now);
  assert.equal(first.section.id,'b');
  assert.equal(first.difficulty,'foundational recall');
  assert.equal(second.difficulty,'application and reasoning');
  assert.equal(plan([...good,attempt(4,0)],'c',sections,now+86400000)[0].days,0);
});
test('one set counts once and weakest recall card comes first',()=>{
  const a=attempt(3,1);
  a.results.push({score:0.4,section_id:'a'});
  const [r]=plan([a],'c',sections,now);
  assert.equal(r.score,0.7);
  assert.equal(r.cards[0].score,0.4);
  assert.equal(r.difficulty,'understanding');
});
test('stage labels survive broken PDF lines and slide banners are removed',()=>{
  const [s]=outlines([{id:'1',page:2,text:'L9 · EXAMPLE 02 / 20\nExecution trace\nC4\nEX\nCompute the sum\n12 + 3 = 15\nC5\nMEM\nPass the result through'}]);
  assert.equal(s.title,'Execution trace');
  assert.match(s.body,/C4 · EX.*Compute the sum 12 \+ 3 = 15/);
  assert.match(s.body,/C5 · MEM.*Pass the result through/);
  assert.doesNotMatch(s.body,/EXAMPLE/);
});
test('page grouping preserves every citation and respects document boundaries',()=>{
  const pages=Array.from({length:14},(_,i)=>({id:String(i),material_id:i<4?'a':'b',page:i+1,text:'Signal paths\nThe output depends on the control signal.'}));
  const topics=outlines(pages);
  assert.deepEqual(topics.flatMap(t=>t.source_ids),pages.map(p=>p.id));
  assert.deepEqual(topics.map(t=>t.source_ids.length),[4,6,4]);
});
