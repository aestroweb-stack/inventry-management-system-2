"""R43 targeted HTTP and file hardening tests, no live data/network."""
import os, sys, time
from pathlib import Path
from io import BytesIO
from zipfile import ZipFile
from unittest.mock import patch
import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from services import app_auth, security_r43, table_reader
from test_clerk_integration import ClerkIntegrationTests


def test_origin_exact():
    app=FastAPI()
    @app.post('/check')
    def check(req:Request): return {'ok': app_auth.origin_allowed(req)}
    with patch.dict(os.environ, {'RAILWAY_ENVIRONMENT':''}):
        c=TestClient(app,base_url='https://example.test')
        for origin,expected in [('https://example.test',True),('https://example.test:443',True),('http://example.test',False),('https://example.test:444',False),('https://other.test',False),('null',False),('https://x@example.test',False),('https://example.test/path',False)]:
            assert c.post('/check',headers={'Origin':origin}).json()['ok'] is expected


def test_http_envelope():
    app=FastAPI();app.add_middleware(security_r43.SecurityEnvelope)
    @app.post('/api/write')
    async def write(req:Request): return {'size':len(await req.body())}
    c=TestClient(app,base_url='https://example.test')
    r=c.post('/api/write',content=b'a');assert r.status_code==200
    assert r.headers['x-content-type-options']=='nosniff'
    assert r.headers['x-frame-options']=='SAMEORIGIN'
    assert 'no-store' in r.headers['cache-control']
    assert r.headers['strict-transport-security'].startswith('max-age=')
    assert c.post('/api/write',headers={'Sec-Fetch-Site':'cross-site'},content=b'a').status_code==403
    with patch.object(security_r43,'MAX_BODY',16):
        assert c.post('/api/write',content=b'a'*17).status_code==413
        assert c.post('/api/write',content=iter([b'a'*10,b'b'*10])).status_code==413


def test_exchange_rate_limit():
    with patch.object(security_r43,'_buckets',security_r43.OrderedDict()):
        assert all(security_r43.exchange_allowed('peer',100) for _ in range(30))
        assert not security_r43.exchange_allowed('peer',100)
        assert security_r43.exchange_allowed('peer2',100)
        assert security_r43.exchange_allowed('peer',161)


def test_bad_archive_and_numeric_overflow():
    assert table_reader.to_int('Infinity') is None
    assert table_reader.to_int('NaN') is None
    with pytest.raises(ValueError): table_reader.read_table(b'PKgarbage','file.xlsx')
    out=BytesIO()
    with ZipFile(out,'w') as z:
        for n in range(4097): z.writestr(f'{n}.xml','x')
    with pytest.raises(ValueError,match='Expanded spreadsheet'): table_reader.read_table(out.getvalue(),'file.xlsx')


class SecuritySessionTests(ClerkIntegrationTests):
    def test_server_lifetime_and_logout_revoke(self):
        import clerk_auth,workspace_auth
        response=self.exchange();self.assertEqual(response.status_code,200)
        token=response.cookies.get(workspace_auth.COOKIE)
        bound=response.cookies.get(clerk_auth.BOUND_COOKIE)
        self.assertLessEqual(int(token.split('.')[1])-int(time.time()),900)
        self.assertEqual(self.client.get('/api/workspace-auth/me').status_code,200)
        self.assertEqual(self.client.post('/api/clerk/logout').status_code,200)
        self.client.cookies.set(workspace_auth.COOKIE,token)
        self.client.cookies.set(clerk_auth.BOUND_COOKIE,bound)
        self.assertEqual(self.client.get('/api/workspace-auth/me').status_code,401)
        response=self.exchange();self.assertEqual(response.status_code,200)
        with self.Session() as db:
            from workspace_models import WorkspaceUser
            account=db.get(WorkspaceUser,response.json()['user']['id'])
            old=workspace_auth.sign_session(account)
        self.client.cookies.clear()
        self.client.cookies.set(workspace_auth.COOKIE,old)
        self.client.cookies.set(clerk_auth.BOUND_COOKIE,clerk_auth.binding_signature(old))
        self.assertEqual(self.client.get('/api/workspace-auth/me').status_code,401)
