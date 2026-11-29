"""Standalone workbook and QC-schema tests; no live DB writes."""
import ast, io, json
from pathlib import Path
from datetime import date
from typing import Annotated
from openpyxl import load_workbook
from pydantic import BaseModel, Field, ConfigDict

source=Path(__file__).resolve().parents[1]/'backend'/'factory_api.py'
# Extract only the pure exporter and QC schema: production import otherwise requires the app database.
tree=ast.parse(source.read_text())
ns={'date':date,'BaseModel':BaseModel,'Field':Field,'ConfigDict':ConfigDict,'Annotated':Annotated}
for node in tree.body:
    if isinstance(node,ast.FunctionDef) and node.name=='factory_export_workbook' or isinstance(node,ast.ClassDef) and node.name in ('Record','QC') or isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id in ('QCDate','Counts','Qty','Amount') for t in node.targets):
        exec(compile(ast.Module(body=[node],type_ignores=[]),str(source),'exec'),ns)

def fixture():
    designs=[]
    for i in range(1,16):
        day='2026-11-30' if i==15 else '2026-11-29';sku=f'SKU-{i:02}';lot=f'LOT-{i}'
        b=dict(id=f'B-test{i}',display_id=f'PB-{i:06d}',date=day,sizes=['S','M','L','XL'],purchases=[dict(date=day,supplier=f'Purchase Party {i}',lot=lot,finish='Printed',meters=20,rate=100)],issues=[dict(date=day,master='Master',lot=lot,meters=16)],cut=dict(date=day,master='Master',meters=15,consumption=1.5,waste=0,ratio=[2,3,3,2],actual=[2,3,3,2]),jobs=[dict(date=day,worker='Worker',operation='Stitching',qty=10,rate=65)],qc=dict(date=day if i!=1 else None,accepted=[2,3,3,2],rejected=[0,0,0,0],extra=50),transfer=dict(date=day,sku=sku,qty=[2,3,3,2],cost=220) if i==15 else None)
        designs.append(dict(id=f'D-test{i}',display_id=f'DS-{i:06d}',name='=1+1' if i==1 else f'Design {i:02}',sku=sku,date=day,fabric='Cotton',finish='Printed',shade='Pink',ref='',meters=2,width=44,swatch='pink',photo='',supplier=f'Sample Party {i:02}',sample_lot=lot,batches=[b]))
    return {'designs':designs,'catalog':{f'SKU-{i:02}':{'name':f'Catalog Product {i:02}','party':f'Vendor {i:02}'} for i in range(1,16)}}

def load(scope,*args,**kw):
    buf=io.BytesIO();ns['factory_export_workbook'](fixture(),scope,*args,**kw).save(buf);buf.seek(0);return load_workbook(buf)

def test_workbook_all_records_and_scope():
    w=load('dashboard');assert w['Samples'].max_row==16;assert w['Batches'].max_row==16;assert w['QC'].max_row==61;assert w['Transfers'].max_row==5
    assert w['Samples']['B2'].value=='=1+1' and w['Samples']['B2'].data_type=='s'
    assert w['Batches']['Q2'].value==2200 # total cost
    assert w['QC']['I2'].value.startswith('Batch start');assert w['QC']['I6'].value=='Inspection date'
    for scope,sheet in [('lookbook','Samples'),('purchases','Purchases'),('issue','Issues'),('cutting','Cutting'),('jobs','Job work'),('qc','QC'),('transfer','Transfers')]:
        w=load(scope);assert w.sheetnames==['Report info',sheet];assert w[sheet].max_row>1

def test_date_search_and_detail():
    for q in ['SKU-15','Catalog Product 15','Purchase Party 15','Vendor 15','Design 15']:
        w=load('history',q=q);assert w['Batches'].max_row==2;assert w['Samples'].max_row==2;assert w['QC'].max_row==5
    w=load('purchases','2026-11-30','2026-11-30');assert w['Purchases'].max_row==2
    w=load('history','2026-11-30','2026-11-30');assert w['Batches'].max_row==2;assert w['Purchases'].max_row==2
    w=load('detail',design_id='D-test15',batch_id='B-test15');assert w['Batches'].max_row==2;assert w['Transfers'].max_row==5
    assert load('history',q='not-found')['Batches'].max_row==1

def test_legacy_qc():
    q=ns['QC'].model_validate({'accepted':[2,3],'rejected':[0,0],'extra':0});assert q.date is None
    q=ns['QC'].model_validate({'accepted':[2,3],'rejected':[0,0],'extra':0,'date':'2026-11-30'});assert str(q.date)=='2026-11-30'

if __name__=='__main__':
    test_workbook_all_records_and_scope();test_date_search_and_detail();test_legacy_qc();print('PASS: XLSX full-data, 7 module sheets, search, date, detail and legacy QC; formula safety.')
