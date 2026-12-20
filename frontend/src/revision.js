// One observation per topic per submitted set. Ungraded answers supply no signal.
export function plan(attempts, courseId, sections, now=Date.now()) {
  const history=new Map(sections.map(s=>[s.id,[]]));
  for(const attempt of attempts) {
    if(attempt.course_id!==courseId) continue;
    const batch=new Map();
    for(const q of attempt.results) {
      if(!history.has(q.section_id)||q.score==null) continue;
      const list=batch.get(q.section_id)||[];
      list.push(q);
      batch.set(q.section_id,list);
    }
    for(const [id,questions] of batch) {
      history.get(id).push({questions,time:Date.parse(attempt.created_at.replace(' ','T')+'Z'),
        score:questions.reduce((sum,q)=>sum+q.score,0)/questions.length});
    }
  }
  return sections.flatMap(section=>{
    const rounds=history.get(section.id).sort((a,b)=>b.time-a.time);
    if(!rounds.length) return [];
    const {time,score,questions}=rounds[0];
    let streak=0;
    for(const r of rounds) { if(r.score<0.9) break; streak++; }
    const interval=[0,1,3,7,14,30][Math.min(streak,5)];
    const days=Math.max(0,Math.ceil((time-now)/86400000+interval));
    const difficulty=score<0.5?'foundational recall':score<0.9?'understanding':'application and reasoning';
    return [{section,score,days,difficulty,cards:[...questions].sort((a,b)=>a.score-b.score)}];
  }).sort((a,b)=>a.days-b.days||a.score-b.score);
}
