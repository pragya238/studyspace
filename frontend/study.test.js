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

import {verifiedQuestion} from './src/quiz.js';
const written={
  question:'Explain why a load needs a memory read after address calculation.',
  model_answer:'The ALU computes an address. Memory supplies the value at that address.',
  explanation:'An address identifies a location. The destination register needs the contents of that location.',
  rubric:['Distinguish an address from its contents.']
};
const config={section:{title:'MIPS',body:'The ALU computes the effective address.',id:'s',source_ids:['1']},
  source:'Memory supplies the value at the effective address.',kind:'subjective',avoid:[],difficulty:'understanding',progress:()=>{},cancelled:()=>false};
test('mixed practice retries rejected written drafts and invalid citations',async()=>{
  const replies=[written,{valid:false,evidence:0},written,{valid:true,evidence:88},written,{valid:true,evidence:0}];
  const question=await verifiedQuestion({...config,ask:async()=>replies.shift()});
  assert.equal(replies.length,0);
  assert.equal(question.supporting_quote,config.section.body);
  assert.equal(question.kind,'subjective');
});
test('never accepts an unsupported answer even after repeated rejection',async()=>{
  let calls=0;
  await assert.rejects(verifiedQuestion({...config,ask:async()=>++calls%2?written:{valid:false,evidence:0}}),/three tries/);
  assert.equal(calls,6);
});
test('MCQ retries duplicate options and keeps a zero-based answer key',async()=>{
  const q={...written,question:'Which unit computes the effective address for a load?',correct_index:0,options:['ALU','PC','Memory','Register file']};
  const replies=[{...q,options:['ALU','alu','PC','Memory']},q,{valid:true,evidence:1}];
  const result=await verifiedQuestion({...config,kind:'mcq',ask:async()=>replies.shift()});
  assert.equal(result.correct_index,0);
  assert.equal(result.supporting_quote,config.section.body);
});

import {parseReply} from './src/quiz.js';
const limited=content=>parseReply({finish_reason:'length',message:{content}});
test('accepts complete JSON at the token boundary but never partial JSON',()=>{
  assert.deepEqual(limited('{"valid":true}'),{valid:true});
  assert.throws(()=>limited('{"valid":tru'),/cut off/);
});
test('one topic recovers from truncated draft and checker without losing the draft',async()=>{
  const calls=[];
  const result=await verifiedQuestion({...config,source:config.source+'\n'+Array.from({length:100},(_,i)=>'Example '+i+' demonstrates a memory operation.').join('\n'),
    ask:async(prompt,tokens,schema)=>{
      calls.push({prompt,tokens,schema});
      if(calls.length===1||calls.length===3) return limited('{"question":"');
      return calls.length===2?written:{valid:true,evidence:0};
    }});
  assert.equal(result.question,written.question);
  assert.ok(calls[1].prompt.length<calls[0].prompt.length);
  assert.ok(calls[1].tokens>calls[0].tokens);
  assert.equal(calls[2].prompt,calls[3].prompt);
  assert.ok(calls[3].tokens>calls[2].tokens);
  assert.ok(calls[0].schema.required.includes('rubric'));
});
test('runtime failures do not trigger generation loops',async()=>{
  let calls=0;
  await assert.rejects(verifiedQuestion({...config,ask:async()=>{calls++;throw Error('GPU unavailable')}}),/GPU unavailable/);
  assert.equal(calls,1);
});
