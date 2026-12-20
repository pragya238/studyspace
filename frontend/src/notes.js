export const draftLabel = '> Quick notes · Extracted from your material';

function pageLines(text) {
  const lines = text.replace(/[ﬀ-ﬆ]/g,c=>c.normalize('NFKC')).split(/\n/)
    .map(x=>x.trim().replace(/^[•●▸]\s*/, '').replace(/\s+/g,' ')).filter(Boolean);
  return lines.filter((x,i)=>{
    if (!/[\p{L}\p{N}]/u.test(x)) return false;
    if (/^END OF (?:L|LECTURE )\d+$/i.test(x)) return false;
    if (i===0 && /^[A-Z]{2,10} · [A-Z 0-9-]+$/.test(x)) return false;
    if (i<2 && /^(?:L\d+\s*[·|].*|Lecture:\s*\d+$|\d+\s*\/\s*\d+$)/i.test(x)) return false;
    return !(i===lines.length-1 && /^(?:.{2,24} · .+ |Page )\d+$/i.test(x));
  });
}

export function passage(sources) {
  return sources.map(s=>pageLines(s.text).join('\n')).join('\n\n');
}

function paragraphs(lines) {
  const out=[];
  for (const line of lines) {
    const prev=out.at(-1);
    if (prev && prev.length<350 && !/[.!?]$/.test(prev) &&
        (/^[a-z]/.test(line) && prev.length>25 || /(?:[,;:—=]|\b(?:to|the|a|at|is|from|and|of|in|for|its|each|that|with))$/i.test(prev)))
      out[out.length-1]+=' '+line;
    else out.push(line);
  }
  return out;
}

// Keep stage labels attached to their actions when PDF columns flatten into lines.
function structuredLines(lines) {
  const result=[];
  for(let i=0;i<lines.length;i++){
    const label=lines[i+1];
    const cycle=/^C\d+$/.test(lines[i]) && /^[A-Z]{2,5}$/.test(label||'');
    const step=/^\d{1,2}$/.test(lines[i]) && /^[A-Z][A-Z -]{2,24}$/.test(label||'');
    if(!cycle&&!step){result.push(lines[i]);continue;}
    const name=lines[i]+' · '+label;
    i++;
    const action=[];
    while(i+1<lines.length && action.length<6) {
      const next=lines[i+1];
      if(/^(?:C?\d+\b|\w+\/\w+ \d+ bits)/.test(next) && !/^\d+ [+=−-]/.test(next)) break;
      if(action.length && next.length>65) break;
      action.push(lines[++i]);
    }
    result.push('**'+name+'** — '+action.join(' '));
  }
  return result;
}

function outline(group) {
  const seen=new Set(), blocks=[], titles=[];
  for (const source of group) {
    const lines=pageLines(source.text);
    const heading=lines.length>1 && lines[0].length>=4 && lines[0].length<90 && !/[.!]$/.test(lines[0]) ? lines.shift().replace(/^\d+\. /,'') : '';
    if (heading) titles.push(heading);
    const parts=paragraphs(structuredLines(lines)).filter(x=>!seen.has(x) && seen.add(x));
    const facts=parts.filter(x=>/^(?:\*\*|[A-Z]\d+ )|[=→≥≤]/.test(x) ||
      (x.length>=24 && !/^(?:—|[A-Z]{2,}\d+: |[a-z]+\.$)/.test(x) && /[.!?]$|\b(?:is|are|means|because|must|can|has|will)\b/i.test(x)));
    const selected=source.page && facts.length ? facts : parts;
    if (selected.length) {
      const sub=heading||'';
      const ref=source.page?' · p. '+source.page:'';
      blocks.push((sub?'### '+sub+ref+'\n':'')+selected.map(x=>'- '+x).join('\n'));
    }
  }
  const title=titles.find(t=>!/(roadmap|overview|introduction)/i.test(t)) || group[0].title || 'Study notes';
  const concepts=blocks.flatMap(b=>b.split('\n')).filter(x=>x.length>=55 && x.length<260 && /^- [A-Z]/.test(x) && /[.!]$/.test(x));
  const key=concepts.find(x=>/\b(because|therefore|so that|depends on|must|means|instead of)\b/i.test(x));
  if(key && concepts.length>2){
    const n=blocks.findIndex(b=>b.split('\n').includes(key));
    const rest=blocks[n].split('\n').filter(x=>x!==key);
    if(rest.some(x=>x.startsWith('- '))) {
      const label=rest[0].match(/ · p\. \d+$/)?.[0]||'';
      blocks[n]=rest.join('\n');
      blocks.unshift('### Key idea'+label+'\n'+key.slice(2));
    }
  }
  const body=[draftLabel,...blocks].join('\n\n');
  return {id:crypto.randomUUID(), title:title.length>=3?title.slice(0,180):'Study notes',body:body.length>=80?body:body+'\n\nSee the original page for the diagram or missing context.',key_terms:[],source_ids:group.map(s=>s.id)};
}

export function outlines(sources) {
  const result=[];
  let group=[],size=0;
  for (const s of sources) {
    const heading=pageLines(s.text)[0]||'';
    if (group.length && (s.material_id!==group[0].material_id || size+s.text.length>4100 ||
        group.length>=6 || /^\d+\. [A-Z]|^(?:Chapter|Part|Unit) \d+/i.test(heading))) {
      result.push(outline(group)); group=[]; size=0;
    }
    group.push(s); size+=s.text.length;
  }
  if(group.length) result.push(outline(group));
  return result;
}
