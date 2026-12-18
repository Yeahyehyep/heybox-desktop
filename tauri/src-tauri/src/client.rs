//! 小黑盒 HTTP 客户端（Rust / reqwest）：签名、连接复用、缓存、风控冷却

use crate::hkey::{gen_nonce, get_hkey};
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use sha1::Sha1;
use sha1::Digest;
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


    /// 评论配图上传：upload info → COS token（签名）→ PUT COS（腾讯云 SHA1 签名）→ callback，回 {ok,url,thumb}
    pub async fn upload_image(&self, data: &[u8], filename: &str, mime: &str) -> Value {
        type HmacSha1 = Hmac<Sha1>;
        fn qh(s: &str, keep_slash: bool) -> String {
            let mut out = String::new();
            for b in s.bytes() {
                let c = b as char;
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == '~' || (keep_slash && c == '/') {
                    out.push(c);
                } else {
                    out.push_str(&format!("%{:02X}", b));
                }
            }
            out
        }
        fn hexs(bs: &[u8]) -> String { bs.iter().map(|b| format!("{:02x}", b)).collect() }
        let info = json!([{ "name": filename, "mimetype": mime, "fsize": data.len(), "width": 0, "height": 0 }]).to_string();
        let r1 = self.request("/bbs/app/api/qcloud/cos/upload/info/v2", &[
            ("file_infos".into(), info), ("scope".into(), "bbs".into()), ("need_cache".into(), "0".into())
        ], "POST").await;
        let res1 = r1.get("result").cloned().unwrap_or(json!({}));
        let keys = res1.get("keys").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        let key = keys.first().and_then(|v| v.as_str()).unwrap_or("").to_string();
        let bucket = res1.get("bucket").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let region = res1.get("region").and_then(|v| v.as_str()).unwrap_or("ap-shanghai").to_string();
        if key.is_empty() || bucket.is_empty() {
            return json!({"ok": false, "msg": r1.get("msg").and_then(|v| v.as_str()).unwrap_or("拿不到上传凭据")});
        }
        let r2 = self.request("/bbs/app/api/qcloud/cos/upload/token/v2", &[
            ("bucket".into(), bucket.clone()),
            ("keys".into(), serde_json::to_string(&vec![key.clone()]).unwrap_or_default()),
            ("mimetypes".into(), serde_json::to_string(&vec![mime.to_string()]).unwrap_or_default()),
            ("is_multipart_upload".into(), "0".into()),
        ], "POST").await;
        let res2 = r2.get("result").cloned().unwrap_or(json!({}));
        let cred = res2.get("credentials").cloned().unwrap_or(json!({}));
        let sid = cred.get("tmpSecretId").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let skey = cred.get("tmpSecretKey").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let stoken = cred.get("sessionToken").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if sid.is_empty() | skey.is_empty() {
            return json!({"ok": false, "msg": r2.get("msg").and_then(|v| v.as_str()).unwrap_or("拿不到临时密钥")});
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let start = res2.get("startTime").and_then(|v| v.as_i64()).unwrap_or(now);
        let end = res2.get("expiredTime").and_then(|v| v.as_i64()).unwrap_or(now + 600);
        let host = format!("{}.cos.{}.myqcloud.com", bucket, region);
        let path = format!("/{}", key.trim_start_matches('/'));
        let key_time = format!("{};{}", start, end);
        let canon = format!("content-type={}&host={}", qh(mime, false), qh(&host, false));
        let http_string = format!("put\n{}\n\n{}\n", path, canon);
        let http_sha = hexs(&Sha1::digest(http_string.as_bytes()));
        let sign_key = {
            let mut m = <HmacSha1 as Mac>::new_from_slice(skey.as_bytes()).expect("hmac sha1 key");
            m.update(key_time.as_bytes());
            hexs(&m.finalize().into_bytes())
        };
        let to_sign = format!("sha1\n{}\n{}\n", key_time, http_sha);
        let sig = {
            let mut m = <HmacSha1 as Mac>::new_from_slice(sign_key.as_bytes()).expect("hmac sha1 key");
            m.update(to_sign.as_bytes());
            hexs(&m.finalize().into_bytes())
        };
        let auth = format!("q-sign-algorithm=sha1&q-ak={}&q-sign-time={}&q-key-time={}&q-header-list=content-type;host&q-url-param-list=&q-signature={}", sid, key_time, key_time, sig);
        let url = format!("https://{}{}", host, qh(&path, true));
        let resp = self.http.put(&url)
            .header("Content-Type", mime)
            .header("x-cos-security-token", &stoken)
            .header("Authorization", &auth)
            .body(data.to_vec())
            .send().await;
        match resp {
            Ok(r) => { let stt = r.status(); if !stt.is_success() { return json!({"ok": false, "msg": format!("COS 上传返回 {}", stt.as_u16())}); } }
            Err(e) => return json!({"ok": false, "msg": format!("COS 上传失败: {}", e)}),
        }
        let r3 = self.request("/bbs/app/api/qcloud/cos/upload/callback/v2?is_finished=true", &[
            ("keys".into(), serde_json::to_string(&vec![key.clone()]).unwrap_or_default()),
        ], "POST").await;
        let res3 = r3.get("result").cloned().unwrap_or(json!({}));
        let urls = res3.get("preview_urls").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        let url0 = urls.first().and_then(|v| v.as_str()).unwrap_or("").to_string();
        if url0.is_empty() { return json!({"ok": false, "msg": "上传回调没返回地址"}); }
        json!({"ok": true, "url": url0, "thumb": url0})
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
