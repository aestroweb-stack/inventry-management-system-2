"""Seller-scoped Factory Studio pilot. One versioned document per workspace.
Stock posting is server-derived, atomic, and immutable after transfer.
"""
from datetime import date, datetime, timezone
from typing import Annotated, Literal
import base64, json, re, binascii
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, ConfigDict, ValidationError
from sqlalchemy import Column, Integer, Text, text
from sqlalchemy.orm import Session
from database import Base, get_db, tenant_id
import models
from services import inventory_service, alert_service

router = APIRouter(prefix='/api/factory', tags=['factory'])
SIZES = ('XS','S','M','L','XL','XXL')
LIMIT = 16 * 1024 * 1024
Label = Annotated[str, Field(min_length=1, max_length=300)]
ID = Annotated[str, Field(pattern=r'^[DB]-[a-zA-Z0-9]{1,64}$')]
Qty = Annotated[int, Field(strict=True, ge=0, le=1000000)]
Amount = Annotated[float, Field(ge=0, le=100000000, allow_inf_nan=False)]
Positive = Annotated[float, Field(gt=0, le=1000000, allow_inf_nan=False)]
Counts = Annotated[list[Qty], Field(min_length=6, max_length=6)]
Finish = Literal['Plain','Printed','Embroidered','Jacquard','Other']

class FactoryState(Base):
    __tablename__ = 'myraa_factory_state'
    id = Column(Integer, primary_key=True)
    revision = Column(Integer, nullable=False)
    payload = Column(Text, nullable=False)

class Record(BaseModel):
    model_config = ConfigDict(extra='forbid')
class Purchase(Record):
    date: date; supplier: Label; lot: Label; finish: Finish; meters: Positive; rate: Amount
class Issue(Record):
    date: date; master: Label; lot: Label; meters: Positive
class Cut(Record):
    date: date; master: Label; meters: Positive; consumption: Positive
    waste: Annotated[float, Field(ge=0, le=99, allow_inf_nan=False)]
    ratio: Counts; actual: Counts
class Job(Record):
    date: date; worker: Label; operation: Literal['Stitching','Overlock','Embroidery','Finishing','Pressing','Packing','Other']; qty: Annotated[int,Field(strict=True,gt=0,le=1000000)]; rate: Amount
class QC(Record):
    accepted: Counts; rejected: Counts; extra: Amount
class Transfer(Record):
    date: date; sku: Annotated[str,Field(min_length=1,max_length=64)]; qty: Counts; cost: Amount
class Batch(Record):
    id: ID; date: date
    purchases: list[Purchase]; issues: list[Issue]; cut: Cut | None
    jobs: list[Job]; qc: QC | None; transfer: Transfer | None
class Design(Record):
    id: ID; name: Label; sku: Annotated[str,Field(max_length=64)]; date: date
    fabric: Label; finish: Finish; shade: Label; ref: Annotated[str,Field(max_length=300)]
    meters: Positive; width: Positive; swatch: Literal['sage','pink','blue']; photo: Annotated[str,Field(max_length=1400000)]
    batches: list[Batch]
class Save(Record):
    revision: Annotated[int,Field(strict=True,ge=0)]; designs: list[Design]
class Post(Record):
    revision: Annotated[int,Field(strict=True,ge=0)]; design_id: ID; batch_id: ID; sku: Annotated[str,Field(min_length=1,max_length=64)]

def fail(message, status=422):
    raise HTTPException(status, message)

def validate_designs(designs):
    ids=set()
    for d in designs:
        if d.id in ids or not d.id.startswith('D-'): fail('Duplicate or invalid design ID')
        ids.add(d.id)
        if d.photo:
            m=re.fullmatch(r'data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)',d.photo)
            if not m: fail('Use JPEG, PNG or WebP sample photos')
            try: raw=base64.b64decode(m[2],validate=True)
            except (ValueError,binascii.Error): fail('Invalid photo')
            if len(raw)>1048576: fail('Sample photo limit is 1 MB')
            if not ((m[1]=='jpeg' and raw.startswith(b'\xff\xd8\xff')) or (m[1]=='png' and raw.startswith(b'\x89PNG\r\n\x1a\n')) or (m[1]=='webp' and raw[:4]==b'RIFF' and raw[8:12]==b'WEBP')): fail('Invalid image format')
        for b in d.batches:
            if b.id in ids or not b.id.startswith('B-'): fail('Duplicate or invalid batch ID')
            ids.add(b.id)
            lots={p.lot:p.meters for p in b.purchases}
            if len(lots)!=len(b.purchases): fail('Duplicate fabric lot')
            for i in b.issues:
                if i.lot not in lots: fail('Issue lot missing')
                lots[i.lot]-=i.meters
                if lots[i.lot]<-1e-7: fail('Issued quantity exceeds lot balance')
            if b.cut and (b.cut.meters>sum(i.meters for i in b.issues if i.master==b.cut.master)+1e-7 or not sum(b.cut.ratio) or b.cut.master not in {i.master for i in b.issues}): fail('Invalid cutting plan')
            cut=sum(b.cut.actual) if b.cut else 0
            ops={}
            for j in b.jobs:
                ops[j.operation]=ops.get(j.operation,0)+j.qty
                if ops[j.operation]>cut: fail('Job quantities exceed cutting output')
            if b.qc and (not b.cut or any(a+r>c for a,r,c in zip(b.qc.accepted,b.qc.rejected,b.cut.actual)) or sum(b.qc.accepted)+sum(b.qc.rejected)>ops.get('Stitching',0)): fail('QC quantities exceed cut or stitched output')

def start(db):
    if tenant_id() is None: fail('Seller authentication required',401)
    if db.bind.dialect.name!='sqlite': fail('Factory pilot requires seller SQLite',503)
    db.execute(text('BEGIN IMMEDIATE'))
    row=db.get(FactoryState,1)
    if row is None:
        row=FactoryState(id=1,revision=0,payload='[]'); db.add(row); db.flush()
    return row

def response(row): return {'revision':row.revision,'designs':json.loads(row.payload)}
def ensure_rev(row, rev):
    if row.revision!=rev: fail('Records changed in another tab. Reload before saving.',409)
def store(row,designs):
    payload=json.dumps([d.model_dump(mode='json') for d in designs],ensure_ascii=True,separators=(',',':'))
    if len(payload.encode())>LIMIT: fail('Factory pilot storage limit reached; contact administrator',413)
    row.payload=payload; row.revision+=1

async def parse(request, cls):
    body=bytearray()
    async for chunk in request.stream():
        if len(body)+len(chunk)>LIMIT: fail('Factory request too large',413)
        body.extend(chunk)
    try: return cls.model_validate_json(bytes(body))
    except ValidationError: fail('Invalid factory fields or quantities')

@router.get('/state')
def read(db:Session=Depends(get_db)):
    if tenant_id() is None: fail('Seller authentication required',401)
    row=db.get(FactoryState,1)
    return response(row) if row else {'revision':0,'designs':[]}

@router.put('/state')
async def save(request:Request, db:Session=Depends(get_db)):
    item=await parse(request,Save); validate_designs(item.designs)
    row=start(db); ensure_rev(row,item.revision)
    old={d['id']:d for d in json.loads(row.payload)}
    new={d.id:d for d in item.designs}
    for key,d in old.items():
        if key not in new: fail('Deleting design history is not supported',409)
        bnew={b.id:b for b in new[key].batches}
        for b in d['batches']:
            if b['id'] not in bnew: fail('Deleting batch history is not supported',409)
            if b['transfer'] and (bnew[b['id']].model_dump(mode='json')!=b or new[key].sku!=d['sku']): fail('Transferred batch and design SKU are locked',409)
    for d in item.designs:
        prev={b['id']:b for b in old.get(d.id,{}).get('batches',[])}
        for b in d.batches:
            if b.transfer and not prev.get(b.id,{}).get('transfer'): fail('Use inventory transfer endpoint',409)
    store(row,item.designs); result=response(row); db.commit(); return result

@router.post('/transfer')
async def transfer(request:Request,db:Session=Depends(get_db)):
    item=await parse(request,Post); row=start(db); ensure_rev(row,item.revision)
    designs=[Design.model_validate(d) for d in json.loads(row.payload)]; validate_designs(designs)
    d=next((d for d in designs if d.id==item.design_id),None)
    b=next((b for b in d.batches if b.id==item.batch_id),None) if d else None
    if not b: fail('Batch not found',404)
    if b.transfer: fail('Already transferred',409)
    if not b.qc or not sum(b.qc.accepted): fail('QC accepted quantities required',409)
    if any(a+r!=c for a,r,c in zip(b.qc.accepted,b.qc.rejected,b.cut.actual)): fail('Complete QC for every cut piece before final transfer',409)
    if d.sku.strip().upper()!=item.sku.strip().upper(): fail('Destination must match design Master SKU',409)
    p=db.query(models.Product).filter_by(sku=item.sku.strip().upper(),is_deleted=False).one_or_none()
    if not p: fail('Create or link an existing catalog Master SKU first',409)
    pairs=[]
    for size,qty in zip(SIZES,b.qc.accepted):
        if not qty: continue
        v=db.query(models.Variant).filter_by(product_id=p.id,size=size,is_deleted=False).all()
        if len(v)!=1 or v[0].last_counted_at is None: fail(f'Create and count active inventory size {size} first',409)
        pairs.append((v[0],qty))
    # Pilot cost uses the weighted purchase average; catalog costing is deliberately unchanged.
    cost=sum(x.meters*x.rate for x in b.purchases)/sum(x.meters for x in b.purchases)*b.cut.meters+sum(j.qty*j.rate for j in b.jobs)+b.qc.extra
    b.transfer=Transfer(date=date.today(),sku=p.sku,qty=b.qc.accepted,cost=round(cost/sum(b.qc.accepted),2))
    for v,qty in pairs:
        inventory_service.apply_stock_change(db,v,qty,models.TransactionType.RESTOCK,reference=f'factory:{b.id}',created_by='factory_studio')
        v.last_counted_at=datetime.now(timezone.utc); alert_service.check_variant_alert(db,v)
    store(row,designs); result=response(row); db.commit(); return result
