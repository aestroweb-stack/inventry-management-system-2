"""Seller-scoped Factory Studio pilot. One versioned document per workspace.
Stock posting is server-derived, atomic, and immutable after transfer.
"""
from datetime import date, datetime, timezone
from typing import Annotated, Literal
import base64, json, re, binascii, hashlib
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
Counts = Annotated[list[Qty], Field(min_length=1, max_length=24)]
SizeLabel = Annotated[str, Field(min_length=1, max_length=20)]
Finish = Literal['Plain','Printed','Embroidered','Jacquard','Other']

class FactoryState(Base):
    __tablename__ = 'myraa_factory_state'
    id = Column(Integer, primary_key=True)
    revision = Column(Integer, nullable=False)
    payload = Column(Text, nullable=False)

class FactoryDeletedReference(Base):
    """Retired empty-record keys, so a displayed ID is never reissued."""
    __tablename__ = 'myraa_factory_deleted_references'
    key = Column(Text, primary_key=True)
    display_id = Column(Text, nullable=False, unique=True)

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
QCDate = date
class QC(Record):
    date: QCDate | None = None
    accepted: Counts; rejected: Counts; extra: Amount
class Transfer(Record):
    date: date; sku: Annotated[str,Field(min_length=1,max_length=64)]; qty: Counts; cost: Amount
class Batch(Record):
    id: ID; date: date
    display_id: Annotated[str, Field(max_length=32)] = ""
    sizes: Annotated[list[SizeLabel], Field(min_length=1,max_length=24)] = Field(default_factory=lambda:list(SIZES))
    purchases: list[Purchase]; issues: list[Issue]; cut: Cut | None
    jobs: list[Job]; qc: QC | None; transfer: Transfer | None
class Design(Record):
    id: ID; name: Label; sku: Annotated[str,Field(max_length=64)]; date: date
    fabric: Label; finish: Finish; shade: Label; ref: Annotated[str,Field(max_length=300)]
    meters: Positive; width: Positive; swatch: Literal['sage','pink','blue']; photo: Annotated[str,Field(max_length=1400000)]
    display_id: Annotated[str, Field(max_length=32)] = ""
    supplier: Annotated[str,Field(max_length=300)] = ""
    sample_lot: Annotated[str,Field(max_length=300)] = ""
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
            if any(x!=x.strip().upper() or not re.fullmatch(r'[A-Z0-9][A-Z0-9 ._+/-]{0,19}',x) for x in b.sizes) or len(set(b.sizes))!=len(b.sizes): fail('Use unique uppercase size labels (max 20 characters)')
            counts = ([b.cut.ratio,b.cut.actual] if b.cut else []) + ([b.qc.accepted,b.qc.rejected] if b.qc else []) + ([b.transfer.qty] if b.transfer else [])
            if any(len(x)!=len(b.sizes) for x in counts): fail('Size quantities must match the batch sizes')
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

def assign_display_ids(designs, previous=(), retired=()):
    """Stable seller-local references. Server owns numbers; internal keys never change.
    Existing legacy rows acquire references in stored order, without renaming attachments.
    """
    for prefix, current, old in (
        ('DS', designs, previous),
        ('PB', [b for d in designs for b in d.batches], [b for d in previous for b in d.batches]),
    ):
        known = {x.id: x.display_id for x in old if re.fullmatch(prefix+r'-[0-9]{6,}', x.display_id)}
        # When reading a stored row, preserve its own already-assigned codes.
        if not previous:
            known = {x.id: x.display_id for x in current if re.fullmatch(prefix+r'-[0-9]{6,}', x.display_id)}
        if len(set(known.values())) != len(known): fail('Duplicate factory reference; contact administrator',409)
        counter = max([int(v.split('-')[1]) for v in known.values()]+[int(v.split('-')[1]) for v in retired if re.fullmatch(prefix+r'-[0-9]{6,}', v)]+[0])
        for x in current:
            if x.id not in known:
                counter += 1; known[x.id] = f'{prefix}-{counter:06d}'
            x.display_id = known[x.id]
    return designs

def response(row):
    designs = assign_display_ids([Design.model_validate(d) for d in json.loads(row.payload)])
    return {'revision':row.revision,'designs':[d.model_dump(mode='json') for d in designs]}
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
    return with_catalog(db, response(row) if row else {'revision':0,'designs':[]})

@router.get('/summary')
def factory_summary(db:Session=Depends(get_db)):
    if tenant_id() is None: fail('Seller authentication required',401)
    row=db.get(FactoryState,1)
    designs=json.loads(row.payload) if row else []
    batches=[b for d in designs for b in d['batches']]
    return {'designs':len(designs), 'active_batches':sum(not b['transfer'] for b in batches),
            'purchased_meters':round(sum(x['meters'] for b in batches for x in b['purchases']),2),
            'cut_pieces':sum(sum(b['cut']['actual']) for b in batches if b['cut']),
            'ready_pieces':sum(sum(b['qc']['accepted']) for b in batches if b['qc'] and not b['transfer']),
            'transferred_pieces':sum(sum(b['transfer']['qty']) for b in batches if b['transfer'])}

@router.put('/state')
async def save(request:Request, db:Session=Depends(get_db)):
    item=await parse(request,Save); validate_designs(item.designs)
    row=start(db); ensure_rev(row,item.revision)
    old={d['id']:d for d in response(row)['designs']}
    for d in item.designs:
        d.display_id = ''
        for b in d.batches: b.display_id = ''
    FactoryDeletedReference.__table__.create(db.connection(), checkfirst=True)
    retired = db.query(FactoryDeletedReference).all()
    retired_keys = {r.key for r in retired}
    if any(d.id in retired_keys or any(b.id in retired_keys for b in d.batches) for d in item.designs): fail('Deleted factory IDs cannot be reused',409)
    assign_display_ids(item.designs, [Design.model_validate(d) for d in old.values()], [r.display_id for r in retired])
    new={d.id:d for d in item.designs}
    for key,d in old.items():
        if key not in new: fail('Deleting design history is not supported',409)
        bnew={b.id:b for b in new[key].batches}
        for b in d['batches']:
            if b['id'] not in bnew: fail('Deleting batch history is not supported',409)
            removed_lots={p['lot'] for p in b['purchases']}-{p.lot for p in bnew[b['id']].purchases}
            for lot in removed_lots:
                if db.query(FactoryAttachment.id).filter_by(scope=f"{key}:{b['id']}:invoice:{invoice_token(lot)}").first(): fail('Purchase invoice exists; preserve its lot record',409)
            changed = bnew[b['id']].model_dump(mode='json')
            if b['cut'] and (b['jobs'] or b['qc']) and changed['cut'] != b['cut']: fail('Cutting is locked until dependent job and QC records are removed',409)
            if b['qc'] and changed['jobs'] != b['jobs']: fail('Job work is locked until dependent QC record is removed',409)
            if b['cut'] and bnew[b['id']].sizes!=b['sizes']: fail('Sizes are locked after cutting; use a new batch',409)
            if b['transfer'] and (bnew[b['id']].model_dump(mode='json')!=b or new[key].sku!=d['sku']): fail('Transferred batch and design SKU are locked',409)
    for d in item.designs:
        prev={b['id']:b for b in old.get(d.id,{}).get('batches',[])}
        for b in d.batches:
            if b.transfer and not prev.get(b.id,{}).get('transfer'): fail('Use inventory transfer endpoint',409)
    store(row,item.designs); result=with_catalog(db,response(row)); db.commit(); return result

class DeleteEmpty(Record):
    revision: Annotated[int,Field(strict=True,ge=0)]
    design_id: ID
    batch_id: ID | None = None

@router.post('/delete-empty')
def delete_empty(item:DeleteEmpty, db:Session=Depends(get_db)):
    """Explicitly remove an empty record only, preserving historical IDs and files."""
    row=start(db); ensure_rev(row,item.revision)
    designs=[Design.model_validate(d) for d in response(row)['designs']]
    d=next((d for d in designs if d.id==item.design_id),None)
    if not d: fail('Design not found',404)
    if item.batch_id:
        b=next((b for b in d.batches if b.id==item.batch_id),None)
        if not b: fail('Batch not found',404)
        if b.purchases or b.issues or b.cut or b.jobs or b.qc or b.transfer: fail('Remove dependent production records before deleting this batch; transferred batches cannot be deleted',409)
        prefix=f'{d.id}:{b.id}'
        removed=b
    else:
        if d.batches: fail('Remove empty production batches before deleting a design',409)
        prefix=d.id
        removed=d
    if db.query(FactoryAttachment.id).filter((FactoryAttachment.scope==prefix) | FactoryAttachment.scope.startswith(prefix+':')).first(): fail('Linked attachments exist; preserve or remove the files before deleting this record',409)
    FactoryDeletedReference.__table__.create(db.connection(),checkfirst=True)
    db.add(FactoryDeletedReference(key=removed.id,display_id=removed.display_id))
    if item.batch_id: d.batches.remove(removed)
    else: designs.remove(d)
    store(row,designs); result=with_catalog(db,response(row)); db.commit(); return result

@router.post('/transfer')
async def transfer(request:Request,db:Session=Depends(get_db)):
    item=await parse(request,Post); row=start(db); ensure_rev(row,item.revision)
    designs=[Design.model_validate(d) for d in response(row)['designs']]; validate_designs(designs)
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
    for size,qty in zip(b.sizes,b.qc.accepted):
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
    store(row,designs); result=with_catalog(db,response(row)); db.commit(); return result

# R34: attachments are separate from the versioned production document.
from io import BytesIO
from uuid import uuid4
from urllib.parse import quote
from sqlalchemy import String, LargeBinary, func
from fastapi.responses import Response
from PIL import Image, ImageOps, UnidentifiedImageError

FILE_LIMIT = 20 * 1024 * 1024
ATTACHMENT_LIMIT = 200 * 1024 * 1024  # initial seller pilot budget
class FactoryAttachment(Base):
    __tablename__ = 'myraa_factory_attachments'
    id = Column(String(32), primary_key=True)
    scope = Column(String(160), nullable=False, index=True)
    filename = Column(String(250), nullable=False)
    mime = Column(String(40), nullable=False)
    size = Column(Integer, nullable=False)
    created = Column(String(40), nullable=False)
    content = Column(LargeBinary, nullable=False)
    thumbnail = Column(LargeBinary, nullable=True)

def invoice_token(lot): return hashlib.sha256(lot.encode('utf-8')).hexdigest()[:24]

def attachment_scope(db, scope):
    if tenant_id() is None: fail('Seller authentication required',401)
    if scope == 'workspace': return
    parts = scope.split(':')
    row = db.get(FactoryState,1)
    designs = json.loads(row.payload) if row else []
    d = next((x for x in designs if x['id'] == parts[0]),None)
    if d and len(parts)==4 and parts[2]=='invoice':
        b=next((x for x in d['batches'] if x['id']==parts[1]),None)
        if b and any(invoice_token(p['lot'])==parts[3] for p in b['purchases']): return
    if d and (len(parts)==1 or (len(parts)==3 and parts[2] in ('purchases','issue','cutting','jobs','qc','transfer') and any(b['id']==parts[1] for b in d['batches']))): return
    fail('Attachment record not found',404)

def attachment_meta(r):
    return dict(id=r.id,scope=r.scope,filename=r.filename,mime=r.mime,size=r.size,created=r.created)

@router.get('/legacy-attachments')
def legacy_attachments(db:Session=Depends(get_db)):
    if tenant_id() is None: fail('Seller authentication required',401)
    rows=db.query(FactoryAttachment.id,FactoryAttachment.scope,FactoryAttachment.filename,FactoryAttachment.mime,FactoryAttachment.size,FactoryAttachment.created).filter(~FactoryAttachment.scope.contains(':invoice:')).order_by(FactoryAttachment.created.desc()).all()
    return {'items':[attachment_meta(r) for r in rows]}

@router.get('/invoice-scope')
def invoice_scope(design_id:str,batch_id:str,lot:str,db:Session=Depends(get_db)):
    scope=f'{design_id}:{batch_id}:invoice:{invoice_token(lot)}'
    attachment_scope(db,scope)
    return {'scope':scope}

@router.get('/attachments')
def attachments(scope:str='workspace',db:Session=Depends(get_db)):
    attachment_scope(db,scope)
    rows = db.query(FactoryAttachment.id,FactoryAttachment.scope,FactoryAttachment.filename,FactoryAttachment.mime,FactoryAttachment.size,FactoryAttachment.created).filter_by(scope=scope).order_by(FactoryAttachment.created.desc()).all()
    return {'items':[attachment_meta(r) for r in rows]}

@router.post('/attachments')
async def add_attachment(request:Request,scope:str='workspace',filename:str='Attachment',db:Session=Depends(get_db)):
    attachment_scope(db,scope)
    filename=filename.replace('\\','/').split('/')[-1].strip()
    if not filename or len(filename)>250 or any(ord(c)<32 or ord(c)==127 for c in filename): fail('Invalid filename')
    raw=bytearray()
    async for chunk in request.stream():
        if len(raw)+len(chunk)>FILE_LIMIT: fail('Max 20 MB per attachment',413)
        raw.extend(chunk)
    if not raw: fail('Empty attachment')
    mime=''; thumb=None
    if raw.startswith(b'%PDF-') and filename.lower().endswith('.pdf'):
        mime='application/pdf'
    else:
        try:
            with Image.open(BytesIO(raw)) as im:
                mime={'JPEG':'image/jpeg','PNG':'image/png','WEBP':'image/webp'}.get(im.format,'')
                if not mime or im.width*im.height>40_000_000: fail('Unsupported image or image exceeds 40 megapixels')
                im.verify()
            with Image.open(BytesIO(raw)) as im:
                im=ImageOps.exif_transpose(im); im.thumbnail((320,320)); out=BytesIO(); im.convert('RGB').save(out,'JPEG',quality=82);thumb=out.getvalue()
        except (OSError,ValueError,Image.DecompressionBombError,UnidentifiedImageError): fail('Use a valid JPEG, PNG, WebP or PDF')
        expected={'image/jpeg':('.jpg','.jpeg'),'image/png':('.png',),'image/webp':('.webp',)}
        if not filename.lower().endswith(expected[mime]): fail('Filename extension does not match image type')
    db.rollback()  # release read transaction before reserving SQLite write lock
    db.execute(text('BEGIN IMMEDIATE'))
    attachment_scope(db,scope)
    used=db.query(func.coalesce(func.sum(FactoryAttachment.size),0)).scalar()
    if used+len(raw)>ATTACHMENT_LIMIT: fail('Factory attachment pilot storage limit reached',413)
    r=FactoryAttachment(id=uuid4().hex,scope=scope,filename=filename,mime=mime,size=len(raw),created=datetime.now(timezone.utc).isoformat(),content=bytes(raw),thumbnail=thumb)
    db.add(r); result=attachment_meta(r);db.commit();return result

@router.get('/attachments/{key}')
def attachment_file(key:str,thumbnail:bool=False,download:bool=False,db:Session=Depends(get_db)):
    if tenant_id() is None: fail('Seller authentication required',401)
    r=db.get(FactoryAttachment,key)
    if not r: fail('Attachment not found',404)
    if thumbnail and not r.thumbnail: fail('No thumbnail',404)
    mime='image/jpeg' if thumbnail else r.mime
    disposition='attachment' if download else 'inline'
    return Response(r.thumbnail if thumbnail else r.content,media_type=mime,headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':disposition+"; filename*=UTF-8''"+quote(r.filename,safe='')})

@router.delete('/attachments/{key}')
def remove_attachment(key:str,db:Session=Depends(get_db)):
    if tenant_id() is None: fail('Seller authentication required',401)
    r=db.get(FactoryAttachment,key)
    if not r: fail('Attachment not found',404)
    db.delete(r);db.commit();return {'deleted':True}

# R40: catalog lookup and read-only, seller-scoped Excel registers.
def with_catalog(db, result):
    skus = {d['sku'].strip().upper() for d in result['designs'] if d['sku'].strip()}
    by_sku = {}
    for sku_group in [list(skus)[i:i+400] for i in range(0,len(skus),400)]:
        for p in db.query(models.Product).filter(models.Product.sku.in_(sku_group), models.Product.is_deleted == False).all():
            by_sku[p.sku] = {'name':p.name, 'party':p.vendor.name if p.vendor else ''}
    result['catalog'] = {d['sku']:by_sku[d['sku'].strip().upper()] for d in result['designs'] if d['sku'].strip().upper() in by_sku}
    return result


def factory_export_workbook(result, scope, from_date='', to_date='', q='', design_id='', batch_id=''):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    wb=Workbook(); wb.remove(wb.active)
    common=['Design ID','Batch ID','Design name','Master SKU','Product name','Party / suppliers','Batch start']
    schemas={
      'Samples': ['Design ID','Design name','Master SKU','Product name','Party / suppliers','Received date','Fabric','Finish','Shade','Reference','Sample meters','Width (in)','Sample lot','Sample photo saved'],
      'Batches': common+['Purchased m','Issued m','Cut pcs','QC passed','QC rejected','Transferred pcs','Fabric consumed cost','Labour cost','Other cost','Total cost','Cost / passed pc','Status'],
      'Purchases': common+['Purchase date','Supplier','Lot','Finish','Meters','Rate / m','Amount','Unissued m'],
      'Issues': common+['Issue date','Master','Lot','Issued m'],
      'Cutting': common+['Cut date','Master','Meters','Consumption m/pc','Waste %','Size','Ratio','Cut pcs'],
      'Job work': common+['Work date','Worker','Operation','Pieces','Rate / pc','Amount'],
      'QC': common+['QC date','Date basis','Size','Accepted','Rejected','Other cost (batch, once)'],
      'Transfers': common+['Transfer date','Destination SKU','Size','Transferred pcs','Cost / pc','Amount'],
    }
    modules={'lookbook':['Samples'],'history':['Batches'],'dashboard':list(schemas),'detail':list(schemas),'purchases':['Purchases'],'issue':['Issues'],'cutting':['Cutting'],'jobs':['Job work'],'qc':['QC'],'transfer':['Transfers']}
    rows={name:[] for name in modules[scope]}
    for name in schemas:
        if name not in ('Batches',): schemas[name] += ['Record status','Batch status']
    def add(name, row, event_date, record_status='', batch_status=''):
        if name in rows and ((scope in ('history','detail') and name!='Samples') or in_date(event_date)):
            rows[name].append(row if name=='Batches' else row+[record_status,batch_status])
    def in_date(value): return (not from_date or value>=from_date) and (not to_date or value<=to_date)
    def parties(d,b=None):
        return ', '.join(dict.fromkeys(x for x in [d['supplier'],result['catalog'].get(d['sku'],{}).get('party',''),*(p['supplier'] for z in ([b] if b else d['batches']) for p in z['purchases'])] if x))
    def matches(d,b=None):
        vals=[d['name'],d['sku'],d['fabric'],d['finish'],d['shade'],d['ref'],d['display_id'],d['sample_lot'],result['catalog'].get(d['sku'],{}).get('name',''),parties(d,b)]
        for z in ([b] if b else d['batches']): vals.extend([z['date'],z['display_id'],z['id'],status(z)])
        return all(word in ' '.join(vals).lower() for word in q.lower().split())
    def qty(rec,key): return sum(rec[key]) if rec else 0
    def status(b): return 'Transferred' if b['transfer'] else ('QC complete' if qty(b['qc'],'accepted')+qty(b['qc'],'rejected')==qty(b['cut'],'actual') else 'Partial QC') if b['qc'] else 'Stitching' if b['jobs'] else 'Cutting' if b['cut'] else 'Issued' if b['issues'] else 'Purchased' if b['purchases'] else 'Planning'
    for d in result['designs']:
        if design_id and d['id']!=design_id: continue
        product=result['catalog'].get(d['sku'],{}).get('name','')
        selected_batches=[b for b in d['batches'] if (not batch_id or b['id']==batch_id) and matches(d,b) and (scope!='history' or in_date(b['date']))]
        if (scope=='detail' and (selected_batches or not batch_id)) or (scope not in ('history','detail') and matches(d) and in_date(d['date'])):
            if 'Samples' in rows: rows['Samples'].append([d['display_id'],d['name'],d['sku'],product,parties(d),d['date'],d['fabric'],d['finish'],d['shade'],d['ref'],d['meters'],d['width'],d['sample_lot'],'Yes' if d['photo'] else 'No','Sample saved', ', '.join(dict.fromkeys(status(b) for b in d['batches'] if not batch_id or b['id']==batch_id)) or 'No batch'])
        for b in selected_batches:
            pre=[d['display_id'],b['display_id'],d['name'],d['sku'],product,parties(d,b),b['date']]
            c,j,k,t=b['cut'],b['jobs'],b['qc'],b['transfer'];sizes=b['sizes'];pm=sum(x['meters'] for x in b['purchases']);im=sum(x['meters'] for x in b['issues']);purchase_cost=sum(x['meters']*x['rate'] for x in b['purchases']);fabric=purchase_cost/pm*c['meters'] if pm and c else 0;lab=sum(x['qty']*x['rate'] for x in j);other=k['extra'] if k else 0;total=fabric+lab+other;passed=qty(k,'accepted')
            add('Batches',pre+[pm,im,qty(c,'actual'),passed,qty(k,'rejected'),qty(t,'qty'),round(fabric,2),round(lab,2),round(other,2),round(total,2),round(total/passed,2) if passed else None,status(b)],b['date'])
            for x in b['purchases']: add('Purchases',pre+[x['date'],x['supplier'],x['lot'],x['finish'],x['meters'],x['rate'],round(x['meters']*x['rate'],2),round(x['meters']-sum(y['meters'] for y in b['issues'] if y['lot']==x['lot']),2)],x['date'],'Fully issued' if x['meters']-sum(y['meters'] for y in b['issues'] if y['lot']==x['lot'])<=1e-6 else 'Fabric available',status(b))
            for x in b['issues']: add('Issues',pre+[x['date'],x['master'],x['lot'],x['meters']],x['date'],'Issued',status(b))
            for i,size in enumerate(sizes):
                if c: add('Cutting',pre+[c['date'],c['master'],c['meters'],c['consumption'],c['waste'],size,c['ratio'][i],c['actual'][i]],c['date'],'Cut recorded',status(b))
                if k:
                    day=k.get('date') or b['date'];add('QC',pre+[day,'Inspection date' if k.get('date') else 'Batch start (legacy; actual QC date not recorded)',size,k['accepted'][i],k['rejected'][i],k['extra'] if i==0 else None],day,'QC complete' if qty(k,'accepted')+qty(k,'rejected')==qty(c,'actual') else 'Partial QC',status(b))
                if t: add('Transfers',pre+[t['date'],t['sku'],size,t['qty'][i],t['cost'],round(t['qty'][i]*t['cost'],2)],t['date'],'Transferred',status(b))
            for x in j: add('Job work',pre+[x['date'],x['worker'],x['operation'],x['qty'],x['rate'],round(x['qty']*x['rate'],2)],x['date'],'Operation recorded',status(b))
    # Reports contain only the selected module. Design View is a single, sectioned sheet.
    labels={'Samples':'Sample Lookbook','Batches':'Repeat & History','Purchases':'Fabric Purchasing','Issues':'Fabric Issue','Cutting':'Cutting & Planning','Job work':'Stitching & Job Work','QC':'Finishing & QC','Transfers':'Inventory Transfer'}
    colors={'Transferred':'D1FAE5','QC complete':'D1FAE5','Partial QC':'FEF3C7','Planning':'EDE9FE','Purchased':'E0F2FE','Issued':'DBEAFE','Cutting':'E0F2FE','Stitching':'FEF3C7','Fully issued':'D1FAE5','Fabric available':'E0F2FE'}
    def safe(v): return ILLEGAL_CHARACTERS_RE.sub('',v) if isinstance(v,str) else v
    def put(ws,r,c,v):
        cell=ws.cell(r,c,safe(v))
        if isinstance(v,str): cell.data_type='s'
        return cell
    def banner(ws,r,text,last,color='075B49',size=13):
        ws.merge_cells(start_row=r,start_column=1,end_row=r,end_column=last)
        cell=put(ws,r,1,text);cell.fill=PatternFill('solid',fgColor=color);cell.font=Font(name='Calibri',bold=True,color='FFFFFF',size=size);cell.alignment=Alignment(vertical='center',wrap_text=True);ws.row_dimensions[r].height=30
    def setup(ws,title,last):
        ws.sheet_view.showGridLines=False;ws.sheet_properties.pageSetUpPr.fitToPage=True
        ws.page_setup.orientation='landscape';ws.page_setup.fitToWidth=1;ws.page_setup.fitToHeight=0
        banner(ws,1,'MYRAA | '+title,last,size=18)
        for r,text in [(2,f'Period: {from_date or "All dates"}  to  {to_date or "All dates"} | Search: {q or "All records"}'),(3,'INR | Dates are recorded event dates; legacy QC uses batch start. Attachments remain in the app.'),(4,'Cutting meterage is repeated per size; do not sum it across sizes.')]:
            ws.merge_cells(start_row=r,start_column=1,end_row=r,end_column=last);cell=put(ws,r,1,text);cell.font=Font(name='Calibri',color='365B56',italic=r>2,size=10);cell.alignment=Alignment(wrap_text=True,vertical='center');ws.row_dimensions[r].height=24
        ws.freeze_panes='D6'
    def section(ws,name,r):
        cols=schemas[name];records=rows[name];last=len(cols)
        for i,head in enumerate(cols,1):
            cell=put(ws,r,i,head);cell.fill=PatternFill('solid',fgColor='08785E');cell.font=Font(name='Calibri',bold=True,color='FFFFFF');cell.alignment=Alignment(wrap_text=True,vertical='center')
            letter=get_column_letter(i);width= min(40,max(14,len(head)+3, 29 if 'name' in head.lower() or 'party' in head.lower() else 0))
            ws.column_dimensions[letter].width=max(width,ws.column_dimensions[letter].width or 0)
        ws.row_dimensions[r].height=32
        for j,record in enumerate(records,r+1):
            ws.row_dimensions[j].height=34
            for i,v in enumerate(record,1):
                cell=put(ws,j,i,v);head=cols[i-1];cell.font=Font(name='Calibri',size=11,color='163C35',bold='status' in head.lower());cell.fill=PatternFill('solid',fgColor=colors.get(v,'E5F3EF') if 'status' in head.lower() else ('F1F7F5' if (j-r)%2 else 'FFFFFF'));cell.alignment=Alignment(wrap_text=True,vertical='center',horizontal='right' if isinstance(v,(int,float)) else 'left');cell.border=Border(bottom=Side(style='hair',color='D9E8E2'))
                if isinstance(v,(int,float)) and any(k in head.lower() for k in ('cost','rate','amount')):cell.number_format='"₹" #,##0.00'
                elif isinstance(v,float):cell.number_format='#,##0.00'
        if not records:
            ws.merge_cells(start_row=r+1,start_column=1,end_row=r+1,end_column=last);put(ws,r+1,1,'No matching records').font=Font(italic=True,color='627B74')
        return r+max(1,len(records))
    if scope=='detail':
        ws=wb.create_sheet('Design file');last=max(map(len,schemas.values()));setup(ws,'Complete design file',last);r=6
        for name in rows:
            banner(ws,r,f'{labels[name]} | {len(rows[name])} records',last);r=section(ws,name,r+1)+3
        ws.freeze_panes='D6' # first section title stays below the frozen report header
    else:
        for name in rows:
            ws=wb.create_sheet(name);setup(ws,labels[name],len(schemas[name]));end=section(ws,name,5);ws.auto_filter.ref=f'A5:{get_column_letter(len(schemas[name]))}{end}'
    # Status colors are static snapshots; no formulas or macros from seller-provided values.
    return wb

@router.get('/export')
def export_factory(scope:Literal['dashboard','lookbook','purchases','issue','cutting','jobs','qc','transfer','history','detail']='dashboard', from_date:str='', to_date:str='', q:str='', design_id:str='', batch_id:str='', db:Session=Depends(get_db)):
    if tenant_id() is None: fail('Seller authentication required',401)
    try:
        if from_date: from_date=date.fromisoformat(from_date).isoformat()
        if to_date: to_date=date.fromisoformat(to_date).isoformat()
    except ValueError: fail('Invalid date filter')
    if from_date and to_date and from_date>to_date: fail('From date must not be after To date')
    result=read(db);wb=factory_export_workbook(result,scope,from_date,to_date,q,design_id,batch_id)
    buf=BytesIO();wb.save(buf)
    return Response(buf.getvalue(),media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',headers={'Content-Disposition':f'attachment; filename="MYRAA-Factory-{scope}-{date.today()}.xlsx"','Cache-Control':'no-store'})
