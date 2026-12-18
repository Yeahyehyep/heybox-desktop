//! 小黑盒 HTTP 客户端（Rust / reqwest）：签名、连接复用、缓存、风控冷却

use crate::hkey::{gen_nonce, get_hkey};
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const HOST: &str = "https://api.xiaoheihe.cn";
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
const DEVICE_ID: &str = "2c2fef8385ccef915e3b3caf94e3aa06";
const POST_SALT: &str = "Z7mFG4tQp9Ws2LxB8H";

type HmacSha256 = Hmac<Sha256>;

pub fn cache_map() -> &'static Mutex<HashMap<String, (Instant, Value)>> {
    static C: OnceLock<Mutex<HashMap<String, (Instant, Value)>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn captcha_until() -> &'static Mutex<Option<Instant>> {
    static C: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(None))
}

pub fn captcha_left() -> i64 {
    let g = captcha_until().lock().unwrap();
    if let Some(t) = *g {
        let left = t.saturating_duration_since(Instant::now()).as_secs();
        if left > 0 { return left as i64; }
    }
    0
}

fn mark_captcha() {
    let mut g = captcha_until().lock().unwrap();
    *g = Some(Instant::now() + Duration::from_secs(180));
}

fn base_params() -> Vec<(&'static str, &'static str)> {
    vec![
        ("app", "heybox"),
        ("os_type", "web"),
        ("x_app", "heybox_website"),
        ("x_client_type", "web"),
        ("x_os_type", "Windows"),
        ("x_client_version", ""),
        ("client_type", "web"),
        ("web_version", "3.0"),
        ("version", "999.0.4"),
    ]
}

fn hmac_sha256_hex(key: &[u8], msg: &[u8]) -> String {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("hmac key");
    mac.update(msg);
    mac.finalize().into_bytes().iter().map(|b| format!("{:02x}", b)).collect()
}

/* 2026 官网写接口签名：RND16 = AES-256-GCM(iv 12B, AAD "heybox-rnd:v16",
   明文 JSON.stringify([time, nonce, pathname+"/"])) → 16:base64url(iv||ct+tag)
   旧 v15 HMAC 已失效（评论返回「评论功能暂不可用」）。密钥取自官网 web bundle。 */
fn rnd16_sign(path: &str, ts: i64, nonce: &str) -> String {
    use aes_gcm::aead::{Aead, KeyInit, Payload};
    use aes_gcm::{Aes256Gcm, Nonce};
    use base64::Engine;
    let key_v = base64::engine::general_purpose::STANDARD
        .decode("HFFSTsqmvG3uGxPNXDQW+1VARfqgG4nT6LS1PX7F8NQ=").expect("rnd16 key");
    let cipher = Aes256Gcm::new_from_slice(&key_v).expect("aes key");
    let mut iv = [0u8; 12];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut iv);
    let pn = if path.ends_with('/') { path.to_string() } else { format!("{}/", path) };
    let plain = serde_json::to_vec(&[ts.to_string(), nonce.to_string(), pn]).expect("json");
    let ct = cipher.encrypt(Nonce::from_slice(&iv), Payload { msg: &plain, aad: b"heybox-rnd:v16" }).expect("aes encrypt");
    let mut out = Vec::with_capacity(12 + ct.len());
    out.extend_from_slice(&iv);
    out.extend_from_slice(&ct);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(out)
}

pub struct ApiClient {
    http: reqwest::Client,
    pub cookie: String,
    pub heybox_id: String,
}

impl ApiClient {
    /// 共享连接池：reqwest::Client 克隆很便宜，连接会复用
    pub fn with_http(http: reqwest::Client, cookie: &str, heybox_id: &str) -> Self {
        ApiClient { http, cookie: cookie.to_string(), heybox_id: heybox_id.to_string() }
    }

    pub fn new(cookie: &str, heybox_id: &str) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(25))
            .gzip(true)
            .build()
            .expect("build reqwest client");
        ApiClient::with_http(http, cookie, heybox_id)
    }

    /// 发一次签名请求（GET 业务参数放 query；POST 业务参数放 body）
    pub async fn request(&self, path: &str, params: &[(String, String)], method: &str) -> Value {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let nonce = gen_nonce();
        let hkey = get_hkey(path, ts, &nonce);

        let mut q: Vec<(String, String)> = base_params().into_iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        q.push(("heybox_id".into(), self.heybox_id.clone()));
        q.push(("device_id".into(), DEVICE_ID.into()));
        q.push(("hkey".into(), hkey));
        q.push(("_time".into(), ts.to_string()));
        q.push(("nonce".into(), nonce.clone()));

        let is_post = method.eq_ignore_ascii_case("POST");
        if is_post {
            /* RND16（AES-256-GCM）——官网当前写接口签名，旧 v15 HMAC 会被拒 */
            q.push(("_rnd".into(), format!("16:{}", rnd16_sign(path, ts, &nonce))));
        } else {
            let mut rnd = [0u8; 46];
            rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut rnd);
            let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(rnd);
            q.push(("_rnd".into(), format!("16:{}", b64)));
            for (k, v) in params {
                q.push((k.clone(), v.clone()));
            }
        }

        let mut req = if is_post {
            let form: Vec<(String, String)> = params.to_vec();
            /* POST 的签名参数（hkey/_time/nonce/_rnd 等）也要走 query，业务字段走 form；
               之前漏了 .query(&q)，服务端判「缺失参数」→ 收藏/点赞/评论全失败 */
            self.http.post(format!("{}{}", HOST, path)).query(&q).form(&form)
        } else {
            self.http.get(format!("{}{}", HOST, path)).query(&q)
        };
        req = req
            .header("User-Agent", UA)
            .header("Referer", "https://www.xiaoheihe.cn/")
            .header("Origin", "https://www.xiaoheihe.cn")
            .header("Accept", "application/json, text/plain, */*")
            .header("Accept-Language", "zh-CN,zh;q=0.9");
        if !self.cookie.is_empty() {
            req = req.header("Cookie", &self.cookie);
        }

        match req.send().await {
            Ok(resp) => match resp.json::<Value>().await {
                Ok(v) => v,
                Err(e) => json!({"status": "failed", "msg": format!("响应解析失败: {}", e)}),
            },
            Err(e) => json!({"status": "failed", "msg": format!("网络错误: {}", e)}),
        }
    }
}

/// 带缓存 + 风控冷却的 api 调用
pub async fn api(c: &ApiClient, path: &str, params: &[(String, String)], ttl: u64, method: &str) -> Value {
    let mut sorted = params.to_vec();
    sorted.sort();
    let key = format!("{}{:?}|{}", path, sorted, method);

    let left = captcha_left();
    if left > 0 {
        if let Some((_, v)) = cache_map().lock().unwrap().get(&key) {
            return v.clone();
        }
        return json!({"status": "show_captcha", "cooldown": left,
            "msg": format!("风控冷却中，{} 秒后再试（或去网页过一次验证）", left)});
    }

    if let Some((t, v)) = cache_map().lock().unwrap().get(&key) {
        if t.elapsed().as_secs() < ttl {
            return v.clone();
        }
    }

    let v = c.request(path, params, method).await;
    let status = v.get("status").and_then(|s| s.as_str()).unwrap_or("");
    if status == "show_captcha" {
        mark_captcha();
    }
    {
        let mut cm = cache_map().lock().unwrap();
        if cm.len() > 500 {
            cm.retain(|_, (t, _)| t.elapsed().as_secs() < 3600);
        }
        cm.insert(key, (Instant::now(), v.clone()));
    }
    v
}

pub fn clear_cache_containing(needle: &str) {
    let mut c = cache_map().lock().unwrap();
    c.retain(|k, _| !k.contains(needle));
}
