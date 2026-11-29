"""Explicit Railway console helper: seed six marked demo designs, never stock.
Run from backend: python seed_factory_r38.py --list / --seller-id N [--apply]
"""
import argparse
import json
import sqlite3
from datetime import date, timedelta
from pathlib import Path
from database import SELLER_DB_ROOT, tenant_root
from factory_api import Design, assign_display_ids, validate_designs, LIMIT


def demo_records():
    names = [('Cotton Kurta','Cotton','Plain','Sage'),('Floral Shirt','Rayon','Printed','Rose'),('Embroidered Top','Georgette','Embroidered','Ivory'),('Denim Jacket','Denim','Plain','Indigo'),('Jacquard Tunic','Jacquard','Jacquard','Teal'),('Linen Pants','Linen','Plain','Sand')]
    result=[]
    for i,(name,fabric,finish,shade) in enumerate(names,1):
        day=(date.today()-timedelta(days=6-i)).isoformat(); marker=f'R38-DEMO-{i:02d}'; lot=f'DEMO-LOT-{i:02d}'
        purchases=[dict(date=day,supplier='DEMO Fabric Supplier',lot=lot,finish=finish,meters=300,rate=100+i*10)] if i>=2 else []
        issues=[dict(date=day,master='DEMO Master',lot=lot,meters=300)] if i>=3 else []
        cut=dict(date=day,master='DEMO Master',meters=300,consumption=1.5,waste=0,ratio=[2,3,3,2],actual=[40,60,60,40]) if i>=4 else None
        jobs=[dict(date=day,worker='DEMO Stitching Worker',operation='Stitching',qty=200,rate=60),dict(date=day,worker='DEMO Cutting Worker',operation='Other',qty=200,rate=10)] if i>=5 else []
        qc=dict(accepted=[40,60,58,40],rejected=[0,0,2,0],extra=500) if i==6 else None
        sizes=['28','30','32','34'] if i in (4,6) else ['S','M','L','XL']
        batch=dict(id=f'B-R38DEMO{i:02d}',date=day,sizes=sizes,purchases=purchases,issues=issues,cut=cut,jobs=jobs,qc=qc,transfer=None)
        result.append(Design.model_validate(dict(id=f'D-R38DEMO{i:02d}',name='[DEMO] '+name,sku='',date=day,fabric=fabric,finish=finish,shade=shade,ref=marker,meters=2,width=44,swatch=['sage','pink','blue'][i%3],photo='',supplier='DEMO Fabric Supplier',sample_lot=lot,batches=[batch])))
    return result


def seed(dbfile: Path, apply=False):
    # Open existing workspace only. No DB creation, no inventory operations.
    if not dbfile.is_file(): raise RuntimeError('Existing seller database not found')
    with sqlite3.connect(dbfile.resolve().as_uri()+'?mode=rw',uri=True,timeout=15) as conn:
        conn.execute('BEGIN IMMEDIATE')
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='myraa_factory_state'").fetchone():
            raise RuntimeError('Factory table missing. Deploy R38 and open Factory Studio first.')
        row=conn.execute('SELECT revision,payload FROM myraa_factory_state WHERE id=1').fetchone()
        existing=assign_display_ids([Design.model_validate(x) for x in json.loads(row[1])]) if row else []
        by_id={d.id:d for d in existing}; additions=[]
        for d in demo_records():
            if d.id in by_id:
                if by_id[d.id].ref!=d.ref: raise RuntimeError('Demo ID collision; nothing written')
                continue
            additions.append(d)
        combined=assign_display_ids(existing+additions,existing);validate_designs(combined)
        payload=json.dumps([d.model_dump(mode='json') for d in combined],ensure_ascii=True,separators=(',',':'))
        if len(payload.encode())>LIMIT: raise RuntimeError('Factory storage limit exceeded')
        if apply and additions:
            if row: conn.execute('UPDATE myraa_factory_state SET revision=?,payload=? WHERE id=1',(row[0]+1,payload))
            else: conn.execute('INSERT INTO myraa_factory_state(id,revision,payload) VALUES(1,1,?)',(payload,))
            conn.commit()
        else: conn.rollback()
        return len(additions),len(combined)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--list',action='store_true');p.add_argument('--seller-id');p.add_argument('--apply',action='store_true');a=p.parse_args()
    if a.list:
        for folder in sorted(SELLER_DB_ROOT.glob('seller_*')):
            if (folder/'inventory.db').is_file(): print(folder.name.removeprefix('seller_'))
        return
    if not a.seller_id: p.error('Explicit --seller-id required; use --list first')
    n,total=seed(tenant_root(a.seller_id)/'inventory.db',a.apply)
    print(f'{"APPLIED" if a.apply else "DRY RUN"}: seller {a.seller_id}; {n} new demo designs; {total} total designs. Inventory untouched.')

if __name__=='__main__': main()
