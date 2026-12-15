//! PC 客户端接口（/heyboxpc/* 与 /chatroom/*）：参数照抄官方客户端 2.15.9 抓包

use crate::hkey::{gen_nonce, get_hkey};
use serde_json::Value;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const PC_CHANNEL_HASH: &str = "c904c400995a64112baa72df1f2fde0f979039ce2e6f08173e87ec9ef1895395";
const PC_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeyboxDesktop/2.15.9 Chrome/150.0.7871.250 Electron/43.8.3 Safari/537.36";

const PC_PARAMS: &[(&str, &str)] = &[
    ("version", "2.15.9"),
    ("x_app", "heybox_pc_v2"),
    ("x_client_type", "pc"),
    ("client_bit", "64"),
    ("x_os_type", "Windows"),
    ("os_type", "Windows"),
    ("exe_version", "2.15.9"),
    ("x_client_version", "2.15.9"),
    ("os_version", "10.0.26100"),
    ("device_id", "347B3614-FB0F-4EA0-9DBE-815C895609A4"),
    ("channel", "default"),
    ("x_lang", "zh-Hans"),
];

/// PC 接口的身份来自 query 里的 heybox_id（从 pc_cookie 里取）
pub fn pc_uid(pc_cookie: &str, fallback: &str) -> String {
    for part in pc_cookie.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            let k = k.trim();
            if k == "user_heybox_id" || k == "heybox_id" || k == "x_heybox_id" {
                let v = v.trim();
                if !v.is_empty() { return v.to_string(); }
            }
        }
    }
    fallback.to_string()
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

/// 直连 /heyboxpc/* 与 /chatroom/*（签名规则与网页一致；POST 用 JSON body）
pub async fn pc_request(
    http: &reqwest::Client,
    pc_cookie: &str,
    web_cookie: &str,
    fallback_uid: &str,
    path: &str,
    body: Option<Value>,
    method: &str,
    version: Option<&str>,
    ext_pkg: Option<&str>,
    query: Option<&[(String, String)]>,
) -> Value {
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let nonce = gen_nonce();
    let mut qs: Vec<(String, String)> = PC_PARAMS.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    if let Some(v) = version {
        for kv in qs.iter_mut() {
            if kv.0 == "version" { kv.1 = v.to_string(); }
        }
    }
    qs.push(("channel_hash".into(), PC_CHANNEL_HASH.into()));
    qs.push(("heybox_id".into(), pc_uid(pc_cookie, fallback_uid)));
    if let Some(ext) = ext_pkg {
        qs.push(("x_extension_package".into(), ext.to_string()));
    }
    if let Some(extra) = query {
        for (k, v) in extra {
            qs.push((k.clone(), v.clone()));
        }
    }
    qs.push(("hkey".into(), get_hkey(path, ts, &nonce)));
    qs.push(("_time".into(), ts.to_string()));
    qs.push(("nonce".into(), nonce));
    qs.push(("_chat_time".into(), now_ms().to_string()));

    let cookie = if !pc_cookie.is_empty() { pc_cookie } else { web_cookie };
    let is_post = method.eq_ignore_ascii_case("POST");
    let mut req = http.request(
        if is_post { reqwest::Method::POST } else { reqwest::Method::GET },
        format!("https://api.xiaoheihe.cn{}", path),
    ).query(&qs)
        .header("User-Agent", PC_UA)
        .header("Referer", "https://www.xiaoheihe.cn/")
        .header("Origin", "https://www.xiaoheihe.cn")
        .header("Accept", "application/json, text/plain, */*");
    if !cookie.is_empty() {
        req = req.header("Cookie", cookie);
    }
    if is_post {
        let b = body.unwrap_or_else(|| serde_json::json!({}));
        req = req.header("Content-Type", "application/json").json(&b);
    }
    match req.send().await {
        Ok(resp) => match resp.json::<Value>().await {
            Ok(v) => v,
            Err(e) => serde_json::json!({"status": "failed", "msg": format!("响应解析失败: {}", e)}),
        },
        Err(e) => serde_json::json!({"status": "error", "msg": format!("{}", e)}),
    }
}

pub fn pc_routes(key: &str) -> Option<(&'static str, &'static str, Option<&'static str>, Option<&'static str>)> {
    // (path, method, version, ext_pkg)
    Some(match key {
        "pinned" => ("/heyboxpc/v2/client/pinned_games/v1", "POST", None, None),
        "config" => ("/heyboxpc/v2/client/client_config/v1", "POST", None, None),
        "features" => ("/heyboxpc/v2/client/feature_decisions/v1", "POST", None, None),
        "settings" => ("/heyboxpc/client/settings", "POST", None, None),
        "unread" => ("/heyboxpc/v2/msg/all_unread_count", "GET", Some("999.0.4"), Some("heybox.message-center")),
        "account" => ("/heyboxpc/account/info", "GET", None, None),
        "library" => ("/heyboxpc/library/my_app_list_v3", "POST", None, None),
        "appconfig" => ("/heyboxpc/library/load_heybox_app_config_v2", "POST", Some("999.0.4"), Some("ai-desktop.heybox")),
        "friends" => ("/heyboxpc/friend/list", "GET", Some("999.0.4"), Some("ai-desktop.heybox-friends")),
        "friendresp" => ("/chatroom/v2/friend/resp", "POST", None, None),
        "msgcenter" => ("/heyboxpc/v2/msg/center/list", "GET", Some("999.0.4"), Some("heybox.message-center")),
        "talks" => ("/chatroom/v4/msg/talk/list", "GET", Some("2.15.9"), Some("heybox.message-center")),
        "sysmsg" => ("/chatroom/v2/msg/sys/list/page", "GET", Some("2.15.9"), Some("ai-desktop.heybox-friends")),
        "groupmsg" => ("/chatroom/v2/chat_group_msg/list", "GET", Some("2.15.9"), Some("heybox.message-center")),
        "search" => ("/heyboxpc/app/common_search_v2", "POST", None, Some("ai-desktop.heybox")),
        "wptags" => ("/heyboxpc/wallpaper/v5/tag/list", "GET", None, Some("ai-desktop.wallpaper")),
        "frank" => ("/pc/hardware_v3/friends/rank", "GET", None, Some("ai-desktop.hardware-detect")),
        "following" => ("/heyboxpc/following_list", "POST", None, None),
        "streaming" => ("/heyboxpc/streaming/psn/vault/list", "GET", None, None),
        "wallpaper" => ("/heyboxpc/wallpaper/v4/rank/list", "GET", None, Some("ai-desktop.wallpaper")),
        "playtime" => ("/user/games/list_v2", "GET", None, Some("ai-desktop.heybox-playtime")),
        "playdays" => ("/user/games/game_play_days", "GET", None, Some("ai-desktop.heybox-playtime")),
        "appdetail" => ("/heyboxpc/app/my_app_detail_v3", "POST", None, Some("ai-desktop.heybox")),
        "identity" => ("/heyboxpc/game/identity/resolve", "POST", None, None),
        "hwrecord" => ("/pc/hardware_v2/game/record/overview", "GET", None, Some("ai-desktop.hardware-detect")),
        "hwrating" => ("/pc/hardware_v3/rating", "GET", None, Some("ai-desktop.hardware-detect")),
        "hcoin" => ("/store/hcoin/history/", "GET", None, None),
        _ => return None,
    })
}

pub fn default_pc_body(key: &str) -> Value {
    match key {
        "pinned" => serde_json::json!({"channel_hash": PC_CHANNEL_HASH, "os": "win32"}),
        "library" => serde_json::json!({"page": 1, "limit": 30}),
        _ => serde_json::json!({}),
    }
}

pub fn default_pc_query(key: &str) -> Vec<(String, String)> {
    match key {
        "talks" => vec![("limit".into(), "100".into()), ("less_update_time".into(), "0".into())],
        "sysmsg" => vec![("limit".into(), "50".into()), ("less_update_time".into(), "0".into())],
        "groupmsg" => vec![("limit".into(), "50".into())],
        "frank" => vec![("offset".into(), "0".into()), ("limit".into(), "50".into())],
        "hwrecord" => vec![("offset".into(), "0".into()), ("limit".into(), "20".into())],
        "hwrating" => vec![("offset".into(), "0".into()), ("limit".into(), "10".into())],
        _ => vec![],
    }
}

pub fn client() -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(20)).gzip(true).build().expect("http")
}
