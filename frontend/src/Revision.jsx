import {useState} from 'react';
import {plan} from './revision';

export default function Revision({attempts,courseId,sections,onPractice,busy}) {
  const rows=plan(attempts,courseId,sections);
  const [open,setOpen]=useState(null);
  if(!rows.length) return null;
  return <section className="panel revision">
    <div className="eyebrow">REVISION PLAN</div>
    <h2>{rows.filter(r=>!r.days).length} topics due today</h2>
    <p>Based on your last 40 attempts across courses. Review mistakes first. Scoring 90% or higher spaces reviews by 1, 3, 7, 14 and then 30 days.</p>
    {rows.map(({section,score,days,difficulty,cards})=><div key={section.id} className="revision-row">
      <div className="row between wrap"><div><b>{section.title}</b>
        <p>{Math.round(score*100)}% last time · {days?'In '+days+(days===1?' day':' days'):'Due now'} · {difficulty}</p></div>
        <div className="row wrap"><button className="button" aria-expanded={open===section.id} onClick={()=>setOpen(open===section.id?null:section.id)}>{open===section.id?'Close cards':'Recall cards'}</button>
        <button className="button primary" disabled={busy} onClick={()=>onPractice({title:section.title,scope:'topic',sectionId:section.id,difficulty})}>Practise again</button></div></div>
      {open===section.id&&cards.map(q=><details className="recall" key={q.id}>
        <summary>{q.question}<small>Think first, then reveal the solution</small></summary>
        <strong>{q.kind==='mcq'?q.options[q.correct_index]:q.model_answer}</strong>
        <p>{q.explanation}</p>{q.missing_points?.length>0&&<p>Revisit {q.missing_points.join(' · ')}</p>}
      </details>)}
    </div>)}
  </section>
}
