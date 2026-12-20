export const draftLabel = '> Quick notes · Extracted from your material';

function pageLines(text) {
  const lines = text.replace(/[ﬁﬂ]/g,c=>c==='ﬁ'?'fi':'fl').split(/\n/)
    .map(x=>x.trim().replace(/^[•●▸]\s*/, '').replace(/\s+/g,' ')).filter(Boolean);
  return lines.filter((x,i)=>{
    if (!/[\p{L}\p{N}]/u.test(x)) return false;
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

function outline(group) {
  const seen=new Set(), blocks=[], titles=[];
  for (const source of group) {
    const lines=pageLines(source.text);
    const heading=lines.length>1 && lines[0].length>=4 && lines[0].length<90 && !/[.!]$/.test(lines[0]) ? lines.shift().replace(/^\d+\. /,'') : '';
    if (heading) titles.push(heading);
    const parts=paragraphs(lines).filter(x=>!seen.has(x) && seen.add(x));
    const facts=parts.filter(x=>x.length>=30 || /[=→≥≤]|[.?!]$/.test(x) || /^(?:[A-Z]\d+ )?\w+\s*[:(]/.test(x));
    const selected=source.page && facts.length ? facts : parts;
    if (selected.length) blocks.push((heading?'### '+heading+'\n':'')+selected.map(x=>'- '+x).join('\n'));
  }
  const title=titles.find(t=>!/(roadmap|overview|introduction)/i.test(t)) || group[0].title || 'Study notes';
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
