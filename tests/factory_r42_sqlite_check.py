"""Isolated real SQLite tests for R42. Never touches seller databases."""
import asyncio, copy, importlib.util, json, sys, types
from pathlib import Path
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, Session
from fastapi import HTTPException
base=declarative_base(); dbmod=types.ModuleType('database');dbmod.Base=base;dbmod.get_db=lambda:None;dbmod.tenant_id=lambda:1
services=types.ModuleType('services');services.inventory_service=types.SimpleNamespace();services.alert_service=types.SimpleNamespace()
sys.modules.update(database=dbmod,models=types.ModuleType('models'),services=services)
spec=importlib.util.spec_from_file_location('factory_r42_test',Path(__file__).resolve().parents[1]/'backend'/'factory_api.py');f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f);f.with_catalog=lambda db,r:r
engine=create_engine('sqlite:///:memory:');base.metadata.create_all(engine)
class Request:
    def __init__(self,body):self.body=body
    async def stream(self):yield json.dumps(self.body).encode()
def save(db,state):return asyncio.run(f.save(Request(state),db))
def expect(db,call,msg):
    try:call()
    except HTTPException as e:assert msg.lower() in e.detail.lower(),e.detail;db.rollback()
    else:raise AssertionError('Expected failure: '+msg)
def design(id,batches=None):return dict(id=id,name='Test',sku='',date='2026-11-30',fabric='Cotton',finish='Plain',shade='Blue',ref='',meters=2,width=44,swatch='blue',photo='',batches=batches or [])
def batch(id):return dict(id=id,date='2026-11-30',sizes=['S'],purchases=[],issues=[],cut=None,jobs=[],qc=None,transfer=None)
with Session(engine) as db:
    s=save(db,dict(revision=0,designs=[design('D-one',[batch('B-one')]),design('D-two')]))
    assert s['designs'][1]['display_id']=='DS-000002'
    expect(db,lambda:f.delete_empty(f.DeleteEmpty(revision=s['revision'],design_id='D-one'),db),'empty production batches')
    expect(db,lambda:f.delete_empty(f.DeleteEmpty(revision=0,design_id='D-two'),db),'changed in another tab')
    s=f.delete_empty(f.DeleteEmpty(revision=s['revision'],design_id='D-two'),db)
    s=f.delete_empty(f.DeleteEmpty(revision=s['revision'],design_id='D-one',batch_id='B-one'),db)
    s['designs'].append(design('D-three',[batch('B-two')]))
    s=save(db,s);assert s['designs'][1]['display_id']=='DS-000003';assert s['designs'][1]['batches'][0]['display_id']=='PB-000002'
    bad=copy.deepcopy(s);bad['designs'].append(design('D-two'));expect(db,lambda:save(db,bad),'cannot be reused')
    p=s['designs'][1]['batches'][0];p['purchases']=[dict(date='2026-11-30',supplier='Party',lot='LOT',finish='Plain',meters=20,rate=100)];p['issues']=[dict(date='2026-11-30',master='Master',lot='LOT',meters=15)];p['cut']=dict(date='2026-11-30',master='Master',meters=10,consumption=1,waste=0,ratio=[1],actual=[10]);p['jobs']=[dict(date='2026-11-30',worker='W',operation='Stitching',qty=10,rate=25)];p['qc']=dict(date='2026-11-30',accepted=[10],rejected=[0],extra=0);s=save(db,s)
    def change(fn):
        t=copy.deepcopy(s);fn(t['designs'][1]['batches'][0]);return lambda:save(db,t)
    expect(db,change(lambda b:b['purchases'][0].update(meters=10)),'exceeds lot balance')
    expect(db,change(lambda b:b.update(cut=dict(b['cut'],meters=9))),'cutting is locked')
    expect(db,change(lambda b:b['jobs'][0].update(rate=26)),'job work is locked')
    expect(db,lambda:f.delete_empty(f.DeleteEmpty(revision=s['revision'],design_id='D-three',batch_id='B-two'),db),'dependent production')
    s=change(lambda b:b['purchases'][0].update(rate=120))();assert s['designs'][1]['batches'][0]['purchases'][0]['rate']==120
    # Reverse-order corrections; invoice linkage blocks removing its lot.
    for key,empty in [('qc',None),('jobs',[]),('cut',None),('issues',[])]:s=change(lambda b:b.update({key:empty}))()
    att=f.FactoryAttachment(id='a'*32,scope='D-three:B-two:invoice:'+f.invoice_token('LOT'),filename='invoice.pdf',mime='application/pdf',size=1,created='2026-11-30',content=b'x');db.add(att);db.commit()
    expect(db,change(lambda b:b.update(purchases=[])),'invoice exists')
    f.remove_attachment('a'*32,db);s=change(lambda b:b.update(purchases=[]))()
    s=f.delete_empty(f.DeleteEmpty(revision=s['revision'],design_id='D-three',batch_id='B-two'),db)
    s=f.delete_empty(f.DeleteEmpty(revision=s['revision'],design_id='D-three'),db)
    assert len(s['designs'])==1
    # Simulate an already-posted batch directly in the isolated fixture, not a real stock transfer.
    transferred=batch('B-locked');transferred['purchases']=[dict(date='2026-11-30',supplier='Party',lot='LOCK',finish='Plain',meters=20,rate=100)];transferred['issues']=[dict(date='2026-11-30',master='Master',lot='LOCK',meters=15)];transferred['cut']=dict(date='2026-11-30',master='Master',meters=10,consumption=1,waste=0,ratio=[1],actual=[10]);transferred['jobs']=[dict(date='2026-11-30',worker='W',operation='Stitching',qty=10,rate=25)];transferred['qc']=dict(date='2026-11-30',accepted=[10],rejected=[0],extra=0);transferred['transfer']=dict(date='2026-11-30',sku='SKU',qty=[10],cost=125)
    d=design('D-locked',[transferred]);d['sku']='SKU';row=f.start(db);ds=[f.Design.model_validate(x) for x in s['designs']]+[f.Design.model_validate(d)];f.assign_display_ids(ds,retired=['DS-000003','PB-000002']);f.store(row,ds);s=f.response(row);db.commit()
    changed=copy.deepcopy(s);changed['designs'][-1]['batches'][0]['purchases'][0]['rate']=101;expect(db,lambda:save(db,changed),'transferred batch')
    expect(db,lambda:f.delete_empty(f.DeleteEmpty(revision=s['revision'],design_id='D-locked',batch_id='B-locked'),db),'transferred batches')
    f.tenant_id=lambda:None;expect(db,lambda:f.delete_empty(f.DeleteEmpty(revision=s['revision'],design_id='D-one'),db),'authentication')
print('PASS: real SQLite revision checks, valid correction, dependencies, invoice protection, empty deletion, retired IDs, seller authentication')
