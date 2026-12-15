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
    window.__VID_BASE__ = 'http://xhhvid.localhost/';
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
              try { var p = new URLSearchParams(opts.body); p.forEach(function(v,k){ body[k]=v; }); } catch(e){}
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
    // 标题栏拖动：-webkit-app-region 在 WebView2 下不生效，改用 Tauri 的 startDragging
    document.addEventListener('mousedown', function(e){
      if (e.buttons !== 1 || e.button !== 0) return;
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('button, a, input, textarea, select, .no-drag, [data-tauri-drag-region="false"]')) return;
      var bar = t.closest('#titlebar, .topbar, .titlebar');
      if (bar) { try { T('drag_window', {}); } catch(err){} }
    });
  }catch(e){}
})();
