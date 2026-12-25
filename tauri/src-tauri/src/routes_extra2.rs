//! 第二批路由：PC 接口 / 游戏数据面板 / 版块杂项

use crate::client::api;
use crate::pc;
use crate::routes::{g, slim_links, v_arr, v_str, AppState};
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;

fn nn(v: &Value) -> i64 {
    match v {
        Value::Number(x) => x.as_i64().unwrap_or(0),
        Value::String(s) => s.trim().parse::<f64>().ok().map(|f| f as i64).unwrap_or(0),
        Value::Bool(b) => if *b { 1 } else { 0 },
        _ => 0,
    }
}
fn ss(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => if *b { "1".into() } else { "0".into() },
        _ => String::new(),
    }
}
fn ff(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.trim().parse::<f64>().unwrap_or(0.0),
        _ => 0.0,
    }
}

async fn steam_text(http: &reqwest::Client, url: &str, lang: bool) -> Option<String> {
    let mut req = http.get(url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(15));
    if lang { req = req.header("Accept-Language", "zh-CN,zh;q=0.9"); }
    let resp = req.send().await.ok()?;
    resp.text().await.ok()
}

pub async fn handle(st: &AppState, route: &str, q: &HashMap<String, String>, body: &HashMap<String, String>) -> Option<Value> {
    let cookie = st.cookie();
    let pc_cookie = st.pc_cookie();
    let heybox_id = st.heybox_id();

    match route {
        "/api/pc" => {
            let key = g(q, "k", "");
            let (path, method, version, ext_pkg) = match pc::pc_routes(&key) {
                Some(v) => v,
                None => return Some(json!({"ok": false, "msg": "未登记的 PC 接口"})),
            };
            let mut body = pc::default_pc_body(&key);
            if !g(q, "body", "").is_empty() {
                if let Ok(v) = serde_json::from_str::<Value>(&g(q, "body", "")) {
                    if let (Some(b), Some(e)) = (body.as_object_mut(), v.as_object()) {
                        for (k, val) in e { b.insert(k.clone(), val.clone()); }
                    }
                }
            }
            if !g(q, "page", "").is_empty() {
                if let Some(o) = body.as_object_mut() {
                    o.insert("page".into(), json!(g(q, "page", "").parse::<i64>().unwrap_or(1)));
                }
            }
            let mut qv = pc::default_pc_query(&key);
            if !g(q, "group_id", "").is_empty() {
                qv.push(("chat_group_id".into(), g(q, "group_id", "")));
            }
            let d = pc::pc_request(&st.http, &pc_cookie, &cookie, &heybox_id, path, Some(body), method, version, ext_pkg, Some(&qv)).await;
            let stt = ss(d.get("status"));
            Some(json!({"ok": stt == "ok", "status": d.get("status"), "msg": d.get("msg").cloned().unwrap_or(json!("")),
                "result": d.get("result").cloned().unwrap_or(json!({})), "need_pc_login": stt == "login"}))
        }
        "/api/pcverify" => {
            if pc_cookie.is_empty() { return Some(json!({"ok": false, "stage": "no_cookie", "msg": "还没有 PC cookie"})); }
            let mut out = json!({"ok": false, "stage": "", "msg": ""});
            // 1) 用 pc_cookie 探网页接口
            let web = crate::client::ApiClient::with_http(st.http.clone(), &pc_cookie, "0");
            let w = web.request("/bbs/app/user/msg_unread_num", &[], "GET").await;
            out["web_status"] = w.get("status").cloned().unwrap_or(json!(""));
            out["cookie_is_login"] = json!(w.get("status").and_then(|v| v.as_str()) == Some("ok"));
            // 2) /heyboxpc 认不认
            let d = pc::pc_request(&st.http, &pc_cookie, &cookie, &heybox_id, "/heyboxpc/account/info", None, "GET", None, None, None).await;
            let pc_ok = d.get("status").and_then(|v| v.as_str()) == Some("ok");
            out["pc_status"] = d.get("status").cloned().unwrap_or(json!(""));
            out["pc_ok"] = json!(pc_ok);
            out["pc_result"] = d.get("result").cloned().unwrap_or(json!({}));
            if pc_ok {
                out["ok"] = json!(true);
                out["stage"] = json!("pc_login_ok");
                out["msg"] = json!("PC 接口已可用");
            } else if out["cookie_is_login"].as_bool().unwrap_or(false) {
                out["stage"] = json!("cookie_ok_but_pc_rejected");
                out["msg"] = json!("cookie 对网页有效，但 /heyboxpc 仍判定未登录");
            } else {
                out["stage"] = json!("cookie_invalid");
                out["msg"] = json!("扫出来的 cookie 不是有效登录态，请重新扫码");
            }
            Some(out)
        }
        "/api/subtopics" => {
            let c = st.client();
            let mut out: Vec<Value> = vec![];
            let mut seen = std::collections::HashSet::new();
            let mut push = |lst: Vec<Value>, out: &mut Vec<Value>, seen: &mut std::collections::HashSet<String>| {
                for t in lst {
                    if !t.is_object() { continue; }
                    let tid = {
                        let a = ss(t.get("topic_id"));
                        if a.is_empty() { ss(t.get("id")) } else { a }
                    };
                    let name = {
                        let a = v_str(&t, "name");
                        if a.is_empty() { v_str(&t, "topic_name") } else { a }
                    };
                    if tid.is_empty() || !seen.insert(tid.clone()) { continue; }
                    let pic = {
                        let a = v_str(&t, "small_pic_url");
                        if !a.is_empty() { a } else { let b = v_str(&t, "pic_url"); if b.is_empty() { v_str(&t, "pic") } else { b } }
                    };
                    let pic_alt = v_str(&t, "pic_url");
                    out.push(json!({"id": tid, "name": name, "pic": pic, "pic_alt": pic_alt}));
                }
            };
            let db = api(&c, "/bbs/app/feeds/banner", &[], 300, "GET").await;
            if let Some(tb) = db.pointer("/result/topic_banner") {
                push(v_arr(tb.get("subscribed_topics").unwrap_or(&Value::Null)), &mut out, &mut seen);
            }
            let dc = api(&c, "/bbs/app/topic/categories", &[], 300, "GET").await;
            let rc = dc.get("result").cloned().unwrap_or(json!({}));
            push(v_arr(rc.get("subscribed_topics").unwrap_or(&Value::Null)), &mut out, &mut seen);
            for key in ["recommend_for_user_topics", "latest_hot_topics"] {
                if let Some(grp) = rc.get(key) {
                    if grp.is_object() {
                        push(v_arr(grp.get("children").unwrap_or(&Value::Null)), &mut out, &mut seen);
                    }
                }
            }
            for cat in v_arr(rc.get("categories").unwrap_or(&Value::Null)) {
                if cat.is_object() {
                    let l = cat.get("children").or_else(|| cat.get("topics")).or_else(|| cat.get("list"));
                    push(v_arr(l.unwrap_or(&Value::Null)), &mut out, &mut seen);
                }
            }
            Some(json!({"status": "ok", "topics": out.clone(), "count": out.len()}))
        }
        "/api/topicselect" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/api/post_editor/topic_selection/index", &[], 300, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "topics": r.get("topic_list").cloned().unwrap_or(json!([])), "hashtags": r.get("hashtag_list").cloned().unwrap_or(json!([]))}))
        }
        "/api/hashtag" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/hashtag/link/list", &[
                ("hashtag_id".into(), g(q, "hid", "")), ("hashtag_name".into(), g(q, "name", "")),
                ("is_first".into(), "1".into()), ("limit".into(), g(q, "limit", "30")),
            ], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "links": slim_links(r.get("links").unwrap_or(&Value::Null)), "hashtag": r.get("hashtag").cloned().unwrap_or(json!({}))}))
        }
        "/api/hotnews" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/hot_news/main_list", &[("limit".into(), g(q, "limit", "30"))], 90, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "links": slim_links(r.get("links").unwrap_or(&Value::Null))}))
        }
        "/api/hotcmt" => {
            let lid = g(q, "link_id", "");
            if lid.is_empty() { return Some(json!({"error": "缺少 link_id"})); }
            let c = st.client();
            let d = api(&c, "/bbs/app/comment/hot/comments", &[("link_id".into(), lid), ("page".into(), g(q, "page", "1"))], 60, "GET").await;
            let stt = ss(d.get("status"));
            if stt != "ok" {
                return Some(json!({"status": stt, "need_login": stt == "show_captcha", "msg": d.get("msg").cloned().unwrap_or(json!("")), "cooldown": crate::client::captcha_left()}));
            }
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": stt,
                "floors": crate::routes::norm_floors(crate::routes::extract_floors(&r)),
                "num": r.get("comment_num").cloned().unwrap_or(json!(0)),
                "sorts": r.get("sort_filter").cloned().unwrap_or(json!([])),
                "has_more": r.get("has_more_floors").cloned().unwrap_or(Value::Null)}))
        }
        "/api/banner" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/feeds/banner", &[], 300, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let b = r.get("topic_banner").or_else(|| r.get("banners")).or_else(|| r.get("list"));
            Some(json!({"status": d.get("status"), "banners": b.cloned().unwrap_or(json!([]))}))
        }
        "/api/related" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/link/related/recommend_web", &[
                ("link_id".into(), g(q, "link_id", "")), ("device_info".into(), "Chrome".into()), ("h_src".into(), g(q, "h_src", "")),
            ], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let links = r.get("related_links").or_else(|| r.get("links"));
            Some(json!({"status": d.get("status"), "links": slim_links(links.unwrap_or(&Value::Null)), "topics": r.get("related_topics").cloned().unwrap_or(json!([]))}))
        }
        "/api/atsearch" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/api/at/search", &[("q".into(), g(q, "q", "")), ("limit".into(), g(q, "limit", "10"))], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "users": r.get("users").cloned().unwrap_or(json!([]))}))
        }
        "/api/topicsearch" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/api/search/topic", &[
                ("q".into(), g(q, "q", "")), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20")),
            ], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "topics": r.get("topics").cloned().unwrap_or(json!([]))}))
        }
        "/api/topicicon" => {
            let c = st.client();
            let nm = g(q, "name", "");
            let nm = nm.trim().to_string();
            if nm.is_empty() { return Some(json!({"status": "error", "pic": "", "alt": ""})); }
            let d = api(&c, "/bbs/app/topic/search", &[("q".into(), nm.clone())], 3600, "GET").await;
            let res = d.get("result").cloned().unwrap_or(json!({}));
            let tops = v_arr(res.get("topics").unwrap_or(&Value::Null));
            fn find_topic(tops: &[Value], nm: &str, contains: bool) -> Option<Value> {
                let mut st: Vec<Value> = tops.to_vec();
                while let Some(t) = st.pop() {
                    if !t.is_object() { continue; }
                    for ch in v_arr(t.get("children").unwrap_or(&Value::Null)) { st.push(ch); }
                    let tn = v_str(&t, "name").trim().to_string();
                    if tn.is_empty() { continue; }
                    if if contains { tn == nm || tn.contains(nm) || nm.contains(&tn) } else { tn == nm } {
                        return Some(t);
                    }
                }
                None
            }
            let found = find_topic(&tops, &nm, false).or_else(|| find_topic(&tops, &nm, true));
            match found {
                Some(t) => {
                    let mut pic = v_str(&t, "small_pic_url");
                    if pic.is_empty() { pic = v_str(&t, "pic_url"); }
                    let alt = v_str(&t, "pic_url");
                    Some(json!({"status": d.get("status"), "pic": pic, "alt": alt}))
                }
                None => Some(json!({"status": d.get("status"), "pic": "", "alt": ""})),
            }
        }
        "/api/gamesearch" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/api/general/search/v1", &[
                ("q".into(), g(q, "q", "")), ("search_type".into(), "game".into()),
                ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20")),
            ], 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let games = r.get("games").or_else(|| r.get("game_list")).or_else(|| r.get("items"));
            Some(json!({"status": d.get("status"), "games": games.cloned().unwrap_or(json!([]))}))
        }
        "/api/emojis" => {
            let c = st.client();
            let d = api(&c, "/bbs/app/api/emojis/list", &[], 86400, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let mut map = serde_json::Map::new();
            let mut groups = Vec::new();
            for grp in v_arr(r.get("emoji_groups").unwrap_or(&Value::Null)) {
                let gcode = v_str(&grp, "group_code");
                let mut gname = v_str(&grp, "expression_pack_name");
                if gname.is_empty() {
                    gname = match gcode.as_str() { "grandemoji" => "大表情 1".to_string(), "bigemoji" => "大表情 2".to_string(), _ => { let n = v_str(&grp, "group_name"); if n.is_empty() { "表情".to_string() } else { n } } };
                }
                let mut emojis = Vec::new();
                for e in v_arr(grp.get("emojis").unwrap_or(&Value::Null)) {
                    let code = { let a = v_str(&e, "code"); if a.is_empty() { v_str(&e, "name") } else { a } };
                    let img = v_str(&e, "img");
                    if !code.is_empty() && !img.is_empty() {
                        map.insert(code.clone(), json!(img.clone()));
                        if !gcode.is_empty() { map.insert(format!("{}_{}", gcode, code), json!(img.clone())); }
                        let nm = { let a = v_str(&e, "name"); if a.is_empty() { code.clone() } else { a } };
                        emojis.push(json!({"code": code, "name": nm, "img": img}));
                    }
                }
                groups.push(json!({"code": gcode, "name": gname, "emojis": emojis}));
            }
            return Some(json!({"status": d.get("status"), "map": map.clone(), "groups": groups, "version": v_str(&r, "emoji_version"), "count": map.len()}));
        }
        "/api/x" => {
            let key = g(q, "k", "");
            let path = match key.as_str() {
                "tasks" => "/task/list_v2/", "qastate" => "/task/push_bbs_qa_state/",
                "subscribed" => "/bbs/app/profile/subscribed/events", "newspick" => "/maxnews/app/detail/",
                "authinfo" => "/account/get_auth_info/", "versioninfo" => "/account/version_control_info/",
                "adsinfo" => "/account/get_ads_info/", "rollrooms" => "/store/get_all_active_roll_room/",
                "rolllist" => "/store/roll_room_v2/room_list", "prices" => "/game/get_game_global_prices/",
                "voicecheck" => "/chatroom/v2/settings/version/update/check", "voicecontent" => "/chatroom/v2/settings/version/content",
                "followalert" => "/bbs/app/api/follow/alert", "notifyalert" => "/bbs/app/api/notify/alert",
                _ => return Some(json!({"ok": false, "msg": "未知接口 key"})),
            };
            let params: Vec<(String, String)> = q.iter().filter(|(k, _)| k.as_str() != "k").map(|(k, v)| (k.clone(), v.clone())).collect();
            let c = st.client();
            let d = api(&c, path, &params, 45, "GET").await;
            let ok = d.get("status").and_then(|v| v.as_str()) == Some("ok");
            Some(json!({"ok": ok, "path": path, "status": d.get("status"), "msg": ss(d.get("msg")), "result": d.get("result").cloned().unwrap_or(Value::Null)}))
        }
        "/api/posttree" => {
            let lid = g(q, "link_id", "");
            if lid.is_empty() { return Some(json!({"status": "error", "msg": "缺少 link_id"})); }
            let c = st.client();
            let d = api(&c, "/bbs/app/link/tree/v2", &[("link_id".into(), lid), ("limit".into(), g(q, "limit", "20")), ("offset".into(), g(q, "offset", "0"))], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let cm = r.get("comment").cloned().unwrap_or(json!({}));
            let mut out = vec![];
            for grp in v_arr(cm.get("comments").unwrap_or(&Value::Null)) {
                let holders: Vec<Value> = if grp.is_array() { grp.as_array().unwrap().clone() } else { vec![grp] };
                for holder in holders {
                    if !holder.is_object() { continue; }
                    for it in v_arr(holder.get("comment").unwrap_or(&Value::Null)) {
                        if !it.is_object() { continue; }
                        out.push(json!({
                            "floor": it.get("floor_num").cloned().unwrap_or(json!(0)),
                            "id": v_str(&it, "commentid"), "text": v_str(&it, "text"),
                            "up": nn(it.get("up").unwrap_or(&Value::Null)),
                            "child_num": nn(it.get("child_num").unwrap_or(&Value::Null)),
                            "ip": v_str(&it, "ip_location"), "time": it.get("create_at").cloned().unwrap_or(json!(0)),
                            "top": if it.get("is_top").and_then(|v| v.as_bool()).unwrap_or(false) { 1 } else { 0 },
                            "user": it.get("user").cloned().unwrap_or(json!({})),
                        }));
                    }
                }
            }
            Some(json!({"status": d.get("status"), "count": out.len(), "list": out}))
        }
        "/api/voicerooms" => {
            let c = st.client();
            let d = api(&c, "/chatroom/mobile/search/joined_rooms", &[("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "10"))], 180, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "mine": r.get("my_rooms").cloned().unwrap_or(json!([])),
                "recommend": r.get("recommend_rooms").cloned().unwrap_or(json!([])), "search": r.get("search_rooms").cloned().unwrap_or(json!([]))}))
        }
        "/api/posttasks" => {
            let c = st.client();
            let d = api(&c, "/bbs/content_marketing/post/task_list", &[], 180, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            Some(json!({"status": d.get("status"), "tasks": r.get("post_task_list").cloned().unwrap_or(json!([]))}))
        }
        "/api/delcomment" => {
            if cookie.is_empty() { return Some(json!({"ok": false, "msg": "需要登录"})); }
            let cid = g(q, "commentid", "");
            if cid.is_empty() { return Some(json!({"ok": false, "msg": "缺少 comment_id"})); }
            let c = st.client();
            let d = c.request("/bbs/app/comment/delete", &[("comment_id".into(), cid)], "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            return Some(json!({"ok": d.get("status").and_then(|v| v.as_str()) == Some("ok"), "status": d.get("status"), "msg": d.get("msg").and_then(|v| v.as_str()).unwrap_or("")}));
        }
        "/api/upload" => {
            if cookie.is_empty() { return Some(json!({"ok": false, "msg": "需要登录"})); }
            let data = body.get("data").cloned().unwrap_or_default();
            if data.is_empty() { return Some(json!({"ok": false, "msg": "没有图片数据"})); }
            let name = body.get("name").cloned().unwrap_or_else(|| "upload.png".into());
            let mime = body.get("mime").cloned().unwrap_or_else(|| "image/png".into());
            let bytes = match base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &data) {
                Ok(b) => b,
                Err(_) => return Some(json!({"ok": false, "msg": "图片数据不是合法 base64"})),
            };
            let c = st.client();
            return Some(c.upload_image(&bytes, &name, &mime).await);
        }
        "/api/support" => {
            if cookie.is_empty() { return Some(json!({"ok": false, "msg": "需要登录"})); }
            let cid = g(q, "commentid", "");
            if cid.is_empty() { return Some(json!({"ok": false, "msg": "缺少 comment_id"})); }
            let c = st.client();
            let d = c.request("/bbs/app/comment/support", &[("comment_id".into(), cid), ("support_type".into(), g(q, "stype", "1"))], "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            Some(json!({"ok": d.get("status").and_then(|v| v.as_str()) == Some("ok"), "status": d.get("status"), "msg": ss(d.get("msg"))}))
        }
        "/api/viewreport" => {
            // 浏览上报：迁移版直接忽略（不影响功能）
            Some(json!({"ok": true, "status": "ok", "msg": ""}))
        }
        "/api/newpost" => {
            if cookie.is_empty() { return Some(json!({"ok": false, "msg": "需要登录"})); }
            let appid = g(q, "appid", "");
            let text = q.get("text").cloned().unwrap_or_default();
            if appid.is_empty() || text.trim().is_empty() { return Some(json!({"ok": false, "msg": "缺少 appid 或正文"})); }
            let content = text.trim().to_string();
            let c = st.client();
            /* ① web 发游戏评价必带 topic_ids：从该游戏评价列表第一条的 topics 取 */
            let mut topic_id = g(q, "topic_id", "");
            if topic_id.is_empty() {
                let tp: Vec<(String, String)> = vec![
                    ("appid".into(), appid.clone()), ("offset".into(), "0".into()), ("limit".into(), "1".into()),
                ];
                let td = api(&c, "/bbs/app/link/game/comments", &tp, 300, "GET").await;
                if let Some(links) = td.pointer("/result/links").and_then(|v| v.as_array()) {
                    if let Some(l0) = links.first() {
                        if let Some(tps) = l0.get("topics").and_then(|v| v.as_array()) {
                            if let Some(t0) = tps.first() {
                                topic_id = t0.get("topic_id").map(|v| match v { Value::String(s) => s.clone(), o => o.to_string() }).unwrap_or_default();
                            }
                        }
                    }
                }
            }
            /* ② web 写接口正文是富文本 JSON */
            let rich = serde_json::to_string(&json!([{"checked": false, "text": content, "type": "text"}])).unwrap_or_default();
            let mut b: Vec<(String, String)> = vec![
                ("link_tag".into(), "3".into()),
                ("appid".into(), appid),
                ("score".into(), g(q, "score", "0")),
                ("text".into(), rich),
                ("title".into(), content.chars().take(50).collect()),
                ("desc".into(), content.chars().take(200).collect()),
                ("draft".into(), "0".into()),
            ];
            if !topic_id.is_empty() { b.push(("topic_ids".into(), topic_id)); }
            if g(q, "edit", "") == "1" {
                b.push(("edit".into(), "1".into()));
                b.push(("link_id".into(), g(q, "link_id", "")));
            }
            let d = c.request("/bbs/app/api/link/post", &b, "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            Some(json!({"ok": d.get("status").and_then(|v| v.as_str()) == Some("ok"), "status": d.get("status"), "msg": ss(d.get("msg")), "result": d.get("result").cloned().unwrap_or(Value::Null)}))
        }
        "/api/delpost" => {
            if cookie.is_empty() { return Some(json!({"ok": false, "msg": "需要登录"})); }
            let lid = g(q, "link_id", "");
            if lid.is_empty() { return Some(json!({"ok": false, "msg": "缺少 link_id"})); }
            let mut b = vec![("link_id".into(), lid)];
            if g(q, "draft", "") == "1" { b.push(("draft".into(), "1".into())); }
            let c = st.client();
            let d = c.request("/bbs/app/link/delete", &b, "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            Some(json!({"ok": d.get("status").and_then(|v| v.as_str()) == Some("ok"), "status": d.get("status"), "msg": ss(d.get("msg"))}))
        }
        "/api/gamestats" => return Some(gamestats(st, q).await),
        "/api/gameextra" => return Some(gameextra(st, q).await),
        "/api/gameachall" => return Some(gameachall(st, q).await),
    "/api/steamachuser" => return Some(steamachuser(st, q).await),
        "/api/gameachlist" => return Some(gameachlist(st, q).await),
        "/api/gameach" => return Some(gameach(st, q).await),
        "/api/gamedlc" => return Some(gamedlc(st, q).await),
        "/api/firm" => return Some(firm(st, q).await),
        "/api/steamoverview" => return Some(steamoverview(st, q).await),
        "/api/steambg" => return Some(steambg(st, q).await),
        _ => None,
    }
}

// ───────────────────────── 游戏数据面板 ─────────────────────────

fn hb_uid(u: &str) -> String {
    let dec = percent_encoding::percent_decode_str(u).decode_utf8_lossy().to_string();
    let body = dec.rsplit_once("heybox://").map(|(_, b)| b).unwrap_or(&dec);
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        for k in ["user_id", "userid"] {
            let t = v_str(&v, k);
            if !t.is_empty() { return t; }
        }
    }
    String::new()
}

async fn gamestats(st: &AppState, q: &HashMap<String, String>) -> Value {
    let aid = g(q, "appid", "");
    if aid.is_empty() { return json!({"status": "error", "msg": "缺少 appid"}); }
    let c = st.client();
    let mut p = vec![("appid".into(), aid)];
    if !g(q, "userid", "").is_empty() { p.push(("userid".into(), g(q, "userid", ""))); }
    let d = api(&c, "/game/stats/overview", &p, 300, "GET").await;
    let r = d.get("result").cloned().unwrap_or(json!({}));
    let ap = r.get("achievement_progress").cloned().unwrap_or(json!({}));
    let bp = r.get("game_badge_progress").cloned().unwrap_or(json!({}));
    let ci = r.get("game_clear_info").cloned().unwrap_or(json!({}));
    let od = r.get("game_owned_dlc").cloned().unwrap_or(json!({}));
    let fs = r.get("friend_state").cloned().unwrap_or(json!({}));
    let badge_detail = bp.get("badge_detail").cloned().unwrap_or(json!({}));
    let mks = |x: &Value| json!({
        "name": x.get("steam_info").map(|s| v_str(s, "nickname")).unwrap_or_default(),
        "avatar": ({ let a = x.get("steam_info").map(|s| v_str(s, "avatar")).unwrap_or_default(); if a.is_empty() { v_str(x, "avatar") } else { a } }),
        "steamid": v_str(x, "steamid"),
        "uid": hb_uid(&v_str(x, "jump_to_heybox_page")),
    });
    let owned_stats = fs.get("owned_stats").cloned().unwrap_or(json!({}));
    let wish_stats = fs.get("wishlist_stats").cloned().unwrap_or(json!({}));
    json!({
        "status": d.get("status"),
        "is_me": r.get("is_me").and_then(|v| v.as_bool()).unwrap_or(false),
        "steamid": v_str(&r, "steamid64"),
        "nickname": v_str(&r, "nickname"),
        "achieved": nn(ap.get("achieved_count").unwrap_or(&Value::Null)),
        "total": nn(ap.get("total_count").unwrap_or(&Value::Null)),
        "headers": r.get("headers").cloned().unwrap_or(json!([])),
        "badge": {
            "name": v_str(&badge_detail, "name"), "level": lvl_str(&badge_detail, "level"),
            "image": v_str(&badge_detail, "image_url"),
            "cards": nn(bp.get("card_collect_count").unwrap_or(&Value::Null)),
            "card_types": nn(bp.get("card_type_collect").unwrap_or(&Value::Null)),
            "card_total": nn(bp.get("card_total_count").unwrap_or(&Value::Null)),
            "card_list": v_arr(bp.get("card_list").unwrap_or(&Value::Null)).iter().map(|c| json!({
                "name": v_str(c, "name"),
                "img": ({ let a = v_str(c, "image_url"); if a.is_empty() { v_str(c, "icon_url") } else { a } }),
                "got": nn(c.get("achieved").unwrap_or(&Value::Null)),
            })).collect::<Vec<_>>(),
        },
        "clear": {
            "is_cleared": ci.get("is_cleared").and_then(|v| v.as_bool()).unwrap_or(false),
            "is_story": ci.get("is_story_cleared").and_then(|v| v.as_bool()).unwrap_or(false),
            "day": nn(ci.get("clear_day").unwrap_or(&Value::Null)),
            "month": nn(ci.get("clear_month").unwrap_or(&Value::Null)),
            "year": nn(ci.get("clear_year").unwrap_or(&Value::Null)),
        },
        "dlc": {
            "owned": nn(od.get("owned_count").unwrap_or(&Value::Null)),
            "total": nn(od.get("total_count").unwrap_or(&Value::Null)),
            "list": v_arr(od.get("dlcs").unwrap_or(&Value::Null)).iter().map(|x| json!({
                "owned": x.get("owned").and_then(|v| v.as_bool()).unwrap_or(false),
                "name": v_str(x, "name"), "thumb": v_str(x, "thumbnail"),
                "appid": nn(x.get("appid").unwrap_or(&Value::Null)),
            })).collect::<Vec<_>>(),
        },
        "ach_groups": v_arr(ap.get("group_list").unwrap_or(&Value::Null)).iter().map(|g| json!({
            "rarity": v_str(g, "group_rarity_desc"),
            "achieved": nn(g.get("group_achieved").unwrap_or(&Value::Null)),
            "total": nn(g.get("group_total").unwrap_or(&Value::Null)),
            "list": v_arr(g.get("ach_list").unwrap_or(&Value::Null)).iter().map(|a| json!({
                "name": v_str(a, "ach_name"), "desc": v_str(a, "ach_desc"), "icon": v_str(a, "ach_icon"),
                "got": nn(a.get("achieved").unwrap_or(&Value::Null)), "time": nn(a.get("achieved_time").unwrap_or(&Value::Null)),
            })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
        "friends": {
            "count": nn(fs.get("friend_count").unwrap_or(&Value::Null)),
            "owned": nn(owned_stats.get("total_count").unwrap_or(&Value::Null)),
            "owned_list": v_arr(owned_stats.get("sample_list").unwrap_or(&Value::Null)).iter().take(60).map(mks).collect::<Vec<_>>(),
            "wish": nn(wish_stats.get("total_count").unwrap_or(&Value::Null)),
            "wish_list": v_arr(wish_stats.get("sample_list").unwrap_or(&Value::Null)).iter().take(60).map(mks).collect::<Vec<_>>(),
            "bars": v_arr(fs.get("play_progress_bar").unwrap_or(&Value::Null)).iter().map(|x| json!({
                "name": x.get("steam_info").map(|s| v_str(s, "nickname")).unwrap_or_default(),
                "avatar": x.get("steam_info").map(|s| v_str(s, "avatar")).unwrap_or_default(),
                "hour": x.get("play_hour").cloned().unwrap_or(json!("")),
                "desc": v_str(x, "desc"),
                "is_me": x.get("is_me").and_then(|v| v.as_bool()).unwrap_or(false),
            })).collect::<Vec<_>>(),
        }
    })
}

async fn gameextra(st: &AppState, q: &HashMap<String, String>) -> Value {
    let aid = g(q, "appid", "");
    let uid = if g(q, "userid", "").is_empty() { st.heybox_id() } else { g(q, "userid", "") };
    if aid.is_empty() { return json!({"status": "error", "msg": "缺少 appid"}); }
    let c = st.client();
    let gp = api(&c, "/game/get_game_global_prices/v3", &[("appid".into(), aid.clone())], 600, "GET").await;
    let hist = api(&c, "/game/get_game_prices/history/v2", &[("appid".into(), aid.clone())], 600, "GET").await;
    let ptime = api(&c, "/game/get_game_playtime_detail", &[("appid".into(), aid.clone())], 600, "GET").await;
    let mc = api(&c, "/game/get_meta_critic_detail", &[("appid".into(), aid.clone())], 600, "GET").await;
    let bundle = api(&c, "/game/get_game_bundles/", &[("steam_appid".into(), aid.clone()), ("limit".into(), "12".into()), ("offset".into(), "0".into())], 600, "GET").await;
    let rank = api(&c, "/game/stats/play_rank", &[("appid".into(), aid.clone()), ("userid".into(), uid.clone())], 600, "GET").await;
    let rank2w = api(&c, "/game/stats/play_2week_rank", &[("appid".into(), aid.clone()), ("userid".into(), uid.clone())], 600, "GET").await;
    let wish = api(&c, "/game/stats/friend_wishlist", &[("appid".into(), aid), ("userid".into(), uid)], 600, "GET").await;

    let gpr = gp.get("result").cloned().unwrap_or(json!({}));
    let regions: Vec<Value> = v_arr(gpr.get("prices").unwrap_or(&Value::Null)).iter().take(60).filter(|x| !v_str(x, "cc").is_empty()).map(|x| json!({
        "cc": v_str(x, "cc"), "name": ({ let a = v_str(x, "region_name"); if a.is_empty() { v_str(x, "cc") } else { a } }),
        "now": ss(x.get("final_amount")), "was": ss(x.get("initial_amount")), "disc": nn(x.get("discount").unwrap_or(&Value::Null)),
    })).collect();
    let versions: Vec<Value> = v_arr(gpr.get("versions").unwrap_or(&Value::Null)).iter().map(|v| json!({"key": v.get("key").cloned().unwrap_or(Value::Null), "desc": v_str(v, "desc")})).collect();
    let hr = hist.get("result").cloned().unwrap_or(json!({}));
    let mut points: Vec<Value> = v_arr(hr.get("prices").unwrap_or(&Value::Null)).iter().map(|p| json!({
        "t": nn(p.get("date").unwrap_or(&Value::Null)), "p": ff(p.get("price")), "d": nn(p.get("discount").unwrap_or(&Value::Null)),
    })).collect();
    points.sort_by_key(|x| x.get("t").and_then(|v| v.as_i64()).unwrap_or(0));
    let low = hr.get("lowest_info").cloned().unwrap_or(json!({}));
    let ptr = ptime.get("result").cloned().unwrap_or(json!({}));
    let pt = ptr.get("play_time").cloned().unwrap_or(json!({}));
    let gt = ptr.get("game_time").cloned().unwrap_or(json!({}));
    let table: Vec<Value> = v_arr(pt.get("table").unwrap_or(&Value::Null)).iter().map(|x| json!({"v": nn(x.get("name").unwrap_or(&Value::Null)), "n": nn(x.get("value").unwrap_or(&Value::Null))})).collect();
    let hltb: Vec<Value> = v_arr(gt.get("data").unwrap_or(&Value::Null)).iter().map(|x| json!({"k": v_str(x, "key"), "v": x.get("value").cloned().unwrap_or(json!(""))})).collect();
    let mcr = mc.get("result").cloned().unwrap_or(json!({}));
    let msum = mcr.get("summary").cloned().unwrap_or(json!({}));
    let reviews: Vec<Value> = v_arr(mcr.get("reviews").unwrap_or(&Value::Null)).iter().take(4).map(|x| json!({
        "score": ss(x.get("meta_score")),
        "text": ({ let a = v_str(x, "review_zh"); if a.is_empty() { v_str(x, "review_en") } else { a } }).chars().take(180).collect::<String>(),
        "icon": v_str(x, "media_icon"),
    })).collect();
    let bundles: Vec<Value> = v_arr(bundle.pointer("/result/bundles").unwrap_or(&Value::Null)).iter().take(8).map(|b| {
        let pr = b.get("price").cloned().unwrap_or(json!({}));
        json!({
            "name": v_str(b, "name"), "image": ({ let a = v_str(b, "image"); if a.is_empty() { v_str(b, "h_src") } else { a } }),
            "count": nn(b.get("game_count").unwrap_or(&Value::Null)), "now": ss(pr.get("current")), "was": ss(pr.get("initial")),
            "disc": nn(pr.get("discount").unwrap_or(&Value::Null)), "owned": b.get("has_owned").and_then(|v| v.as_bool()).unwrap_or(false),
        })
    }).collect();
    let rk = |v: &Value| -> Vec<Value> {
        v_arr(v.pointer("/result/list").unwrap_or(&Value::Null)).iter().take(20).map(|x| json!({
            "rank": nn(x.get("rank").unwrap_or(&Value::Null)),
            "name": ({ let a = v_str(x, "nickname"); if a.is_empty() { x.get("heybox_info").map(|h| v_str(h, "username")).unwrap_or_default() } else { a } }),
            "avatar": v_str(x, "avatar"), "sec": nn(x.get("play_second").unwrap_or(&Value::Null)),
        })).collect()
    };
    let wish_list: Vec<Value> = v_arr(wish.pointer("/result/list").unwrap_or(&Value::Null)).iter().take(20).map(|x| json!({
        "name": ({ let a = v_str(x, "nickname"); if a.is_empty() { x.get("heybox_info").map(|h| v_str(h, "username")).unwrap_or_default() } else { a } }),
        "avatar": v_str(x, "avatar"),
    })).collect();
    json!({
        "status": "ok",
        "regions": regions, "versions": versions, "history": points,
        "lowest": {"date": low.get("date").cloned().unwrap_or(json!("")), "price": low.get("price").cloned().unwrap_or(json!("")), "disc": nn(low.get("discount").unwrap_or(&Value::Null))},
        "playtime": {"table": table, "hltb": hltb, "url": v_str(&gt, "url")},
        "mc": {"score": ss(msum.get("meta_score")), "total": nn(msum.get("total_count").unwrap_or(&Value::Null)),
               "pos": nn(msum.get("positive_count").unwrap_or(&Value::Null)), "neu": nn(msum.get("neutral_count").unwrap_or(&Value::Null)),
               "neg": nn(msum.get("negative_count").unwrap_or(&Value::Null)), "reviews": reviews},
        "bundles": bundles, "rank": rk(&rank), "rank2w": rk(&rank2w), "wish": wish_list,
    })
}

async fn gameach(st: &AppState, q: &HashMap<String, String>) -> Value {
    let aid = g(q, "appid", "");
    if aid.is_empty() { return json!({"status": "error", "msg": "缺少 appid"}); }
    let url = format!("https://store.steampowered.com/api/appdetails?appids={}&filters=achievements&l=schinese", aid);
    let mut total = 0i64;
    let mut items: Vec<Value> = vec![];
    for _ in 0..3 {
        if let Some(txt) = steam_text(&st.http, &url, false).await {
            if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                let blob = v.get(&aid).cloned().unwrap_or(json!({}));
                let ach = blob.pointer("/data/achievements").cloned().unwrap_or(json!({}));
                total = nn(ach.get("total").unwrap_or(&Value::Null));
                items = v_arr(ach.get("highlighted").unwrap_or(&Value::Null));
                if total > 0 { break; }
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    }
    let out: Vec<Value> = items.iter().map(|a| json!({
        "name": ({ let a2 = v_str(a, "localized_name"); if a2.is_empty() { v_str(a, "name") } else { a2 } }),
        "icon": v_str(a, "path"), "hidden": nn(a.get("hidden").unwrap_or(&Value::Null)),
    })).collect();
    json!({"status": "ok", "total": total, "list": out})
}

async fn gamedlc(st: &AppState, q: &HashMap<String, String>) -> Value {
    let aid = g(q, "appid", "");
    if aid.is_empty() { return json!({"status": "error", "msg": "缺少 appid"}); }
    let url = format!("https://store.steampowered.com/api/appdetails?appids={}&filters=basic,dlc&l=schinese", aid);
    let mut ids: Vec<String> = vec![];
    for _ in 0..3 {
        if let Some(txt) = steam_text(&st.http, &url, false).await {
            if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                let blob = v.get(&aid).cloned().unwrap_or(json!({}));
                if let Some(arr) = blob.pointer("/data/dlc").and_then(|x| x.as_array()) {
                    ids = arr.iter().map(|x| x.to_string()).collect();
                }
                if !ids.is_empty() { break; }
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    }
    let mut out: Vec<Value> = vec![];
    if !ids.is_empty() {
        ids.truncate(20);
        let c = st.client();
        let d = api(&c, "/game/get_game_infos", &[("appids".into(), ids.join(","))], 600, "GET").await;
        for it in v_arr(d.pointer("/result/base_infos").unwrap_or(&Value::Null)) {
            out.push(json!({"appid": it.get("steam_appid").cloned().unwrap_or(Value::Null), "name": v_str(&it, "name"),
                "image": v_str(&it, "image"), "score": ss(it.get("score")), "price": it.get("price").cloned().unwrap_or(json!({}))}));
        }
    }
    json!({"status": "ok", "count": out.len(), "dlcs": out})
}

async fn gameachall(st: &AppState, q: &HashMap<String, String>) -> Value {
    let aid = g(q, "appid", "");
    if aid.is_empty() { return json!({"status": "error", "msg": "缺少 appid"}); }
    let sid = if g(q, "steamid", "").is_empty() { "0".into() } else { g(q, "steamid", "") };
    let u = format!("https://steamcommunity.com/profiles/{}/stats/{}/achievements/?l=schinese", sid, aid);
    let html = match steam_text(&st.http, &u, true).await { Some(h) => h, None => String::new() };
    let mut items: Vec<Value> = vec![];
    if let Some(pos) = html.find("id=\"valve-ssr-data\"") {
        let tag_end = html[pos..].find('>').map(|x| pos + x + 1).unwrap_or(html.len());
        let close = html[tag_end..].find("</script>").map(|x| tag_end + x).unwrap_or(html.len());
        let blob = &html[tag_end..close];
        let marker = "\\\"achievements\\\":[";
        if let Some(i) = blob.find(marker) {
            let start = i + marker.len() - 1;
            let bytes = blob.as_bytes();
            let mut depth = 0i32;
            let mut esc = false;
            let mut j = start;
            while j < bytes.len() {
                let ch = bytes[j] as char;
                if esc { esc = false; } else if ch == '\\' { esc = true; } else if ch == '[' { depth += 1; } else if ch == ']' { depth -= 1; if depth == 0 { break; } }
                j += 1;
            }
            let raw = blob[start..=j].replace("\\\"", "\"").replace("\\\\", "\\");
            if let Ok(arr) = serde_json::from_str::<Value>(&raw) {
                // 全局完成率
                let gu = format!("https://api.steampowered.com/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid={}", aid);
                let mut pcts: HashMap<String, f64> = HashMap::new();
                if let Some(txt) = steam_text(&st.http, &gu, false).await {
                    if let Ok(gd) = serde_json::from_str::<Value>(&txt) {
                        for x in v_arr(gd.pointer("/achievementpercentages/achievements").unwrap_or(&Value::Null)) {
                            pcts.insert(v_str(&x, "name"), ff(x.get("percent")));
                        }
                    }
                }
                let base = format!("https://shared.akamai.steamstatic.com/community_assets/images/apps/{}/", aid);
                let u2 = |x: &str| -> String { if x.is_empty() { String::new() } else if x.starts_with("http") { x.to_string() } else { format!("{}{}", base, x) } };
                for a in v_arr(&arr) {
                    let a = &a;
                    let api_name = v_str(a, "api_name");
                    items.push(json!({
                        "name": ({ let n = v_str(a, "name"); if n.is_empty() { api_name.clone() } else { n } }),
                        "api": api_name,
                        "desc": v_str(a, "description"),
                        "icon": u2(&v_str(a, "icon_achieved")),
                        "icon_off": u2(&v_str(a, "icon_unachieved")),
                        "hidden": if a.get("hidden").and_then(|v| v.as_bool()).unwrap_or(false) { 1 } else { 0 },
                        "percent": pcts.get(&api_name).copied().unwrap_or(-1.0),
                    }));
                }
            }
        }
    }
    json!({"status": "ok", "count": items.len(), "list": items})
}

fn ach_user_cache() -> &'static std::sync::Mutex<HashMap<String, (std::time::Instant, Value)>> {
    static C: std::sync::OnceLock<std::sync::Mutex<HashMap<String, (std::time::Instant, Value)>>> = std::sync::OnceLock::new();
    C.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

async fn steamachuser(st: &AppState, q: &HashMap<String, String>) -> Value {
    let aid = g(q, "appid", "");
    if aid.is_empty() { return json!({"status": "error", "msg": "缺少 appid"}); }
    let sid = g(q, "steamid", "");
    if sid.is_empty() { return json!({"status": "error", "msg": "缺少 steamid"}); }
    let ck = format!("su:{}:{}", aid, sid);
    if let Some((tm, v)) = ach_user_cache().lock().unwrap().get(&ck) {
        if tm.elapsed().as_secs() < 3600 { return v.clone(); }
    }
    let u = format!("https://steamcommunity.com/profiles/{}/stats/{}/achievements/?l=schinese", sid, aid);
    let html = match steam_text(&st.http, &u, true).await { Some(h) => h, None => String::new() };
    /* ① 用户解锁表：\"achievements\":{ "256": { "internal_key":256, "unlocked":true, "unlock_time":... } } */
    let mut unlocked: HashMap<String, (bool, i64)> = HashMap::new();
    let umk = "\\\"achievements\\\":{";
    if let Some(i) = html.find(umk) {
        let start = i + umk.len() - 1;
        let bytes = html.as_bytes();
        let mut depth = 0i32; let mut esc = false; let mut j = start;
        while j < bytes.len() {
            let ch = bytes[j] as char;
            if esc { esc = false; }
            else if ch == '\\' { esc = true; }
            else if ch == '{' { depth += 1; }
            else if ch == '}' { depth -= 1; if depth == 0 { break; } }
            j += 1;
        }
        if j < bytes.len() {
            let raw = html[start..=j].replace("\\\"", "\"").replace("\\\\", "\\");
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                if let Some(obj) = v.as_object() {
                    for (k, x) in obj {
                        unlocked.insert(k.clone(), (
                            x.get("unlocked").and_then(|b| b.as_bool()).unwrap_or(false),
                            x.get("unlock_time").and_then(|b| b.as_i64()).unwrap_or(0),
                        ));
                    }
                }
            }
        }
    }
    let mut items: Vec<Value> = vec![];
    if let Some(pos) = html.find("id=\"valve-ssr-data\"") {
        let tag_end = html[pos..].find('>').map(|x| pos + x + 1).unwrap_or(html.len());
        let close = html[tag_end..].find("</script>").map(|x| tag_end + x).unwrap_or(html.len());
        let blob = &html[tag_end..close];
        let marker = "\\\"achievements\\\":[";
        if let Some(i) = blob.find(marker) {
            let start = i + marker.len() - 1;
            let bytes = blob.as_bytes();
            let mut depth = 0i32;
            let mut esc = false;
            let mut j = start;
            while j < bytes.len() {
                let ch = bytes[j] as char;
                if esc { esc = false; } else if ch == '\\' { esc = true; } else if ch == '[' { depth += 1; } else if ch == ']' { depth -= 1; if depth == 0 { break; } }
                j += 1;
            }
            let raw = blob[start..=j].replace("\\\"", "\"").replace("\\\\", "\\");
            if let Ok(arr) = serde_json::from_str::<Value>(&raw) {
                let gu = format!("https://api.steampowered.com/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid={}", aid);
                let mut pcts: HashMap<String, f64> = HashMap::new();
                if let Some(txt) = steam_text(&st.http, &gu, false).await {
                    if let Ok(gd) = serde_json::from_str::<Value>(&txt) {
                        for x in v_arr(gd.pointer("/achievementpercentages/achievements").unwrap_or(&Value::Null)) {
                            pcts.insert(v_str(&x, "name"), ff(x.get("percent")));
                        }
                    }
                }
                let base = format!("https://shared.akamai.steamstatic.com/community_assets/images/apps/{}/", aid);
                let u2 = |x: &str| -> String { if x.is_empty() { String::new() } else if x.starts_with("http") { x.to_string() } else { format!("{}{}", base, x) } };
                for a in v_arr(&arr) {
                    let a = &a;
                    let api_name = v_str(a, "api_name");
                    let ik = nn(a.get("internal_key").unwrap_or(&Value::Null)).to_string();
                    let (g0, t0) = unlocked.get(&ik).cloned().unwrap_or((false, 0));
                    items.push(json!({
                        "name": ({ let n = v_str(a, "name"); if n.is_empty() { api_name.clone() } else { n } }),
                        "api": api_name,
                        "desc": v_str(a, "description"),
                        "icon": u2(&v_str(a, "icon_achieved")),
                        "icon_off": u2(&v_str(a, "icon_unachieved")),
                        "hidden": if a.get("hidden").and_then(|v| v.as_bool()).unwrap_or(false) { 1 } else { 0 },
                        "percent": pcts.get(&api_name).copied().unwrap_or(-1.0),
                        "got": if g0 { 1 } else { 0 },
                        "time": t0,
                    }));
                }
            }
        }
    }
    let out = json!({"status": "ok", "count": items.len(), "list": items});
    if items.len() > 0 { ach_user_cache().lock().unwrap().insert(ck, (std::time::Instant::now(), out.clone())); }
    out
}

async fn gameachlist(st: &AppState, q: &HashMap<String, String>) -> Value {
    let aid = g(q, "appid", "");
    if aid.is_empty() { return json!({"status": "error", "msg": "缺少 appid"}); }
    let app_ck = st.app_cookie();
    if app_ck.is_empty() { return json!({"status": "error", "msg": "缺少 app_cookie（重新抓一次 App 请求即可）"}); }
    let ck = format!("gl:{}:{}:{}:{}", aid, g(q, "userid", ""), g(q, "rarity", ""), g(q, "progress", ""));
    if let Some((tm, v)) = ach_user_cache().lock().unwrap().get(&ck) {
        if tm.elapsed().as_secs() < 300 { return v.clone(); }
    }
    let mut p = vec![
        ("appid".into(), aid),
        ("userid".into(), if g(q, "userid", "").is_empty() { st.heybox_id() } else { g(q, "userid", "") }),
        ("sort_type".into(), g(q, "sort_type", "achieved_time")),
        ("sort_dir".into(), g(q, "sort_dir", "desc")),
        ("x_app".into(), "heybox".into()), ("x_os_type".into(), "iOS".into()), ("x_client_version".into(), "1.3.390".into()),
    ];
    if !g(q, "rarity", "").is_empty() { p.push(("filter_rarity".into(), g(q, "rarity", ""))); }
    if !g(q, "progress", "").is_empty() { p.push(("filter_progress".into(), g(q, "progress", ""))); }
    let cli = crate::client::ApiClient::with_http(st.http.clone(), &app_ck, &st.heybox_id());
    let d = cli.request("/game/stats/ach_list", &p, "GET").await;
    let r = d.get("result").cloned().unwrap_or(json!({}));
    let mut out = vec![];
    for a in v_arr(r.get("achieve_list").unwrap_or(&Value::Null)) {
        let pct = a.get("achieved_percent");
        out.push(json!({
            "name": v_str(&a, "ach_name"), "desc": v_str(&a, "ach_desc"), "icon": v_str(&a, "ach_icon"),
            "level": nn(a.get("ach_level").unwrap_or(&Value::Null)), "got": nn(a.get("achieved").unwrap_or(&Value::Null)),
            "percent": if pct.map(|v| v.is_null() || v == &json!("")).unwrap_or(true) { -1.0 } else { ff(pct) },
            "hidden": nn(a.get("hidden").unwrap_or(&Value::Null)), "time": v_str(&a, "achieved_time_desc"),
        }));
    }
    let res = json!({"status": d.get("status"), "msg": ss(d.get("msg")), "count": out.len(), "list": out,
        "clear": r.get("game_clear_info").cloned().unwrap_or(json!({})),
        "filters": {"progress": r.get("filter_progress").cloned().unwrap_or(json!({})), "rarity": r.get("filter_rarity").cloned().unwrap_or(json!({}))}});
    if res.get("status").and_then(|v| v.as_str()) == Some("ok") && out.len() > 0 {
        ach_user_cache().lock().unwrap().insert(ck, (std::time::Instant::now(), res.clone()));
    }
    res
}

async fn firm(st: &AppState, q: &HashMap<String, String>) -> Value {
    let c = st.client();
    let dvpid = g(q, "dvpid", "");
    let fid = g(q, "fid", "");
    let fg = |lst: Vec<Value>| -> Vec<Value> {
        lst.iter().map(|x| {
            let pr = x.get("price").cloned().unwrap_or(json!({}));
            json!({
                "appid": ({ let a = v_str(x, "steam_appid"); if a.is_empty() { v_str(x, "appid") } else { a } }),
                "name": v_str(x, "name"),
                "image": ({ let a = v_str(x, "image"); if !a.is_empty() { a } else { let b = v_str(x, "h_src"); if !b.is_empty() { b } else { v_str(x, "header_image") } } }),
                "score": ss(x.get("score")), "free": x.get("is_free").and_then(|v| v.as_bool()).unwrap_or(false),
                "now": ss(pr.get("current")), "was": ss(pr.get("initial")),
                "disc": nn(pr.get("discount").unwrap_or(&Value::Null)), "lowest": nn(pr.get("is_lowest").unwrap_or(&Value::Null)),
                "tags": v_arr(x.get("genres").unwrap_or(&Value::Null)).iter().take(4).map(|t| if t.is_object() { v_str(t, "name") } else { ss(Some(t)) }).collect::<Vec<_>>(),
            })
        }).collect()
    };
    if !dvpid.is_empty() {
        let home = api(&c, "/game/developers/home", &[("dvpid".into(), dvpid.clone())], 1800, "GET").await;
        let h = home.get("result").cloned().unwrap_or(json!({}));
        let mut raw: Vec<Value> = vec![];
        let mut off = 0i64;
        while off < 90 {
            let mut qq: Vec<(String, String)> = vec![("dvpid".into(), dvpid.clone()), ("offset".into(), off.to_string()), ("limit".into(), "30".into())];
            if !g(q, "sort", "").is_empty() { qq.push(("sort".into(), g(q, "sort", ""))); }
            let d = api(&c, "/game/developers/game_list", &qq, 900, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let part = v_arr(r.get("games").unwrap_or(&Value::Null));
            let n = part.len();
            raw.extend(part);
            if n < 30 { break; }
            off += 30;
        }
        let rec: Vec<Value> = v_arr(h.get("recommend_games").unwrap_or(&Value::Null)).iter().filter_map(|x| x.get("game").cloned()).collect();
        return json!({"status": "ok", "name": v_str(&h, "name"), "follows": nn(h.get("follows").unwrap_or(&Value::Null)),
            "bg": v_str(&h, "bg_img"), "logo": ({ let a = v_str(&h, "img_url"); if a.is_empty() { v_str(&h, "avatar") } else { a } }),
            "desc": v_str(&h, "desc").chars().take(200).collect::<String>(), "color": v_str(&h, "background_color"),
            "recommend": fg(rec), "games": fg(raw)});
    }
    if !fid.is_empty() {
        let info = api(&c, "/game/franchise/info", &[("fid".into(), fid.clone())], 1800, "GET").await;
        let inf = info.get("result").cloned().unwrap_or(json!({}));
        let fi = inf.get("franchise_info").cloned().unwrap_or(json!({}));
        let want = nn(fi.get("game_count").unwrap_or(&Value::Null)).max(1);
        let mut raw: Vec<Value> = vec![];
        let mut off = 0i64;
        while off < want.min(120) {
            let d = api(&c, "/game/franchise/game_list", &[("fid".into(), fid.clone()), ("offset".into(), off.to_string()), ("limit".into(), "30".into())], 900, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let part = v_arr(r.get("game_list").unwrap_or(&Value::Null));
            let n = part.len();
            raw.extend(part);
            if n < 30 { break; }
            off += 30;
        }
        return json!({"status": "ok", "name": v_str(&fi, "fname"), "follows": nn(fi.get("follow_num").unwrap_or(&Value::Null)),
            "bg": v_str(&fi, "image"), "logo": v_str(&fi, "ficon"),
            "desc": v_str(&fi, "desc").chars().take(200).collect::<String>(), "color": v_str(&fi, "color"),
            "total": want, "games": fg(raw)});
    }
    json!({"status": "error", "msg": "缺少 dvpid 或 fid"})
}

async fn steamoverview(st: &AppState, q: &HashMap<String, String>) -> Value {
    let uid = if g(q, "userid", "").is_empty() { st.heybox_id() } else { g(q, "userid", "") };
    let c = st.client();
    let mut sid = g(q, "steam_id", "");
    let mut friends: Option<Vec<Value>> = None;
    if sid.is_empty() {
        let fr0 = api(&c, "/account/steam_friends_v2/", &[("userid".into(), uid.clone())], 600, "GET").await;
        let r0 = fr0.get("result").cloned().unwrap_or(json!({}));
        if let Some(urls) = r0.get("summary_url").and_then(|v| v.as_array()) {
            if let Some(u) = urls.first().and_then(|x| x.as_str()) {
                if let Some(pos) = u.find("steamids=") {
                    let s: String = u[pos + 9..].chars().take_while(|ch| ch.is_ascii_digit()).collect();
                    if s.len() == 17 { sid = s; }
                }
            }
        }
        friends = Some(v_arr(r0.get("friends").unwrap_or(&Value::Null)).iter().take(20).map(|x| json!({
            "steamid": ss(x.get("steamid")), "name": v_str(x, "nickname"), "avatar": v_str(x, "avatar"),
            "heybox": x.get("has_heybox").and_then(|v| v.as_bool()).unwrap_or(false),
        })).collect());
    }
    if sid.is_empty() {
        // /account/info/ 只返回自己，不做他处核对
        return json!({"status": "error", "msg": "该用户未绑定 Steam"});
    }
    let app_ck = { let a = st.app_cookie(); if a.is_empty() { st.cookie() } else { a } };
    let cli = crate::client::ApiClient::with_http(st.http.clone(), &app_ck, &st.heybox_id());
    let mut p = vec![
        ("heybox_id".into(), uid.clone()), ("userid".into(), uid.clone()), ("steam_id".into(), sid.clone()),
        ("x_app".into(), "heybox".into()), ("x_os_type".into(), "iOS".into()),
        ("x_client_version".into(), "1.3.390".into()), ("x_client_type".into(), "mobile".into()),
    ];
    /* V149 · 概览（移动端 app 接口）与 equipped（Steam 官方接口）并行拉：原来是串行，多等一次网络往返 */
    let (d, equipped) = tokio::join!(
        cli.request("/game/steam/get_player_overview_v2", &p, "GET"),
        steam_equipped(&st.http, &sid)
    );
    if d.get("status").and_then(|v| v.as_str()) != Some("ok") {
        p = vec![("heybox_id".into(), uid.clone()), ("steam_id".into(), sid.clone())];
        // 回退：网页 cookie
        let d2 = api(&c, "/game/steam/get_player_overview_v2", &[("heybox_id".into(), uid.clone()), ("steam_id".into(), sid.clone())], 300, "GET").await;
        return json!({"status": d2.get("status"), "steam_id": sid, "fallback": true,
            "profile": {}, "overview": [], "games": [], "game_count": 0, "friends": friends.unwrap_or_default()});
    }
    let r = d.get("result").cloned().unwrap_or(json!({}));
    let info = r.get("steam_id_info").cloned().unwrap_or(json!({}));
    let sc = r.get("showcases").cloned().unwrap_or(json!({}));
    let ach = sc.get("achieve").cloned().unwrap_or(json!({}));
    let badge = sc.get("badge").cloned().unwrap_or(json!({}));
    let comp = sc.get("completionist").cloned().unwrap_or(json!({}));
    let rare = sc.get("rarest_achievement").cloned().unwrap_or(json!({}));
    json!({
        "status": d.get("status"), "steam_id": sid,
        "profile": {
            "name": v_str(&info, "nickname"), "avatar": v_str(&info, "avatar"),
            "animated_avatar": v_str(&info, "animated_avatar"), "steam_avatar": v_str(&info, "avatar"),
            "level": info.get("level").cloned().unwrap_or(json!(0)),
            "level_icon": v_str(&info, "level_icon"), "frame": v_str(&info, "avatar_frame"),
            "bg_color": v_str(&info, "head_image_color"), "head_image": v_str(&info, "head_image"),
            "country": v_str(&info, "country"), "flag": v_str(&info, "country_flag"),
            "signature": v_str(&info, "individuality_signature"), "account_year": ss(info.get("account_year")),
            "total_time": nn(info.get("total_player_time").unwrap_or(&Value::Null)),
            "friend_code": v_str(&info, "friend_code"), "steam_id": sid,
        },
        "overview": r.get("game_overview").cloned().unwrap_or(json!([])),
        "games": v_arr(r.get("game_list").unwrap_or(&Value::Null)).iter().take(12).map(|x| json!({
            "appid": ss(x.get("steam_appid")), "name": v_str(x, "name"), "image": v_str(x, "image"), "icon": v_str(x, "appicon"),
        })).collect::<Vec<_>>(),
        "game_count": r.get("game_count").cloned().unwrap_or(json!(0)),
        "achieve": {
            "count": ach.get("achive_count").or_else(|| ach.get("achieve_count")).cloned().unwrap_or(json!(0)),
            "percent": ss(ach.get("achieve_percent")),
            "list": v_arr(ach.get("achieve_list").unwrap_or(&Value::Null)).iter().take(36).map(|x| json!({
                "name": v_str(x, "name"), "icon": v_str(x, "icon"), "gray": v_str(x, "icongray"),
                "desc": v_str(x, "desc"), "full": v_str(x, "full_desc"), "percent": ss(x.get("achieved_percent")),
                "achieved": nn(x.get("achieved").unwrap_or(&Value::Null)), "time": x.get("unlocktime").cloned().unwrap_or(json!(0)),
                "point": x.get("point").cloned().unwrap_or(json!(0)),
            })).collect::<Vec<_>>(),
        },
        "badge": {
            "count": badge.get("badge_count").cloned().unwrap_or(json!(0)),
            "list": v_arr(badge.get("badge_list").unwrap_or(&Value::Null)).iter().take(36).map(|x| json!({
                "name": v_str(x, "name"), "icon": v_str(x, "icon"), "desc": v_str(x, "desc"),
                "xp": x.get("xp").cloned().unwrap_or(json!(0)), "level": x.get("level").cloned().unwrap_or(json!(0)),
            })).collect::<Vec<_>>(),
        },
        "completionist": {
            "stat": comp.get("completionist_stat").cloned().unwrap_or(json!([])),
            "games": v_arr(comp.get("completionist_games").unwrap_or(&Value::Null)).iter().take(12).map(|x| json!({
                "appid": ss(x.get("appid")), "name": v_str(x, "name"),
                "icon": ({ let a = v_str(x, "icon"); if a.is_empty() { v_str(x, "logo") } else { a } }),
                "percent": ({ let a = ss(x.get("percent")); if a.is_empty() { ss(x.get("complete_percent")) } else { a } }),
            })).collect::<Vec<_>>(),
        },
        "friends": friends.unwrap_or_default(),
        "equipped": equipped,
        "rare": {"stat": rare.get("rarest_achievement_stat").cloned().unwrap_or(json!([])),
                 "imgs": rare.get("RarestAchievementImages").cloned().unwrap_or(json!([]))},
    })
}

async fn steam_equipped(http: &reqwest::Client, sid: &str) -> Value {
    let url = format!("https://api.steampowered.com/IPlayerService/GetProfileItemsEquipped/v1/?key=CAC0350827975D0613DA48551DFBB2BD&steamid={}&language=schinese", sid);
    let txt = match steam_text(http, &url, false).await { Some(t) => t, None => return json!({}) };
    let v: Value = serde_json::from_str(&txt).unwrap_or(json!({}));
    let r = v.get("response").cloned().unwrap_or(json!({}));
    let base = "https://shared.fastly.steamstatic.com/community_assets/images/";
    let asset = |p: &str| if p.is_empty() { String::new() } else { format!("{}{}", base, p) };
    let mini = r.get("mini_profile_background").cloned().unwrap_or(json!({}));
    let bg = r.get("profile_background").cloned().unwrap_or(json!({}));
    let frame = r.get("avatar_frame").cloned().unwrap_or(json!({}));
    json!({
        "mini_webm": asset(&v_str(&mini, "movie_webm")), "mini_mp4": asset(&v_str(&mini, "movie_mp4")),
        "mini_img": asset(&v_str(&mini, "image_large")), "bg_webm": asset(&v_str(&bg, "movie_webm")),
        "bg_mp4": asset(&v_str(&bg, "movie_mp4")), "bg_img": asset(&v_str(&bg, "image_large")),
        "frame_img": asset(&pick_first(&v_str(&frame, "image_large"), &v_str(&frame, "image_small"))),
        "frame_small": asset(&v_str(&frame, "image_small")),
    })
}

async fn steambg(st: &AppState, q: &HashMap<String, String>) -> Value {
    let sid = g(q, "steam_id", "");
    if sid.is_empty() { return json!({"status": "error", "msg": "缺少 steam_id"}); }
    let url = format!("https://steamcommunity.com/profiles/{}/?l=schinese", sid);
    let mut last = String::new();
    for _ in 0..2 {
        if let Some(html) = steam_text(&st.http, &url, true).await {
            let webm = find_media(&html, ".webm");
            let mp4 = find_media(&html, ".mp4");
            return json!({"status": "ok", "webm": webm, "mp4": mp4});
        }
        last = "fetch failed".into();
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    }
    json!({"status": "error", "msg": last})
}

fn find_media(html: &str, ext: &str) -> String {
    let mut best = String::new();
    for (i, _) in html.match_indices("http") {
        let tail = &html[i..];
        let end = tail.char_indices().find(|(_, ch)| matches!(ch, '"' | '\'' | ')' | ' ' | '\n' | '\r')).map(|(j, _)| j).unwrap_or(tail.len());
        let cand = &tail[..end];
        if cand.ends_with(ext) { best = cand.to_string(); break; }
    }
    best
}


fn lvl_str(v: &Value, k: &str) -> String {
    let a = v_str(v, k);
    if a.is_empty() { "0".to_string() } else { a }
}
fn pick_first(a: &str, b: &str) -> String {
    if a.is_empty() { b.to_string() } else { a.to_string() }
}
