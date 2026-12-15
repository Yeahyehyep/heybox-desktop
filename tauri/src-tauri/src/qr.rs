//! 扫码登录：取二维码 + 轮询状态（cookie 由调用方落盘）

use crate::hkey::{gen_nonce, get_hkey};
use base64::Engine;
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const QR_BASE: &[(&str, &str)] = &[
    ("app", "web"),
    ("os_type", "web"),
    ("x_app", "heybox_website"),
    ("x_client_type", "web"),
    ("x_os_type", "Mac"),
    ("x_client_version", ""),
    ("client_type", "web"),
    ("web_version", "3.0"),
    ("version", "999.0.4"),
];

pub struct QrState {
    pub qr: String,
    pub app: String,
    pub created: Option<Instant>,
    pub expire: u64,
}

impl QrState {
    pub fn empty() -> Self {
        QrState { qr: String::new(), app: "web".into(), created: None, expire: 120 }
    }
}

fn rnd10() -> String {
    use rand::Rng;
    const CH: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let mut rng = rand::thread_rng();
    let mut s = String::from("16:");
    for _ in 0..10 {
        let i = rng.gen_range(0..CH.len());
        s.push(CH[i] as char);
    }
    s
}

fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

async fn qr_get(http: &reqwest::Client, path: &str, params: &[(String, String)]) -> (Value, Vec<String>) {
    let ts = now_secs();
    let nonce = gen_nonce();
    let mut qs: Vec<(String, String)> = QR_BASE.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    qs.push(("hkey".into(), get_hkey(path, ts, &nonce)));
    qs.push(("_time".into(), ts.to_string()));
    qs.push(("nonce".into(), nonce));
    qs.push(("_rnd".into(), rnd10()));
    for (k, v) in params {
        qs.push((k.clone(), v.clone()));
    }
    let resp = http.get(format!("https://api.xiaoheihe.cn{}", path))
        .query(&qs)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
        .header("Referer", "https://www.xiaoheihe.cn/")
        .header("Origin", "https://www.xiaoheihe.cn")
        .header("Accept", "application/json, text/plain, */*")
        .header("Accept-Language", "zh-CN,zh;q=0.9")
        .send()
        .await;
    match resp {
        Ok(r) => {
            let mut cookies = Vec::new();
            for v in r.headers().get_all("set-cookie").iter() {
                if let Ok(s) = v.to_str() {
                    cookies.push(s.to_string());
                }
            }
            let body = r.json::<Value>().await.unwrap_or_else(|_| json!({"status": "error", "msg": "解析失败"}));
            (body, cookies)
        }
        Err(e) => (json!({"status": "error", "msg": format!("{}", e)}), vec![]),
    }
}

pub async fn fetch_qr(http: &reqwest::Client, app: &str) -> (Value, Option<QrState>) {
    let params: Vec<(String, String)> = if app == "web" {
        vec![]
    } else {
        vec![("app".into(), app.to_string())]
    };
    let (body, _) = qr_get(http, "/account/get_qrcode_url/", &params).await;
    let r = body.get("result").cloned().unwrap_or(json!({}));
    let qr_url = r.get("qr_url").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let expire = r.get("expire").and_then(|v| v.as_i64()).unwrap_or(120).max(1) as u64;
    if qr_url.is_empty() {
        return (json!({"ok": false, "msg": body.get("msg").cloned().unwrap_or(json!("取码失败")), "raw": body}), None);
    }
    // qr_url 形如 https://api.xiaoheihe.cn/account/qr_login/?qr=<uuid>&app=heybox_pc
    let mut token = String::new();
    let mut got_app = app.to_string();
    if let Ok(u) = url::Url::parse(&qr_url) {
        for (k, v) in u.query_pairs() {
            if k == "qr" { token = v.to_string(); }
            if k == "app" { got_app = v.to_string(); }
        }
    }
    let png = render_qr(&qr_url);
    let image = match png {
        Some(b) => format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(b)),
        None => String::new(),
    };
    let st = QrState { qr: token.clone(), app: got_app.clone(), created: Some(Instant::now()), expire };
    (
        json!({
            "ok": true, "qr": token, "app": got_app, "expire": expire,
            "qr_url": qr_url, "image": image,
        }),
        Some(st),
    )
}

fn render_qr(text: &str) -> Option<Vec<u8>> {
    use qrcode::QrCode;
    let code = QrCode::new(text.as_bytes()).ok()?;
    let img = code.render::<image::Luma<u8>>()
        .quiet_zone(true)
        .module_dimensions(6, 6)
        .dark_color(image::Luma([0x1au8]))
        .light_color(image::Luma([0xffu8]))
        .build();
    let mut buf = Vec::new();
    image::DynamicImage::ImageLuma8(img)
        .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
        .ok()?;
    Some(buf)
}

/// 轮询一次扫码状态。返回 (state, cookie, heybox_id, username)
pub async fn poll(http: &reqwest::Client, token: &str, app: &str) -> Value {
    let (body, cookies) = qr_get(http, "/account/qr_state/", &[
        ("qr".into(), token.to_string()),
        ("app".into(), app.to_string()),
    ]).await;
    let r = body.get("result").cloned().unwrap_or(json!({}));
    let err = r.get("error").and_then(|v| v.as_str()).unwrap_or("");
    let msg = r.get("error_msg").and_then(|v| v.as_str())
        .or_else(|| body.get("msg").and_then(|v| v.as_str())).unwrap_or("").to_string();

    let mut pkey = String::new();
    let mut parts: Vec<String> = vec![];
    for c in &cookies {
        let first = c.split(';').next().unwrap_or("").to_string();
        if let Some((k, v)) = first.split_once('=') {
            parts.push(first.clone());
            let k = k.trim();
            if k == "user_pkey" || k == "pkey" || k == "x_pkey" { pkey = v.trim().to_string(); }
        }
    }
    if err == "wait" { return json!({"state": "wait"}); }
    if err == "ready" || err == "scanned" || err == "confirm" || err == "scan" {
        return json!({"state": "scanned", "msg": if msg.is_empty() { "已在手机确认".to_string() } else { msg }});
    }
    if err == "expired" || err == "timeout" || err == "cancel" {
        return json!({"state": "expired", "msg": msg});
    }
    if !pkey.is_empty() {
        let cookie_str = parts.join("; ");
        let account = r.get("account_detail").cloned().unwrap_or(json!({}));
        let uid = {
            let v = account.get("userid").cloned().unwrap_or(json!(""));
            match v { Value::String(s) => s, other => other.to_string() }
        };
        return json!({
            "state": "ok", "cookie": cookie_str, "heybox_id": uid,
            "username": account.get("username").cloned().unwrap_or(json!("")),
        });
    }
    json!({"state": "wait", "raw_error": err, "msg": msg})
}

pub fn duration_since(started: Option<Instant>) -> Duration {
    started.map(|t| t.elapsed()).unwrap_or(Duration::from_secs(0))
}
