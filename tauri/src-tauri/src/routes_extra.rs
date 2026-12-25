//! 剩余路由（第二批迁移）：登录 / 消息 / 游戏详情 / 账号 / 其他

use crate::client::{api, clear_cache_containing};
use crate::config;
use crate::pc;
use crate::qr;
use crate::routes::{g, now_secs, slim_links, v_arr, v_str, AppState};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

fn price_or_rmb(x: &Value) -> f64 {
    let a = f0(x.get("price"));
    if a != 0.0 { a } else { f0(x.get("rmb_price")) }
}
fn f0(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(x)) => x.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.trim().parse::<f64>().unwrap_or(0.0),
        _ => 0.0,
    }
}
fn n0(v: &Value) -> i64 {
    match v {
        Value::Number(x) => x.as_i64().unwrap_or(0),
        Value::String(s) => s.trim().parse::<f64>().ok().map(|f| f as i64).unwrap_or(0),
        Value::Bool(b) => if *b { 1 } else { 0 },
        _ => 0,
    }
}

fn b0(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        Some(Value::String(s)) => !s.is_empty() && s != "0" && s != "false",
        _ => false,
    }
}

fn s0(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => if *b { "1".into() } else { "0".into() },
        _ => String::new(),
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub async fn handle(st: &AppState, route: &str, q: &HashMap<String, String>, body: &HashMap<String, String>) -> Option<Value> {
    let cookie = st.cookie();
    let pc_cookie = st.pc_cookie();
    let heybox_id = st.heybox_id();

    match route {
        // ───────────────────────── 登录 ─────────────────────────
        "/api/qr" => {
            let app = if g(q, "app", "") == "pc" { "heybox_pc" } else { "web" };
            let (out, new_state) = qr::fetch_qr(&st.http, app).await;
            if let Some(s) = new_state {
                *st.qr.lock().unwrap() = s;
            }
            Some(out)
        }
        "/api/qrstate" => {
            let (token, app, created, expire) = {
                let s = st.qr.lock().unwrap();
                (s.qr.clone(), s.app.clone(), s.created, s.expire)
            };
            let token = {
                let t = g(q, "qr", "");
                if t.is_empty() { token } else { t }
            };
            if token.is_empty() {
                return Some(json!({"state": "error", "msg": "没有可用的二维码，请先取码"}));
            }
            if let Some(c) = created {
                if c.elapsed().as_secs() > expire + 5 {
                    return Some(json!({"state": "expired"}));
                }
            }
            let mut out = qr::poll(&st.http, &token, &app).await;
            if out.get("state").and_then(|v| v.as_str()) == Some("ok") {
                let new_cookie = out.get("cookie").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let uid = out.get("heybox_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let is_pc = app == "heybox_pc";
                {
                    let mut c = st.cfg.lock().unwrap();
                    if is_pc {
                        c.pc_cookie = new_cookie.clone();
                    } else {
                        c.cookie = new_cookie.clone();
                        c.heybox_id = uid.clone();
                    }
                    config::persist(&c.cookie, &c.pc_cookie, &c.app_cookie, &c.heybox_id);
                }
                out["app"] = json!(if is_pc { "pc" } else { "web" });
                out["saved"] = json!(true);
                clear_cache_containing("");
                crate::client::cache_map().lock().unwrap().clear();
            }
            Some(out)
        }
        "/api/logout" => {
            {
                let mut c = st.cfg.lock().unwrap();
                c.cookie = String::new();
                c.heybox_id = String::new();
                c.pc_cookie = String::new();
                config::persist("", "", &c.app_cookie, "");
            }
            crate::client::cache_map().lock().unwrap().clear();
            Some(json!({"ok": true}))
        }
        "/api/accounthome" => {
            let c = st.client();
            let d = api(&c, "/account/home_v2/", &[], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let ad = r.get("account_detail").cloned().unwrap_or(json!({}));
            Some(json!({
                "status": d.get("status"),
                "name": v_str(&ad, "username"),
                "level": (ad.get("level_info").map(|x| n0(x.get("level").unwrap_or(&Value::Null))).unwrap_or(0)),
                "following": n0(r.get("following_count").unwrap_or(&Value::Null)),
                "task": r.get("task_desc").cloned().unwrap_or(json!("")),
                "task_info": r.get("task_info").cloned().unwrap_or(json!({})),
            }))
        }
        "/api/avatar" => {
            let uid = g(q, "userid", "");
            if uid.is_empty() { return Some(json!({"avatar": "", "msg": "no userid"})); }
            let c = st.client();
            let d = api(&c, "/bbs/app/profile/user/profile", &[("userid".into(), uid)], 600, "GET").await;
            let av = d.pointer("/result/account_detail/avatar").and_then(|v| v.as_str()).unwrap_or("").to_string();
            Some(json!({"avatar": av}))
        }
        "/api/chatstate" => {
            let c = st.client();
            let uid = if g(q, "userid", "").is_empty() { heybox_id.clone() } else { g(q, "userid", "") };
            let d = api(&c, "/chatroom/account/get_user_some_info", &[("userid".into(), uid)], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({
                "status": d.get("status"),
                "friend": n0(r.get("friend_num").unwrap_or(&Value::Null)),
                "online": n0(r.get("friend_online_num").unwrap_or(&Value::Null)),
                "state": n0(r.get("online_state").unwrap_or(&Value::Null)),
            }))
        }
        // ───────────────────────── 消息 ─────────────────────────
        "/api/messages" => {
            let c = st.client();
            let kind = g(q, "kind", "system");
            if kind == "social" {
                let mut p = vec![
                    ("list_type".into(), g(q, "ltype", "0")),
                    ("offset".into(), g(q, "offset", "0")),
                    ("limit".into(), g(q, "limit", "20")),
                ];
                let mt = g(q, "mtype", "");
                if !mt.is_empty() { p.push(("message_type".into(), mt)); }
                let d = api(&c, "/bbs/app/user/message", &p, 20, "GET").await;
                let r = d.get("result").cloned().unwrap_or(json!({}));
                let msgs = if r.get("messages").is_some() { v_arr(r.get("messages").unwrap()) } else { v_arr(r.get("list").unwrap_or(&Value::Null)) };
                let mut out = vec![];
                for m in msgs {
                    let ua = m.get("user_a").cloned().unwrap_or(json!({}));
                    let link = m.get("link").cloned().unwrap_or(json!({}));
                    let mt = if m.get("message_type").is_some() { n0(m.get("message_type").unwrap()) } else { n0(m.get("type").unwrap_or(&Value::Null)) };
                    let avatar = { let a = v_str(&ua, "avatar"); if a.is_empty() { v_str(&ua, "avartar") } else { a } };
                    let text = { let a = v_str(&m, "comment_a_text"); if a.is_empty() { v_str(&m, "text") } else { a } };
                    let objc = { let a = v_str(&m, "comment_b_text"); if a.is_empty() { v_str(&m, "link_title") } else { a } };
                    let lt = { let a = v_str(&m, "link_title"); if a.is_empty() { v_str(&link, "title") } else { a } };
                    let ca = { let a = n0(m.get("timestamp").unwrap_or(&Value::Null)); if a != 0 { a } else { n0(m.get("create_at").unwrap_or(&Value::Null)) } };
                    let oid = { let a = n0(m.get("linkid").unwrap_or(&Value::Null)); if a != 0 { a } else { let b = n0(link.get("linkid").unwrap_or(&Value::Null)); if b != 0 { b } else { n0(m.get("link_id").unwrap_or(&Value::Null)) } } };
                    out.push(json!({
                        "img": avatar, "title": v_str(&ua, "username"),
                        "text": text, "obj_content": objc, "link_title": lt, "create_at": ca,
                        "obj_id": oid, "linkid": oid.to_string(), "weburl": "",
                        "userid": ({ let a = v_str(&ua, "userid"); if a.is_empty() { v_str(&ua, "user_id") } else { a } }),
                        "mtype": mt,
                    }));
                }
                return Some(json!({"status": d.get("status"), "list": out, "unread": r.get("message_unread_num").cloned().unwrap_or(json!(0))}));
            }
            let d = api(&c, "/bbs/app/message/list", &[
                ("offset".into(), g(q, "offset", "0")),
                ("limit".into(), g(q, "limit", "20")),
            ], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let mut out = vec![];
            for m in v_arr(r.get("notifications").unwrap_or(&Value::Null)) {
                out.push(json!({
                    "img": v_str(&m, "img"), "title": v_str(&m, "title"), "text": v_str(&m, "text"),
                    "obj_content": v_str(&m, "obj_content"), "create_at": n0(m.get("create_at").unwrap_or(&Value::Null)),
                    "obj_id": n0(m.get("obj_id").unwrap_or(&Value::Null)), "obj_type": v_str(&m, "obj_type"),
                    "linkid": ({ let ot = v_str(&m, "obj_type"); let oid = v_str(&m, "obj_id"); if ot == "link" && !oid.is_empty() && oid != "0" { oid } else { String::new() } }),
                    "weburl": ({ let ot = v_str(&m, "obj_type"); let u = v_str(&m, "obj_content"); if ot == "maxjia" && u.starts_with("http") { u } else if ot == "game_cmt" { format!("https://www.xiaoheihe.cn/search/?q={}", v_str(&m, "obj_id")) } else { String::new() } }),
                    "mtype": 0,
                }));
            }
            Some(json!({"status": d.get("status"), "list": out}))
        }
        "/api/msgcenter" => {
            let c = st.client();
            let d = api(&c, "/msg/center/list", &[("list_type".into(), g(q, "ltype", "2"))], 30, "GET").await;
            Some(json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))}))
        }
        "/api/officialmsg" => {
            let c = st.client();
            let d = api(&c, "/bbs/notify/official_msg_v2/list", &[
                ("sub_entry".into(), g(q, "entry", "act_msg_v1")),
                ("offset".into(), g(q, "offset", "0")),
                ("limit".into(), g(q, "limit", "30")),
            ], 30, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let mut msgs = vec![];
            for m in v_arr(r.get("messages").unwrap_or(&Value::Null)) {
                let proto = v_str(&m, "protocol");
                let (linkid, weburl) = official_protocol(&proto);
                msgs.push(json!({
                    "title": v_str(&m, "title"), "text": v_str(&m, "text"),
                    "img": v_str(&m, "sender_avatar"), "sender": v_str(&m, "sender_name"),
                    "thumb": v_str(&m, "thumb"), "create_at": n0(m.get("timestamp").unwrap_or(&Value::Null)),
                    "linkid": linkid, "weburl": weburl, "official_type": v_str(&m, "official_type"),
                }));
            }
            Some(json!({"status": d.get("status"), "messages": msgs}))
        }
        // ───────────────────────── 账号 / 收藏 / 我的 ─────────────────────────
        "/api/myposts" => {
            let c = st.client();
            let uid = if heybox_id.is_empty() { g(q, "userid", "") } else { heybox_id.clone() };
            let d = api(&c, "/bbs/app/profile/user/link/list", &[
                ("userid".into(), uid), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "10")),
            ], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let links = if r.get("links").is_some() { r.get("links") } else { r.get("post") };
            Some(json!({"status": d.get("status"), "links": slim_links(links.unwrap_or(&Value::Null))}))
        }
        "/api/userposts" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/profile/user/link/list", &[
                ("userid".into(), g(q, "userid", "")), ("offset".into(), g(q, "offset", "0")), ("limit".into(), "10".into()),
            ], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "post": r.get("post").cloned().unwrap_or(json!([])), "links": slim_links(r.get("links").unwrap_or(&Value::Null))}))
        }
        "/api/favours" => {
            let c = st.client();
            let uid = if heybox_id.is_empty() { g(q, "userid", "") } else { heybox_id.clone() };
            if !g(q, "refresh", "").is_empty() {
                clear_cache_containing("fav");
            }
            let mut got: Vec<Value> = vec![];
            let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
            let mut push = |lst: Vec<Value>, got: &mut Vec<Value>, seen: &mut std::collections::HashSet<String>| {
                for x in lst {
                    let it = if x.get("link").map(|l| l.is_object()).unwrap_or(false) { x.get("link").unwrap().clone() } else { x.clone() };
                    if it.get("is_deleted").map(|v| n0(v) == 1).unwrap_or(false) { continue; }
                    let lid = { let a = v_str(&it, "linkid"); if a.is_empty() { v_str(&it, "link_id") } else { a } };
                    if !lid.is_empty() && seen.insert(lid) { got.push(it); }
                }
            };
            // ① 默认收藏夹
            let mut off = 0i64;
            for _ in 0..20 {
                if off >= 300 { break; }
                let d = api(&c, "/bbs/app/profile/fav/folder/v2/links", &[
                    ("userid".into(), uid.clone()), ("offset".into(), off.to_string()), ("limit".into(), "50".into()),
                ], 120, "GET").await;
                let r = d.get("result").cloned().unwrap_or(json!({}));
                let ls = v_arr(r.get("links").unwrap_or(&Value::Null));
                let n = ls.len() as i64;
                push(ls, &mut got, &mut seen);
                if n == 0 || !b0(r.get("has_next")) { break; }
                off += n;
            }
            // ② 自建收藏夹
            {
                let fd = api(&c, "/bbs/app/profile/fav/folders", &[("userid".into(), uid.clone())], 600, "GET").await;
                let r = fd.get("result").cloned().unwrap_or(json!({}));
                for f in v_arr(r.get("folders").unwrap_or(&Value::Null)) {
                    let fid = { let a = v_str(&f, "id"); if a.is_empty() { v_str(&f, "folder_id") } else { a } };
                    if fid.is_empty() { continue; }
                    let mut off2 = 0i64;
                    for _ in 0..20 {
                        if off2 >= 300 { break; }
                        let d = api(&c, "/bbs/app/profile/fav/folder/v2/links", &[
                            ("userid".into(), uid.clone()), ("folder_id".into(), fid.clone()),
                            ("offset".into(), off2.to_string()), ("limit".into(), "50".into()),
                        ], 180, "GET").await;
                        let rr = d.get("result").cloned().unwrap_or(json!({}));
                        let ls = v_arr(rr.get("links").unwrap_or(&Value::Null));
                        let n = ls.len() as i64;
                        push(ls, &mut got, &mut seen);
                        if n == 0 || !b0(rr.get("has_next")) { break; }
                        off2 += n;
                    }
                }
            }
            // ③ web 兜底
            if got.is_empty() {
                let mut off3 = 0i64;
                while off3 < 200 {
                    let d = api(&c, "/bbs/web/profile/favours", &[
                        ("userid".into(), uid.clone()), ("offset".into(), off3.to_string()), ("limit".into(), "30".into()),
                    ], 45, "GET").await;
                    let r = d.get("result").cloned().unwrap_or(json!({}));
                    let ls = if r.is_object() { v_arr(r.get("list").unwrap_or(&Value::Null)) } else { v_arr(&r) };
                    if ls.is_empty() { break; }
                    let n = ls.len() as i64;
                    push(ls, &mut got, &mut seen);
                    off3 += n;
                    if n < 30 { break; }
                }
            }
            Some(json!({"status": "ok", "links": slim_links(&Value::Array(got.clone())), "total": got.len()}))
        }
        "/api/events" => {
            let c = st.client();
            let uid = if g(q, "userid", "").is_empty() { heybox_id.clone() } else { g(q, "userid", "") };
            let d = api(&c, "/bbs/app/profile/events", &[
                ("userid".into(), uid), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20")),
            ], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "moments": r.get("moments").cloned().unwrap_or(json!([])), "user": r.get("user").cloned().unwrap_or(json!({}))}))
        }
        "/api/recommend" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/profile/recommend/following", &[
                ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "10")),
            ], 180, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let users = if r.get("recommend_list").is_some() { r.get("recommend_list") } else { r.get("rec_users") };
            Some(json!({"status": d.get("status"), "users": users.cloned().unwrap_or(json!([]))}))
        }
        "/api/creator" => {
            let c = st.client();
            if !g(q, "link_id", "").is_empty() {
                let d = api(&c, "/bbs/app/author/concept/article/data", &[("link_id".into(), g(q, "link_id", ""))], 120, "GET").await;
                return Some(json!({"status": d.get("status"), "data": d.get("result").cloned().unwrap_or(json!({}))}));
            }
            let d = api(&c, "/bbs/app/author/concept/article/list", &[
                ("article_type".into(), "all".into()), ("artilce_state".into(), "all".into()),
                ("sort_filter".into(), "create_at".into()), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20")),
            ], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let a = if r.get("articles").is_some() { r.get("articles") } else { r.get("list") };
            Some(json!({"status": d.get("status"), "articles": a.cloned().unwrap_or(json!([]))}))
        }
        "/api/draft" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/link/edit/info", &[("link_id".into(), g(q, "link_id", ""))], 30, "GET").await;
            Some(json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))}))
        }
        "/api/drafts" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/link/drafts", &[
                ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20")),
            ], 30, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "links": slim_links(r.get("links").unwrap_or(&Value::Null))}))
        }
        "/api/mycomments" => {
            let c = st.client();
            let uid = if g(q, "userid", "").is_empty() { heybox_id.clone() } else { g(q, "userid", "") };
            let d = api(&c, "/account/my_comment_list", &[
                ("userid".into(), uid), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20")),
            ], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let mut out = vec![];
            for x in v_arr(r.get("game_list").unwrap_or(&Value::Null)) {
                if !x.is_object() { continue; }
                let text = { let a = v_str(&x, "text"); if a.is_empty() { let b = v_str(&x, "desc"); if b.is_empty() { v_str(&x, "comment") } else { b } } else { a } };
                out.push(json!({
                    "appid": ({ let a = v_str(&x, "appid"); if a.is_empty() { v_str(&x, "steam_appid") } else { a } }),
                    "name": ({ let a = v_str(&x, "name"); if a.is_empty() { v_str(&x, "game_name") } else { a } }),
                    "image": ({ let a = v_str(&x, "image"); if a.is_empty() { v_str(&x, "header_image") } else { a } }),
                    "score": ({ let a = v_str(&x, "score"); if a.is_empty() { v_str(&x, "game_score") } else { a } }),
                    "text": text.chars().take(160).collect::<String>(),
                    "time": ({ let a = n0(x.get("create_at").unwrap_or(&Value::Null)); if a != 0 { a } else { n0(x.get("time").unwrap_or(&Value::Null)) } }),
                }));
            }
            let stats: Vec<Value> = v_arr(r.get("th_list").unwrap_or(&Value::Null)).iter().map(|x| json!({"desc": v_str(x, "desc"), "value": s0(x.get("value"))})).collect();
            Some(json!({"status": d.get("status"), "count": out.len(), "list": out, "stats": stats}))
        }
        "/api/gamecomments" => {
            let c = st.client();
            let mut p = vec![
                ("appid".into(), g(q, "appid", "")), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "10")),
            ];
            for k in ["filter_star", "filter_comtype", "sort_type"] {
                let v = g(q, k, "");
                if !v.is_empty() { p.push((k.into(), v)); }
            }
            let d = api(&c, "/bbs/app/link/game/comments", &p, 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let mut out = vec![];
            for x in v_arr(r.get("links").unwrap_or(&Value::Null)) {
                let u = x.get("user").cloned().unwrap_or(json!({}));
                out.push(json!({
                    "linkid": x.get("linkid").cloned().unwrap_or(Value::Null),
                    "text": v_str(&x, "description"), "score": x.get("score").cloned().unwrap_or(Value::Null),
                    "happy": n0(x.get("happy").unwrap_or(&Value::Null)), "up": n0(x.get("up").unwrap_or(&Value::Null)),
                    "down": n0(x.get("down").unwrap_or(&Value::Null)), "cmt": n0(x.get("comment_num").unwrap_or(&Value::Null)),
                    "create_at": n0(x.get("create_at").unwrap_or(&Value::Null)), "modify_at": n0(x.get("modify_at").unwrap_or(&Value::Null)),
                    "userid": x.get("userid").cloned().unwrap_or(Value::Null), "username": v_str(&u, "username"),
                    "avatar": v_str(&u, "avatar"),
                    "level": n0(u.get("level_info").map(|li| li.get("level").unwrap_or(&Value::Null)).unwrap_or(&Value::Null)),
                    "medal": u.get("medal").cloned().unwrap_or(json!([])),
                    "play_state": v_str(&x, "play_state"),
                    "usp": x.get("user_support_state").cloned().unwrap_or(json!({})),
                }));
            }
            Some(json!({"status": d.get("status"), "list": out,
                "tabs": r.get("tabs").cloned().unwrap_or(json!([])),
                "tags": r.get("semantic_tags").cloned().unwrap_or(json!([])),
                "total_page": r.get("total_page").cloned().unwrap_or(json!(0)),
                "comment_num": r.get("game_comment_num").cloned().unwrap_or(json!(0)),
                "filters": r.get("filters").cloned().unwrap_or(json!([]))}))
        }
        "/api/gamecommentup" => {
            /* V245 · 评价卡片 有用/没用：/bbs/app/link/game/comment/up + support_type 1/2/0 */
            let c = st.client();
            let lid = g(q, "linkid", "");
            if lid.is_empty() { return Some(json!({"ok": false, "msg": "缺少 link_id"})); }
            let vote = g(q, "vote", "up");
            let stp: &str = match vote.as_str() {
                "up" => "1", "down" => "2", "cancel" => "0",
                _ => return Some(json!({"ok": false, "msg": "未知操作"})),
            };
            let p = vec![("link_id".into(), lid), ("support_type".into(), stp.to_string())];
            let d = c.request("/bbs/app/link/game/comment/up", &p, "POST").await;
            let ok = d.get("status").and_then(|v| v.as_str()) == Some("ok");
            crate::client::cache_map().lock().unwrap().clear();
            Some(json!({"ok": ok, "status": d.get("status"), "msg": v_str(&d, "msg"), "result": d.get("result").cloned().unwrap_or(Value::Null)}))
        }
        "/api/collection" => {
            /* V262 · 小程序「每日热点」等内容合集：content_collection/menu */
            let c = st.client();
            let cid = if !g(q, "cid", "").is_empty() { g(q, "cid", "") } else { g(q, "collection_id", "") };
            if cid.is_empty() { return Some(json!({"status": "error", "msg": "缺少 collection_id"})); }
            let mut p: Vec<(String, String)> = vec![
                ("collection_id".into(), cid),
                ("offset".into(), g(q, "offset", "0")),
                ("limit".into(), g(q, "limit", "30")),
                ("skip".into(), "true".into()),
            ];
            let issue = g(q, "issue", "");
            if !issue.is_empty() { p.push(("project_id".into(), issue)); }
            let d = api(&c, "/bbs/app/content_collection/menu", &p, 120, "GET").await;
            let res = d.get("result").cloned().unwrap_or(json!({}));
            let links = res.get("links").cloned().unwrap_or(json!([]));
            Some(json!({
                "status": d.get("status"),
                "collection_name": v_str(&res, "collection_name"),
                "issue_key": res.get("issue_key").cloned().unwrap_or(Value::Null),
                "issue_filter": res.get("issue_filter").cloned().unwrap_or(json!([])),
                "share_info": res.get("share_info").cloned().unwrap_or(json!({})),
                "links": slim_links(&links)
            }))
        }
        "/api/myreview" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/link/game/comment/mine", &[("appid".into(), g(q, "appid", ""))], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let lk = r.get("link").cloned().unwrap_or(Value::Null);
            let lid_s = lk.get("linkid").map(|v| match v { Value::String(s) => s.clone(), o => o.to_string() }).unwrap_or_default();
            Some(json!({"status": d.get("status"), "exists": b0(r.get("exists")),
                "impression": n0(r.get("impression_score").unwrap_or(&Value::Null)),
                "linkid": lid_s, "link": lk}))
        }
        "/api/mygamecomment" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/link/game/comment/mine", &[("appid".into(), g(q, "appid", ""))], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "result": r, "exists": r.get("exists").cloned().unwrap_or(Value::Null), "score": r.get("impression_score").cloned().unwrap_or(Value::Null)}))
        }
        "/api/collection" => {
            let c = st.client();
            let uid = if g(q, "userid", "").is_empty() { heybox_id.clone() } else { g(q, "userid", "") };
            let d = api(&c, "/bbs/app/api/article_collection/get_collection_list", &[
                ("owner_id".into(), uid), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20")),
            ], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "collections": r.get("collections").cloned().unwrap_or(json!([]))}))
        }
        "/api/clearedgames" => {
            let c = st.client();
            let uid = if g(q, "userid", "").is_empty() { heybox_id.clone() } else { g(q, "userid", "") };
            let d = api(&c, "/account/cleared_game_list", &[
                ("userid".into(), uid), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "30")),
            ], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "games": r.get("game_list").cloned().unwrap_or(json!([]))}))
        }
        "/api/ownedgames" => {
            let c = st.client();
            let d = api(&c, "/game/owned_game/game_list", &[
                ("heybox_id".into(), heybox_id.clone()), ("game_type".into(), g(q, "type", "steam")), ("limit".into(), g(q, "limit", "30")),
            ], 180, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "games": r.get("game_list").cloned().unwrap_or(json!([]))}))
        }
        "/api/usergames" => {
            let c = st.client();
            let mut p = vec![("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "24"))];
            if !g(q, "userid", "").is_empty() { p.push(("userid".into(), g(q, "userid", ""))); }
            let d = api(&c, "/user/games/list_v2", &p, 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "games": r.get("games").cloned().unwrap_or(json!([])), "game_count": r.get("game_count").cloned().unwrap_or(json!(0))}))
        }
        "/api/games" => {
            let c = st.client();
            let uid = if g(q, "userid", "").is_empty() { heybox_id.clone() } else { g(q, "userid", "") };
            let d = api(&c, "/account/game_list/", &[
                ("userid".into(), uid), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20")), ("sort".into(), g(q, "sort", "")),
            ], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let gl = if r.get("game_list").is_some() { r.get("game_list") } else if r.get("list").is_some() { r.get("list") } else { r.get("games") };
            Some(json!({"status": d.get("status"), "games": gl.cloned().unwrap_or(json!([]))}))
        }
        "/api/mygames" => {
            let c = st.client();
            let mut out: Vec<Value> = vec![];
            let mut src = "web";
            if !pc_cookie.is_empty() {
                let d = pc::pc_request(&st.http, &pc_cookie, &cookie, &heybox_id, "/heyboxpc/library/my_app_list_v3", Some(json!({"page":1,"limit":60})), "POST", None, None, None).await;
                if d.get("status").and_then(|v| v.as_str()) == Some("ok") {
                    let r = d.get("result").cloned().unwrap_or(json!({}));
                    let lst = if r.get("apps").is_some() { v_arr(r.get("apps").unwrap()) } else if r.get("list").is_some() { v_arr(r.get("list").unwrap()) } else { v_arr(r.get("games").unwrap_or(&Value::Null)) };
                    for it in lst {
                        let g0 = if it.get("app").is_some() { it.get("app").unwrap().clone() } else { it.clone() };
                        let name = { let a = v_str(&g0, "name"); if a.is_empty() { v_str(&it, "name") } else { a } };
                        if !name.is_empty() {
                            let aid = { let a = v_str(&g0, "appid"); if a.is_empty() { let b = v_str(&g0, "steam_appid"); if b.is_empty() { v_str(&it, "appid") } else { b } } else { a } };
                            let pic = { let a = v_str(&g0, "image"); if a.is_empty() { let b = v_str(&g0, "icon"); if b.is_empty() { v_str(&it, "image") } else { b } } else { a } };
                            out.push(json!({"id": aid, "name": name, "pic": pic}));
                        }
                    }
                    src = "pc";
                }
            }
            if out.is_empty() {
                src = "web";
                let d = api(&c, "/game/owned_game/game_list", &[
                    ("heybox_id".into(), heybox_id.clone()), ("game_type".into(), "steam".into()), ("limit".into(), "60".into()),
                ], 180, "GET").await;
                for it in v_arr(d.pointer("/result/game_list").unwrap_or(&Value::Null)) {
                    let info = if it.get("info").is_some() { it.get("info").unwrap().clone() } else { it.clone() };
                    let id = { let a = v_str(&info, "steam_appid"); if a.is_empty() { v_str(&info, "appid") } else { a } };
                    let name = { let a = v_str(&info, "name"); if a.is_empty() { v_str(&info, "game_name") } else { a } };
                    let pic = { let a = v_str(&info, "image"); if a.is_empty() { v_str(&info, "pic") } else { a } };
                    out.push(json!({"id": id, "name": name, "pic": pic}));
                }
            }
            Some(json!({"ok": true, "source": src, "games": out}))
        }
        "/api/screenshots" => {
            let c = st.client();
            let uid = if g(q, "userid", "").is_empty() { heybox_id.clone() } else { g(q, "userid", "") };
            let d = api(&c, "/game/steam/screenshot/list", &[
                ("user_id".into(), uid), ("steam_id".into(), "".into()), ("platform".into(), "steam".into()),
                ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "12")),
            ], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let shots = if r.get("list").is_some() { r.get("list") } else { r.get("screenshots") };
            Some(json!({"status": d.get("status"), "result": r, "screenshots": shots.cloned().unwrap_or(json!([]))}))
        }
        "/api/mall" => {
            let c = st.client();
            let d = if g(q, "sub", "") == "header" {
                api(&c, "/mall/header/", &[("heybox_id".into(), heybox_id.clone())], 180, "GET").await
            } else {
                api(&c, "/mall/list/", &[
                    ("heybox_id".into(), heybox_id.clone()), ("offset".into(), g(q, "offset", "0")),
                    ("limit".into(), g(q, "limit", "30")), ("inclue_filter".into(), "1".into()),
                ], 90, "GET").await
            };
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let items = if r.get("list").is_some() { r.get("list") } else { r.get("items") };
            Some(json!({"status": d.get("status"), "result": r, "items": items.cloned().unwrap_or(json!([]))}))
        }
        // ───────────────────────── 游戏详情 ─────────────────────────
        "/api/gameinfos" => {
            let ids = g(q, "appids", "");
            if ids.is_empty() { return Some(json!({"error": "缺少 appids"})); }
            let c = st.client();
            let d = api(&c, "/game/get_game_infos", &[("appids".into(), ids)], 300, "GET").await;
            Some(json!({"status": d.get("status"), "base_infos": d.pointer("/result/base_infos").cloned().unwrap_or(json!([]))}))
        }
        "/api/gamedetail" => {
            let c = st.client();
            let d = api(&c, "/game/get_game_detail/", &[("steam_appid".into(), g(q, "appid", "")), ("wishlist_ver".into(), "2".into())], 120, "GET").await;
            Some(json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))}))
        }
        "/api/gamewiki" => {
            let c = st.client();
            let d = api(&c, "/wiki/get_homepage_content/", &[
                ("wiki_id".into(), g(q, "appid", "")), ("verison".into(), "1.3.390".into()), ("is_share".into(), "0".into()),
            ], 180, "GET").await;
            Some(json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))}))
        }
        "/api/gameinfo" => {
            let aid = g(q, "appid", "");
            if aid.is_empty() { return Some(json!({"status": "error", "msg": "缺少 appid"})); }
            let c = st.client();
            let d = api(&c, "/game/get_game_detail/", &[("appid".into(), aid.clone())], 300, "GET").await;
            let mut game = if d.get("status").and_then(|v| v.as_str()) == Some("ok") { d.get("result").cloned().unwrap_or(json!({})) } else { json!({}) };
            if game.is_object() && !game.as_object().unwrap().is_empty() {
                let b = api(&c, "/game/get_game_infos", &[("appids".into(), aid.clone())], 300, "GET").await;
                if let Some(base) = b.pointer("/result/base_infos/0") {
                    if let (Some(go), Some(bo)) = (game.as_object_mut(), base.as_object()) {
                        for k in ["release_date", "release_timestamp", "chinese_support", "genres", "platform_infos", "free_types", "rich_tags", "is_dlc"] {
                            if !go.contains_key(k) {
                                if let Some(v) = bo.get(k) { go.insert(k.to_string(), v.clone()); }
                            }
                        }
                    }
                }
            } else {
                let b = api(&c, "/game/get_game_infos", &[("appids".into(), aid)], 300, "GET").await;
                game = b.pointer("/result/base_infos/0").cloned().unwrap_or(json!({}));
            }
            Some(json!({"status": d.get("status"), "game": game}))
        }
        "/api/gamefilter" => {
            let c = st.client();
            let d = api(&c, "/game/get_game_list_v3/", &[("limit".into(), "1".into())], 3600, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let kv = |x: &Value| -> Value {
                if x.is_object() {
                    let k = v_str(x, "key");
                    let dsc = match x.get("desc") {
                        Some(Value::Array(a)) => a.iter().map(|y| y.to_string()).collect::<Vec<_>>().join(" "),
                        Some(Value::String(s)) => s.clone(),
                        _ => k.clone(),
                    };
                    json!({"key": k, "desc": if dsc.is_empty() { k } else { dsc }})
                } else {
                    json!({"key": x.to_string(), "desc": x.to_string()})
                }
            };
            let list = |key: &str| -> Vec<Value> {
                let mut v = r.get(key).cloned().unwrap_or(Value::Null);
                if v.is_object() {
                    v = v.get("filters").or_else(|| v.get("list")).cloned().unwrap_or(json!([]));
                }
                v_arr(&v).iter().take(24).map(kv).collect()
            };
            Some(json!({"status": d.get("status"), "heads": list("filter_head"), "sorts": list("sort_types"), "region": list("filter_region")}))
        }
        "/api/morelike" => {
            let aid = g(q, "appid", "");
            if aid.is_empty() { return Some(json!({"status": "error", "msg": "缺少 appid"})); }
            let c = st.client();
            let d = api(&c, "/game/morelike/app", &[
                ("appid".into(), aid), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "18")),
            ], 900, "GET").await;
            let list: Vec<Value> = v_arr(d.pointer("/result/apps").unwrap_or(&Value::Null)).iter().take(24).map(|x| json!({
                "appid": ({ let a = v_str(x, "appid"); if a.is_empty() { v_str(x, "steam_appid") } else { a } }),
                "name": v_str(x, "name"),
                "image": ({ let a = v_str(x, "image"); if a.is_empty() { v_str(x, "header_image") } else { a } }),
                "score": s0(x.get("score")),
            })).collect();
            Some(json!({"status": d.get("status"), "list": list}))
        }
        "/api/consolegame" => {
            let c = st.client();
            let d = api(&c, "/game/console/get_game_detail/", &[("appid".into(), g(q, "appid", ""))], 900, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let plats: Vec<Value> = v_arr(r.get("platforms_url").unwrap_or(&Value::Null)).iter().take(8).map(|p| json!({
                "name": v_str(p, "name"), "price": s0(p.get("price")), "url": v_str(p, "url"),
            })).collect();
            Some(json!({"status": d.get("status"), "name": v_str(&r, "game_name"),
                "follow": n0(r.get("follow_num").unwrap_or(&Value::Null)),
                "online": s0(r.get("user_num")),
                "platforms": plats, "desc": v_str(&r, "share_desc").chars().take(200).collect::<String>()}))
        }
        "/api/gameservers" => {
            let c = st.client();
            let d = api(&c, "/account/game_servers/", &[], 600, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let bind: Vec<Value> = v_arr(r.get("bind_infos").unwrap_or(&Value::Null)).iter().filter(|x| !v_str(x, "display_text").is_empty()).take(40).map(|x| json!({
                "name": v_str(x, "display_text"), "desc": v_str(x, "tips_desc"), "icon": v_str(x, "shrink_logo_img"), "appid": s0(x.get("app_id")),
            })).collect();
            Some(json!({"status": d.get("status"), "bind": bind}))
        }
        "/api/gamertt" => {
            let c = st.client();
            let d = api(&c, "/proxy/game_rtt_info/", &[("appid".into(), g(q, "appid", ""))], 300, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let loc = r.get("location").cloned().unwrap_or(json!({}));
            let rtt: Vec<Value> = v_arr(r.get("region_rtt").unwrap_or(&Value::Null)).iter().take(20).map(|x| json!({
                "region": v_str(x, "region"), "ms": n0(x.get("rtt").unwrap_or(&Value::Null)),
            })).collect();
            Some(json!({"status": d.get("status"), "mode": v_str(&r, "online_mode"),
                "game": v_str(&r, "game_name"), "city": v_str(&loc, "city_name"), "isp": v_str(&loc, "location_name"), "rtt": rtt}))
        }
        "/api/wikirecent" => {
            let c = st.client();
            let d = api(&c, "/wiki/get_wiki_operation_record/", &[], 300, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let want = g(q, "game", "");
            let mut out = vec![];
            for x in v_arr(r.get("record_list").unwrap_or(&Value::Null)) {
                let gn = v_str(&x, "game_name");
                if !want.is_empty() && !gn.contains(&want) && !want.contains(&gn) { continue; }
                out.push(json!({"game": gn, "obj": v_str(&x, "obj_name"), "type": v_str(&x, "obj_type_cn"),
                    "opt": s0(x.get("opt")), "time": s0(x.get("update_time")), "desc": v_str(&x, "update_desc"), "icon": v_str(&x, "game_icon")}));
            }
            out.truncate(20);
            Some(json!({"status": d.get("status"), "list": out}))
        }
        "/api/dimlabels" => {
            let c = st.client();
            let d = api(&c, "/game/multidimensional_score/dimension_list", &[("appid".into(), g(q, "appid", ""))], 86400, "GET").await;
            let res = d.get("result").cloned().unwrap_or(json!({}));
            let dims: Vec<Value> = v_arr(res.get("dimension_list").unwrap_or(&Value::Null)).iter().map(|x| json!({
                "id": x.get("dimension_id").cloned().unwrap_or(Value::Null), "name": x.get("dimension_name").cloned().unwrap_or(Value::Null),
                "labels": x.get("default_label_map").cloned().unwrap_or(json!({})),
            })).collect();
            Some(json!({"status": d.get("status"), "dims": dims}))
        }
        "/api/steamreview" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/link/steam/game/user_review", &[("appid".into(), g(q, "appid", ""))], 3600, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "text": v_str(&r, "steam_review").trim()}))
        }
        "/api/mc" => {
            let c = st.client();
            let d = api(&c, "/game/get_meta_critic_detail", &[("appid".into(), g(q, "appid", ""))], 1800, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let sm = r.get("summary").cloned().unwrap_or(json!({}));
            let revs: Vec<Value> = v_arr(r.get("reviews").unwrap_or(&Value::Null)).iter().map(|x| json!({
                "score": s0(x.get("meta_score")),
                "media": v_str(x, "media_name"),
                "date": s0(x.get("publish_time")),
                "text": ({ let a = v_str(x, "review_cn"); if a.is_empty() { v_str(x, "review_zh") } else { a } }).chars().take(600).collect::<String>(),
                "text_en": v_str(x, "review_en").chars().take(600).collect::<String>(),
                "icon": v_str(x, "media_icon"),
            })).collect();
            Some(json!({"status": d.get("status"), "score": s0(sm.get("meta_score")),
                "total": n0(sm.get("total_count").unwrap_or(&Value::Null)), "pos": n0(sm.get("positive_count").unwrap_or(&Value::Null)),
                "neu": n0(sm.get("neutral_count").unwrap_or(&Value::Null)), "neg": n0(sm.get("negative_count").unwrap_or(&Value::Null)),
                "reviews": revs}))
        }
        "/api/prices" => {
            let c = st.client();
            let aid = g(q, "appid", "");
            let pk = g(q, "package_id", "");
            let mut gp_q: Vec<(String, String)> = vec![("appid".into(), aid.clone()), ("offset".into(), "0".into()), ("limit".into(), "60".into())];
            if !pk.is_empty() { gp_q.push(("package_id".into(), pk.clone())); }
            let gp = api(&c, "/game/get_game_global_prices/v3", &gp_q, 900, "GET").await;
            let cc = g(q, "cc", "cn").to_lowercase();
            let mut hp_q: Vec<(String, String)> = vec![("appid".into(), aid), ("offset".into(), "0".into()), ("limit".into(), "200".into()), ("cc".into(), cc.clone())];
            if !pk.is_empty() { hp_q.push(("package_id".into(), pk)); }
            let hp = api(&c, "/game/get_game_prices/history/v2", &hp_q, 900, "GET").await;
            let gpr = gp.get("result").cloned().unwrap_or(json!({}));
            let hpr = hp.get("result").cloned().unwrap_or(json!({}));
            let regs: Vec<Value> = v_arr(gpr.get("prices").unwrap_or(&Value::Null)).iter().map(|x| json!({
                "region": ({ let a = v_str(x, "region"); if a.is_empty() { let b = v_str(x, "region_name"); if b.is_empty() { v_str(x, "name") } else { b } } else { a } }),
                "cc": v_str(x, "cc").to_uppercase(), "rcc": v_str(x, "cc").to_lowercase(),
                "flag": v_str(x, "image"), "current": s0(x.get("current")), "initial": s0(x.get("initial")),
                "disc": n0(x.get("discount").unwrap_or(&Value::Null)), "lowest": n0(x.get("is_lowest").unwrap_or(&Value::Null)),
                "value": s0(x.get("final_value")), "cur_local": s0(x.get("final_amount")), "was_local": s0(x.get("initial_amount")),
                "low_price": s0(x.get("lowest_price")),
            })).collect();
            let hist: Vec<Value> = v_arr(hpr.get("prices").unwrap_or(&Value::Null)).iter().map(|x| json!({
                "t": n0(x.get("date").unwrap_or(&Value::Null)),
                /* V208 · 上游 price / rmb_price 可能是字符串（如 "39.6"），as_f64 会得到 None → 0
                   → 折线图整条变成 0、Y 轴 0、史低 CNY0；改用 f0 兼容数字/字符串，并在 price 缺失时回退 rmb_price */
                "p": price_or_rmb(x),
                "rmb": f0(x.get("rmb_price")),
                "cur": v_str(x, "currency"), "d": n0(x.get("discount").unwrap_or(&Value::Null)),
            })).collect();
            let li = hpr.get("lowest_info").cloned().unwrap_or(json!({}));
            Some(json!({"status": "ok", "regions": regs, "history": hist, "cc": cc,
                "currency": hist.last().map(|h| s0(h.get("cur"))).unwrap_or_default(),
                "lowest": {"price": s0(li.get("price")), "date": s0(li.get("date"))},
                "versions": v_arr(gpr.get("versions").unwrap_or(&Value::Null)).iter().map(|v| json!({"key": v.get("key").cloned().unwrap_or(Value::Null), "desc": ({ let a = v_str(v, "desc"); if a.is_empty() { v_str(v, "name") } else { a } }), "on": b0(v.get("checked"))})).collect::<Vec<_>>()}))
        }
        "/api/playtime" => {
            let c = st.client();
            let d = api(&c, "/game/get_game_playtime_detail", &[("appid".into(), g(q, "appid", ""))], 3600, "GET").await;
            let res = d.get("result").cloned().unwrap_or(json!({}));
            let pt = res.get("play_time").cloned().unwrap_or(json!({}));
            let gt = res.get("game_time").cloned().unwrap_or(json!({}));
            Some(json!({"status": "ok",
                "table": v_arr(pt.get("table").unwrap_or(&Value::Null)).iter().map(|x| json!({"h": x.get("name").cloned().unwrap_or(Value::Null), "v": x.get("value").cloned().unwrap_or(Value::Null)})).collect::<Vec<_>>(),
                "summary": v_arr(pt.get("data").unwrap_or(&Value::Null)).iter().map(|x| json!({"k": x.get("key").cloned().unwrap_or(Value::Null), "v": x.get("value").cloned().unwrap_or(Value::Null)})).collect::<Vec<_>>(),
                "hltb": {"url": v_str(&gt, "url"), "rows": v_arr(gt.get("data").unwrap_or(&Value::Null)).iter().map(|x| json!({"k": x.get("key").cloned().unwrap_or(Value::Null), "v": x.get("value").cloned().unwrap_or(Value::Null)})).collect::<Vec<_>>()}}))
        }
        "/api/steamfriends" => {
            let c = st.client();
            let uid = if g(q, "userid", "").is_empty() { heybox_id.clone() } else { g(q, "userid", "") };
            let d = api(&c, "/account/steam_friends_v2/", &[
                ("userid".into(), uid), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "200")),
            ], 300, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let list: Vec<Value> = v_arr(r.get("friends").unwrap_or(&Value::Null)).iter().take(200).map(|x| json!({
                "name": ({ let a = v_str(x, "nickname"); if a.is_empty() { v_str(x, "username") } else { a } }),
                "avatar": v_str(x, "avatar"), "steamid": s0(x.get("steamid")),
                "state": x.get("state").or_else(|| x.get("personastate")).cloned().unwrap_or(json!(0)),
            })).collect();
            Some(json!({"status": d.get("status"), "count": r.get("friends_count").map(n0).unwrap_or(list.len() as i64), "list": list}))
        }
        _ => crate::routes_extra2::handle(st, route, q, body).await,
    }
}

fn official_protocol(p: &str) -> (String, String) {
    if p.is_empty() { return (String::new(), String::new()); }
    let body = p.trim_start_matches("heybox://");
    let o: Value = serde_json::from_str(body).unwrap_or(json!({}));
    match o.get("protocol_type").and_then(|v| v.as_str()).unwrap_or("") {
        "openLink" => (o.get("link").map(|l| v_str(l, "linkid")).unwrap_or_default(), String::new()),
        "openWindow" => (String::new(), o.get("webview").map(|w| v_str(w, "url")).unwrap_or_default()),
        _ => (String::new(), String::new()),
    }
}
