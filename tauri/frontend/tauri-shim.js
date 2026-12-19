/* Tauri 桥：把 /api/* 的 fetch 转成 invoke('api_route')，图片代理转自定义协议 */
(function(){
  try{
    var T = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
    if (!T) return;
    window.__XHH_TAURI__ = true;
    window.addEventListener('error', function(e){ try { T('js_log', { msg: '[error] ' + e.message + ' @' + e.filename + ':' + e.lineno }); } catch(_){} });
    window.addEventListener('unhandledrejection', function(e){ try { T('js_log', { msg: '[reject] ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason) }); } catch(_){} });
    var _ce = console.error.bind(console);
    console.error = function(){ try { T('js_log', { msg: '[console.error] ' + Array.prototype.slice.call(arguments).map(String).join(' ') }); } catch(_){} return _ce.apply(null, arguments); };
    window.__IMG_ORIGIN__ = 'http://xhhimg.localhost';
    window.__MEDIA_ORIGIN__ = 'http://127.0.0.1:17871';  /* V147 · /media 走本地流式代理（Range 透传、边下边播），不再走 xhhmedia 整段缓冲 */
    window.__VID_BASE__ = 'http://127.0.0.1:17871/video';  /* 本地流式代理（Rust TcpListener） */
    window.__openExternal = function(u){ try { T('open_external', { url: String(u) }); } catch(e){} };
    var origFetch = window.fetch.bind(window);
    function qsToObj(qs){
      var o = {};
      if (!qs) return o;
      new URLSearchParams(qs).forEach(function(v, k){ o[k] = v; });
      return o;
    }
    window.fetch = function(u, opts){
      try{
        if (typeof u === 'string' && u.indexOf('/api/') === 0){
          var qi = u.indexOf('?');
          var path = qi >= 0 ? u.slice(0, qi) : u;
          var q = qsToObj(qi >= 0 ? u.slice(qi + 1) : '');
          var method = (opts && opts.method) ? String(opts.method).toUpperCase() : 'GET';
          var body = {};
          if (opts && opts.body){
            if (typeof opts.body === 'string'){
              var _ct = '';
              try { _ct = String((opts.headers && (opts.headers['Content-Type'] || opts.headers['content-type'])) || ''); } catch(e){}
              if (_ct.indexOf('json') >= 0){
                /* JSON body（如 /api/upload 的 {name,mime,data}）：shim 原来只会按 urlencoded 解析，JSON 会变空 body */
                try { var jo = JSON.parse(opts.body) || {}; Object.keys(jo).forEach(function(k){ body[k] = (typeof jo[k] === 'string') ? jo[k] : JSON.stringify(jo[k]); }); } catch(e){}
              } else {
                try { var p = new URLSearchParams(opts.body); p.forEach(function(v,k){ body[k]=v; }); } catch(e){}
              }
            } else if (typeof FormData !== 'undefined' && opts.body instanceof FormData){
              opts.body.forEach(function(v,k){ if (typeof v === 'string') body[k]=v; });
            }
          }
          if (path === '/api/win'){
            return T('win_action', { action: q.action || '' }).then(function(d){
              return new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } });
            });
          }
          return T('api_route', { path: path, query: q, body: body }).then(function(d){
            return new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } });
          }).catch(function(e){
            return new Response(JSON.stringify({ status: 'failed', msg: String(e), result: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
          });
        }
      }catch(e){}
      return origFetch(u, opts);
    };
    // 标题栏拖动（阈值拖动）：顶栏任意位置都能拖，包括按钮——
    // 按住移动 >5px 才开始拖窗口；没移动就是普通点击（按钮照常生效）
    (function(){
      var downX = 0, downY = 0, armed = false, dragging = false, isCtl = false;
      document.addEventListener('mousedown', function(e){
        if (e.button !== 0 || e.buttons !== 1) return;
        var t = e.target;
        if (!t || !t.closest) return;
        if (t.closest('input, textarea, select, .no-drag, [data-tauri-drag-region="false"]')) return;
        var bar = t.closest('#titlebar, .topbar, .titlebar');
        if (!bar) return;
        downX = e.screenX; downY = e.screenY;
        dragging = false;
        isCtl = !!t.closest('button, a, [role="button"]');
        if (isCtl){
          armed = true;                       // 按钮上：先等移动
        } else {
          armed = false;                      // 空白/文字/图标上：立即拖
          try { T('drag_window', {}); } catch(_){}
        }
      }, true);
      document.addEventListener('mousemove', function(e){
        if (!armed || dragging) return;
        if (!(e.buttons & 1)) { armed = false; return; }
        if (Math.abs(e.screenX - downX) + Math.abs(e.screenY - downY) > 5){
          dragging = true; armed = false;
          try { T('drag_window', {}); } catch(_){}
        }
      }, true);
      document.addEventListener('mouseup', function(){ armed = false; }, true);
      // 拖过窗口之后吞掉一次 click，避免松手误触按钮
      document.addEventListener('click', function(e){
        if (dragging){ dragging = false; e.stopPropagation(); e.preventDefault(); }
      }, true);
    })();
  }catch(e){}
})();
