import os, tempfile, unittest, io
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from openpyxl import load_workbook
from inventory import *

class Workflow(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.p=Path(self.temp.name)/"demo.sqlite"
        setup(self.p)
        self.r=[dict(sku="TEST-250",name="Акацієвий мед",category="Мед",pack="250 г",price=120)]
        with dbopen(self.p) as db: apply(db,"products",self.r,preview(db,"products",self.r),"1"*32)

    def test_templates_and_real_round_trip(self):
        for k,row in [("stock",["TEST-250",12]),("products",list(self.r[0].values()))]:
            wb=load_workbook(io.BytesIO(template(k)))
            self.assertEqual(len(wb.sheetnames),2)
            self.assertEqual(spreadsheet(template(k),k),[])
            wb.active.append(row)
            stream=io.BytesIO();wb.save(stream)
            self.assertEqual(spreadsheet(stream.getvalue(),k)[0]["sku"],"TEST-250")

    def test_preview_readonly_then_apply_and_replay(self):
        r=[dict(sku="TEST-250",qty=12)]
        with dbopen(self.p) as db:
            p=preview(db,"receipt",r);self.assertEqual(current(db,"TEST-250")["qty"],0)
            apply(db,"receipt",r,p,"2"*32,"Test Supplier 00001")
        with dbopen(self.p) as db:
            self.assertEqual(apply(db,"receipt",r,p,"2"*32)["status"],"already_applied")
        with dbopen(self.p) as db:
            with self.assertRaisesRegex(ValueError,"DUPLICATE_REFERENCE"):apply(db,"receipt",r,p,"3"*32,"test supplier 00001")
            self.assertEqual(current(db,"TEST-250")["qty"],12)
            self.assertEqual(db.execute("SELECT count(*) FROM movement").fetchone()[0],1)

    def test_stale_count_and_zero(self):
        r=[dict(sku="TEST-250",qty=4)]
        z=[dict(sku="TEST-250",qty=0)]
        with dbopen(self.p) as db:
            stale=preview(db,"count",z)
            apply(db,"receipt",r,preview(db,"receipt",r),"2"*32)
        with self.assertRaisesRegex(ValueError,"STALE_PREVIEW"):
            with dbopen(self.p) as db: apply(db,"count",z,stale,"3"*32)
        with dbopen(self.p) as db:
            apply(db,"count",z,preview(db,"count",z),"3"*32)
            self.assertEqual(current(db,"TEST-250")["qty"],0)

    def test_unknown_duplicate_negative_rejected(self):
        with dbopen(self.p) as db:
            self.assertEqual(preview(db,"receipt",[{"sku":"OTHER-1","qty":2}])[0]["error"],"UNKNOWN_SKU")
            self.assertEqual(preview(db,"writeoff",[{"sku":"TEST-250","qty":1}])[0]["error"],"OUT_OF_RANGE")
            self.assertEqual(preview(db,"products",self.r*2)[1]["error"],"DUPLICATE_SKU")

    def test_empty_price_does_not_reset(self):
        r=[{"sku":"TEST-250","price":None}]
        with dbopen(self.p) as db:
            p=preview(db,"products",r);self.assertEqual(p[0]["after"]["cents"],12000)
            apply(db,"products",r,p,"2"*32)

    def test_photo(self):
        im=Image.new("RGB",(1100,340),"white")
        draw=ImageDraw.Draw(im)
        f=ImageFont.truetype("DejaVuSans.ttf",46)
        draw.multiline_text((70,50),"TEST-250 12\nTEST-500 6",font=f,fill="black",spacing=25)
        b=io.BytesIO();im.save(b,"PNG")
        self.assertEqual(photo(b.getvalue())["rows"],[{"sku":"TEST-250","qty":12},{"sku":"TEST-500","qty":6}])

if __name__=="__main__":unittest.main()
