"""Run a functional smoke test against the actual ASGI app, in disposable storage.
No production credentials, database, users, network calls or business writes.
"""
import os
import secrets
import sys
import tempfile
from pathlib import Path
from io import BytesIO


def run(tmp):
    # Never inherit production configuration. This is a standalone process.
    allowed={'PATH','SYSTEMROOT','WINDIR','HOME','USERPROFILE','TMP','TEMP','TMPDIR','LANG','LC_ALL','PYTHONPATH'}
    for name in list(os.environ):
        if name not in allowed: os.environ.pop(name,None)
    root=Path(tmp).resolve()
    os.environ.update(DATABASE_URL=f'sqlite:///{root / "identity.sqlite"}',
        MYRAA_SELLER_DB_ROOT=str(root/'sellers'),MYRAA_USER_PHOTO_DIR=str(root/'profiles'),
        PRODUCT_IMAGE_DIR=str(root/'images'),MYRAA_USER_SESSION_SECRET=secrets.token_hex(32),
        VISUAL_QDRANT_WORKER='0')
    os.chdir(root)
    from fastapi.testclient import TestClient
    from openpyxl import load_workbook
    import main, database, clerk_auth, workspace_auth
    from datetime import date
    from PIL import Image
    checks=0
    def check(label, condition):
        nonlocal checks
        if not condition: raise AssertionError(label)
        checks+=1;print('PASS | '+label,flush=True)
    def cookies(name):
        with database.AuthSessionLocal() as db:
            account=clerk_auth.ensure_clerk_account(db,'user_R43'+name,name.lower()+'@example.invalid','R43 disposable '+name)
            token=workspace_auth.sign_session(account,max_age=clerk_auth.SESSION_MAX_AGE)
            return {workspace_auth.COOKIE:token,clerk_auth.BOUND_COOKIE:clerk_auth.binding_signature(token)}
    with TestClient(main.app,base_url='https://r43.example.invalid') as a, TestClient(main.app,base_url='https://r43.example.invalid') as b:
        check('Actual ASGI health and release',a.get('/api/health').headers.get('x-myraa-release')=='nov30-r43')
        check('Anonymous product access denied',a.get('/api/products').status_code==401)
        check('Anonymous factory state denied',a.get('/api/factory/state').status_code==401)
        check('Anonymous stock mutation denied',a.post('/api/inventory/adjust',json={}).status_code==401)
        a.cookies.update(cookies('A'));b.cookies.update(cookies('B'))
        check('Signed identity A and B distinct',a.get('/api/workspace-auth/me').json()['id']!=b.get('/api/workspace-auth/me').json()['id'])
        sku='R43-TEST';payload={'sku':sku,'name':'Disposable test design','variants':[{'size':'M','initial_stock':10}]}
        check('Wrong-origin product mutation denied',a.post('/api/products',json=payload,headers={'Origin':'https://other.invalid'}).status_code==403)
        r=a.post('/api/products',json=payload);check('Product create',r.status_code==200)
        code=r.json()['variants'][0]['variant_code']
        check('Seller B cannot read A product',b.get('/api/products/'+sku).status_code==404)
        check('Seller B cannot edit A product',b.patch('/api/products/'+sku,json={'name':'Not allowed'}).status_code==404)
        check('Duplicate SKU rejected',a.post('/api/products',json=payload).status_code in (400,409))
        r=a.post('/api/inventory/adjust',json={'variant_code':code,'new_count':12,'expected_current_stock':10});check('Stock adjustment',r.status_code==200 and r.json()['current_stock']==12)
        check('Stale stock update rejected',a.post('/api/inventory/adjust',json={'variant_code':code,'new_count':13,'expected_current_stock':10}).status_code==409)
        check('Inventory count Excel',a.get('/api/inventory/count-sheet').content.startswith(b'PK'))
        check('QR label',a.get('/api/products/'+sku+'/qr').status_code==200)
        check('Barcode label',a.get('/api/products/'+sku+'/barcode').status_code==200)
        # Orders import and repeat protection, using the generated exact size code.
        csv=f'SKU,Quantity\n{code},2\n'.encode()
        r=a.post('/api/orders/upload',files={'file':('test.csv',csv,'text/csv')});check('Order file import',r.status_code==200)
        upload=r.json()['order_upload_id'];check('Duplicate order file rejected',a.post('/api/orders/upload',files={'file':('test.csv',csv,'text/csv')}).status_code==409)
        check('Order dispatch',a.post(f'/api/orders/{upload}/dispatch').status_code==200)
        check('Dispatched order replay denied',a.post(f'/api/orders/{upload}/dispatch').status_code in (404,409))
        check('Order stock balance',a.get('/api/products/'+sku).json()['total_stock']==10)
        day=date.today().isoformat()
        purchase={'party_name':'Disposable supplier','challan_no':'R43-1','order_date':day,'lines':[{'name':'Disposable test design','sku':sku,'size':'M','qty_ordered':2,'qty_received':0,'unit_cost':20}]}
        r=a.post('/api/purchase-challans/manual',json=purchase);check('Purchase invoice creation',r.status_code==201);pid=r.json()['id']
        check('Seller B invoice access denied',b.get(f'/api/purchase-challans/{pid}').status_code==404)
        check('Purchase invoice Excel',a.get(f'/api/purchase-challans/{pid}/export').content.startswith(b'PK'))
        check('Packing brand group creation',a.post('/api/packing-sync/groups',json={'name':'R43 Brand','children':['R43 Brand']}).status_code==201)
        check('Packing brand group isolated',b.get('/api/packing-sync/groups').json()==[])
        batch={'id':'B-r43','date':day,'sizes':['M'],'purchases':[{'date':day,'supplier':'Disposable supplier','lot':'LOT1','finish':'Plain','meters':10,'rate':20}], 'issues':[{'date':day,'master':'Test master','lot':'LOT1','meters':10}], 'cut':{'date':day,'master':'Test master','meters':10,'consumption':1,'waste':0,'ratio':[1],'actual':[10]},'jobs':[{'date':day,'worker':'Test worker','operation':'Stitching','qty':10,'rate':5}], 'qc':{'date':day,'accepted':[10],'rejected':[0],'extra':0},'transfer':None}
        design={'id':'D-r43','name':'Disposable factory design','sku':sku,'date':day,'fabric':'Cotton','finish':'Plain','shade':'Blue','ref':'','meters':2,'width':44,'swatch':'blue','photo':'','batches':[batch]}
        r=a.put('/api/factory/state',json={'revision':0,'designs':[design]});check('Factory complete production stage records',r.status_code==200)
        check('Seller B factory state isolated',b.get('/api/factory/state').json()['designs']==[])
        export=a.get('/api/factory/export?scope=dashboard');check('Factory complete workbook',export.status_code==200 and len(load_workbook(BytesIO(export.content)).sheetnames)==8)
        body={'revision':r.json()['revision'],'design_id':'D-r43','batch_id':'B-r43','sku':sku}
        r=a.post('/api/factory/transfer',json=body);check('Factory 10-piece stock transfer',r.status_code==200)
        body['revision']=r.json()['revision'];check('Factory transfer replay denied',a.post('/api/factory/transfer',json=body).status_code==409)
        check('Factory transfer stock balance',a.get('/api/products/'+sku).json()['total_stock']==20)
        img=BytesIO();Image.new('RGB',(64,64),'green').save(img,'PNG')
        r=a.post('/api/factory/attachments?scope=D-r43&filename=sample.png',content=img.getvalue());check('Factory image attachment',r.status_code==200)
        key=r.json()['id'];check('Seller B attachment access denied',b.get('/api/factory/attachments/'+key).status_code==404)
        for path in ('/api/summary','/api/reorder-list','/api/alerts','/api/trash','/api/orders/history','/api/transactions','/api/costing/summary','/api/purchase-returns','/api/packing-sync/history','/api/factory/summary','/api/visual-search/status','/app/motion-r43.js'):
            check('Read '+path,a.get(path).status_code==200)
        old=dict(a.cookies);check('Logout',a.post('/api/clerk/logout').status_code==200);a.cookies.update(old)
        check('Copied session rejected after logout',a.get('/api/summary').status_code==401)
    print(f'SUMMARY: {checks} checks passed on disposable app/database. Real Clerk OAuth, live browser and remote AI remain unverified.')

if __name__=='__main__':
    try:
        with tempfile.TemporaryDirectory(prefix='myraa-r43-smoke-') as directory:
            run(directory)
    except Exception as exc:
        # Never print production variables or data, even on failure.
        print('FAIL | '+type(exc).__name__+' | '+str(exc)[:200]);sys.exit(1)
