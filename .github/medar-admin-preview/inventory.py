from contextlib import contextmanager
import hashlib, io, json, re, sqlite3, subprocess, warnings, zipfile
from pathlib import Path
from PIL import Image, ImageOps
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill

PRODUCT = ("SKU","Товар","Категорія","Фасування","Ціна, грн")
STOCK = ("SKU","Кількість")
SKU = re.compile(r"[A-Z0-9][A-Z0-9_-]{0,39}", re.ASCII)
MAX = 99999

def template(kind):
    if kind not in ("products","stock"): raise ValueError("INVALID_KIND")
    wb=Workbook()
    s=wb.active
    s.title="Товари" if kind=="products" else "Залишки"
    s.append(PRODUCT if kind=="products" else STOCK)
    for c in s[1]:
        c.font=Font(color="FFFFFF",bold=True)
        c.fill=PatternFill("solid",fgColor="67401C")
    s.freeze_panes="B2"
    for pos, width in zip("ABCDE",(20,30,22,18,16)):
        s.column_dimensions[pos].width=width
    s.column_dimensions["A"].number_format="@"
    example=wb.create_sheet("Приклад")
    example.append(PRODUCT if kind=="products" else STOCK)
    for row in ([["TEST-250","Акацієвий мед","Мед","250 г",120],["TEST-500","Акацієвий мед","Мед","500 г",210]] if kind=="products" else [["TEST-250",12],["TEST-500",6]]):
        example.append(row)
    out=io.BytesIO()
    wb.save(out)
    return out.getvalue()

def spreadsheet(raw,kind):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        entries=z.infolist()
        if len(entries)>100 or sum(i.file_size for i in entries)>5_000_000:
            raise ValueError("FILE_TOO_LARGE")
    wb=load_workbook(io.BytesIO(raw),read_only=True,keep_links=False)
    try:
        s=wb["Товари" if kind=="products" else "Залишки"]
        expected=PRODUCT if kind=="products" else STOCK
        if (s.max_row or 0)>501 or s.max_column!=len(expected): raise ValueError("TEMPLATE_REQUIRED")
        cells=iter(s.iter_rows())
        if tuple(c.value for c in next(cells,()))!=expected: raise ValueError("TEMPLATE_REQUIRED")
        rows=[]
        for no,line in enumerate(cells,2):
            if all(c.value is None for c in line): continue
            if any(c.data_type=="f" for c in line): raise ValueError(f"FORMULA:{no}")
            rows.append(dict(zip(("sku","name","category","pack","price") if kind=="products" else ("sku","qty"),(c.value for c in line))))
        return rows
    finally:
        wb.close()

def photo(raw):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(raw)) as im:
            if im.format not in ("JPEG","PNG","WEBP") or im.width*im.height>20_000_000:
                raise ValueError("INVALID_IMAGE")
            im=ImageOps.grayscale(ImageOps.exif_transpose(im))
            im.thumbnail((2400,2400))
            buf=io.BytesIO()
            im.save(buf,format="PNG")
    result=subprocess.run(["tesseract","stdin","stdout","--psm","6","-l","eng"],input=buf.getvalue(),capture_output=True,check=True,timeout=15)
    return parse_ocr(result.stdout.decode("utf-8"))

def parse_ocr(text):
    hits=[]; uncertain=0
    for line in text.splitlines():
        if not line.strip(): continue
        m=re.fullmatch(r"\s*([A-Z0-9][A-Z0-9_-]{0,39})\s+(?:[x×]\s*)?([1-9][0-9]{0,4})\s*",line)
        if m and any(c.isdigit() for c in m[1]):
            hits.append({"sku":m[1],"qty":int(m[2])})
        else:
            uncertain+=1
    return {"rows":hits,"unrecognized":uncertain}

@contextmanager
def dbopen(path):
    db=sqlite3.connect(path,timeout=5)
    db.row_factory=sqlite3.Row
    try:
        with db: yield db
    finally:
        db.close()

def setup(path):
    with dbopen(path) as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS items(
          sku TEXT PRIMARY KEY,name TEXT NOT NULL,category TEXT NOT NULL,pack TEXT NOT NULL,
          cents INTEGER NOT NULL,qty INTEGER NOT NULL DEFAULT 0 CHECK(qty BETWEEN 0 AND 99999),
          rev INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY,kind TEXT NOT NULL, fingerprint TEXT NOT NULL, at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE UNIQUE INDEX IF NOT EXISTS one_reference ON batches(fingerprint) WHERE fingerprint<>'';
        CREATE TABLE IF NOT EXISTS movement(id INTEGER PRIMARY KEY,batch TEXT NOT NULL,sku TEXT NOT NULL,
          before INTEGER NOT NULL,after INTEGER NOT NULL,kind TEXT NOT NULL,at TEXT DEFAULT CURRENT_TIMESTAMP);
        """)

def current(db,sku):
    r=db.execute("SELECT * FROM items WHERE sku=?",(sku,)).fetchone()
    return dict(r) if r else None

def preview(db,kind,rows):
    if kind not in ("products","receipt","writeoff","count"): raise ValueError("INVALID_KIND")
    if not isinstance(rows,list) or not 1<=len(rows)<=500: raise ValueError("INVALID_ROWS")
    seen=set(); result=[]
    for number,r in enumerate(rows,1):
        try:
            sku=r.get("sku")
            if not (isinstance(sku,str) and SKU.fullmatch(sku)): raise ValueError("INVALID_SKU")
            if not (sku not in seen): raise ValueError("DUPLICATE_SKU")
            seen.add(sku)
            old=current(db,sku)
            if kind=="products":
                data={}
                for field in ("name","category","pack"):
                    value=r.get(field)
                    if value is None and old: value=old[field]
                    if not (isinstance(value,str) and 1<=len(value.strip())<=120): raise ValueError("INVALID_"+field.upper())
                    data[field]=value.strip()
                val=r.get("price")
                if val is None and old: cents=old["cents"]
                else:
                    from decimal import Decimal
                    amount=Decimal(str(val))*100
                    if not (amount.is_finite() and 0<=amount<=100000000 and amount==int(amount)): raise ValueError("INVALID_PRICE")
                    cents=int(amount)
                data["cents"]=cents
                result.append({"sku":sku,"before":old,"after":data,"action":"update" if old else "create"})
            else:
                if not (old is not None): raise ValueError("UNKNOWN_SKU")
                n=r.get("qty")
                if not (type(n) is int and (0 if kind=="count" else 1)<=n<=MAX): raise ValueError("INVALID_QUANTITY")
                qty=old["qty"]
                after=n if kind=="count" else qty+n if kind=="receipt" else qty-n
                if not (0<=after<=MAX): raise ValueError("OUT_OF_RANGE")
                result.append({"sku":sku,"before":qty,"after":after,"rev":old["rev"],"action":kind})
        except (AssertionError, ValueError, TypeError, ArithmeticError, AttributeError) as e:
            result.append({"row":number,"error":str(e)[:80] or "INVALID_ROW"})
    return result

def apply(db,kind,rows,expected,batch,reference=""):
    if not isinstance(batch,str) or not re.fullmatch(r"[a-f0-9]{32}",batch): raise ValueError("INVALID_BATCH")
    if not isinstance(reference,str) or len(reference)>100: raise ValueError("INVALID_REFERENCE")
    fp=hashlib.sha256(reference.strip().casefold().encode()).hexdigest() if reference.strip() else ""
    db.execute("BEGIN IMMEDIATE")
    if db.execute("SELECT 1 FROM batches WHERE id=?",(batch,)).fetchone(): return {"status":"already_applied"}
    if fp and db.execute("SELECT 1 FROM batches WHERE fingerprint=?",(fp,)).fetchone(): raise ValueError("DUPLICATE_REFERENCE")
    checked=preview(db,kind,rows)
    if any("error" in r for r in checked): raise ValueError("INVALID_ROWS")
    if checked!=expected: raise ValueError("STALE_PREVIEW")
    db.execute("INSERT INTO batches (id,kind,fingerprint) VALUES(?,?,?)",(batch,kind,fp))
    for r in checked:
        sku=r["sku"]; v=r["after"]
        if kind=="products":
            db.execute("""INSERT INTO items(sku,name,category,pack,cents) VALUES(?,?,?,?,?)
                ON CONFLICT(sku) DO UPDATE SET name=excluded.name,category=excluded.category,
                pack=excluded.pack,cents=excluded.cents,rev=items.rev+1""",(sku,v["name"],v["category"],v["pack"],v["cents"]))
        elif r["before"]!=v:
            db.execute("UPDATE items SET qty=?,rev=rev+1 WHERE sku=?",(v,sku))
            db.execute("INSERT INTO movement(batch,sku,before,after,kind) VALUES(?,?,?,?,?)",(batch,sku,r["before"],v,kind))
    return {"status":"applied","rows":len(checked)}
