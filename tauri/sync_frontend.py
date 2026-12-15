# -*- coding: utf-8 -*-
"""把 p4/client/static 同步成 Tauri 的 dist，并注入 Tauri 桥。
   python sync_frontend.py
"""
import os, shutil, sys, re, hashlib

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..'))
SRC = os.path.join(REPO, 'p4', 'client', 'static')
if not os.path.isdir(SRC):
    SRC = os.path.join(REPO, 'heybox-github-repos', 'p4', 'client', 'static')
DIST = os.path.join(HERE, 'dist')
DST_STATIC = os.path.join(DIST, 'static')

if not os.path.isdir(SRC):
    print('找不到前端源目录:', SRC); sys.exit(1)

if os.path.isdir(DST_STATIC):
    shutil.rmtree(DST_STATIC)
shutil.copytree(SRC, DST_STATIC)

html = open(os.path.join(SRC, 'index.html'), encoding='utf-8').read()
if 'tauri-shim.js' not in html:
    html = html.replace('<script src="/static/app.js', '<script src="/tauri-shim.js"></script>\n<script src="/static/app.js', 1)
open(os.path.join(DIST, 'index.html'), 'w', encoding='utf-8').write(html)
shutil.copyfile(os.path.join(HERE, 'frontend', 'tauri-shim.js'), os.path.join(DIST, 'tauri-shim.js'))

# 图片代理换成 Tauri 自定义协议
ap = os.path.join(DST_STATIC, 'app.js')
a = open(ap, encoding='utf-8').read()
a = a.replace("`/img?url=${encodeURIComponent(u)}${w ? '&w=' + w : ''}`",
              "`${window.__IMG_ORIGIN__||''}/img?url=${encodeURIComponent(u)}${w ? '&w=' + w : ''}`")
a = a.replace("const url = '/img?url=' + encodeURIComponent(a.avatar);",
              "const url = (window.__IMG_ORIGIN__||'') + '/img?url=' + encodeURIComponent(a.avatar);")
open(ap, 'w', encoding='utf-8').write(a)
# cache-bust：WebView2 会按 URL 缓存 CSS/JS，内容变了必须换 ?v= 才生效
def _bust(html_text, fname):
    fp = os.path.join(DST_STATIC, fname)
    h = hashlib.md5(open(fp, 'rb').read()).hexdigest()[:8]
    return re.sub(r'/static/' + re.escape(fname) + r'\?v=[0-9A-Za-z]+',
                  '/static/' + fname + '?v=' + h, html_text)
html = _bust(html, 'app.css')
html = _bust(html, 'app.js')
open(os.path.join(DIST, 'index.html'), 'w', encoding='utf-8').write(html)
print('dist 已同步:', DIST)

