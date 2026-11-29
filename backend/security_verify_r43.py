"""Read-only Railway diagnostic. No tokens, seller names, records or secret values printed.
Run from backend: python security_verify_r43.py --seller-id 1
"""
from __future__ import annotations
import argparse
import ast
import json
import os
import re
import shutil
import sqlite3
import sys
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler
from urllib.error import HTTPError, URLError
from importlib import metadata

ROOT = Path(__file__).resolve().parents[1]

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs): return None

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--seller-id', type=int)
    p.add_argument('--port', type=int, default=int(os.getenv('PORT', '8080')))
    args = p.parse_args()
    if args.seller_id is not None and not 1 <= args.seller_id <= 99999999999999999: p.error('Numeric seller ID required')
    if not 1 <= args.port <= 65535: p.error('Invalid port')
    results = []
    def out(name, state, detail=''):
        results.append(state)
        print(f'{state:5s} | {name}' + (f' | {detail}' if detail else ''), flush=True)
    print('MYRAA R43 READ-ONLY SECURITY / FUNCTION PREFLIGHT')
    for key in ('CLERK_SECRET_KEY', 'CLERK_PUBLISHABLE_KEY', 'CLERK_AUTHORIZED_PARTIES', 'MYRAA_USER_SESSION_SECRET'):
        v = os.getenv(key, '')
        ok = bool(v) and (key != 'MYRAA_USER_SESSION_SECRET' or len(v) >= 32)
        out(key, 'PASS' if ok else 'FAIL', 'configured' if ok else 'missing or too short')
    try:
        parties = [urlsplit(x.strip().rstrip('/')) for x in os.environ['CLERK_AUTHORIZED_PARTIES'].split(',') if x.strip()]
        ok = bool(parties) and all(x.scheme == 'https' and x.hostname and not (x.path or x.query or x.fragment or x.username or x.password) for x in parties)
        out('Clerk HTTPS authorized parties', 'PASS' if ok else 'FAIL')
    except (KeyError, ValueError): out('Clerk HTTPS authorized parties', 'FAIL')
    for name in ('fastapi','uvicorn','sqlalchemy','clerk-backend-api','openpyxl','pandas','pillow','python-multipart','python-barcode','xlrd'):
        try: out('Dependency '+name, 'PASS', metadata.version(name))
        except metadata.PackageNotFoundError: out('Dependency '+name, 'FAIL', 'not installed')
    mount = os.getenv('RAILWAY_VOLUME_MOUNT_PATH','')
    dburl = os.getenv('DATABASE_URL','')
    seller_root = Path(os.getenv('MYRAA_SELLER_DB_ROOT') or (str(Path(mount)/'seller_workspaces') if mount else '/tmp/myraa_seller_workspaces')).resolve()
    on_railway = bool(os.getenv('RAILWAY_ENVIRONMENT') or os.getenv('RAILWAY_PROJECT_ID'))
    if mount and Path(mount).is_dir():
        volume = Path(mount).resolve()
        profile_root = Path(os.getenv('MYRAA_USER_PHOTO_DIR') or str(volume/'seller_profiles')).resolve()
        ok = seller_root.is_relative_to(volume) and profile_root.is_relative_to(volume)
        out('Persistent seller and profile storage', 'PASS' if ok else 'FAIL')
        out('Volume free space', 'PASS' if shutil.disk_usage(volume).free > 512*1024*1024 else 'WARN', f'{shutil.disk_usage(volume).free//(1024*1024)} MiB free')
    else: out('Persistent volume', 'FAIL' if on_railway else 'WARN', 'mount not confirmed')
    def check_db(path, label, required):
        if not path.is_file(): out(label,'FAIL','database file missing'); return
        try:
            with sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True, timeout=3) as db:
                db.execute('PRAGMA query_only=ON')
                check=db.execute('PRAGMA quick_check(1)').fetchone()
                out(label+' integrity', 'PASS' if check==('ok',) else 'FAIL')
                tables={x[0] for x in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                absent=required-tables
                out(label+' schema', 'PASS' if not absent else 'FAIL', 'missing '+', '.join(sorted(absent)) if absent else '')
                if label=='Selected seller' and 'variants' in tables:
                    cols={x[1] for x in db.execute('PRAGMA table_info(variants)')}
                    if 'current_stock' in cols:
                        n=db.execute('SELECT count(*) FROM variants WHERE current_stock < 0').fetchone()[0]
                        out('Negative stock rows', 'PASS' if n==0 else 'WARN', str(n))
                if label=='Selected seller' and 'myraa_factory_state' in tables:
                    row=db.execute('SELECT payload FROM myraa_factory_state WHERE id=1').fetchone()
                    data=json.loads(row[0]) if row else []
                    ids=[d['id'] for d in data]+[b['id'] for d in data for b in d['batches']]
                    out('Factory unique internal IDs', 'PASS' if len(ids)==len(set(ids)) else 'FAIL', f'{len(data)} designs')
        except Exception as exc: out(label,'FAIL',type(exc).__name__)
    if dburl.startswith('sqlite:///'):
        rootdb=Path(dburl.removeprefix('sqlite:///')).resolve()
        if mount: out('Root DB on persistent volume','PASS' if rootdb.is_relative_to(Path(mount).resolve()) else 'FAIL')
        check_db(rootdb,'Identity database',{'myraa_workspace_users','myraa_clerk_identities'})
    else: out('Root DB SQLite configuration', 'FAIL', 'this release expects SQLite auth storage')
    if args.seller_id:
        check_db(seller_root/f'seller_{args.seller_id}'/'inventory.db','Selected seller',{'products','variants','myraa_factory_state'})
    else: out('Selected seller DB', 'SKIP', 'use --seller-id with verified numeric ID')
    # Scan shipped source only for high-confidence literal patterns. Report file and line, never value.
    patterns=[re.compile(r'\bsk_(?:live|test)_[A-Za-z0-9_-]{16,}'),re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),re.compile(r'\bAIza[0-9A-Za-z_-]{35}'),re.compile(r'\bgh[pousr]_[A-Za-z0-9_]{25,}')]
    hits=[]
    for file in (ROOT/'frontend').rglob('*'):
        if file.is_file() and file.suffix.lower() in ('.js','.html','.css','.json','.map'):
            for i,line in enumerate(file.read_text(errors='replace').splitlines(),1):
                if any(x.search(line) for x in patterns): hits.append(f'{file.relative_to(ROOT)}:{i}')
    out('Client literal secret scan', 'FAIL' if hits else 'PASS', ', '.join(hits[:15]) if hits else 'no high-confidence matches; not exhaustive')
    bad=[]
    for f in (ROOT/'backend').rglob('*.py'):
        try: ast.parse(f.read_text(encoding='utf-8-sig'))
        except (SyntaxError,UnicodeError): bad.append(str(f.relative_to(ROOT)))
    out('Backend syntax', 'FAIL' if bad else 'PASS', ', '.join(bad))
    opener=build_opener(ProxyHandler({}),NoRedirect())
    def request(path, extra=None):
        req=Request(f'http://127.0.0.1:{args.port}'+path,headers=extra or {})
        try:
            with opener.open(req, timeout=5) as r: return r.status, dict(r.headers.items())
        except HTTPError as e: return e.code, dict(e.headers.items())
    try:
        code, h=request('/api/health'); h={k.lower():v for k,v in h.items()}
        out('Local running API', 'PASS' if code==200 else 'FAIL', f'HTTP {code}')
        out('Release R43', 'PASS' if h.get('x-myraa-release')=='nov30-r43' else 'FAIL', h.get('x-myraa-release','not set'))
        out('HTTP security headers', 'PASS' if h.get('x-content-type-options')=='nosniff' and h.get('x-frame-options')=='SAMEORIGIN' and 'no-store' in h.get('cache-control','') else 'FAIL')
        paths=['/api/summary','/api/products','/api/variants','/api/transactions','/api/orders/history','/api/reorder-list','/api/alerts','/api/trash','/api/visual-search/status','/api/costing/summary','/api/purchase-challans','/api/purchase-returns','/api/packing-sync/groups','/api/factory/state','/api/factory/summary','/api/factory/export','/api/factory/attachments','/api/workspace-auth/me','/static/product_images/security-check-nonexistent.webp']
        for path in paths:
            code,h=request(path);out('Anonymous '+path,'PASS' if code in (401,403) else 'FAIL',f'HTTP {code}')
        code,_=request('/api/summary', {'Cookie':'myraa_user_session=invalid; myraa_clerk_bound='+'0'*64});out('Forged cookie rejected','PASS' if code==401 else 'FAIL',f'HTTP {code}')
        code,_=request('/api/recovery/snapshots');out('Public recovery route blocked','PASS' if code==404 else 'FAIL',f'HTTP {code}')
        code,_=request('/app/motion-r43.css');out('Motion stylesheet served','PASS' if code==200 else 'FAIL',f'HTTP {code}')
    except (OSError,URLError) as exc: out('Local HTTP probes','FAIL',type(exc).__name__)
    for name in ('Live Clerk login / OAuth and real token validation','Authenticated seller A/B HTTP isolation','All browser workflows and real uploads','Dependency CVE / public HTTPS / WAF','Off-volume backup restore'):
        out(name,'SKIP','needs separate controlled testing')
    print('SUMMARY: '+', '.join(f'{s}={results.count(s)}' for s in ('PASS','FAIL','WARN','SKIP')))
    print('No business writes, no credentials or private records displayed. PASS is not security certification.')
    return int('FAIL' in results)

if __name__=='__main__': sys.exit(main())
