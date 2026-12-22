"""Makes one sample file per format for test/formats.mjs.  Usage: python samples.py <out folder> [folder with downloaded samples]
Needs: openpyxl python-docx python-pptx Pillow pymupdf."""
import binascii, json, pathlib, struct, subprocess, sys, zipfile
from PIL import Image, ImageDraw
import docx, openpyxl, pptx, fitz

out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
got = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None
FF = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]

im = Image.new("RGB", (640, 400), (32, 107, 87))
d = ImageDraw.Draw(im); d.rectangle((40, 40, 300, 360), fill=(230, 160, 40)); d.ellipse((340, 100, 600, 360), fill=(240, 240, 240))
for e in "png jpg gif bmp ico webp tiff".split(): im.save(out / f"圖片.{e}")
im.resize((512, 512)).convert("RGBA").save(out / "圖示.icns")
(out / "向量.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#1d6b57"/><circle cx="60" cy="50" r="35" fill="#e6a028"/></svg>', "utf-8")
r, g, b = im.split()
(out / "設計.psd").write_bytes(b"8BPS" + struct.pack(">H6xHIIHH", 1, 3, 400, 640, 8, 3) + struct.pack(">III", 0, 0, 0) + b"\0\0" + r.tobytes() + g.tobytes() + b.tobytes())

doc = docx.Document(); doc.add_heading("咖啡機操作說明", 1); doc.add_paragraph("第一段：開機前先確認水位。"); t = doc.add_table(2, 2); t.cell(0, 0).text = "項目"; t.cell(0, 1).text = "數值"; t.cell(1, 0).text = "水位"; t.cell(1, 1).text = "0.6 MPa"; doc.save(out / "說明.docx")
wb = openpyxl.Workbook(); ws = wb.active; ws.title = "水量"; ws.append(["批號", "毫升", "合計"]); ws.append(["A01", 120.5, "=B2*2"]); ws.append(["A02", 98, "=SUM(B2:B3)"])
w2 = wb.create_sheet("水壓 紀錄"); w2.append(["時間", "bar"]); w2.append(["10:00", 35]); wb.save(out / "紀錄.xlsx")
(out / "舊表.csv").write_bytes("品名,數量\n螺絲,10\n\"墊片,大\",20\n".encode("big5")); (out / "表.tsv").write_text("a\tb\n1\t2\n", "utf-8")
p = pptx.Presentation(); s = p.slides.add_slide(p.slide_layouts[0]); s.shapes.title.text = "專案進度"; s.placeholders[1].text = "2026 年 12 月"; p.save(out / "簡報.pptx")
f = fitz.open(); pg = f.new_page(); pg.insert_text((72, 100), "PDF sample page", fontsize=28); f.save(out / "圖面.pdf")

def z(name, files):
    with zipfile.ZipFile(out / name, "w", zipfile.ZIP_DEFLATED) as x:
        for k, v in files.items(): x.writestr(k, v)
z("壓縮.zip", {"資料/讀我.txt": "你好", "a.txt": "x" * 2000})
z("書.epub", {"mimetype": "application/epub+zip", "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OEBPS/b.opf"/></rootfiles></container>',
  "OEBPS/b.opf": '<package><manifest><item id="a" href="text/1.xhtml"/><item id="b" href="text/2.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
  "OEBPS/text/1.xhtml": '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>一</title><link rel="stylesheet" href="../s.css"/></head><body><h1>第一章 開始</h1><p>內文</p><img src="../p.png"/></body></html>',
  "OEBPS/text/2.xhtml": '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>二</title></head><body><h1>第二章 結束</h1></body></html>', "OEBPS/s.css": "h1{color:rgb(1,2,3)}", "OEBPS/p.png": (out / "圖片.png").read_bytes()})
z("心智圖.xmind", {"content.json": json.dumps([{"title": "畫布一", "rootTopic": {"title": "改版", "children": {"attached": [{"title": "附件"}, {"title": "預覽", "children": {"attached": [{"title": "影片"}]}}]}}}])})
z("舊心智圖.xmind", {"content.xml": '<xmap-content><sheet><topic id="1"><title>根</title><children><topics type="attached"><topic id="2"><title>枝</title></topic></topics></children></topic><title>畫布</title></sheet></xmap-content>'})
z("Hello.jar", {"META-INF/MANIFEST.MF": "Manifest-Version: 1.0\n", "Hello.class": b"\xca\xfe\xba\xbe\0\0\0\x34"})
(out / "Hello.class").write_bytes(b"\xca\xfe\xba\xbe\0\0\0\x34" + bytes(200))
tar = "C:/Windows/System32/tar.exe"
subprocess.run([tar, "-a", "-cf", str(out / "a.7z"), "-C", str(out), "表.tsv"], check=True); subprocess.run([tar, "-czf", str(out / "a.tar.gz"), "-C", str(out), "表.tsv"], check=True)

src = ["-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=3", "-f", "lavfi", "-i", "sine=440:duration=3"]
subprocess.run(FF + src + ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(out / "影片.mp4")], check=True)
subprocess.run(FF + src + ["-c:v", "mpeg4", "-c:a", "mp3", str(out / "舊影片.avi")], check=True)
subprocess.run(FF + src[4:] + ["-c:a", "aac", str(out / "聲音.m4a")], check=True)
(out / "字型.ttf").write_bytes(pathlib.Path("C:/Windows/Fonts/CascadiaMono.ttf").read_bytes())
(out / "程式.py").write_text('# 註解\nprint("你好")\n', "utf-8")
(out / "網頁.html").write_text('<meta charset="utf-8"><h1 id="t">等一下</h1><img src="圖片.png" width="80"><script>try{parent.document.title="hacked"}catch(e){t.textContent="沙盒正常"}</script>', "utf-8")
if got:
    for n in ("libheif.heic", "grid.heic", "snappy.parquet"): (out / n).write_bytes((got / n).read_bytes())
    lines = (got / "rar.uu").read_text().splitlines(); i = next(k for k, l in enumerate(lines) if l.startswith("begin "))
    (out / "a.rar").write_bytes(b"".join(binascii.a2b_uu(l) for l in lines[i + 1:] if l and l != "end"))
print(len(list(out.iterdir())), "files")
