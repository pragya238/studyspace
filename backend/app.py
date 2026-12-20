"""Private study accounts and learning artifacts. No server-side AI provider calls."""
from __future__ import annotations
import hashlib, hmac, http.client, io, ipaddress, json, os, re, secrets, socket, sqlite3, ssl, time, uuid, zipfile
from contextlib import contextmanager
from html.parser import HTMLParser
from pathlib import Path
from typing import Literal
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree
from docx import Document
from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator
from pypdf import PdfReader

DB_PATH = Path(os.environ.get('STUDYSPACE_DB', Path(__file__).with_name('studyspace.db')))
DB_PATH.parent.mkdir(parents=True, exist_ok=True)
ORIGIN = os.environ.get('PUBLIC_ORIGIN', 'http://localhost:5173').rstrip('/')
SECURE = os.environ.get('COOKIE_SECURE', 'false').lower() == 'true'
MAX_UPLOAD, MAX_TEXT, SESSION_AGE = 10*1024*1024, 180_000, 30*86400
app = FastAPI(title='StudySpace', version='2.0.0', docs_url=None, redoc_url=None)
def uid(): return str(uuid.uuid4())
@contextmanager
def db():
    c = sqlite3.connect(DB_PATH, timeout=20); c.row_factory=sqlite3.Row; c.execute('PRAGMA foreign_keys=ON')
    try: yield c; c.commit()
    except Exception: c.rollback(); raise
    finally: c.close()
def init_db():
    # Preserve an offline recovery copy before the first account migration.
    if DB_PATH.exists():
        with sqlite3.connect(DB_PATH) as source:
            columns = {r[1] for r in source.execute('PRAGMA table_info(courses)')}
            backup = DB_PATH.with_suffix('.pre-accounts.db')
            if columns and 'owner_id' not in columns and not backup.exists():
                with sqlite3.connect(backup) as target: source.backup(target)
    with db() as c:
        c.execute('PRAGMA journal_mode=WAL')
        c.executescript('''
        CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password_hash TEXT NOT NULL,note_style TEXT NOT NULL DEFAULT 'notebook',question_type TEXT NOT NULL DEFAULT 'mixed',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS courses(id TEXT PRIMARY KEY,name TEXT NOT NULL,term TEXT NOT NULL DEFAULT 'My course',created_at TEXT DEFAULT CURRENT_TIMESTAMP,owner_id TEXT REFERENCES users(id));
        CREATE TABLE IF NOT EXISTS materials(id TEXT PRIMARY KEY,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,filename TEXT NOT NULL,title TEXT NOT NULL,file_type TEXT NOT NULL,pages INTEGER DEFAULT 0,chunk_count INTEGER DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS chunks(id TEXT PRIMARY KEY,material_id TEXT REFERENCES materials(id) ON DELETE CASCADE,course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,text TEXT NOT NULL,page INTEGER,embedding TEXT,topic TEXT NOT NULL DEFAULT 'Course material');
        CREATE TABLE IF NOT EXISTS stickies(id TEXT PRIMARY KEY,course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,body TEXT NOT NULL,color TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS notebooks(id TEXT PRIMARY KEY,course_id TEXT NOT NULL UNIQUE REFERENCES courses(id) ON DELETE CASCADE,revision TEXT NOT NULL,sections TEXT NOT NULL DEFAULT '[]',updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS practice_sets(id TEXT PRIMARY KEY,course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,topic TEXT NOT NULL,scope TEXT NOT NULL,question_type TEXT NOT NULL,questions TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS practice_attempts(id TEXT PRIMARY KEY,set_id TEXT NOT NULL REFERENCES practice_sets(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,answers TEXT NOT NULL,results TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        ''')
        if 'owner_id' not in {r[1] for r in c.execute('PRAGMA table_info(courses)')}:
            c.execute('ALTER TABLE courses ADD COLUMN owner_id TEXT REFERENCES users(id)')
        c.execute('CREATE INDEX IF NOT EXISTS courses_owner ON courses(owner_id)')
        c.execute('CREATE INDEX IF NOT EXISTS chunks_course ON chunks(course_id)')
init_db()
@app.middleware('http')
async def protections(request: Request, call_next):
    if request.method not in {'GET','HEAD','OPTIONS'} and request.headers.get('origin') not in {None,ORIGIN}:
        return JSONResponse({'detail':'Request origin is not allowed.'},status_code=403)
    size=request.headers.get('content-length','0')
    if size.isdigit() and int(size)>MAX_UPLOAD+65536:
        return JSONResponse({'detail':'Request is too large.'},status_code=413)
    response=await call_next(request)
    response.headers.update({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'})
    return response

def throttle(key,limit,seconds):
    now=int(time.time())
    with db() as c:
        c.execute('BEGIN IMMEDIATE'); c.execute('DELETE FROM rate_limits WHERE expires_at<?',(now,))
        r=c.execute('SELECT count FROM rate_limits WHERE key=?',(key,)).fetchone()
        if r and r[0]>=limit: raise HTTPException(429,'Please pause and try later. The free workspace has a usage limit.')
        c.execute('INSERT INTO rate_limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1',(key,now+seconds))
def password_hash(password,salt=None):
    salt=salt or secrets.token_hex(16)
    return salt+':'+hashlib.scrypt(password.encode(),salt=bytes.fromhex(salt),n=16384,r=8,p=1).hex()
def public_user(r): return {k:r[k] for k in ['id','username','name','note_style','question_type']}
def current_user(request: Request):
    token=request.cookies.get('studyspace_session','')
    with db() as c: r=c.execute('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?',(hashlib.sha256(token.encode()).hexdigest(),int(time.time()))).fetchone()
    if not r: raise HTTPException(401,'Please sign in to your study space.')
    return dict(r)
def session(response,user_id):
    token=secrets.token_urlsafe(32)
    with db() as c:
        c.execute('DELETE FROM sessions WHERE expires_at<?',(int(time.time()),))
        c.execute('INSERT INTO sessions VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),user_id,int(time.time())+SESSION_AGE))
    response.set_cookie('studyspace_session',token,httponly=True,secure=SECURE,samesite='lax',max_age=SESSION_AGE,path='/')
class Credentials(BaseModel):
    username:str=Field(min_length=3,max_length=40,pattern=r'^[A-Za-z0-9_.-]+$')
    password:str=Field(min_length=10,max_length=128)
    name:str=Field(default='Student',min_length=1,max_length=80)
class Profile(BaseModel):
    name:str=Field(min_length=1,max_length=80)
    note_style:Literal['notebook','clean']='notebook'
    question_type:Literal['mcq','subjective','mixed']='mixed'
@app.get('/api/health')
def health(): return {'status':'ok','version':'2.0.0','generation':'browser','paid_ai_enabled':False}
@app.post('/api/auth/register')
def register(data:Credentials,request:Request,response:Response):
    throttle('auth:'+request.client.host,30,3600)
    user_id=uid()
    if not data.name.strip(): raise HTTPException(422,'Enter your name.')
    try:
        with db() as c:
            if c.execute('SELECT count(*) FROM users').fetchone()[0]>=100: raise HTTPException(429,'This free workspace is at its account limit.')
            c.execute('INSERT INTO users(id,username,name,password_hash) VALUES(?,?,?,?)',(user_id,data.username.lower(),data.name.strip(),password_hash(data.password)))
    except sqlite3.IntegrityError: raise HTTPException(409,'That username is taken. Choose another or sign in.')
    session(response,user_id)
    return {'id':user_id,'username':data.username.lower(),'name':data.name.strip(),'note_style':'notebook','question_type':'mixed'}
@app.post('/api/auth/login')
def login(data:Credentials,request:Request,response:Response):
    throttle('auth:'+request.client.host,60,3600)
    with db() as c: r=c.execute('SELECT * FROM users WHERE username=?',(data.username.lower(),)).fetchone()
    stored=r['password_hash'] if r else '00'*16+':'+'00'*64
    if not hmac.compare_digest(password_hash(data.password,stored.split(':')[0]),stored) or not r: raise HTTPException(401,'The username or password is incorrect.')
    session(response,r['id']); return public_user(r)
@app.post('/api/auth/logout')
def logout(request:Request,response:Response):
    with db() as c: c.execute('DELETE FROM sessions WHERE token_hash=?',(hashlib.sha256(request.cookies.get('studyspace_session','').encode()).hexdigest(),))
    response.delete_cookie('studyspace_session',path='/'); return {'ok':True}
@app.get('/api/me')
def me(user=Depends(current_user)): return public_user(user)
@app.patch('/api/me')
def update_profile(data:Profile,user=Depends(current_user)):
    if not data.name.strip(): raise HTTPException(422,'Enter your name.')
    with db() as c: c.execute('UPDATE users SET name=?,note_style=?,question_type=? WHERE id=?',(data.name.strip(),data.note_style,data.question_type,user['id']))
    return {**public_user(user),**data.model_dump(),'name':data.name.strip()}
def own_course(course_id,user):
    with db() as c: r=c.execute('SELECT * FROM courses WHERE id=? AND owner_id=?',(course_id,user['id'])).fetchone()
    if not r: raise HTTPException(404,'Course not found.')
    return dict(r)
class CourseIn(BaseModel):
    name:str=Field(min_length=1,max_length=100)
    term:str=Field(default='My course',max_length=60)
@app.post('/api/courses')
def create_course(data:CourseIn,user=Depends(current_user)):
    if not data.name.strip(): raise HTTPException(422,'Enter a course name.')
    course_id=uid()
    with db() as c:
        if c.execute('SELECT count(*) FROM courses WHERE owner_id=?',(user['id'],)).fetchone()[0]>=15: raise HTTPException(429,'Your free space supports 15 courses.')
        c.execute('INSERT INTO courses(id,name,term,owner_id) VALUES(?,?,?,?)',(course_id,data.name.strip(),data.term.strip(),user['id']))
    return {'id':course_id}
@app.get('/api/dashboard')
def dashboard(user=Depends(current_user)):
    with db() as c:
        courses=[dict(r) for r in c.execute('SELECT id,name,term FROM courses WHERE owner_id=? ORDER BY created_at',(user['id'],))]
        for course in courses:
            course['materials']=[dict(r) for r in c.execute('SELECT * FROM materials WHERE course_id=? ORDER BY created_at,rowid',(course['id'],))]
            n=c.execute('SELECT sections FROM notebooks WHERE course_id=?',(course['id'],)).fetchone()
            course['note_topics']=len(json.loads(n[0])) if n else 0
        attempts=[dict(r) for r in c.execute('SELECT a.id,a.set_id,a.created_at,a.results,p.topic,p.course_id,p.scope FROM practice_attempts a JOIN practice_sets p ON p.id=a.set_id WHERE a.user_id=? ORDER BY a.created_at DESC LIMIT 40',(user['id'],))]
        for a in attempts: a['results']=json.loads(a['results'])
    return {'courses':courses,'attempts':attempts}
class TextIn(BaseModel):
    title:str=Field(min_length=1,max_length=150)
    text:str=Field(min_length=50,max_length=MAX_TEXT)
class URLIn(BaseModel): url:str=Field(min_length=8,max_length=2000)
class PageText(HTMLParser):
    def __init__(self): super().__init__(); self.skip=0; self.parts=[]
    def handle_starttag(self,tag,attrs):
        if tag in {'script','style','nav','footer','noscript'}: self.skip+=1
        if tag in {'p','h1','h2','h3','li','br','div'} and not self.skip: self.parts.append('\n')
    def handle_endtag(self,tag):
        if tag in {'script','style','nav','footer','noscript'}: self.skip=max(0,self.skip-1)
    def handle_data(self,data):
        if not self.skip: self.parts.append(data)
def public_address(host):
    try: addresses=socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)
    except OSError: raise HTTPException(422,"The link's hostname could not be found.")
    if not addresses or any(not ipaddress.ip_address(r[4][0]).is_global for r in addresses): raise HTTPException(422,'Only public internet links can be imported.')
    return addresses[0][4][0]
def fetch_url(url):
    for _ in range(4):
        p=urlsplit(url)
        try: port=p.port
        except ValueError: raise HTTPException(422,'Invalid link port.')
        if p.scheme!='https' or not p.hostname or p.username or p.password or port not in (None,443): raise HTTPException(422,'Use a public HTTPS link without custom ports or login details.')
        ip=public_address(p.hostname); conn=http.client.HTTPSConnection(p.hostname,timeout=15)
        try:
            raw_socket=socket.create_connection((ip,443),timeout=15)
            conn.sock=ssl.create_default_context().wrap_socket(raw_socket,server_hostname=p.hostname)
            conn.request('GET',(p.path or '/')+('?' + p.query if p.query else ''),headers={'User-Agent':'StudySpace/2.0 source-import','Accept-Encoding':'identity'})
            response=conn.getresponse()
            if response.status in {301,302,303,307,308}: url=urljoin(url,response.getheader('Location','')); continue
            if response.status!=200: raise HTTPException(422,'This link could not be read. Upload the file or paste its text instead.')
            content=response.read(MAX_UPLOAD+1)
            if len(content)>MAX_UPLOAD: raise HTTPException(413,'The linked document exceeds 10 MB.')
            return content,response.getheader('Content-Type',''),url
        except (OSError,http.client.HTTPException): raise HTTPException(422,'The link could not be downloaded. Try uploading or pasting its text.')
        finally: conn.close()
    raise HTTPException(422,'This link redirects too many times.')
def extract_file(filename,raw):
    ext=Path(filename).suffix.lower()
    try:
        if ext=='.pdf':
            reader=PdfReader(io.BytesIO(raw))
            if len(reader.pages)>150: raise HTTPException(422,'Split this file into documents of 150 pages or fewer.')
            return [(i+1,p.extract_text() or '') for i,p in enumerate(reader.pages)]
        if ext in {'.docx','.pptx'}:
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                if sum(i.file_size for i in z.infolist())>40*1024*1024: raise HTTPException(413,'This document expands beyond the file limit.')
                if ext=='.pptx':
                    names=sorted([n for n in z.namelist() if re.fullmatch(r'ppt/slides/slide\d+\.xml',n)],key=lambda n:int(re.search(r'slide(\d+)',n)[1]))
                    return [(i+1,'\n'.join(ElementTree.fromstring(z.read(n)).itertext())) for i,n in enumerate(names)]
            d=Document(io.BytesIO(raw)); text='\n'.join(p.text for p in d.paragraphs)
            text+='\n'+'\n'.join(' | '.join(cell.text for cell in row.cells) for t in d.tables for row in t.rows)
            return [(None,text)]
        if ext in {'.txt','.md','.markdown'}: return [(None,raw.decode('utf-8',errors='replace'))]
    except HTTPException: raise
    except Exception: raise HTTPException(422,'This document could not be read. Export a text PDF or paste its text.')
    raise HTTPException(415,'Use PDF, DOCX, PPTX, TXT, or Markdown.')
def add_material(course_id,title,filename,file_type,pages,user):
    own_course(course_id,user)
    if sum(len(t) for _,t in pages)>MAX_TEXT: raise HTTPException(422,'Split this material into smaller files (180,000 text characters each). Nothing was truncated.')
    pieces=[]
    for page,text in pages:
        text=re.sub(r'[ \t]+',' ',text).strip()
        while text:
            end=min(2800,len(text))
            if end<len(text):
                split=max(text.rfind('\n',1600,end),text.rfind('. ',1600,end))
                if split>0: end=split+1
            part,text=text[:end].strip(),text[end:].strip()
            if part: pieces.append((page,part))
    if not pieces or sum(len(t) for _,t in pieces)<50: raise HTTPException(422,'Not enough readable text. For scanned images/PDFs, paste OCR text or upload a text-based document.')
    mid=uid()
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        if c.execute('SELECT count(*) FROM materials m JOIN courses c ON c.id=m.course_id WHERE c.owner_id=?',(user['id'],)).fetchone()[0]>=60: raise HTTPException(429,'Your free account supports 60 materials. Remove an unused material first.')
        total=c.execute('SELECT COALESCE(sum(length(text)),0) FROM chunks').fetchone()[0]
        if total+sum(len(t) for _,t in pieces)>40_000_000: raise HTTPException(429,'Free workspace storage is full. No paid storage will be added.')
        c.execute('INSERT INTO materials(id,course_id,title,filename,file_type,pages,chunk_count) VALUES(?,?,?,?,?,?,?)',(mid,course_id,title[:150],filename[:250],file_type,max((p or 0 for p,_ in pages),default=0),len(pieces)))
        for page,text in pieces: c.execute('INSERT INTO chunks(id,material_id,course_id,text,page,topic) VALUES(?,?,?,?,?,?)',(uid(),mid,course_id,text,page,title[:150]))
    return {'id':mid,'title':title}
@app.post('/api/courses/{course_id}/materials')
def upload(course_id:str,file:UploadFile=File(...),user=Depends(current_user)):
    own_course(course_id,user); throttle('upload:'+user['id'],30,3600); raw=file.file.read(MAX_UPLOAD+1)
    if len(raw)>MAX_UPLOAD: raise HTTPException(413,'Files must be 10 MB or smaller.')
    name=Path(file.filename or 'material.txt').name
    return add_material(course_id,Path(name).stem.replace('_',' '),name,Path(name).suffix.lstrip('.'),extract_file(name,raw),user)
@app.post('/api/courses/{course_id}/text')
def paste_text(course_id:str,data:TextIn,user=Depends(current_user)):
    throttle('upload:'+user['id'],30,3600)
    return add_material(course_id,data.title.strip(),data.title+'.txt','text',[(None,data.text)],user)
@app.post('/api/courses/{course_id}/link')
def import_link(course_id:str,data:URLIn,user=Depends(current_user)):
    own_course(course_id,user); throttle('link:'+user['id'],10,3600)
    raw,mime,url=fetch_url(data.url); filename=urlsplit(url).path.rsplit('/',1)[-1] or 'Linked material'; ext=Path(filename).suffix.lower()
    if 'application/pdf' in mime or ext in {'.pdf','.docx','.pptx'}:
        if 'application/pdf' in mime and ext!='.pdf': filename+='.pdf'
        pages=extract_file(filename,raw)
    elif 'text/' in mime:
        text=raw.decode('utf-8',errors='replace')
        if 'html' in mime: parser=PageText(); parser.feed(text); text=' '.join(parser.parts)
        pages=[(None,text)]
    else: raise HTTPException(422,"This link isn't a readable page or document. Export it and upload the file.")
    return add_material(course_id,filename,url,'link',pages,user)
@app.delete('/api/materials/{material_id}')
def delete_material(material_id:str,user=Depends(current_user)):
    with db() as c: r=c.execute('SELECT course_id FROM materials WHERE id=?',(material_id,)).fetchone()
    if not r: raise HTTPException(404,'Material not found.')
    own_course(r[0],user)
    with db() as c: c.execute('DELETE FROM materials WHERE id=?',(material_id,))
    return {'deleted':True}
def source_bundle(course_id):
    with db() as c: rows=[dict(r) for r in c.execute('SELECT ch.id,ch.text,ch.page,m.title,m.id material_id FROM chunks ch JOIN materials m ON m.id=ch.material_id WHERE ch.course_id=? ORDER BY m.created_at,m.rowid,ch.rowid',(course_id,))]
    return {'revision':hashlib.sha256(json.dumps(rows,sort_keys=True).encode()).hexdigest(),'sources':rows}
@app.get('/api/courses/{course_id}/sources')
def sources(course_id:str,user=Depends(current_user)): own_course(course_id,user); return source_bundle(course_id)
def storage_guard(c, added_bytes):
    used = sum(c.execute(f"SELECT COALESCE(sum(length({column})),0) FROM {table}").fetchone()[0]
               for table,column in [('stickies','body'),('notebooks','sections'),('practice_sets','questions'),('practice_attempts','results'),('practice_attempts','answers')])
    if used + added_bytes > 180_000_000:
        raise HTTPException(429,'The free saved-work allowance is full. Export your work; no paid storage will be added.')

class Section(BaseModel):
    id:str=Field(min_length=1,max_length=100)
    title:str=Field(min_length=3,max_length=180)
    body:str=Field(min_length=80,max_length=16000)
    source_ids:list[str]=Field(min_length=1,max_length=20)
    key_terms:list[str]=Field(default_factory=list,max_length=20)
class NotebookIn(BaseModel):
    revision:str
    sections:list[Section]=Field(max_length=500)
@app.get('/api/courses/{course_id}/notebook')
def notebook(course_id:str,user=Depends(current_user)):
    own_course(course_id,user)
    with db() as c: r=c.execute('SELECT * FROM notebooks WHERE course_id=?',(course_id,)).fetchone()
    bundle=source_bundle(course_id); sections=json.loads(r['sections']) if r else []
    covered={s for section in sections for s in section['source_ids']}
    stale=bool(r and r['revision']!=bundle['revision'])
    return {'sections':sections,'revision':r['revision'] if r else bundle['revision'],'current_revision':bundle['revision'],'stale':stale,'complete':bool(bundle['sources']) and all(s['id'] in covered for s in bundle['sources']) and not stale}
@app.put('/api/courses/{course_id}/notebook')
def save_notebook(course_id:str,data:NotebookIn,user=Depends(current_user)):
    own_course(course_id,user); bundle=source_bundle(course_id)
    if data.revision!=bundle['revision']: raise HTTPException(409,'Your materials changed. Refresh the notebook before continuing.')
    ids={r['id'] for r in bundle['sources']}
    if len({s.id for s in data.sections})!=len(data.sections) or any(not set(s.source_ids)<=ids for s in data.sections): raise HTTPException(422,'Notebook citations must refer to this course.')
    encoded=json.dumps([s.model_dump() for s in data.sections])
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        old=c.execute('SELECT length(sections) FROM notebooks WHERE course_id=?',(course_id,)).fetchone()
        storage_guard(c,len(encoded)-(old[0] if old else 0))
        c.execute('INSERT INTO notebooks(id,course_id,revision,sections) VALUES(?,?,?,?) ON CONFLICT(course_id) DO UPDATE SET revision=excluded.revision,sections=excluded.sections,updated_at=CURRENT_TIMESTAMP',(uid(),course_id,data.revision,encoded))
    return {'saved':True}
class Question(BaseModel):
    id:str=Field(max_length=100)
    kind:Literal['mcq','subjective']
    question:str=Field(min_length=20,max_length=2000)
    options:list[str]=Field(default_factory=list,max_length=4)
    correct_index:int|None=None
    model_answer:str=Field(min_length=15,max_length=5000)
    explanation:str=Field(min_length=20,max_length=5000)
    rubric:list[str]=Field(default_factory=list,max_length=8)
    source_ids:list[str]=Field(min_length=1,max_length=20)
    section_id:str
    @model_validator(mode='after')
    def check_question(self):
        if self.kind=='mcq' and (len(self.options)!=4 or len(set(x.strip().lower() for x in self.options))!=4 or self.correct_index not in range(4)): raise ValueError('MCQs need four distinct options and one correct answer.')
        if self.kind=='subjective' and not self.rubric: raise ValueError('Written questions need marking criteria.')
        forbidden=['the source says the opposite','the source does not connect','which statement best summarizes a key idea about']
        if any(s in (self.question+' '.join(self.options)).lower() for s in forbidden): raise ValueError('Generic placeholder questions are not accepted.')
        return self
class SetIn(BaseModel):
    topic:str=Field(min_length=1,max_length=180)
    scope:Literal['topic','final']
    question_type:Literal['mcq','subjective','mixed']
    revision:str
    questions:list[Question]=Field(min_length=1,max_length=500)
@app.post('/api/courses/{course_id}/practice')
def save_set(course_id:str,data:SetIn,user=Depends(current_user)):
    own_course(course_id,user); n=notebook(course_id,user)
    if n['stale'] or data.revision!=n['current_revision']: raise HTTPException(409,'Update your notes after changing the materials, then create practice.')
    if data.scope=='final' and not n['complete']: raise HTTPException(422,'Complete notes for all materials before creating the final test.')
    sections={s['id']:s for s in n['sections']}
    if len({q.id for q in data.questions})!=len(data.questions) or len({q.question.lower().strip() for q in data.questions})!=len(data.questions): raise HTTPException(422,'Practice questions must be distinct.')
    for q in data.questions:
        if q.section_id not in sections or not set(q.source_ids)<=set(sections[q.section_id]['source_ids']): raise HTTPException(422,'Every question must cite its notebook topic.')
        if data.question_type!='mixed' and q.kind!=data.question_type: raise HTTPException(422,'Questions must match the chosen format.')
    if data.scope=='final' and {q.section_id for q in data.questions}!=set(sections): raise HTTPException(422,'The final test must cover every notebook topic.')
    if data.question_type=='mixed' and {q.kind for q in data.questions}!={'mcq','subjective'}: raise HTTPException(422,'A mixed set needs MCQ and written questions.')
    set_id=uid()
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        storage_guard(c,len(json.dumps([q.model_dump() for q in data.questions])))
        if c.execute('SELECT count(*) FROM practice_sets WHERE course_id=?',(course_id,)).fetchone()[0]>=100: raise HTTPException(429,'This course has reached its free practice-set limit.')
        c.execute('INSERT INTO practice_sets(id,course_id,topic,scope,question_type,questions) VALUES(?,?,?,?,?,?)',(set_id,course_id,data.topic,data.scope,data.question_type,json.dumps([q.model_dump() for q in data.questions])))
    return get_set(set_id,user)
def own_set(set_id,user):
    with db() as c: r=c.execute('SELECT * FROM practice_sets WHERE id=?',(set_id,)).fetchone()
    if not r: raise HTTPException(404,'Practice set not found.')
    own_course(r['course_id'],user)
    return {**dict(r),'questions':json.loads(r['questions'])}
@app.get('/api/practice/{set_id}')
def get_set(set_id:str,user=Depends(current_user)):
    data=own_set(set_id,user); data['questions']=[{k:q[k] for k in ['id','kind','question','options','section_id']} for q in data['questions']]
    return data
@app.get('/api/courses/{course_id}/practice')
def list_sets(course_id:str,user=Depends(current_user)):
    own_course(course_id,user)
    with db() as c: return [dict(r) for r in c.execute('SELECT id,topic,scope,question_type,created_at FROM practice_sets WHERE course_id=? ORDER BY created_at DESC',(course_id,))]
class AnswersIn(BaseModel): answers:dict[str,str|int|None]
@app.post('/api/practice/{set_id}/submit')
def submit_set(set_id:str,data:AnswersIn,user=Depends(current_user)):
    p=own_set(set_id,user)
    if set(data.answers)-{q['id'] for q in p['questions']}: raise HTTPException(422,'Unknown question in your answers.')
    throttle('attempt:'+user['id'],100,3600); results=[]
    for q in p['questions']:
        a=data.answers.get(q['id'])
        if q['kind']=='mcq':
            if a is not None and (type(a) is not int or a not in range(4)): raise HTTPException(422,'Select a valid answer option.')
            score=1 if a==q['correct_index'] else 0; verdict='correct' if score else 'skipped' if a is None else 'incorrect'
        else:
            if a is not None and (not isinstance(a,str) or len(a)>6000): raise HTTPException(422,'Written answers must be 6,000 characters or fewer.')
            score=None if a and a.strip() else 0; verdict='needs_review' if score is None else 'skipped'
        results.append({**q,'answer':a,'score':score,'verdict':verdict,'feedback':q['explanation']})
    attempt_id=uid()
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        storage_guard(c,len(json.dumps(data.answers))+len(json.dumps(results)))
        c.execute('INSERT INTO practice_attempts(id,set_id,user_id,answers,results) VALUES(?,?,?,?,?)',(attempt_id,set_id,user['id'],json.dumps(data.answers),json.dumps(results)))
    return {'id':attempt_id,'results':results}
class Review(BaseModel):
    question_id:str
    score:float=Field(ge=0,le=1)
    feedback:str=Field(min_length=20,max_length=5000)
    missing_points:list[str]=Field(default_factory=list,max_length=10)
class ReviewsIn(BaseModel): reviews:list[Review]=Field(min_length=1,max_length=100)
@app.patch('/api/attempts/{attempt_id}/review')
def save_review(attempt_id:str,data:ReviewsIn,user=Depends(current_user)):
    with db() as c:
        r=c.execute('SELECT * FROM practice_attempts WHERE id=? AND user_id=?',(attempt_id,user['id'])).fetchone()
        if not r: raise HTTPException(404,'Attempt not found.')
        results=json.loads(r['results']); by_id={r['id']:r for r in results}
        for review in data.reviews:
            q=by_id.get(review.question_id)
            if not q or q['kind']!='subjective' or q['verdict']!='needs_review': raise HTTPException(422,'Only an ungraded written answer can be reviewed.')
            q.update(score=review.score,feedback=review.feedback,missing_points=review.missing_points,verdict='correct' if review.score>=0.9 else 'partial' if review.score>0 else 'incorrect',assessment='Browser AI feedback; practice estimate')
        c.execute('UPDATE practice_attempts SET results=? WHERE id=?',(json.dumps(results),attempt_id))
    return {'id':attempt_id,'results':results}
@app.get('/api/export')
def export(user=Depends(current_user)):
    data=dashboard(user)
    for course in data['courses']:
        course['stickies']=stickies(course['id'],user)
        course['sources']=source_bundle(course['id']); course['notebook']=notebook(course['id'],user)
        with db() as c: course['practice_sets']=[dict(r) for r in c.execute('SELECT * FROM practice_sets WHERE course_id=?',(course['id'],))]
    with db() as c:
        data['attempts']=[dict(r) for r in c.execute('SELECT a.* FROM practice_attempts a WHERE a.user_id=? ORDER BY a.created_at',(user['id'],))]
        for a in data['attempts']:
            a['answers']=json.loads(a['answers']); a['results']=json.loads(a['results'])
        tables={r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'attempts' in tables:
            data['legacy_attempts']=[dict(r) for r in c.execute('SELECT a.* FROM attempts a JOIN courses c ON c.id=a.course_id WHERE c.owner_id=?',(user['id'],))]
    return {'profile':public_user(user),**data}

class LegacyClaim(BaseModel):
    code: str = Field(min_length=20,max_length=200)
@app.post('/api/me/restore-legacy')
def restore_legacy(data:LegacyClaim,user=Depends(current_user)):
    throttle('claim:'+user['id'],5,3600)
    expected=os.environ.get('LEGACY_CLAIM_HASH','')
    if not expected or not hmac.compare_digest(hashlib.sha256(data.code.strip().encode()).hexdigest(),expected):
        raise HTTPException(403,'The restore code is incorrect.')
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        if c.execute("SELECT 1 FROM settings WHERE key='legacy_claimed'").fetchone():
            raise HTTPException(409,'The original workspace has already been restored.')
        count=c.execute('UPDATE courses SET owner_id=? WHERE owner_id IS NULL',(user['id'],)).rowcount
        c.execute("INSERT INTO settings VALUES('legacy_claimed',?)",(user['id'],))
    return {'restored_courses':count}

class Sticky(BaseModel):
    body:str=Field(min_length=1,max_length=6000)
    color:Literal['lemon','mint','lilac']='lemon'

@app.get('/api/courses/{course_id}/stickies')
def stickies(course_id:str,user=Depends(current_user)):
    own_course(course_id,user)
    with db() as c:
        return [dict(r) for r in c.execute('SELECT id,body,color FROM stickies WHERE course_id=? ORDER BY rowid DESC',(course_id,))]

@app.post('/api/courses/{course_id}/stickies')
@app.put('/api/courses/{course_id}/stickies/{note_id}')
def write_sticky(course_id:str,data:Sticky,note_id:str|None=None,user=Depends(current_user)):
    own_course(course_id,user)
    if not data.body.strip(): raise HTTPException(422,'Write something first.')
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        if note_id is None:
            storage_guard(c,len(data.body))
            c.execute('INSERT INTO stickies VALUES(?,?,?,?)',(uid(),course_id,data.body,data.color))
        else:
            old=c.execute('SELECT length(body) FROM stickies WHERE course_id=? AND id=?',(course_id,note_id)).fetchone()
            if not old: raise HTTPException(404,'Note not found.')
            storage_guard(c,len(data.body)-old[0])
            c.execute('UPDATE stickies SET body=?,color=? WHERE course_id=? AND id=?',(data.body,data.color,course_id,note_id))
    return stickies(course_id,user)

@app.delete('/api/courses/{course_id}/stickies/{note_id}')
def delete_sticky(course_id:str,note_id:str,user=Depends(current_user)):
    own_course(course_id,user)
    with db() as c:
        c.execute('DELETE FROM stickies WHERE course_id=? AND id=?',(course_id,note_id))
    return stickies(course_id,user)
