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
  for(let round=0;round<3;round++){
    checkStop();
    const offset=Math.floor(lines.length*round/3);
    const evidence=[...lines.slice(offset),...lines.slice(0,offset)];
    const context=evidence.map((s,i)=>'['+i+'] '+s).join('\n');
    progress(round?'Trying a different question ('+(round+1)+'/3)…':'Writing question…');
    const draft=await ask(`Topic: ${section.title}. Level: ${difficulty}. ${task}
Choose a concrete fact from the numbered passages first. Use only those passages. Never quiz slide labels or filenames. Provide a complete answer and explain the reasoning in full sentences. Do not repeat these questions: ${JSON.stringify([...avoid.slice(-4),...rejected])}.
${round?'The previous draft failed validation. Choose a simpler, directly supported relationship or calculation.':''}
Return one JSON object shaped like ${format}.
Passages:
${context}`,950);
    checkStop();
    const q=draft?.questions?.[0]??draft;
    if(fits(q?.question,1,2000)) rejected.push(q.question);
    if(!usable(q,kind,avoid)) continue;
    progress('Checking the solution…');
    const candidate={question:q.question,model_answer:q.model_answer,explanation:q.explanation,
      options:mcq?q.options:[],correct_index:mcq?q.correct_index:null,rubric:mcq?[]:q.rubric.filter(x=>fits(x,1,1000)).slice(0,8)};
    const check=await ask(`Independently solve this ${mcq?'multiple choice':'written'} question from the passages. Reject wrong or unsupported answers, unsupported explanations, or ambiguous wording. ${mcq?'Exactly one option must work. correct_index starts at zero.':'Check the rubric and worked answer. Equivalent phrasings are acceptable.'}
Return {"evidence":integer,"valid":boolean}. Use the bracketed number of the strongest supporting passage. If none supports the solution return valid false.
Passages:
${context}
Question:
${JSON.stringify(candidate)}`,120,schema);
    checkStop();
    if(check?.valid===true&&Number.isInteger(check.evidence)&&evidence[check.evidence]){
      return {...candidate,id:crypto.randomUUID(),kind,section_id:section.id,source_ids:section.source_ids,supporting_quote:evidence[check.evidence]};
    }
  }
  throw Error('Could not verify a '+(mcq?'multiple-choice':'written')+' question for “'+section.title+'” after three tries. Keep this dialog open and retry with the same settings to reuse verified questions.');
}
