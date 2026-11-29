"""Factory pilot API against actual seller-scoped SQLite databases."""
import sys
from pathlib import Path
from datetime import datetime, timezone
from copy import deepcopy
import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
import database, models, factory_api, business_models

@pytest.fixture
def factory(tmp_path,monkeypatch):
    monkeypatch.setattr(database,'SELLER_DB_ROOT',tmp_path/'sellers')
    app=FastAPI();app.include_router(factory_api.router)
    @app.middleware('http')
    async def scope(request:Request,call_next):
        # Test-only identity; production uses Clerk middleware, not this header.
        seller=request.headers.get('x-test-seller')
        if seller:
            with database.tenant_scope(seller):return await call_next(request)
        return await call_next(request)
    for seller in ('9001','9002'):
        with database.tenant_scope(seller),database.SessionLocal() as db:
            p=models.Product(sku='DESIGN-PINK',name='Design');db.add(p);db.flush()
            for size in ('S','M'):
                db.add(models.Variant(product_id=p.id,size=size,variant_code='DESIGN-PINK-'+size,current_stock=10,last_counted_at=datetime.now(timezone.utc)))
            db.commit()
    with TestClient(app) as c:yield c
    for k,e in list(database._tenant_engines.items()):
        if str(tmp_path) in k:e.dispose();database._tenant_engines.pop(k)

def body():
    date='2026-11-29'
    return {'revision':0,'designs':[{'id':'D-test','name':'Pink','sku':'DESIGN-PINK','date':date,'fabric':'Cotton','finish':'Printed','shade':'Pink','ref':'','meters':2,'width':44,'swatch':'pink','photo':'','batches':[{'id':'B-test','date':date,'purchases':[{'date':date,'supplier':'Party','lot':'L1','finish':'Printed','meters':300,'rate':120}],'issues':[{'date':date,'master':'Master','lot':'L1','meters':300}],'cut':{'date':date,'master':'Master','meters':300,'consumption':1.5,'waste':0,'ratio':[0,2,3,0,0,0],'actual':[0,80,120,0,0,0]},'jobs':[{'date':date,'worker':'Worker','operation':'Stitching','qty':200,'rate':65}],'qc':{'accepted':[0,80,118,0,0,0],'rejected':[0,0,2,0,0,0],'extra':1000},'transfer':None}]}]}
A={'x-test-seller':'9001'};B={'x-test-seller':'9002'}
def stocks(seller):
    with database.tenant_scope(seller),database.SessionLocal() as db:
        return {v.size:v.current_stock for v in db.query(models.Variant).all()},db.query(models.InventoryTransaction).count()
def post(c,rev=1):return c.post('/api/factory/transfer',headers=A,json={'revision':rev,'design_id':'D-test','batch_id':'B-test','sku':'DESIGN-PINK'})

def test_persist_transfer_isolation_and_duplicate(factory):
    c=factory
    assert c.get('/api/factory/state').status_code==401
    r=c.put('/api/factory/state',headers=A,json=body());assert r.status_code==200,r.text
    assert c.get('/api/factory/state',headers=A).json()['designs'][0]['name']=='Pink'
    assert c.get('/api/factory/state',headers=B).json()['designs']==[]
    assert stocks('9001')==({'S':10,'M':10},0)
    r=post(c);assert r.status_code==200,r.text
    assert stocks('9001')==({'S':90,'M':128},2)
    assert stocks('9002')==({'S':10,'M':10},0)
    assert post(c,2).status_code==409
    x=r.json();x.pop('catalog',None);x['designs'][0]['batches'][0]['qc']['extra']=2
    assert c.put('/api/factory/state',headers=A,json=x).status_code==409
    assert stocks('9001')==({'S':90,'M':128},2)

def test_stale_and_invalid(factory):
    c=factory;x=body();x['designs'][0]['batches'][0]['issues'][0]['meters']=301
    assert c.put('/api/factory/state',headers=A,json=x).status_code==422
    x=body();x['designs'][0]['batches'][0]['qc']['accepted'][1]=81
    assert c.put('/api/factory/state',headers=A,json=x).status_code==422
    x=body();assert c.put('/api/factory/state',headers=A,json=x).status_code==200
    assert c.put('/api/factory/state',headers=A,json=x).status_code==409
    assert stocks('9001')==({'S':10,'M':10},0)

def test_missing_size_and_forged_transfer(factory):
    c=factory;x=body();b=x['designs'][0]['batches'][0];b['transfer']={'date':'2026-11-29','sku':'DESIGN-PINK','qty':[0]*6,'cost':0}
    assert c.put('/api/factory/state',headers=A,json=x).status_code==409
    x=body();b=x['designs'][0]['batches'][0];b['cut']['actual']=[0,80,119,1,0,0];b['qc']['accepted']=[0,80,117,1,0,0]
    assert c.put('/api/factory/state',headers=A,json=x).status_code==200
    assert post(c).status_code==409
    assert stocks('9001')==({'S':10,'M':10},0)

def test_partial_qc_block(factory):
    x=body();x['designs'][0]['batches'][0]['qc']['accepted'][2]=100
    assert factory.put('/api/factory/state',headers=A,json=x).status_code==200
    assert post(factory).status_code==409
    assert stocks('9001')==({'S':10,'M':10},0)

def test_r34_attachments(factory):
    from PIL import Image
    from io import BytesIO
    out=BytesIO();Image.new('RGB',(640,480),'green').save(out,'PNG');raw=out.getvalue()
    c=factory
    assert c.get('/api/factory/attachments').status_code==401
    assert c.post('/api/factory/attachments?filename=sample.png',headers=A,content=b'not image').status_code==422
    assert c.post('/api/factory/attachments?scope=D-test&filename=sample.png',headers=A,content=raw).status_code==404
    assert c.put('/api/factory/state',headers=A,json=body()).status_code==200
    r=c.post('/api/factory/attachments?scope=D-test:B-test:cutting&filename=sample.png',headers=A,content=raw);assert r.status_code==200,r.text
    key=r.json()['id'];url='/api/factory/attachments/'+key
    assert c.get(url,headers=A).content==raw
    assert c.get(url,headers=A).headers['content-disposition'].startswith('inline')
    assert c.get(url+'?download=true',headers=A).headers['content-disposition'].startswith('attachment')
    thumb=c.get(url+'?thumbnail=true',headers=A);assert thumb.status_code==200
    assert Image.open(BytesIO(thumb.content)).width==320
    assert c.get(url,headers=B).status_code==404
    assert c.delete(url,headers=B).status_code==404
    assert c.get('/api/factory/attachments?scope=D-test:B-test:cutting',headers=A).json()['items'][0]['id']==key
    assert c.get('/api/factory/attachments',headers=A).json()['items']==[]
    assert c.get('/api/factory/state',headers=A).json()['revision']==1
    assert c.delete(url,headers=A).status_code==200
    assert c.get(url,headers=A).status_code==404

def test_r35_summary_live_and_seller_scoped(factory):
    c=factory
    assert c.get('/api/factory/summary').status_code==401
    empty={'designs':0,'active_batches':0,'purchased_meters':0,'cut_pieces':0,'ready_pieces':0,'transferred_pieces':0}
    assert c.get('/api/factory/summary',headers=A).json()==empty
    assert c.put('/api/factory/state',headers=A,json=body()).status_code==200
    summary={'designs':1,'active_batches':1,'purchased_meters':300,'cut_pieces':200,'ready_pieces':198,'transferred_pieces':0}
    assert c.get('/api/factory/summary',headers=A).json()==summary
    assert c.get('/api/factory/summary',headers=B).json()==empty
    assert post(c).status_code==200
    summary.update(active_batches=0,ready_pieces=0,transferred_pieces=198)
    assert c.get('/api/factory/summary',headers=A).json()==summary
    assert c.get('/api/factory/summary',headers=B).json()==empty

def test_r37_custom_sizes_and_legacy(factory):
    c=factory;x=body();d=x['designs'][0];d.update(supplier='Fabric Party',sample_lot='S-42');b=d['batches'][0]
    b.update(sizes=['M','S']);b['cut'].update(ratio=[3,2],actual=[120,80]);b['qc'].update(accepted=[118,80],rejected=[2,0]);
    bad=deepcopy(x);bad['designs'][0]['batches'][0]['sizes']=['M','M'];assert c.put('/api/factory/state',headers=A,json=bad).status_code==422
    bad=deepcopy(x);bad['designs'][0]['batches'][0]['qc']['accepted']=[118];assert c.put('/api/factory/state',headers=A,json=bad).status_code==422
    r=c.put('/api/factory/state',headers=A,json=x);assert r.status_code==200,r.text
    x=r.json();x.pop('catalog',None);assert x['designs'][0]['supplier']=='Fabric Party';assert x['designs'][0]['sample_lot']=='S-42'
    bad=deepcopy(x);bad['designs'][0]['batches'][0]['sizes']=['S','M'];assert c.put('/api/factory/state',headers=A,json=bad).status_code==409
    assert post(c).status_code==200;assert stocks('9001')==({'S':90,'M':128},2)
    # A true R36 stored document does not have new fields. Read it and post unchanged.
    old=body()['designs'];import json
    with database.tenant_scope('9002'),database.SessionLocal() as db:
        db.add(factory_api.FactoryState(id=1,revision=1,payload=json.dumps(old)));db.commit()
    legacy=c.get('/api/factory/state',headers=B).json();legacy.pop('catalog',None);assert legacy['designs'][0]['batches'][0]['sizes']==list(factory_api.SIZES)
    assert c.put('/api/factory/state',headers=B,json=legacy).status_code==200

def test_r37_purchase_invoice_preview_and_scope(factory):
    c=factory;assert c.put('/api/factory/state',headers=A,json=body()).status_code==200
    query={'design_id':'D-test','batch_id':'B-test','lot':'L1'}
    scope=c.get('/api/factory/invoice-scope',params=query,headers=A).json()['scope']
    assert c.get('/api/factory/invoice-scope',params=query,headers=B).status_code==404
    assert c.get('/api/factory/invoice-scope',params={**query,'lot':'missing'},headers=A).status_code==404
    raw=b'%PDF-1.4\n% test invoice\n%%EOF';r=c.post('/api/factory/attachments',params={'scope':scope,'filename':'invoice.pdf'},content=raw,headers=A);assert r.status_code==200,r.text
    url='/api/factory/attachments/'+r.json()['id'];view=c.get(url,headers=A);assert view.content==raw and view.headers['content-disposition'].startswith('inline');assert c.get(url+'?download=true',headers=A).headers['content-disposition'].startswith('attachment');assert c.get(url,headers=B).status_code==404
    old=c.post('/api/factory/attachments',params={'scope':'workspace','filename':'old.pdf'},content=raw,headers=A);assert old.status_code==200
    assert [f['id'] for f in c.get('/api/factory/legacy-attachments',headers=A).json()['items']]==[old.json()['id']]
    assert c.get('/api/factory/legacy-attachments',headers=B).json()['items']==[]

def test_r37_numeric_size_stock_transfer(factory):
    with database.tenant_scope('9001'),database.SessionLocal() as db:
        p=db.query(models.Product).filter_by(sku='DESIGN-PINK').one()
        for size in ('28','30','32'):
            db.add(models.Variant(product_id=p.id,size=size,variant_code='DESIGN-PINK-'+size,current_stock=5,last_counted_at=datetime.now(timezone.utc)))
        db.commit()
    x=body();b=x['designs'][0]['batches'][0];b.update(sizes=['28','30','32']);b['cut'].update(ratio=[1,2,1],actual=[50,100,50]);b['qc'].update(accepted=[49,100,49],rejected=[1,0,1]);r=factory.put('/api/factory/state',headers=A,json=x);assert r.status_code==200,r.text
    assert post(factory).status_code==200
    assert stocks('9001')==({'S':10,'M':10,'28':54,'30':105,'32':54},3)
    assert post(factory,2).status_code==409


def test_r38_stable_display_ids(factory):
    c=factory; x=body();x['designs'][0]['display_id']='DS-999999';x['designs'][0]['batches'][0]['display_id']='PB-999999'
    r=c.put('/api/factory/state',headers=A,json=x);assert r.status_code==200,r.text
    x=r.json();x.pop('catalog',None);first=x['designs'][0];assert first['display_id']=='DS-000001';assert first['batches'][0]['display_id']=='PB-000001'
    new=deepcopy(first);new['id']='D-new';new['batches'][0]['id']='B-new';new['name']='Second';x['designs'].insert(0,new)
    r=c.put('/api/factory/state',headers=A,json=x);assert r.status_code==200,r.text
    x=r.json();assert [d['display_id'] for d in x['designs']]==['DS-000002','DS-000001'];assert [d['batches'][0]['display_id'] for d in x['designs']]==['PB-000002','PB-000001']
    assert c.post('/api/factory/transfer',headers=A,json={'revision':2,'design_id':'D-test','batch_id':'B-test','sku':'DESIGN-PINK'}).status_code==200
    x=c.get('/api/factory/state',headers=A).json();x.pop('catalog',None);assert x['designs'][1]['display_id']=='DS-000001'
    assert c.put('/api/factory/state',headers=A,json=x).status_code==200


def test_r38_seed_safe_idempotent(factory):
    from seed_factory_r38 import seed
    c=factory;assert c.put('/api/factory/state',headers=A,json=body()).status_code==200
    dbfile=database.tenant_root('9001')/'inventory.db';before=stocks('9001')
    assert seed(dbfile)==(6,7)
    assert len(c.get('/api/factory/state',headers=A).json()['designs'])==1
    assert seed(dbfile,True)==(6,7);assert seed(dbfile,True)==(0,7)
    x=c.get('/api/factory/state',headers=A).json();assert len(x['designs'])==7;assert len({d['display_id'] for d in x['designs']})==7
    assert all(d['sku']=='' and all(b['transfer'] is None for b in d['batches']) for d in x['designs'][1:])
    assert stocks('9001')==before;assert c.get('/api/factory/state',headers=B).json()['designs']==[]
