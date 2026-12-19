export const draftLabel = '> Quick notes · Extracted from your material';
export function quickNotes(source, number) {
  const lines = source.text.trim().split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(x => x.trim()).filter(Boolean);
  const counts = new Map();
  for (const word of source.text.match(/[a-zA-Z]{4,}|\b[A-Z]{2,}\b/g) || []) {
    const key = word.toLowerCase();
    if (!/^(this|that|with|have|what|when|which|will|from|into|your|their|they|each|these|there|then|than|does|using|explain|given|where|about|more|only|also|such|between|should|would|could|other|were|been|them|some|and|the)$/.test(key)) counts.set(key,(counts.get(key)||0)+1);
  }
  const terms = [...counts].filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([word])=>word);
  const heading = lines.find(x=>x.length>=5 && x.length<85 && !/[.?]$/.test(x));
  const title = heading || terms.slice(0,3).join(' · ') || lines[0]?.slice(0,75) || source.title;
  const points = [], prompts = [];
  for (const line of lines) {
    const target = /\?$|^(?:\d+[.)]\s*)?(explain|derive|calculate|compare|describe|prove|find|show|why|how|what)\b/i.test(line) ? prompts : points;
    target.push('- ' + line.replace(/^[•●]\s*/, ''));
  }
  const body = [draftLabel, points.length && '### Key points\n'+points.join('\n'), prompts.length && '### Questions from the source\n'+prompts.join('\n')].filter(Boolean).join('\n\n');
  return {id:crypto.randomUUID(),title:(number+' · '+title).slice(0,180),body:body.length<80?body+'\n\nThis brief excerpt may need context from the adjacent topic.':body,key_terms:terms,source_ids:[source.id]};
}
