//! 大黑盒 · Tauri 2 桌面客户端（Rust 后端）

mod client;
mod config;
pub mod hkey;
mod pc;
mod qr;
mod routes;
mod routes_extra;
mod routes_extra2;

use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use tauri::Manager;

static CORE: OnceLock<routes::AppState> = OnceLock::new();

fn j(v: Option<&Value>) -> String { v.map(|x| x.to_string()).unwrap_or_default() }


#[tauri::command]
async fn api_route(
    path: String,
    query: HashMap<String, String>,
    body: HashMap<String, String>,
) -> Result<Value, String> {
    let st = CORE.get().ok_or("state not ready")?;
    Ok(routes::handle(st, &path, &query, &body).await)
}

#[tauri::command]
fn js_log(msg: String) -> Value {
    use std::io::Write;
    let path = config::exe_dir().join("tauri.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{}", msg);
    }
    json!({"ok": true})
}

#[tauri::command]
fn open_external(url: String) -> Value {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return json!({"ok": false});
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("cmd").args(["/C", "start", "", &url])
            .creation_flags(0x08000000)   /* V218 · CREATE_NO_WINDOW：别闪一下命令行窗口 */
            .spawn();
    }
    json!({"ok": true})
}

#[tauri::command]
fn set_theme_icon(theme: String, app: tauri::AppHandle) -> Value {
    let bytes: &'static [u8] = match theme.as_str() {
        "light" => include_bytes!("../icons/icon-light.png"),
        "glass" => include_bytes!("../icons/icon-glass.png"),
        _ => include_bytes!("../icons/icon-dark.png"),
    };
    let png = bytes.to_vec();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = handle.get_webview_window("main") {
            if let Ok(dec) = image::load_from_memory(&png) {
                let rgba = dec.to_rgba8();
                let (w, h) = rgba.dimensions();
                let img = tauri::image::Image::new_owned(rgba.into_raw(), w, h);
                let _ = win.set_icon(img);
            }
        }
    });
    json!({"ok": true})
}

#[tauri::command]
fn drag_window(window: tauri::Window) -> Value {
    let _ = window.start_dragging();
    json!({"ok": true})
}

#[tauri::command]
fn win_action(window: tauri::Window, action: String) -> Value {
    match action.as_str() {
        "min" => {
            let _ = window.minimize();
            json!({"ok": true, "state": "min"})
        }
        "max" => {
            let is_max = window.is_maximized().unwrap_or(false);
            if is_max {
                let _ = window.unmaximize();
                json!({"ok": true, "state": "normal"})
            } else {
                let _ = window.maximize();
                json!({"ok": true, "state": "max"})
            }
        }
        "close" => {
            let _ = window.close();
            json!({"ok": true})
        }
        _ => json!({"ok": false}),
    }
}

static IMG_HTTP: OnceLock<reqwest::Client> = OnceLock::new();

fn img_http() -> &'static reqwest::Client {
    IMG_HTTP.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
            .build()
            .expect("img http")
    })
}

type ImgEntry = (std::sync::Arc<Vec<u8>>, String);

fn img_cache() -> &'static Mutex<(HashMap<String, ImgEntry>, usize)> {
    static C: OnceLock<Mutex<(HashMap<String, ImgEntry>, usize)>> = OnceLock::new();
    C.get_or_init(|| Mutex::new((HashMap::new(), 0)))
}

const IMG_CACHE_MAX_BYTES: usize = 64 * 1024 * 1024;

async fn fetch_image_async(url: &str) -> Option<ImgEntry> {
    let cached = { img_cache().lock().unwrap().0.get(url).cloned() };
    if let Some((b, ct)) = cached {
        return Some((b, ct));
    }
    let http = img_http().clone();
    let url2 = url.to_string();
    /* V182 · 上游偶发 429/403（并发拉一堆头像时）→ 重试 3 次并校验状态码，别把错误页当图片返回 */
    let mut resp_opt = None;
    for attempt in 0..3 {
        if let Ok(rr) = http.get(&url2).header("Referer", "https://www.xiaoheihe.cn/").send().await {
            if rr.status().is_success() { resp_opt = Some(rr); break; }
        }
        if attempt < 2 { tokio::time::sleep(std::time::Duration::from_millis(220)).await; }
    }
    let resp = resp_opt?;
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();
    let bytes = resp.bytes().await.ok()?;
    if bytes.len() > 8 * 1024 * 1024 {
        return None;
    }
    let entry: ImgEntry = (std::sync::Arc::new(bytes.to_vec()), ct);
    {
        let mut g = img_cache().lock().unwrap();
        let (ref mut map, ref mut used) = *g;
        if !map.contains_key(url) {
            *used += entry.0.len();
            map.insert(url.to_string(), entry.clone());
            if *used > IMG_CACHE_MAX_BYTES {
                map.clear();
                *used = 0;
            }
        }
    }
    Some(entry)
}


static VIDEO_HTTP: OnceLock<reqwest::Client> = OnceLock::new();

fn video_http() -> &'static reqwest::Client {
    VIDEO_HTTP.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(300))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
            .build()
            .expect("video http")
    })
}

/* 同一个 link_id 的直链缓存 120 秒：播放器的 Range 请求很密，
   每次都要打一遍 /bbs/app/link/tree 接口会让起播和拖动都很慢。 */
static VID_URL_CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, (String, std::time::Instant)>>> = std::sync::OnceLock::new();

fn vid_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, (String, std::time::Instant)>> {
    VID_URL_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}
fn vid_cache_get(link_id: &str) -> Option<String> {
    if let Ok(m) = vid_cache().lock() {
        if let Some((u, t)) = m.get(link_id) {
            if t.elapsed().as_secs() < 120 { return Some(u.clone()); }
        }
    }
    None
}
fn vid_cache_put(link_id: &str, url: &str) {
    if let Ok(mut m) = vid_cache().lock() {
        if m.len() > 24 { m.clear(); }
        m.insert(link_id.to_string(), (url.to_string(), std::time::Instant::now()));
    }
}
fn vid_cache_del(link_id: &str) {
    if let Ok(mut m) = vid_cache().lock() { m.remove(link_id); }
}

async fn resolve_video_url(link_id: &str, direct: &str) -> Option<String> {
    if !direct.is_empty() {
        return Some(direct.to_string());
    }
    if link_id.is_empty() {
        return None;
    }
    if let Some(u) = vid_cache_get(link_id) { return Some(u); }
    let st = CORE.get()?;
    let client = st.client();
    let params = vec![
        ("link_id".to_string(), link_id.to_string()),
        ("page".to_string(), "1".to_string()),
        ("limit".to_string(), "1".to_string()),
    ];
    let d = crate::client::api(&client, "/bbs/app/link/tree", &params, 0, "GET").await;
    let link = d.pointer("/result/link")?;
    let mut u = link
        .get("video_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if u.is_empty() {
        u = link
            .pointer("/video_info/url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
    }
    if u.is_empty() { None } else { vid_cache_put(link_id, u.as_str()); Some(u) }
}

/* V146 · /media 通用媒体代理（Tauri 自定义协议 xhhmedia）：
   给悬停卡/账户菜单的 Steam 动画背景用，转发 Range 以便 WebView2 边下边播。 */
async fn proxy_media(url: &str, range: Option<String>) -> tauri::http::Response<Vec<u8>> {
    let http = video_http().clone();
    let mut rb = http
        .get(url)
        .header("Referer", "https://steamcommunity.com/")
        .header("Accept", "*/*");
    if let Some(r) = &range {
        rb = rb.header("Range", r);
    }
    let resp = match rb.send().await {
        Ok(r) => r,
        Err(_) => {
            return tauri::http::Response::builder()
                .status(502)
                .body(Vec::new())
                .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
        }
    };
    let status = resp.status().as_u16();
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let cr = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_string());
    let cl = resp
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_string());
    let bytes = resp.bytes().await.map(|b| b.to_vec()).unwrap_or_default();
    let mut b = tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", ct)
        .header("Accept-Ranges", "bytes")
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "max-age=3600");
    if let Some(v) = cr {
        b = b.header("Content-Range", v);
    }
    if let Some(v) = cl {
        b = b.header("Content-Length", v);
    }
    b.body(bytes)
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

async fn handle_video_request(uri: &str, range: Option<String>) -> tauri::http::Response<Vec<u8>> {
    let parsed = url::Url::parse(uri).ok();
    let mut link_id = String::new();
    let mut direct = String::new();
    if let Some(u) = &parsed {
        for (k, v) in u.query_pairs() {
            if k == "link_id" { link_id = v.to_string(); }
            else if k == "url" { direct = v.to_string(); }
        }
    }
    let vurl = match resolve_video_url(&link_id, &direct).await {
        Some(u) => u,
        None => return tauri::http::Response::builder().status(404).body(Vec::new()).unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
    };
    let mut req = video_http()
        .get(&vurl)
        .header("Referer", "https://www.xiaoheihe.cn/");
    if let Some(r) = &range {
        req = req.header("Range", r.as_str());
    }
    let resp = match req.send().await {
        Ok(r) => r,
        Err(_) => return tauri::http::Response::builder().status(404).body(Vec::new()).unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
    };
    let status = resp.status().as_u16();
    let content_range = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let body = match resp.bytes().await {
        Ok(b) => b.to_vec(),
        Err(_) => return tauri::http::Response::builder().status(404).body(Vec::new()).unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
    };
    let mut b = tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", "video/mp4")
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", body.len().to_string())
        .header("Cache-Control", "no-store");
    if let Some(cr) = content_range {
        b = b.header("Content-Range", cr);
    }
    b.body(body).unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

fn build_selftest() -> bool {
    std::env::var("XHH_SELFTEST").map(|v| v == "1").unwrap_or(false)
}


/* ─────────────────────────────────────────────────────────────
   本地 HTTP 流式视频代理：http://127.0.0.1:17871/video?link_id=…
   原来的 xhhvid 自定义协议要把整个视频读进内存才能返回
   （Response<Vec<u8>>），大视频首帧很慢；多次 Range 请求再叠加会吃爆内存，
   WebView 渲染进程 OOM 崩溃 → 界面退回首页。
   这里起一个最小 HTTP/1.1 服务：边收边发，Range 透传，正确状态码/长度。
   ───────────────────────────────────────────────────────────── */
const VIDEO_PORT: u16 = 17871;

fn start_video_server(){
    std::thread::spawn(||{
        let listener = match std::net::TcpListener::bind(("127.0.0.1", VIDEO_PORT)){
            Ok(l) => l,
            Err(_) => return,
        };
        for c in listener.incoming(){
            if let Ok(stream) = c {
                std::thread::spawn(||{ handle_video_conn(stream) });
            }
        }
    });
}

/* V277 · 实况照片转码：HEVC .mov（WebView2 解不了）→ H.264 mp4，缓存到临时目录 */
fn live_find_ffmpeg() -> String {
    if let Ok(p) = std::env::var("FFMPEG_BIN") {
        if !p.is_empty() && std::path::Path::new(&p).exists() { return p; }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p = dir.join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" });
            if p.exists() { return p.to_string_lossy().to_string(); }
        }
    }
    /* 常见安装位置（scoop shims / winget links） */
    for p in [
        r"D:\Scoop\shims\ffmpeg.exe",
        r"C:\ProgramData\chocolatey\bin\ffmpeg.exe",
    ] {
        if std::path::Path::new(p).exists() { return p.to_string(); }
    }
    if let Ok(up) = std::env::var("USERPROFILE") {
        let p = format!("{}/scoop/shims/ffmpeg.exe", up);
        if std::path::Path::new(&p).exists() { return p; }
    }
    "ffmpeg".to_string()
}

async fn live_transcode(src: &str) -> Option<Vec<u8>> {
    if src.is_empty() || !src.contains("max-c.com") || !src.contains("/live/") { return None; }
    use std::hash::{Hash, Hasher};
    let dir = std::env::temp_dir().join("heybox_live");
    let _ = std::fs::create_dir_all(&dir);
    let mut hs = std::collections::hash_map::DefaultHasher::new();
    src.hash(&mut hs);
    let key = format!("{:x}", hs.finish());
    let out = dir.join(format!("{}-e.mp4", key));
    if out.metadata().map(|m| m.len() > 0).unwrap_or(false) {
        return std::fs::read(&out).ok();
    }
    let ff = live_find_ffmpeg();
    let mov = dir.join(format!("{}.mov", key));
    if !mov.exists() {
        let resp = video_http().get(src).header("Referer", "https://www.xiaoheihe.cn/").send().await.ok()?;
        if resp.status().as_u16() >= 400 { return None; }
        let bytes = resp.bytes().await.ok()?;
        let _ = std::fs::write(&mov, &bytes);
    }
    let tmp = dir.join(format!("{}.tmp.mp4", key));
    let (ff2, mov2, tmp2) = (ff.clone(), mov.clone(), tmp.clone());
    let ok = tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = std::process::Command::new(&ff2);
        cmd.args(["-y", "-loglevel", "error", "-i", mov2.to_str().unwrap_or(""),
                  "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
                  "-vf", "scale='min(2400,iw*2)':'min(2400,ih*2)':force_original_aspect_ratio=decrease:force_divisible_by=2,unsharp=5:5:0.5:5:5:0.0",
                  "-c:a", "aac", "-b:a", "128k", "-threads", "0",
                  "-movflags", "+faststart", tmp2.to_str().unwrap_or("")]);
        /* V279 · 隐藏 ffmpeg 控制台窗口 */
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.status().ok().map(|s| s.success()).unwrap_or(false)
    }).await.unwrap_or(false);
    if ok && tmp.metadata().map(|m| m.len() > 0).unwrap_or(false) {
        let _ = std::fs::rename(&tmp, &out);
        return std::fs::read(&out).ok();
    }
    None
}

fn handle_video_conn(mut stream: std::net::TcpStream){
    use std::io::{Read, Write};
    let mut buf = [0u8; 8192];
    let n = match stream.read(&mut buf){ Ok(n) if n > 0 => n, _ => return };
    let head = String::from_utf8_lossy(&buf[..n]).to_string();
    let first = head.lines().next().unwrap_or("");
    let path = first.split_whitespace().nth(1).unwrap_or("").to_string();
    /* V147 · 同时支持 /media?url=（悬停卡 Steam 动态背景走同一个流式代理，Range 透传、边下边播） */
    let is_media = path.starts_with("/media");
    let is_live = path.starts_with("/live");
    if !path.starts_with("/video") && !is_media && !is_live{
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    }
    let mut link_id = String::new();
    let mut direct = String::new();
    if let Ok(u) = url::Url::parse(&format!("http://local{}", path)){
        for (k, v) in u.query_pairs(){
            if k == "link_id" { link_id = v.to_string(); }
            else if k == "url" { direct = v.to_string(); }
        }
    }
    let mut range: Option<String> = None;
    for l in head.lines(){
        let low = l.to_ascii_lowercase();
        if low.starts_with("range:"){
            range = Some(l[6..].trim().to_string());
        }
    }
    tauri::async_runtime::block_on(async move {
        /* V277 · /live?url= → 实况照片 HEVC .mov 转 H.264 mp4 后返回 */
        if is_live {
            match live_transcode(&direct).await {
                Some(data) => {
                    let mut h = String::new();
                    h.push_str(&format!("HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: {}\r\nAccept-Ranges: none\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: max-age=86400\r\nConnection: close\r\n\r\n", data.len()));
                    if stream.write_all(h.as_bytes()).is_ok() {
                        let _ = stream.write_all(&data);
                        let _ = stream.flush();
                    }
                }
                None => {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                }
            }
            return;
        }
        let mut vurl = if is_media {
            if direct.is_empty() { return; }
            direct.clone()
        } else {
            match resolve_video_url(&link_id, &direct).await { Some(u) => u, None => return }
        };
        let referer = if is_media { "https://steamcommunity.com/" } else { "https://www.xiaoheihe.cn/" };
        let do_get = |u: &str, rg: Option<&str>| {
            let mut rq = video_http().get(u).header("Referer", referer);
            if let Some(r) = rg { rq = rq.header("Range", r); }
            rq
        };
        let mut resp = match do_get(&vurl, range.as_deref()).send().await { Ok(r) => r, Err(_) => return };
        if resp.status().as_u16() >= 400 && !link_id.is_empty() {
            vid_cache_del(&link_id);
            if let Some(u2) = resolve_video_url(&link_id, &direct).await {
                vurl = u2;
                resp = match do_get(&vurl, range.as_deref()).send().await { Ok(r) => r, Err(_) => return };
            }
        }
        let status = resp.status().as_u16();
        let cl = resp.headers().get(reqwest::header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
        let cr = resp.headers().get(reqwest::header::CONTENT_RANGE).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
        /* V150 · /video 必须强制 video/mp4（源站给 application/octet-stream，WebView2 不认就卡住不播）；
           /media（Steam 背景）才透传上游 Content-Type（video/webm 等） */
        let ct = if is_media {
            resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(|s| s.to_string()).unwrap_or_else(|| "video/webm".to_string())
        } else {
            "video/mp4".to_string()
        };
        let mut h = String::new();
        h.push_str(&format!("HTTP/1.1 {} {}\r\n", status, if status == 206 { "Partial Content" } else { "OK" }));
        h.push_str(&format!("Content-Type: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n", ct));
        if let Some(cl) = &cl { h.push_str(&format!("Content-Length: {}\r\n", cl)); }
        if let Some(cr) = &cr { h.push_str(&format!("Content-Range: {}\r\n", cr)); }
        h.push_str("\r\n");
        if stream.write_all(h.as_bytes()).is_err() { return; }
        loop {
            match resp.chunk().await {
                Ok(Some(chunk)) => { if stream.write_all(&chunk).is_err() { break; } }
                _ => break,
            }
        }
        let _ = stream.flush();
    });
}

pub fn run() {
    let cfg = config::load_config();
    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .gzip(true)
        .build()
        .expect("http client");
    let state = routes::AppState {
        cfg: Mutex::new(cfg),
        http,
        daily: Mutex::new(None),
        qr: Mutex::new(qr::QrState::empty()),
    };
    let _ = CORE.set(state);
    if std::env::var("XHH_SELFTEST").unwrap_or_default().is_empty() { start_video_server(); }

    let selftest = std::env::var("XHH_SELFTEST").unwrap_or_default();
    if selftest == "1" || selftest == "2" || selftest == "3" || selftest == "4" || selftest == "5" || selftest == "6" || selftest == "7" {
        if selftest == "7" {
            let st = CORE.get().unwrap();
            let run = |route: &str, q: Vec<(&str, &str)>| {
                let mut m = HashMap::new();
                for (k, v) in q { m.insert(k.to_string(), v.to_string()); }
                tauri::async_runtime::block_on(async { routes::handle(st, route, &m, &HashMap::new()).await })
            };
            let mr = run("/api/myreview", vec![("appid", "730")]);
            println!("MYREVIEW => {}", serde_json::to_string(&mr).unwrap_or_default());
            let gc = run("/api/gamecomments", vec![("appid", "730"), ("sort_type", "1"), ("limit", "30"), ("offset", "0")]);
            let list = gc.get("list").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            let n = list.len();
            let mine: Vec<String> = list.iter().filter(|x| x.to_string().contains("54029521")).map(|x| x.get("linkid").map(|v| v.to_string()).unwrap_or_default()).collect();
            println!("GAMECOMMENTS n={} mine={:?}", n, mine);
            let st2 = serde_json::to_string(&run("/api/status", vec![])).unwrap_or_default();
            println!("STATUS => {}", st2.chars().take(300).collect::<String>());
            return;
        }
        if selftest == "6" {
            let st = CORE.get().unwrap();
            let run = |route: &str, q: Vec<(&str, &str)>| {
                let mut m = HashMap::new();
                for (k, v) in q { m.insert(k.to_string(), v.to_string()); }
                tauri::async_runtime::block_on(async { routes::handle(st, route, &m, &HashMap::new()).await })
            };
            let uid = st.heybox_id();
            let feeds = run("/api/feeds", vec![]);
            let lid = feeds.pointer("/links/0/linkid").map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
            let aid = run("/api/gamerank", vec![("platform", "pc"), ("sort", "popular"), ("limit", "1")]);
            let appid = aid.pointer("/list/0/appid").map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
            let cases: Vec<(&str, Vec<(&str, &str)>)> = vec![
                ("/api/accounthome", vec![]),
                ("/api/messages", vec![("kind", "system")]),
                ("/api/messages", vec![("kind", "social")]),
                ("/api/msgcenter", vec![]),
                ("/api/officialmsg", vec![]),
                ("/api/chatstate", vec![]),
                ("/api/myposts", vec![("userid", &uid)]),
                ("/api/favours", vec![]),
                ("/api/mycomments", vec![]),
                ("/api/emojis", vec![]),
                ("/api/subtopics", vec![]),
                ("/api/banner", vec![]),
                ("/api/topicsearch", vec![("q", "黑神话")]),
                ("/api/gamesearch", vec![("q", "黑神话")]),
                ("/api/gameinfo", vec![("appid", &appid)]),
                ("/api/gamedetail", vec![("appid", &appid)]),
                ("/api/gamewiki", vec![("appid", &appid)]),
                ("/api/gameextra", vec![("appid", &appid)]),
                ("/api/gamestats", vec![("appid", &appid)]),
                ("/api/prices", vec![("appid", &appid)]),
                ("/api/playtime", vec![("appid", &appid)]),
                ("/api/mc", vec![("appid", &appid)]),
                ("/api/gamefilter", vec![]),
                ("/api/morelike", vec![("appid", &appid)]),
                ("/api/steamreview", vec![("appid", &appid)]),
                ("/api/dimlabels", vec![("appid", &appid)]),
                ("/api/gamertt", vec![("appid", &appid)]),
                ("/api/usergames", vec![]),
                ("/api/ownedgames", vec![]),
                ("/api/mygames", vec![]),
                ("/api/gamecomments", vec![("appid", &appid)]),
                ("/api/myreview", vec![("appid", &appid)]),
                ("/api/gameach", vec![("appid", &appid)]),
                ("/api/gamedlc", vec![("appid", &appid)]),
                ("/api/gameachlist", vec![("appid", &appid)]),
                ("/api/steamfriends", vec![]),
                ("/api/collection", vec![]),
                ("/api/clearedgames", vec![]),
                ("/api/hotnews", vec![]),
                ("/api/qr", vec![]),
                ("/api/qrstate", vec![]),
                ("/api/related", vec![("link_id", &lid)]),
                ("/api/posttree", vec![("link_id", &lid)]),
                ("/api/hotcmt", vec![("link_id", &lid)]),
                ("/api/pc", vec![("k", "pinned")]),
            ];
            let mut rep = String::new();
            for (r, q) in cases {
                let v = run(r, q);
                let txt = serde_json::to_string(&v).unwrap_or_default();
                let stt = v.get("status").map(|x| x.to_string()).unwrap_or_else(|| "(none)".into());
                rep.push_str(&format!("{:<22} status={:<14} {}", r, stt, txt.chars().take(110).collect::<String>()));
                rep.push('\n');
            }
            println!("{}", rep);
            return;
        }
        if selftest == "5" {
            let st = CORE.get().unwrap();
            let stxt = |v: &Value| v.get("status").map(|x| x.to_string()).unwrap_or_default();
            let run = |route: &str, q: Vec<(&str, &str)>| {
                let mut m = HashMap::new();
                for (k, v) in q { m.insert(k.to_string(), v.to_string()); }
                tauri::async_runtime::block_on(async { routes::handle(st, route, &m, &HashMap::new()).await })
            };
            let mut rep = String::new();
            let s0 = run("/api/status", vec![]);
            rep.push_str(&format!("status => {}\n", serde_json::to_string(&s0).unwrap_or_default()));
            let feeds = run("/api/feeds", vec![]);
            let links = feeds.get("links").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            rep.push_str(&format!("feeds => status={} links={}\n", stxt(&feeds), links.len()));
            let lid = links.first().and_then(|l| l.get("linkid")).map(|x| x.to_string().trim_matches('"').to_string()).unwrap_or_default();
            let topics = run("/api/topics", vec![]);
            rep.push_str(&format!("topics => status={} keys={}\n", stxt(&topics), topics.get("result").map(|v| v.as_object().map(|o| o.len()).unwrap_or(0)).unwrap_or(0)));
            let comm = run("/api/community", vec![]);
            rep.push_str(&format!("community => status={}\n", stxt(&comm)));
            let sr = run("/api/search", vec![("q", "黑神话"), ("type", "link")]);
            rep.push_str(&format!("search => status={} items={}\n", stxt(&sr), sr.get("items").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0)));
            let gr = run("/api/gamerank", vec![("platform", "pc"), ("sort", "popular"), ("limit", "5")]);
            rep.push_str(&format!("gamerank => status={} list={} sorts={}\n", stxt(&gr), gr.get("list").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0), gr.get("sorts").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0)));
            let uid = st.heybox_id();
            let usr = run("/api/userfull", vec![("userid", &uid)]);
            rep.push_str(&format!("userfull => status={} keys={}\n", stxt(&usr), usr.get("result").map(|v| v.as_object().map(|o| o.len()).unwrap_or(0)).unwrap_or(0)));
            let ur = run("/api/unreadnum", vec![]);
            rep.push_str(&format!("unreadnum => status={}\n", stxt(&ur)));
            if !lid.is_empty() {
                let po = run("/api/post", vec![("link_id", &lid), ("pages", "1")]);
                rep.push_str(&format!("post => status={} floors={} games={}\n", stxt(&po), po.get("floors").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0), po.get("games").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0)));
                let fl = run("/api/floors", vec![("link_id", &lid), ("limit", "20")]);
                rep.push_str(&format!("floors => status={} n={}\n", stxt(&fl), fl.get("floors").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0)));
                let fc = run("/api/favcount", vec![("link_id", &lid)]);
                rep.push_str(&format!("favcount => count={} article={}\n", fc.get("count").map(|x| x.to_string()).unwrap_or_default(), fc.get("article").map(|x| x.to_string()).unwrap_or_default()));
            }
            let dl = run("/api/daily", vec![]);
            rep.push_str(&format!("daily => status={} total={} sections={}\n", stxt(&dl), dl.get("total").map(|x| x.to_string()).unwrap_or_default(), dl.get("sections").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0)));
            println!("{}", rep);
            return;
        }
        if selftest == "4" {
            println!("{}", hkey::debug_parts("/bbs/app/feeds", 1796110000, "C8B6CB8884949DDE30311CC2281A9642"));
            return;
        }
        if selftest == "3" {
            println!("HKEY {} {} -> {}", "/bbs/app/feeds", 1796110000i64, hkey::get_hkey("/bbs/app/feeds", 1796110000, "C8B6CB8884949DDE30311CC2281A9642"));
            return;
        }
        let st = CORE.get().unwrap();
        if selftest == "2" {
            let c = st.client();
            let v = tauri::async_runtime::block_on(async {
                c.request("/bbs/app/feeds", &[("pull".into(), "0".into()), ("offset".into(), "0".into()), ("dw".into(), "844".into())], "GET").await
            });
            let txt = serde_json::to_string(&v).unwrap_or_default();
            println!("RAW => {}", txt.chars().take(400).collect::<String>());
            return;
        }
        let uri = "/api/feeds";
        let q = HashMap::new();
        let v = tauri::async_runtime::block_on(async { routes::handle(st, uri, &q, &HashMap::new()).await });
        println!("SELFTEST {} => {}", uri, serde_json::to_string(&v).unwrap_or_default().chars().take(300).collect::<String>());
        return;
    }

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![api_route, win_action, drag_window, js_log, open_external, set_theme_icon])
        .register_asynchronous_uri_scheme_protocol("xhhimg", |_ctx, request, responder| {
            let uri = request.uri().to_string();
            tauri::async_runtime::spawn(async move {
                let parsed = url::Url::parse(&uri).ok();
                let target = parsed.as_ref().and_then(|u| {
                    u.query_pairs().find(|(k, _)| k == "url").map(|(_, v)| v.to_string())
                });
                let some = match target {
                    Some(u) => fetch_image_async(&u).await,
                    None => None,
                };
                let resp = match some {
                    Some((bytes, ct)) => tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", ct)
                        .header("Cache-Control", "max-age=86400")
                        .body(bytes.as_ref().clone())
                        .unwrap_or_else(|_| tauri::http::Response::new(vec![])),
                    None => tauri::http::Response::builder()
                        .status(404)
                        .body(Vec::new())
                        .unwrap_or_else(|_| tauri::http::Response::new(vec![])),
                };
                responder.respond(resp);
            });
        })
        .register_asynchronous_uri_scheme_protocol("xhhvid", |_ctx, request, responder| {
            let uri = request.uri().to_string();
            let range = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            tauri::async_runtime::spawn(async move {
                let resp = handle_video_request(&uri, range).await;
                responder.respond(resp);
            });
        })
        .setup(|app| {
            let _ = app.get_webview_window("main");
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
