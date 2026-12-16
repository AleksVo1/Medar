from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
import argparse,json,os,sqlite3,subprocess,zipfile
from inventory import *
ROOT=Path(__file__).resolve().parent

class Web(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def reply(self,obj,status=200,mime="application/json",filename=None):
        b=obj if isinstance(obj,bytes) else json.dumps(obj,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(b)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
        if filename: self.send_header("Content-Disposition",f'attachment; filename="{filename}"')
        self.end_headers();self.wfile.write(b)
    def allowed(self):
        h=self.headers.get_all("Host",[])
        port=self.server.server_port
        return len(h)==1 and h[0] in (f"127.0.0.1:{port}",f"localhost:{port}")
    def do_GET(self):
        if not self.allowed(): return self.reply({"error":"FORBIDDEN"},403)
        if self.path in ("/","/ui.js"):
            f="index.html" if self.path=="/" else "ui.js"
            return self.reply((ROOT/f).read_bytes(),mime="text/html; charset=utf-8" if f.endswith("html") else "text/javascript")
        if self.path in ("/products.xlsx","/stock.xlsx"):
            return self.reply(template(self.path.split(".")[0][1:]),mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",filename=self.path[1:])
        if self.path=="/state":
            with dbopen(self.server.inventory_path) as db:
                return self.reply({"items":[dict(x) for x in db.execute("SELECT * FROM items ORDER BY sku LIMIT 501")],
                                   "movements":[dict(x) for x in db.execute("SELECT * FROM movement ORDER BY id DESC LIMIT 100")]})
        self.reply({"error":"NOT_FOUND"},404)
    def do_POST(self):
        if not self.allowed() or self.headers.get_all("Origin",[])!=["http://"+self.headers["Host"]]:
            return self.reply({"error":"FORBIDDEN"},403)
        try:
            lengths=self.headers.get_all("Content-Length",[])
            if len(lengths)!=1 or not lengths[0].isascii() or not lengths[0].isdigit() or self.headers.get("Transfer-Encoding"):
                raise ValueError("INVALID_LENGTH")
            n=int(lengths[0])
            if not 0<n<=8_000_000: raise ValueError("INVALID_LENGTH")
            raw=self.rfile.read(n)
            if len(raw)!=n: raise ValueError("INVALID_LENGTH")
            if self.path=="/photo": return self.reply(photo(raw))
            if self.path in ("/read/products","/read/stock"):
                return self.reply({"rows":spreadsheet(raw,self.path.rsplit("/",1)[1])})
            if self.path not in ("/preview","/apply"): return self.reply({"error":"NOT_FOUND"},404)
            j=json.loads(raw)
            with dbopen(self.server.inventory_path) as db:
                value=preview(db,j["kind"],j["rows"]) if self.path=="/preview" else apply(db,j["kind"],j["rows"],j["expected"],j["batch"],j.get("reference",""))
            self.reply(value)
        except (ValueError,KeyError,TypeError) as e:
            self.reply({"error":str(e)[:120]},422)
        except (OSError,zipfile.BadZipFile,subprocess.SubprocessError,sqlite3.Error,Warning):
            self.reply({"error":"UNAVAILABLE"},422)

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--port",type=int,default=4180)
    p.add_argument("--db",type=Path,default=Path.home()/".medar-a2-preview.sqlite")
    args=p.parse_args()
    os.umask(0o077)
    setup(args.db)
    with ThreadingHTTPServer(("127.0.0.1",args.port),Web) as s:
        s.inventory_path=args.db
        print(f"http://127.0.0.1:{s.server_port}",flush=True)
        s.serve_forever()
