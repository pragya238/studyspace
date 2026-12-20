export class IncompleteReply extends Error {}

export function parseReply(choice) {
  const text=(choice.message.content||'').replace(/<think>[\s\S]*?<\/think>/gi,'').replace(/^\s*<\/think>\s*/i,'').trim();
  const start=text.indexOf('{'),end=text.lastIndexOf('}');
  // A complete object can hit the output limit before the stop token.
  try {
    return JSON.parse(choice.finish_reason==='length'?text:text.slice(start,end+1));
  } catch {
    throw new IncompleteReply('The browser AI cut off its reply. Please retry.');
  }
}

function draftSchema(mcq) {
  const string={type:'string'};
  const fields=mcq?{
    options:{type:'array',items:string,minItems:4,maxItems:4},
    correct_index:{type:'integer',enum:[0,1,2,3]}
  }:{rubric:{type:'array',items:string,minItems:1,maxItems:3}};
  const properties={question:string,...fields,model_answer:string,explanation:string};
  return {type:'object',properties,required:Object.keys(properties),additionalProperties:false};
}

const normalize=s=>s.trim().toLowerCase().replace(/\s+/g,' ');
const fits=(s,min,max)=>typeof s==='string'&&s.trim().length>=min&&s.length<=max;

export function evidenceFor(source,notes) {
  const split=text=>text.split(/(?<=[.!?])\s+|\n+/)
    .map(s=>s.replace(/^[-#> ]+/,'').trim())
    .filter(s=>fits(s,20,700)&&!s.startsWith('Quick notes ·'));
  const facts=split(source),extra=split(notes);
  const seen=new Set(),lines=[];
  let size=0;
  for(let i=0;i<Math.max(facts.length,extra.length);i++){
    for(const s of [facts[i],extra[i]]){
      if(!s||seen.has(normalize(s))||size+s.length>4700) continue;
      seen.add(normalize(s)); lines.push(s); size+=s.length;
    }
  }
  return lines;
}

function usable(q,kind,avoid){
  if(!fits(q?.question,20,2000)||!fits(q.model_answer,15,5000)||!fits(q.explanation,20,5000)) return false;
  if(avoid.some(s=>normalize(s)===normalize(q.question))) return false;
  if(kind==='subjective') return Array.isArray(q.rubric)&&q.rubric.some(x=>fits(x,1,1000));
  return Array.isArray(q.options)&&q.options.length===4&&q.options.every(x=>fits(x,1,2000))
    &&new Set(q.options.map(normalize)).size===4&&Number.isInteger(q.correct_index)&&q.correct_index>=0&&q.correct_index<4;
}

const schema={type:'object',properties:{evidence:{type:'integer'},valid:{type:'boolean'}},required:['evidence','valid'],additionalProperties:false};

export async function verifiedQuestion({section,source,kind,difficulty,avoid,progress,cancelled,ask}) {
  const lines=evidenceFor(source,section.body);
  if(!lines.length) throw Error('No explanatory passages found for '+section.title+'. Add a definition or example to your notes.');
  const mcq=kind==='mcq';
  const format=mcq?'{"question":"...","options":["...","...","...","..."],"correct_index":0,"model_answer":"...","explanation":"..."}':'{"question":"...","model_answer":"...","rubric":["...","..."],"explanation":"..."}';
  const task=mcq?'Write a precise multiple-choice problem with four distinct plausible options. Exactly one must be defensible. Use a zero-based correct_index. Explain why each distractor fails.':'Write a short written reasoning problem beginning with Explain, Predict, Calculate or Compare. Give a worked solution and specific marking points. Do not offer choices.';
  const rejected=[];
  function checkStop(){if(cancelled()) throw Error('Practice paused. Keep this dialog open to resume.');}
  let truncated=false;
  for(let round=0;round<3;round++){
    checkStop();
    const offset=Math.floor(lines.length*round/3);
    const evidence=[];
    let remaining=[3200,1900,1000][round];
    for(const line of [...lines.slice(offset),...lines.slice(0,offset)]){
      if(line.length+8>remaining) continue;
      evidence.push(line);
      remaining-=line.length+8;
    }
    const context=evidence.map((s,i)=>'['+i+'] '+s).join('\n');
    progress(round?'Trying a different question ('+(round+1)+'/3)…':'Writing question…');
    let draft;
    try {
      draft=await ask(`Topic: ${section.title}. Level: ${difficulty}. ${task}
Choose a concrete fact from the numbered passages first. Use only those passages. Never quiz slide labels or filenames. Provide a complete answer and explain the reasoning in full sentences. Do not repeat these questions: ${JSON.stringify([...avoid.slice(-3),...rejected].map(x=>x.slice(0,130)))}.
${round?'The previous draft failed validation. Choose a simpler, directly supported relationship or calculation.':''}
Keep the entire response under ${[180,130,100][round]} words. Use short sentences. Return one JSON object shaped like ${format}.
Passages:
${context}`,[950,1200,1500][round],draftSchema(mcq));
    } catch(error) {
      checkStop();
      if(!(error instanceof IncompleteReply)) throw error;
      truncated=true;
      progress('Reply cut short. Reducing the passage size…');
      continue;
    }
    checkStop();
    const q=draft?.questions?.[0]??draft;
    if(fits(q?.question,1,2000)) rejected.push(q.question);
    if(!usable(q,kind,avoid)) continue;

    const candidate={question:q.question,model_answer:q.model_answer,explanation:q.explanation,
      options:mcq?q.options:[],correct_index:mcq?q.correct_index:null,rubric:mcq?[]:q.rubric.filter(x=>fits(x,1,1000)).slice(0,8)};
    if(JSON.stringify(candidate).length>2400) continue;
    const prompt=`Independently solve this ${mcq?'multiple choice':'written'} question from the passages. Reject wrong or unsupported answers, unsupported explanations, or ambiguous wording. ${mcq?'Exactly one option must work. correct_index starts at zero.':'Check the rubric and worked answer. Equivalent phrasings are acceptable.'}
Return {"evidence":integer,"valid":boolean}. Use the bracketed number of the strongest supporting passage. If none supports the solution return valid false.
Passages:
${context}
Question:
${JSON.stringify(candidate)}`;
    let check;
    for(const limit of [256,512]){
      checkStop();
      progress(limit===256?'Checking the solution…':'Retrying the interrupted answer check…');
      try {
        check=await ask(prompt,limit,schema);
        break;
      } catch(error){
        checkStop();
        if(!(error instanceof IncompleteReply)) throw error;
        truncated=true;
      }
    }
    checkStop();
    if(check?.valid===true&&Number.isInteger(check.evidence)&&evidence[check.evidence]){
      return {...candidate,id:crypto.randomUUID(),kind,section_id:section.id,source_ids:section.source_ids,supporting_quote:evidence[check.evidence]};
    }
  }
  if(truncated) throw Error('The browser AI could not finish a verified '+(mcq?'multiple-choice':'written')+' question. Keep this dialog open and click Create practice again to reuse verified questions.');
  throw Error('Could not verify a '+(mcq?'multiple-choice':'written')+' question for “'+section.title+'” after three tries. Keep this dialog open and retry with the same settings to reuse verified questions.');
}
