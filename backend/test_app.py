import importlib
import json
import os
import sqlite3
import tempfile
from pathlib import Path
from unittest.mock import patch
import pytest
from fastapi.testclient import TestClient

@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv('STUDYSPACE_DB',str(tmp_path/'test.db'))
    monkeypatch.setenv('PUBLIC_ORIGIN','http://localhost:5173')
    import app
    importlib.reload(app)
    return app

def account(app,name):
    client=TestClient(app.app)
    r=client.post('/api/auth/register',json={'username':name,'name':name,'password':'a-long-test-password'})
    assert r.status_code==200,r.text
    assert 'HttpOnly' in r.headers['set-cookie']
    return client,r.json()

def course(client):
    r=client.post('/api/courses',json={'name':'Cell biology'})
    assert r.status_code==200,r.text
    cid=r.json()['id']
    r=client.post(f'/api/courses/{cid}/text',json={'title':'Respiration','text':'Glycolysis occurs in the cytoplasm and produces two ATP per glucose molecule. The Krebs cycle occurs in the mitochondrial matrix. Oxygen is the final electron acceptor in the electron transport chain.'})
    assert r.status_code==200,r.text
    return cid,r.json()['id']

def notes(client,cid):
    bundle=client.get(f'/api/courses/{cid}/sources').json()
    sections=[{'id':'topic-'+str(i),'title':'Energy from glucose','body':'## Glycolysis\nGlycolysis occurs in the cytoplasm. It breaks glucose down and produces a net gain of two ATP. Oxygen accepts electrons at the end of the electron transport chain.','key_terms':['ATP'],'source_ids':[s['id']]} for i,s in enumerate(bundle['sources'])]
    r=client.put(f'/api/courses/{cid}/notebook',json={'revision':bundle['revision'],'sections':sections})
    assert r.status_code==200,r.text
    return bundle,sections

def question(section,kind='mcq'):
    return {'id':'q-'+kind,'kind':kind,'question':'Where does glycolysis take place in a eukaryotic cell?','options':['Cytoplasm','Mitochondrial matrix','Nucleus','Inner mitochondrial membrane'] if kind=='mcq' else [],'correct_index':0 if kind=='mcq' else None,'model_answer':'Glycolysis occurs in the cytoplasm.','explanation':'Glycolysis takes place in the cytoplasm; the Krebs cycle is in the mitochondrial matrix.','rubric':['Identifies the cytoplasm','Distinguishes glycolysis from the Krebs cycle'] if kind=='subjective' else [],'source_ids':section['source_ids'],'section_id':section['id']}

def test_tenant_isolation_and_auth(env):
    a,ua=account(env,'alice'); b,ub=account(env,'bob')
    cid,mid=course(a)
    assert len(a.get('/api/dashboard').json()['courses'])==1
    assert b.get('/api/dashboard').json()['courses']==[]
    for route in ['sources','notebook','practice']:
        assert b.get(f'/api/courses/{cid}/{route}').status_code==404
    assert b.delete(f'/api/materials/{mid}').status_code==404
    assert b.post(f'/api/courses/{cid}/text',json={'title':'No','text':'x'*80}).status_code==404
    assert TestClient(env.app).get('/api/dashboard').status_code==401
    assert a.post('/api/courses',json={'name':'CSRF'},headers={'origin':'https://evil.example'}).status_code==403
    assert a.post('/api/auth/logout').status_code==200
    assert a.get('/api/me').status_code==401
    assert a.post('/api/auth/login',json={'username':'alice','password':'a-long-test-password'}).status_code==200
    assert a.get('/api/me').json()['id']==ua['id']

def test_full_notes_practice_grading_and_persistence(env):
    a,user=account(env,'alice'); cid,mid=course(a); bundle,sections=notes(a,cid)
    assert a.get(f'/api/courses/{cid}/notebook').json()['complete']
    questions=[question(sections[0]),question(sections[0],'subjective')]
    questions[1]['question']='Explain where glycolysis occurs and how its location differs from the Krebs cycle.'
    payload={'topic':'Respiration','scope':'final','question_type':'mixed','revision':bundle['revision'],'questions':questions}
    r=a.post(f'/api/courses/{cid}/practice',json=payload); assert r.status_code==200,r.text
    quiz=r.json(); sid=quiz['id']
    assert 'correct_index' not in quiz['questions'][0]
    assert 'model_answer' not in quiz['questions'][1]
    a.post('/api/auth/logout'); a.post('/api/auth/login',json={'username':'alice','password':'a-long-test-password'})
    assert a.get(f'/api/practice/{sid}').status_code==200
    r=a.post(f'/api/practice/{sid}/submit',json={'answers':{'q-mcq':1,'q-subjective':'Glycolysis is in the cytoplasm, while the Krebs cycle is in the mitochondrial matrix.'}})
    assert r.status_code==200,r.text
    attempt=r.json(); assert attempt['results'][0]['score']==0
    assert attempt['results'][0]['correct_index']==0
    assert attempt['results'][1]['verdict']=='needs_review'
    r=a.patch(f"/api/attempts/{attempt['id']}/review",json={'reviews':[{'question_id':'q-mcq','score':1,'feedback':'Trying to forge the multiple choice result.'}]})
    assert r.status_code==422
    r=a.patch(f"/api/attempts/{attempt['id']}/review",json={'reviews':[{'question_id':'q-subjective','score':0.75,'feedback':'The locations are correct. Include the net ATP yield to make your explanation complete.','missing_points':['ATP yield']}]})
    assert r.status_code==200,r.text
    assert r.json()['results'][1]['verdict']=='partial'
    assert a.get('/api/dashboard').json()['attempts'][0]['results'][0]['score']==0
    b,_=account(env,'bob')
    assert b.get(f'/api/practice/{sid}').status_code==404
    assert b.post(f'/api/practice/{sid}/submit',json={'answers':{}}).status_code==404
    assert b.patch(f"/api/attempts/{attempt['id']}/review",json={'reviews':[{'question_id':'q-subjective','score':1,'feedback':'Must not modify another user attempt.'}]}).status_code==404
    export=a.get('/api/export').json(); assert export['profile']['username']=='alice'; assert 'password_hash' not in str(export)

def test_stale_notes_no_placeholders_and_uncovered_final(env):
    a,_=account(env,'alice'); cid,mid=course(a); bundle,sections=notes(a,cid)
    q=question(sections[0]);q['options'][1]='The source says the opposite: Glycolysis.'
    payload={'topic':'Respiration','scope':'topic','question_type':'mcq','revision':bundle['revision'],'questions':[q]}
    assert a.post(f'/api/courses/{cid}/practice',json=payload).status_code==422
    a.post(f'/api/courses/{cid}/text',json={'title':'Second source','text':'Photosynthesis uses light energy to convert carbon dioxide and water into glucose and oxygen.'})
    n=a.get(f'/api/courses/{cid}/notebook').json(); assert n['stale'] and not n['complete']
    payload['questions']=[question(sections[0])]
    assert a.post(f'/api/courses/{cid}/practice',json=payload).status_code==409
    assert a.put(f'/api/courses/{cid}/notebook',json={'revision':bundle['revision'],'sections':sections}).status_code==409
    new=a.get(f'/api/courses/{cid}/sources').json()
    a.put(f'/api/courses/{cid}/notebook',json={'revision':new['revision'],'sections':sections})
    payload.update(scope='final',revision=new['revision'])
    assert a.post(f'/api/courses/{cid}/practice',json=payload).status_code==422

def test_ssrf_rejection_and_limits(env):
    a,_=account(env,'alice');cid,_=course(a)
    for url in ['http://example.com','https://127.0.0.1','https://169.254.169.254/','https://[::1]/','https://user:pass@example.com','https://example.com:8080']:
        assert a.post(f'/api/courses/{cid}/link',json={'url':url}).status_code==422
    assert a.post(f'/api/courses/{cid}/text',json={'title':'x','text':'x'*180001}).status_code==422
    assert a.post(f'/api/courses/{cid}/materials',files={'file':('image.png',b'not an image','image/png')}).status_code==415
    assert a.get('/api/health').json()['paid_ai_enabled'] is False

def test_legacy_courses_remain_private_not_first_signup(env):
    with env.db() as c:
        c.execute("INSERT INTO courses(id,name,term) VALUES('legacy','Old shared materials','Legacy')")
    a,_=account(env,'alice')
    assert a.get('/api/dashboard').json()['courses']==[]
    assert a.get('/api/courses/legacy/sources').status_code==404
    with env.db() as c: assert c.execute("SELECT owner_id FROM courses WHERE id='legacy'").fetchone()[0] is None

def test_profile_preferences(env):
    a,_=account(env,'alice')
    r=a.patch('/api/me',json={'name':'Pragya','note_style':'clean','question_type':'subjective'})
    assert r.status_code==200
    assert a.get('/api/me').json()['name']=='Pragya'
    assert a.patch('/api/me',json={'name':'   '}).status_code==422

def test_legacy_restore_is_secret_and_single_use(env,monkeypatch):
    import hashlib
    code='test-only-private-restore-code'
    monkeypatch.setenv('LEGACY_CLAIM_HASH',hashlib.sha256(code.encode()).hexdigest())
    with env.db() as c: c.execute("INSERT INTO courses(id,name,term) VALUES('legacy','Original materials','Legacy')")
    a,_=account(env,'alice'); b,_=account(env,'bob')
    assert b.post('/api/me/restore-legacy',json={'code':'a-wrong-restore-code-123'}).status_code==403
    assert a.post('/api/me/restore-legacy',json={'code':code}).json()['restored_courses']==1
    assert a.get('/api/courses/legacy/sources').status_code==200
    assert b.post('/api/me/restore-legacy',json={'code':code}).status_code==409
    assert b.get('/api/courses/legacy/sources').status_code==404

def test_private_stickies(env):
    a,_=account(env,'amy')
    b,_=account(env,'bob')
    cid,_=course(a)
    url=f'/api/courses/{cid}/stickies'
    note=a.post(url,json={'body':'Review fetch'}).json()[0]
    path=url+'/'+note['id']
    assert b.get(url).status_code in (403,404)
    assert b.delete(path).status_code in (403,404)
    assert a.put(path,json={'body':'Review decode','color':'mint'}).json()[0]['color']=='mint'
    assert a.get('/api/export').json()['courses'][0]['stickies'][0]['body']=='Review decode'
    assert a.delete(path).json()==[]
