import Revision from './Revision.jsx';
import { outlines, passage, draftLabel } from './notes';
import { useEffect, useRef, useState } from 'react';
import { BookOpen, BookMarked, Check, ChevronDown, Download, FileText, FolderOpen, GraduationCap, LayoutDashboard, LoaderCircle, LogOut, Menu, Pencil, Plus, Settings2, ShieldCheck, Target, Trash2, Upload, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { loadAI, makeSection, makeQuestion, reviewAnswer, stopAI, unloadAI, cancelAISetup } from './ai';

async function api(path, options = {}) {
  const response = await fetch('/api' + path, { credentials: 'same-origin', ...options, headers: { ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const e = new Error(typeof data.detail === 'string' ? data.detail : data.detail?.map?.(d => `${d.loc?.slice(1).join('.') || 'Input'}: ${d.msg}`).join('; ') || 'The request failed. Please try again.'); e.status = response.status; throw e; }
  return data;
}
const json = (method, body) => ({ method, body: JSON.stringify(body) });
const initials = name => name.split(/\s+/).map(s => s[0]).join('').slice(0, 2).toUpperCase();
const formatLabel = t => ({ mcq: 'MCQ', subjective: 'Written', mixed: 'Mixed' }[t]);
function download(name, content, type = 'text/plain') { const url = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
function Markdown({ children }) { return <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>; }
function Button({ children, primary, className = '', ...props }) { return <button className={`button ${primary ? 'primary' : ''} ${className}`} {...props}>{children}</button>; }
function Field({ label, children }) { return <label className="field"><span>{label}</span>{children}</label>; }
function Modal({ title, children, onClose }) { return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}><section className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="row between"><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="Close"><X size={20}/></button></div>{children}</section></div>; }

export default function App() {
  const [user, setUser] = useState(null), [loading, setLoading] = useState(true), [dashboard, setDashboard] = useState({ courses: [], attempts: [] });
  const [courseId, setCourseId] = useState(''), [view, setView] = useState('overview'), [mobile, setMobile] = useState(false);
  const [notebook, setNotebook] = useState({ sections: [] }), [sources, setSources] = useState([]), [sets, setSets] = useState([]), [courseLoading, setCourseLoading] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [progress, setProgress] = useState('');
  const [courseModal, setCourseModal] = useState(false), [uploadModal, setUploadModal] = useState(false), [setup, setSetup] = useState(null), [aiModal, setAiModal] = useState(false), [aiReady, setAiReady] = useState(false);
  const [practice, setPractice] = useState(null), [result, setResult] = useState(null), [editing, setEditing] = useState(null);
  const [preview,setPreview]=useState('');
  const [clip,setClip]=useState(null);
  const cancel = useRef(false), generation = useRef(false), courseRequest = useRef(0);
  const course = dashboard.courses.find(c => c.id === courseId);
  async function refresh() { const d = await api('/dashboard'); setDashboard(d); setCourseId(id => d.courses.some(c => c.id === id) ? id : d.courses[0]?.id || ''); }
  async function refreshCourse(id = courseId) {
    if (!id) return;
    const requestId = ++courseRequest.current; setCourseLoading(true);
    try {
      const [n, s, p] = await Promise.all([api(`/courses/${id}/notebook`), api(`/courses/${id}/sources`), api(`/courses/${id}/practice`)]);
      if (requestId === courseRequest.current) { setNotebook(n); setSources(s.sources); setSets(p); }
    } finally { if (requestId === courseRequest.current) setCourseLoading(false); }
  }
  async function act(fn) { if (busy) return; setBusy(true); setError(''); try { return await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); if (e.status === 401) setUser(null); } finally { setBusy(false); setProgress(''); } }
  useEffect(() => { api('/me').then(async u => { setUser(u); await refresh(); }).catch(e => { if (e.status !== 401) setError(e instanceof Error ? e.message : String(e)); }).finally(() => setLoading(false)); }, []);
  useEffect(() => { setNotebook({ sections: [] }); setSources([]); setPractice(null); setResult(null); setSets([]); if (user && courseId) refreshCourse().catch(e => setError(e instanceof Error ? e.message : String(e))); }, [courseId, user?.id]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(timer); }, [notice]);
  useEffect(() => { const guard = e => { if (generation.current) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard); }, []);
  useEffect(()=>{
    function selectText() {
      const selection=window.getSelection();
      const paper=selection?.anchorNode?.parentElement?.closest('.note-paper');
      const text=selection?.toString().trim();
      if(!paper||!paper.contains(selection.focusNode)||!text||text.length>5000) return;
      const source=selection.anchorNode.parentElement.closest('.source-details p');
      const title=source?.previousElementSibling?.textContent||paper.querySelector('h2')?.textContent;
      setClip({courseId,body:title+'\n“'+text+'”\n\n'});
    }
    document.addEventListener('selectionchange',selectText);
    return ()=>document.removeEventListener('selectionchange',selectText);
  },[courseId]);
  useEffect(()=>setClip(null),[courseId,view,user?.id]);
  function go(next) { setView(next); setMobile(false); setError(''); }
  async function signedIn(u) { setUser(u); setError(''); await refresh(); }
  async function logout() { await act(async () => { await api('/auth/logout', { method: 'POST' }); await unloadAI(); setUser(null); setAiReady(false); setDashboard({ courses: [], attempts: [] }); setNotebook({ sections: [] }); setSources([]); setPractice(null); setResult(null); setCourseId(''); }); }
  async function enableAI() { await act(async () => { setProgress('Preparing the free model…'); await loadAI(setProgress); setAiReady(true); setAiModal(false); setNotice('Free AI is ready in this browser.'); }); }
  function requireAI() { if (!aiReady) { setAiModal(true); return false; } return true; }
  async function buildNotes(rebuild=false) {
    if(rebuild===true && !confirm('Replace extracted drafts, including any edits still marked Quick notes? Your AI explanations, personal notes and sticky notes will stay.')) return;
    await act(async () => {
      setProgress('Organising your sources…');
      const bundle = await api(`/courses/${courseId}/sources`);
      const current = await api(`/courses/${courseId}/notebook`);
      const ids = new Set(bundle.sources.map(s => s.id));
      const sections = current.sections.filter(s => !(rebuild===true && s.body.startsWith(draftLabel)) && s.source_ids.every(id => ids.has(id)));
      const covered = new Set(sections.flatMap(s => s.source_ids));
      sections.push(...outlines(bundle.sources.filter(s=>!covered.has(s.id))));
      const order=new Map(bundle.sources.map((s,i)=>[s.id,i]));
      sections.sort((a,b)=>order.get(a.source_ids[0])-order.get(b.source_ids[0]));
      await api(`/courses/${courseId}/notebook`, json('PUT', {revision:bundle.revision,sections}));
      await refreshCourse(); await refresh();
      setNotice('Quick notes saved. Expand any topic for a detailed explanation.');
    });
  }
  async function expandNotes(topicId) {
    if (!requireAI()) return;
    await act(async () => {
      generation.current = true; cancel.current = false;
      let sections = notebook.sections;
      const pending = sections.filter(s => topicId ? s.id === topicId : s.body.startsWith(draftLabel));
      let failed = 0;
      try {
        for (const [i,topic] of pending.entries()) {
          if (cancel.current) break;
          const source = {title:topic.title,text:passage(sources.filter(x=>topic.source_ids.includes(x.id)))};
          const status = 'Expanding topic ' + (i+1) + ' of ' + pending.length;
          setProgress(status);
          setPreview('');
          let expanded;
          try { expanded = await makeSection(source, (msg,partial) => {setProgress(status+' · '+msg); if(partial) setPreview(partial);}); }
          catch (err) {
            if (cancel.current) break;
            if (topicId || ++failed >= 2) throw new Error('Quick notes are saved. '+err.message);
            continue;
          }
          if (cancel.current) break;
          sections = sections.map(s => s.id === topic.id ? {...expanded,id:s.id,source_ids:s.source_ids} : s);
          await api(`/courses/${courseId}/notebook`,json('PUT',{revision:notebook.current_revision,sections}));
          setNotebook(n => ({...n, sections}));
        }
        setNotice(cancel.current ? 'Paused. Saved topics are ready to read.' : failed ? 'One topic still has quick notes. Expand it individually to retry.' : 'Detailed notes saved.');
      } finally { generation.current=false; setPreview(''); }
    });
  }
  const quizDraft=useRef(null);
  useEffect(()=>{quizDraft.current=null;},[setup,courseId,user?.id]);
  async function generatePractice(options) {
    if (!requireAI()) return;
    const selected = setup.scope === 'final' ? notebook.sections : notebook.sections.filter(s => s.id === setup.sectionId);
    const chosenSetup = setup;
    await act(async () => {
      cancel.current = false; generation.current = true;
      try {
        const key=JSON.stringify([courseId,notebook.current_revision,options]);
        if(quizDraft.current?.key!==key) quizDraft.current={key,questions:[]};
        const questions=quizDraft.current.questions;
        let slot=0;
        for (let i = 0; i < selected.length; i++) {
          const section = selected[i];
          const evidence = passage(sources.filter(s => section.source_ids.includes(s.id)));
          const previous=dashboard.attempts.filter(a=>a.course_id===courseId).flatMap(a=>a.results).filter(q=>q.section_id===section.id).slice(0,4).reverse().map(q=>q.question);
          const kinds=options.type==='mixed'?['mcq','subjective']:Array(options.count).fill(options.type);
          for(const kind of kinds){
            if(questions[slot++]) continue;
            const progress=msg=>setProgress(section.title+' · '+formatLabel(kind)+' · '+msg);
            const q=await makeQuestion({section,source:evidence,kind,difficulty:options.difficulty,
              avoid:previous.concat(questions.map(q=>q.question)),progress,cancelled:()=>cancel.current});
            questions.push(q);
          }
        }
        const saved = await api(`/courses/${courseId}/practice`, json('POST', { topic: chosenSetup.scope === 'final' ? 'Complete notebook practice test' : selected[0].title, scope: chosenSetup.scope, question_type: options.type, revision: notebook.current_revision, questions }));
        setPractice(saved); setResult(null); setSetup(null); await refreshCourse();
        setView(chosenSetup.scope === 'final' ? 'practice' : 'notes');
        setTimeout(() => document.getElementById('active-practice')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
      } catch(err) {
        if(cancel.current) throw Error('Practice paused. Keep this dialog open and use the same settings to resume.');
        throw err;
      } finally { generation.current = false; }
    });
  }
  async function gradeWritten(attempt) {
    let current = attempt;
    for (const question of current.results.filter(q => q.verdict === 'needs_review')) {
      setProgress('Reviewing your reasoning and solution…');
      const review = await reviewAnswer(question, setProgress);
      current = await api(`/attempts/${current.id}/review`, json('PATCH', { reviews: [review] }));
      setResult(current);
    }
    await refresh(); return current;
  }
  async function submit(answers) {
    await act(async () => {
      const attempt = await api(`/practice/${practice.id}/submit`, json('POST', { answers }));
      setResult(attempt); await refresh();
      if (attempt.results.some(q => q.verdict === 'needs_review') && aiReady) await gradeWritten(attempt);
    });
  }
  async function openSet(id) { await act(async () => { setPractice(await api(`/practice/${id}`)); setResult(null); setView('practice'); }); }
  async function saveEdit() { await act(async () => { const sections = notebook.sections.map(s => s.id === editing.id ? {...editing, body: editing.body.replace(draftLabel, "").trim().length >= 80 ? editing.body.replace(draftLabel, "").trim() : editing.body.replace(draftLabel,"> Personal notes · Edited from your study material")} : s); await api(`/courses/${courseId}/notebook`, json('PUT', { revision: notebook.current_revision, sections })); setEditing(null); await refreshCourse(); setNotice('Notes updated.'); }); }
  const activePractice = <Practice key={practice?.id} practice={practice} result={result} busy={busy} onSubmit={submit} onReview={() => { if (requireAI()) act(() => gradeWritten(result)); }} onClose={() => { setPractice(null); setResult(null); }} sources={sources}/>;
  if (loading) return <div className="loading"><span className="brand-mark">S</span><p>Opening your study space…</p></div>;
  if (!user) return <Auth onSuccess={signedIn} initialError={error}/>;
  return <div className="app-shell">
    <aside className={`sidebar ${mobile ? 'open' : ''}`}>
      <button className="brand" onClick={() => go('overview')}><span className="brand-mark">S</span>studyspace<span className="lime">.</span></button>
      <div className="nav-label">YOUR WORKSPACE</div>
      {[['overview', LayoutDashboard, 'Overview'], ['notes', BookMarked, 'My notebook'], ['materials', FolderOpen, 'My materials'], ['practice', Target, 'Practice & results']].map(([id, Icon, label]) => <button disabled={busy} key={id} className={`nav-item ${view === id ? 'active' : ''}`} onClick={() => go(id)}><Icon size={18}/>{label}</button>)}
      <div className="row between nav-label"><span>YOUR COURSES</span><button disabled={busy} className="icon-button" aria-label="New course" onClick={() => setCourseModal(true)}><Plus size={16}/></button></div>
      <div className="course-list">{dashboard.courses.map(c => <button disabled={busy} className={`course-link ${c.id === courseId ? 'selected' : ''}`} key={c.id} onClick={() => { setCourseId(c.id); go('notes'); }}><span className="course-dot"/>{c.name}</button>)}{!dashboard.courses.length && <p className="muted small">Create a course to begin.</p>}</div>
      <div className="sidebar-foot"><button className="free-status" disabled={busy} onClick={() => setAiModal(true)}><ShieldCheck size={18}/><span><b>{aiReady ? 'Free AI ready' : 'Enable free AI'}</b><small>Runs in your browser · no API bill</small></span></button><button className="profile-link" onClick={() => go('profile')} disabled={busy}><span className="avatar">{initials(user.name)}</span><span><b>{user.name}</b><small>@{user.username}</small></span><Settings2 size={17}/></button></div>
    </aside>
    {mobile && <button className="scrim" aria-label="Close navigation" onClick={() => setMobile(false)}/>}
    <main><header className="topbar"><div className="row"><button className="icon-button mobile-toggle" onClick={() => setMobile(!mobile)} aria-label="Open navigation"><Menu size={22}/></button><span>{course?.name || 'Personal workspace'}</span><span className="muted">/</span><b>{{ overview: 'Overview', notes: 'Notebook', materials: 'Materials', practice: 'Practice', profile: 'Profile' }[view]}</b></div><span className="private-badge"><ShieldCheck size={15}/> Private to your account</span></header>
      <div className="page">
        {error && <div className="alert error" role="alert"><span>{error}</span><button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={17}/></button></div>}
        {preview&&<div className="panel revision"><span className="eyebrow">WRITING · UNSAVED PREVIEW</span><p>{preview.slice(-550)}</p></div>}
        {busy && <div className="working" role="status"><LoaderCircle size={18} className="spin"/><span>{progress || 'Saving your changes…'}</span>{generation.current && <button onClick={() => { cancel.current = true; stopAI(); }} className="text-button">Stop</button>}</div>}
        {view === 'profile' ? <ProfileForm user={user} busy={busy} onSave={data => act(async () => { setUser(await api('/me', json('PATCH', data))); setNotice('Profile saved.'); })} onLogout={logout} onExport={() => act(async () => download('studyspace-backup.json', JSON.stringify(await api('/export'), null, 2), 'application/json'))} onRestore={code => act(async () => { const r = await api('/me/restore-legacy', json('POST', { code })); await refresh(); setNotice(`${r.restored_courses} original courses restored to your account.`); })}/> : <>
          {view === 'overview' && <><div className="heading"><div className="eyebrow">A LITTLE PROGRESS, EVERY DAY</div><h1>Hello, {user.name.split(' ')[0]}<span className="lime">.</span></h1><p>Understand it. Write it down. Make it stick.</p></div><div className="hero"><div><span className="tag">YOUR NOTES COME FIRST</span><h2>Turn your material into<br/>your next “I get it.”</h2><p>Build a complete notebook from your sources. Check your understanding after each topic, then bring it all together in a practice test.</p><div className="row wrap"><Button primary disabled={busy} onClick={() => course ? go('notes') : setCourseModal(true)}><BookOpen size={18}/>{course ? 'Open my notebook' : 'Create my first course'}</Button><Button disabled={busy} onClick={() => course ? setUploadModal(true) : setCourseModal(true)}><Plus size={18}/>Add material</Button></div></div><div className="notebook-illustration" aria-hidden="true"><div className="paper-tabs"><i/><i/><i/></div><span>My study notes</span><b>Small steps.<br/>Clear ideas.</b><div className="sketch-line"/><div className="sketch-line short"/><p>read · understand · practise</p></div></div>
            <div className="stats"><div><span>My courses</span><b>{dashboard.courses.length}</b></div><div><span>Saved note topics</span><b>{dashboard.courses.reduce((n,c) => n+c.note_topics,0)}</b></div><div><span>Recent practice attempts</span><b>{dashboard.attempts.length}</b></div></div>
            <div className="section-heading"><h2>Your courses</h2><button className="text-button" disabled={busy} onClick={() => setCourseModal(true)}><Plus size={16}/>New course</button></div><div className="course-cards">{dashboard.courses.map(c => <button disabled={busy} className="course-card" key={c.id} onClick={() => { setCourseId(c.id); go('notes'); }}><BookOpen size={23}/><h3>{c.name}</h3><p>{c.term}</p><span>{c.materials.length} sources · {c.note_topics} note topics</span></button>)}{!dashboard.courses.length && <div className="empty panel"><GraduationCap size={30}/><h3>A space for everything you’re learning.</h3><p>Create a course, then upload files, paste an artifact, or import a link.</p></div>}</div></>}
          {view !== 'overview' && !course && <div className="empty panel"><BookOpen size={32}/><h2>Start with a course.</h2><p>Your notes, materials and practice will stay together in your account.</p><Button primary onClick={() => setCourseModal(true)}><Plus size={18}/>Create course</Button></div>}
          {course && view === 'materials' && <><div className="heading row between wrap"><div><div className="eyebrow">START WITH WHAT YOU HAVE</div><h1>My materials<span className="lime">.</span></h1><p>Files, pasted artifacts and readable web pages. Saved just for you.</p></div><Button primary disabled={busy} onClick={() => setUploadModal(true)}><Upload size={18}/>Add material</Button></div><div className="material-grid">{course.materials.map(m => <article className="panel material" key={m.id}><div className="row between"><span className="file-tile"><FileText size={23}/></span><button className="icon-button" disabled={busy} aria-label={`Delete ${m.title}`} onClick={() => { if (confirm(`Remove “${m.title}”? Your notebook will be marked for updating.`)) act(async () => { await api(`/materials/${m.id}`, { method: 'DELETE' }); await refresh(); await refreshCourse(); }); }}><Trash2 size={17}/></button></div><h3>{m.title}</h3><p className="filename">{m.filename}</p><div className="row wrap"><span className="tag">{m.file_type.toUpperCase()}</span><span className="small muted">{m.pages ? `${m.pages} pages · ` : ''}{m.chunk_count} source sections</span></div></article>)}</div>{!course.materials.length && <div className="empty panel"><Upload size={30}/><h2>Bring your learning material.</h2><p>PDF, Word, PowerPoint, text, Markdown, or a public HTTPS link.</p><Button primary onClick={() => setUploadModal(true)}>Add first source</Button></div>}</>}
          {course && view === 'notes' && <><div className="heading row between wrap"><div><div className="eyebrow">READ. CONNECT. REMEMBER.</div><h1>My notebook<span className="lime">.</span></h1><p>{course.name} · {notebook.sections.length} saved topics</p></div><div className="row wrap"><Button disabled={busy || !notebook.sections.length} onClick={() => download(`${course.name}-notes.md`, notebook.sections.map(s => `# ${s.title}\n\n${s.body}\n\nSources: ${s.source_ids.map(id => { const source = sources.find(x => x.id === id); return source ? `${source.title}${source.page ? `, page ${source.page}` : ''}` : id; }).join('; ')}`).join('\n\n---\n\n'))}><Download size={17}/>Export notes</Button><Button primary disabled={busy || courseLoading || !sources.length || notebook.complete} onClick={buildNotes}><Pencil size={17}/>{notebook.complete ? 'All sources saved' : notebook.sections.length ? 'Continue notes' : 'Create my notes'}</Button></div></div>
            {notebook.stale && <div className="alert">Your sources changed. Continue notes to include new material and remove outdated sections before practising.</div>}
            <StickyBoard key={courseId} courseId={courseId} clip={clip?.courseId===courseId?clip:null} clear={()=>setClip(null)}/>
            {!notebook.stale && notebook.sections.some(s=>s.body.startsWith(draftLabel)) && <div className="row between wrap panel" style={{padding:16,marginBottom:20}}><p>Quick notes use your source text. AI explanations can take several minutes per topic. You can pause and resume.</p><Button disabled={busy} onClick={()=>buildNotes(true)}>Regroup quick notes</Button><Button disabled={busy} onClick={()=>expandNotes()}>Explain all drafts with AI</Button></div>}
            {courseLoading ? <div className="empty"><LoaderCircle className="spin"/>Opening your notebook…</div> : notebook.sections.length ? <div className="notebook-layout"><nav className="contents"><span className="eyebrow">IN THIS NOTEBOOK</span>{notebook.sections.map((s,i) => <a key={s.id} href={`#topic-${s.id}`}><span>{String(i+1).padStart(2,'0')}</span>{s.title}</a>)}<a href="#final-practice"><Target size={15}/>Final practice test</a></nav><div className="notebook-pages">{notebook.sections.map((s,i) => <div key={s.id} id={`topic-${s.id}`} className="topic-wrap"><article className={`note-paper ${user.note_style === 'clean' ? 'clean' : ''}`}><div className="note-top"><span>TOPIC {String(i+1).padStart(2,'0')}</span><button className="icon-button" aria-label={`Edit ${s.title}`} disabled={busy || notebook.stale} onClick={() => setEditing({ ...s })}><Pencil size={17}/></button></div><h2>{s.title}</h2><div className="note-body"><Markdown>{s.body}</Markdown></div>{s.key_terms.length > 0 && <div className="key-terms"><b>Remember</b>{s.key_terms.map((t,j) => <span key={j}>{t}</span>)}</div>}{s.body.startsWith(draftLabel) && <Button disabled={busy || notebook.stale} onClick={()=>expandNotes(s.id)}>Explain this topic with AI</Button>}<SourceDetails ids={s.source_ids} sources={sources}/></article><div className="topic-practice"><div><span className="eyebrow">CHECK YOUR UNDERSTANDING</span><p>A few questions to make this topic stick.</p></div><Button disabled={busy || notebook.stale} onClick={() => setSetup({ scope: 'topic', sectionId: s.id, title: s.title })}><Target size={17}/>Practise this topic</Button></div>{practice?.scope === 'topic' && practice.questions[0]?.section_id === s.id && activePractice}</div>)}<section className="final-card" id="final-practice"><span className="tag">BRING IT ALL TOGETHER</span><h2>Your notebook. Your practice test.</h2><p>{notebook.complete ? 'Cover every topic, choose your question format, and get a complete solution review after you submit.' : 'Finish notes for every source section to unlock a test covering the entire notebook.'}</p><Button primary disabled={busy || !notebook.complete} onClick={() => setSetup({ scope: 'final', title: 'Final practice test' })}><Target size={18}/>Set up final test</Button></section></div></div> : <div className="empty panel"><BookMarked size={35}/><h2>Your next notebook starts here.</h2><p>{sources.length ? `${sources.length} source sections are ready. Save quick notes for every section now, then expand topics with AI.` : 'Add your study material first. Then we’ll turn it into organised, notebook-style explanations.'}</p><Button primary disabled={busy} onClick={() => sources.length ? buildNotes() : setUploadModal(true)}>{sources.length ? 'Create my notes' : 'Add study material'}</Button><small className="muted">Quick notes need no download. Detailed explanations use free browser AI.</small></div>}
          </>}
          {course && view === 'practice' && <><div className="heading row between wrap"><div><div className="eyebrow">UNDERSTANDING, NOT GUESSWORK</div><h1>Practice & results<span className="lime">.</span></h1><p>Choose your format. Explain your thinking. Learn from each attempt.</p></div><Button primary disabled={busy || !notebook.complete} onClick={() => setSetup({ scope: 'final', title: 'Final practice test' })}>New final test</Button></div>{practice ? activePractice : <>{!notebook.stale&&<Revision attempts={dashboard.attempts} courseId={courseId} sections={notebook.sections} busy={busy} onPractice={setSetup}/>}<div className="section-heading"><h2>Saved practice sets</h2></div>{!sets.length && <div className="empty panel"><Target size={30}/><h3>Learn the topic, then practise.</h3><p>Build your notebook first. Topic questions sit at the end of each set of notes.</p><Button onClick={() => go('notes')}>Open notebook</Button></div>}<div className="saved-sets">{sets.map(p => <button key={p.id} className="panel saved-set" disabled={busy} onClick={() => openSet(p.id)}><Target size={20}/><span><b>{p.topic}</b><small>{p.scope === 'final' ? 'Final test' : 'Topic practice'} · {formatLabel(p.question_type)}</small></span><span className="text-button">Open</span></button>)}</div><div className="section-heading"><h2>Your recent attempts</h2></div>{dashboard.attempts.filter(a => a.course_id === courseId).map(a => <button className="panel saved-set" key={a.id} disabled={busy} onClick={() => act(async () => { setPractice(await api(`/practice/${a.set_id}`)); setResult({ id: a.id, results: a.results }); })}><Check size={20}/><span><b>{a.topic}</b><small>{new Date(a.created_at + 'Z').toLocaleDateString()} · {a.results.filter(q => q.verdict === 'needs_review').length ? 'Written feedback pending' : 'Reviewed'}</small></span><span>{Math.round(a.results.reduce((n,q) => n+(q.score || 0),0)*100/a.results.length)}%</span></button>)}</>}</>}
        </>}
      </div>
    </main>
    {notice && <div className="toast" role="status"><Check size={18}/>{notice}</div>}
    {courseModal && <NewCourse busy={busy} onClose={() => setCourseModal(false)} onCreate={data => act(async () => { const r = await api('/courses', json('POST', data)); await refresh(); setCourseId(r.id); setCourseModal(false); setView('materials'); setUploadModal(true); })}/>}
    {uploadModal && course && <ImportMaterial busy={busy} onClose={() => !busy && setUploadModal(false)} onImport={(type,data) => act(async () => { if (type === 'file') { for (const file of data) { const form = new FormData(); form.append('file', file); await api(`/courses/${courseId}/materials`, { method: 'POST', body: form }); } } else await api(`/courses/${courseId}/${type}`, json('POST', data)); await refresh(); await refreshCourse(); setUploadModal(false); setView('notes'); setNotice('Material saved. Your notebook is ready to build.'); })}/>}
    {setup && <PracticeSetup progress={progress} stop={()=>{cancel.current=true;stopAI()}} suggested={setup.difficulty} title={setup.title} scope={setup.scope} topics={setup.scope === 'final' ? notebook.sections.length : 1} defaultType={user.question_type} busy={busy} onClose={() => !busy && setSetup(null)} onGenerate={generatePractice}/>}
    {aiModal && <Modal title="Free AI, on your device" onClose={() => !busy && setAiModal(false)}><p>The site stays online. A small language model runs in your browser, so generating notes and feedback cannot create API charges.</p><ul className="plain-list"><li>First use downloads roughly 3 GB of model files, then caches them.</li><li>Use a WebGPU-capable computer/browser with about 5 GB of available graphics memory. Generation can take several minutes.</li><li>Saved notebooks remain readable on other devices, even without AI.</li></ul>{busy && <p className="small" role="status">{progress}</p>}<div className="row end">{busy && <Button onClick={cancelAISetup}>Cancel download</Button>}<Button primary disabled={busy} onClick={enableAI}>{busy ? <LoaderCircle className="spin" size={17}/> : <ShieldCheck size={17}/>} {aiReady ? 'Model ready' : 'Download & enable free AI'}</Button></div></Modal>}
    {editing && <Modal title="Edit your notes" onClose={() => !busy && setEditing(null)}><Field label="Topic title"><input value={editing.title} maxLength={180} onChange={e => setEditing({ ...editing, title: e.target.value })}/></Field><Field label="Notes · Markdown supported"><textarea rows={15} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })}/></Field><Button primary disabled={busy || editing.body.length < 80} onClick={saveEdit}>Save notes</Button></Modal>}
  </div>;
}

function Auth({ onSuccess, initialError }) {
  const [register, setRegister] = useState(false), [error, setError] = useState(initialError), [busy, setBusy] = useState(false);
  async function submit(e) { e.preventDefault(); setError(''); setBusy(true); const data = Object.fromEntries(new FormData(e.currentTarget)); try { await onSuccess(await api(`/auth/${register ? 'register' : 'login'}`, json('POST', data))); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  return <div className="auth-page"><section className="auth-intro"><div className="brand"><span className="brand-mark">S</span>studyspace<span className="lime">.</span></div><div className="eyebrow">YOUR MATERIAL. YOUR UNDERSTANDING.</div><h1>A notebook that<br/>gets you thinking<span className="lime">.</span></h1><p>From scattered sources to clear notes, thoughtful questions and a little more confidence.</p><div className="auth-steps"><span><FileText/>Bring your materials</span><span><BookMarked/>Build your notebook</span><span><Target/>Practise with purpose</span></div></section><form className="auth-card" onSubmit={submit}><span className="tag">YOUR PRIVATE STUDY SPACE</span><h2>{register ? 'Make yourself at home.' : 'Welcome back.'}</h2><p>{register ? 'Your courses, notes and results belong to your account.' : 'Sign in to pick up where you left off.'}</p>{error && <div className="alert error" role="alert">{error}</div>}{register && <Field label="Your name"><input name="name" required maxLength={80} autoComplete="name" placeholder="What should we call you?"/></Field>}<Field label="Username"><input name="username" required minLength={3} maxLength={40} pattern="[A-Za-z0-9_.\-]+" autoComplete="username" placeholder="Your unique username"/></Field><Field label="Password"><input name="password" type="password" required minLength={10} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} placeholder="At least 10 characters"/></Field>{register && <p className="small muted">Keep your password somewhere safe. Email-based password recovery is not available yet.</p>}<Button primary type="submit" disabled={busy}>{busy && <LoaderCircle size={18} className="spin"/>}{register ? 'Create my account' : 'Sign in'}</Button><button type="button" className="auth-switch" onClick={() => { setRegister(!register); setError(''); }}>{register ? 'Already have an account? Sign in' : 'New here? Create an account'}</button><div className="auth-foot"><ShieldCheck size={15}/>No card or AI subscription required.</div></form></div>;
}
function NewCourse({ busy, onClose, onCreate }) { return <Modal title="Create a course" onClose={onClose}><form onSubmit={e => { e.preventDefault(); onCreate(Object.fromEntries(new FormData(e.currentTarget))); }}><p>Keep the sources and notes for one subject together.</p><Field label="Course name"><input name="name" required maxLength={100} placeholder="Applied Machine Learning" autoFocus/></Field><Field label="Term or label"><input name="term" maxLength={60} placeholder="Semester 2" defaultValue="My course"/></Field><Button primary disabled={busy}>Create course</Button></form></Modal>; }
function ImportMaterial({ busy, onClose, onImport }) {
  const [tab, setTab] = useState('file'), [files, setFiles] = useState([]);
  return <Modal title="Add study material" onClose={onClose}><div className="tabs">{[['file','Upload files'],['text','Paste artifact'],['link','Import link']].map(([id,name]) => <button key={id} disabled={busy} onClick={() => setTab(id)} className={tab===id?'active':''}>{name}</button>)}</div><form key={tab} onSubmit={e => { e.preventDefault(); onImport(tab, tab==='file'?files:Object.fromEntries(new FormData(e.currentTarget))); }}>{tab==='file'?<><label className="upload-zone"><Upload size={32}/><b>Choose your files</b><span>PDF, DOCX, PPTX, TXT, Markdown · up to 10 MB each</span><input type="file" multiple required accept=".pdf,.docx,.pptx,.txt,.md,.markdown" onChange={e => setFiles([...e.target.files])}/></label><p className="small">{files.map(f=>f.name).join(', ')}</p><p className="muted small">Scanned images need OCR text first. Export private artifacts to a file, or paste their content.</p></>:tab==='text'?<><Field label="Material title"><input name="title" required maxLength={150} placeholder="Lecture notes, chapter or artifact title"/></Field><Field label="Paste the full text"><textarea name="text" required minLength={50} maxLength={180000} rows={10} placeholder="Paste your study material here…"/></Field></>:<><Field label="Public HTTPS link"><input name="url" type="url" required placeholder="https://…"/></Field><p className="small muted">Readable pages and document links work. Login-only pages, video links and interactive artifacts may need exporting or pasting.</p></>}<Button primary disabled={busy}>{busy?<LoaderCircle size={17} className="spin"/>:<Plus size={17}/>}Save material</Button></form></Modal>;
}
function PracticeSetup({ progress, stop, suggested, title, scope, topics, defaultType, busy, onClose, onGenerate }) {
  const [type,setType]=useState(defaultType),[count,setCount]=useState(scope==='final'?1:3),[difficulty,setDifficulty]=useState(suggested||'understanding');
  return <Modal title={title} onClose={onClose}><p>What kind of questions would help you prepare?</p><div className="format-options">{[['mcq','Multiple choice','Four plausible options.'],['subjective','Written answers','Explain your reasoning.'],['mixed','A mix of both','Recall and deeper understanding.']].map(([id,label,copy])=><button key={id} disabled={busy} className={type===id?'selected':''} onClick={()=>setType(id)}><b>{label}</b><small>{copy}</small></button>)}</div><div className="two-fields"><Field label="Focus"><select value={difficulty} onChange={e=>setDifficulty(e.target.value)}><option value="foundational recall">Recall the basics</option><option value="understanding">Understand concepts</option><option value="application and reasoning">Apply & explain</option></select></Field>{type!=='mixed'&&<Field label="Questions per topic"><select value={count} onChange={e=>setCount(Number(e.target.value))}>{[1,2,3].map(n=><option key={n} value={n}>{n}</option>)}</select></Field>}</div><p className="small muted">{topics} topic{topics!==1?'s':''} · {topics*(type==='mixed'?2:count)} questions. {scope==='final'?'Solutions appear after you submit the whole test.':'Submit the set to see answers and solution analysis.'}</p><Button primary disabled={busy} onClick={()=>onGenerate({type,count,difficulty})}>{busy?<LoaderCircle size={18} className="spin"/>:<Target size={18}/>}Create practice</Button>{busy&&<div role="status"><p>{progress}</p><Button onClick={stop}>Pause</Button></div>}</Modal>;
}
function SourceDetails({ ids, sources }) { return <details className="source-details"><summary>View supporting source{ids.length>1?'s':''}</summary>{ids.map(id=>{ const s=sources.find(s=>s.id===id); return s?<div key={id}><b>{s.title}{s.page?` · page ${s.page}`:''}</b><p>{s.text}</p></div>:<p key={id}>This source has since been removed.</p>; })}</details>; }
function Practice({ practice, result, busy, onSubmit, onClose, onReview, sources }) {
  const [answers,setAnswers]=useState({});
  if(!practice)return null;
  const pending=result?.results.filter(q=>q.verdict==='needs_review').length||0;
  return <section id="active-practice" className="practice-panel"><div className="row between"><div><div className="eyebrow">{practice.scope==='final'?'FINAL PRACTICE TEST':'TOPIC PRACTICE'}</div><h2>{practice.topic}</h2></div><button className="icon-button" disabled={busy} aria-label="Close practice" onClick={onClose}><X size={20}/></button></div>{result?<><div className="result-summary"><strong>{Math.round(result.results.reduce((n,q)=>n+(q.score||0),0)*100/result.results.length)}%</strong><div><b>{pending?'Review in progress':'Practice complete'}</b><p>{pending?`${pending} written answer(s) still need feedback. The score is provisional.`:'Your answers and explanations are saved in your account.'}</p></div>{pending>0&&<Button disabled={busy} onClick={onReview}>Review written answers</Button>}</div>{result.results.map((q,i)=><article className={`review-card ${q.verdict}`} key={q.id}><div className="row between wrap"><span className="eyebrow">QUESTION {i+1} · {formatLabel(q.kind)}</span><span className="verdict">{{correct:'Correct',incorrect:'Incorrect',partial:'Partly correct',skipped:'Not answered',needs_review:'Needs review'}[q.verdict]}</span></div><h3>{q.question}</h3><div className="your-answer"><b>Your answer</b><p>{q.kind==='mcq'?(q.answer!=null?q.options[q.answer]:'Skipped'):q.answer||'Skipped'}</p></div><div className="model-answer"><b>{q.kind==='mcq'?'Correct answer':'Model answer'}</b><Markdown>{q.kind==='mcq'?q.options[q.correct_index]:q.model_answer}</Markdown></div><div className="analysis"><b>Solution analysis</b><Markdown>{q.feedback}</Markdown>{q.missing_points?.length>0&&<><b>To improve</b><ul>{q.missing_points.map((p,i)=><li key={i}>{p}</li>)}</ul></>}{q.kind==='subjective'&&<><b>Marking points</b><ul>{q.rubric.map((r,i)=><li key={i}>{r}</li>)}</ul><p className="small muted">AI feedback is a practice estimate. Check it against your material.</p></>}</div><SourceDetails ids={q.source_ids} sources={sources}/></article>)}</>:<form onSubmit={e=>{e.preventDefault();onSubmit(answers);}}>{practice.questions.map((q,i)=><fieldset className="question" key={q.id} disabled={busy}><legend><span className="eyebrow">QUESTION {i+1} · {formatLabel(q.kind)}</span><span>{q.question}</span></legend>{q.kind==='mcq'?<div className="answer-options">{q.options.map((o,j)=><label className={answers[q.id]===j?'selected':''} key={j}><input type="radio" name={q.id} checked={answers[q.id]===j} onChange={()=>setAnswers(a=>({...a,[q.id]:j}))}/><span className="option-letter">{String.fromCharCode(65+j)}</span><span>{o}</span></label>)}</div>:<textarea aria-label={`Answer question ${i+1}`} rows={5} maxLength={6000} placeholder="Explain it in your own words. Show your reasoning…" value={answers[q.id]||''} onChange={e=>setAnswers(a=>({...a,[q.id]:e.target.value}))}/>}</fieldset>)}<div className="row between wrap"><p className="small muted">Unanswered questions are marked as skipped.</p><Button primary disabled={busy} type="submit"><Check size={18}/>Submit & review solutions</Button></div></form>}</section>;
}
function ProfileForm({user,busy,onSave,onLogout,onExport,onRestore}) { return <><div className="heading"><div className="eyebrow">MAKE IT YOURS</div><h1>My profile<span className="lime">.</span></h1><p>Your name, your preferences, your learning history.</p></div><form className="panel profile-form" onSubmit={e=>{e.preventDefault();onSave(Object.fromEntries(new FormData(e.currentTarget)));}}><div className="row"><span className="avatar large">{initials(user.name)}</span><div><h2>{user.name}</h2><p className="muted">@{user.username}</p></div></div><Field label="Display name"><input name="name" defaultValue={user.name} maxLength={80} required/></Field><Field label="Notebook appearance"><select name="note_style" defaultValue={user.note_style}><option value="notebook">Handwritten-style notebook</option><option value="clean">Clean reading type</option></select></Field><Field label="Preferred question format"><select name="question_type" defaultValue={user.question_type}><option value="mixed">MCQ + written</option><option value="mcq">Multiple choice</option><option value="subjective">Written answers</option></select></Field><Button primary disabled={busy}>Save preferences</Button></form><div className="panel account-panel"><h2>Your data & free allowance</h2><p>Materials, notes and attempts are stored online under your account. AI runs in your browser, with no metered model API. Hosting can pause when the free allowance is exhausted.</p><p>Download a backup periodically, especially before the hosting trial ends.</p><div className="row wrap"><Button disabled={busy} onClick={onExport}><Download size={17}/>Download my data</Button><Button disabled={busy} onClick={onLogout}><LogOut size={17}/>Sign out</Button></div><details className="restore-form"><summary>Restore the original workspace</summary><p className="small muted">If you used StudySpace before accounts were added, enter the one-time restore code supplied by the workspace owner. This links the original courses to your signed-in account.</p><form onSubmit={e => { e.preventDefault(); onRestore(new FormData(e.currentTarget).get('code')); }}><Field label="One-time restore code"><input type="password" name="code" required minLength={20} autoComplete="off"/></Field><Button disabled={busy}>Restore my courses</Button></form></details></div></>; }

function StickyBoard({courseId,clip,clear}) {
  const path='/courses/'+courseId+'/stickies';
  const [cards,setCards]=useState([]);
  const [draft,edit]=useState(null);
  const [error,fail]=useState('');
  const [saving,lock]=useState(false);
  useEffect(()=>{
    let active=true;
    api(path).then(x=>active&&setCards(x)).catch(e=>active&&fail(e.message));
    return ()=>{active=false};
  },[path]);
  async function commit(remove=false) {
    if(remove&&!confirm('Delete this sticky note?')) return;
    lock(true); fail('');
    try {
      const result=await api(path+(draft.id?'/'+draft.id:''),remove?{method:'DELETE'}:json(draft.id?'PUT':'POST',draft));
      setCards(result); edit(null);
    } catch(e) { fail(e.message); }
    finally { lock(false); }
  }
  return <section style={{marginBottom:24}}>
    <div className="row between wrap"><h2>My sticky notes · {cards.length}</h2>
      <Button onClick={()=>edit({body:'',color:'lemon'})}><Plus size={16}/>Add sticky note</Button></div>
    {clip&&!draft&&<div className="clip-tools"><Button primary onClick={()=>{edit({body:clip.body,color:'lemon'});clear()}}>Save selection to sticky</Button><Button aria-label="Dismiss selection" onClick={clear}><X size={16}/></Button></div>}
    {error&&!draft&&<p role="alert">{error}</p>}
    <p className="muted">Select a passage in your notes or supporting sources to clip it here.</p>
    <div className="stickies">{cards.map(c=><button key={c.id} className={'sticky '+c.color} onClick={()=>edit(c)}>{c.body}</button>)}</div>
    {draft&&<Modal title={draft.id?'Edit sticky note':'New sticky note'} onClose={()=>!saving&&edit(null)}>
      <textarea className={'sticky '+draft.color} aria-label="Note" autoFocus rows={10} maxLength={6000} placeholder="Write a reminder, a question, or your own explanation…" value={draft.body} disabled={saving} onChange={e=>edit({...draft,body:e.target.value})}/>
      {error&&<p role="alert">{error}</p>}
      <div className="row wrap"><select aria-label="Paper colour" value={draft.color} onChange={e=>edit({...draft,color:e.target.value})}><option value="lemon">Lemon</option><option value="mint">Mint</option><option value="lilac">Lilac</option></select>
      <Button primary disabled={saving||!draft.body.trim()} onClick={()=>commit()}>Save note</Button>
      {draft.id&&<Button disabled={saving} onClick={()=>commit(true)}>Delete</Button>}</div></Modal>}
  </section>
}
