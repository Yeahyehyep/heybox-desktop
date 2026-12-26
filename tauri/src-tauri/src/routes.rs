//! 路由分发：把 server.py 的核心 handler 移植到 Rust（返回结构保持与 Python 版一致）

use crate::client::{api, clear_cache_containing};
use crate::config::Config;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};


pub(crate) fn pick2(a: &str, b: &str) -> String {
    if a.is_empty() { b.to_string() } else { a.to_string() }
}
pub(crate) fn follows(s: &str) -> bool { s == "following" || s == "followed" }

pub(crate) fn g(q: &HashMap<String, String>, k: &str, d: &str) -> String {
    q.get(k).cloned().unwrap_or_else(|| d.to_string())
}

pub(crate) fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

pub(crate) fn v_str(v: &Value, k: &str) -> String {
    match v.get(k) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

/* 接口里的布尔位有时是 bool，有时是数字（1/0），as_bool() 对数字返回 None →
   faved 永远算成 0，前端取消点赞时顺带把收藏也灭了。这里统一按真值解释。 */
pub(crate) fn truthy(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_i64().map(|x| x != 0).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty() && s != "0" && s != "false",
        _ => false,
    }
}

pub(crate) fn v_arr(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}

pub(crate) fn slim_links(links: &Value) -> Value {
    let arr = v_arr(links);
    let out: Vec<Value> = arr
        .into_iter()
        .map(|mut l| {
            if let Some(o) = l.as_object_mut() {
                for k in ["bottom_rich_text", "feedback", "feedback_config"] {
                    o.remove(k);
                }
            }
            l
        })
        .collect();
    Value::Array(out)
}

pub(crate) fn pick_thumb(link: &Value) -> String {
    for k in ["thumb", "video_thumb", "pic", "share_pic"] {
        if let Some(s) = link.get(k).and_then(|v| v.as_str()) {
            if !s.trim().is_empty() { return s.trim().to_string(); }
        }
    }
    for k in ["thumbs", "imgs"] {
        if let Some(arr) = link.get(k).and_then(|v| v.as_array()) {
            for u in arr {
                if let Some(s) = u.as_str() {
                    if !s.trim().is_empty() { return s.trim().to_string(); }
                }
            }
        }
    }
    let raw = link.get("text").cloned().unwrap_or(Value::Null);
    let segs: Value = match raw {
        Value::String(s) => serde_json::from_str(&s).unwrap_or(Value::Null),
        other => other,
    };
    if let Some(arr) = segs.as_array() {
        for seg in arr {
            let t = v_str(seg, "type");
            if t == "img" || t == "image" {
                let u = v_str(seg, "url");
                if !u.trim().is_empty() { return u.trim().to_string(); }
            }
        }
    }
    String::new()
}

pub(crate) fn floors_from_comments(r: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(groups) = r.get("comments").and_then(|v| v.as_array()) {
        for grp in groups {
            if let Some(arr) = grp.get("comment").and_then(|v| v.as_array()) {
                if arr.is_empty() { continue; }
                let mut main = arr[0].clone();
                let subs: Vec<Value> = arr[1..].to_vec();
                if let Some(o) = main.as_object_mut() {
                    o.insert("top_comment".into(), Value::Array(subs));
                }
                out.push(main);
            }
        }
    }
    out
}

pub(crate) fn norm_floors(mut floors: Vec<Value>) -> Vec<Value> {
    for f in floors.iter_mut() {
        if let Some(o) = f.as_object_mut() {
            if let Some(tc) = o.get("top_comment") {
                if !tc.is_array() && !tc.is_null() {
                    let v = match tc {
                        Value::Object(m) => Value::Array(m.values().cloned().collect()),
                        _ => Value::Array(vec![]),
                    };
                    o.insert("top_comment".into(), v);
                }
            }
        }
    }
    floors
}

/// link/tree/v2 的嵌套结构摊平
pub(crate) fn tree_v2_floors(res: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    let groups = res.pointer("/comment/comments").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    for grp in groups {
        let holders: Vec<Value> = if grp.is_array() { grp.as_array().unwrap().clone() } else { vec![grp] };
        for holder in holders {
            let items = holder.get("comment").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            for it in items {
                let u = it.get("user").cloned().unwrap_or(json!({}));
                let imgs: Vec<Value> = v_arr(it.get("imgs").unwrap_or(&Value::Null)).iter().map(|im| {
                    let url = if !v_str(im, "url").is_empty() { v_str(im, "url") } else { v_str(im, "thumb") };
                    let thumb = if !v_str(im, "thumb").is_empty() { v_str(im, "thumb") } else { v_str(im, "url") };
                    json!({"url": url, "thumb": thumb, "w": im.get("width").cloned().unwrap_or(json!(0)), "h": im.get("height").cloned().unwrap_or(json!(0))})
                }).collect();
                out.push(json!({
                    "commentid": v_str(&it, "commentid"),
                    "text": v_str(&it, "text"),
                    "create_at": it.get("create_at").cloned().unwrap_or(json!(0)),
                    "up": it.get("up").and_then(|x| x.as_i64()).unwrap_or(0),
                    "floor_num": it.get("floor_num").cloned().unwrap_or(json!(0)),
                    "child_num": it.get("child_num").and_then(|x| x.as_i64()).unwrap_or(0),
                    "ip_location": v_str(&it, "ip_location"),
                    "is_top": if it.get("is_top").and_then(|x| x.as_bool()).unwrap_or(false) { 1 } else { 0 },
                    "userid": if !v_str(&u, "userid").is_empty() { v_str(&u, "userid") } else { v_str(&it, "userid") },
                    "username": v_str(&u, "username"),
                    "avatar": v_str(&u, "avatar"),
                    "level_info": u.get("level_info").cloned().unwrap_or(json!({})),
                    "medal": u.get("medal").cloned().unwrap_or(json!([])),
                    "imgs": imgs,
                }));
            }
        }
    }
    out
}

pub(crate) fn meta_of(r: &Value) -> Value {
    json!({
        "total_floor_num": r.get("total_floor_num").cloned().unwrap_or(Value::Null),
        "total_page": r.get("total_page").cloned().unwrap_or(Value::Null),
        "has_more_floors": r.get("has_more_floors").cloned().unwrap_or(Value::Null),
        "sort_filter": r.get("sort_filter").cloned().unwrap_or(Value::Null),
        "folded_comment_tips": r.get("folded_comment_tips").cloned().unwrap_or(Value::Null),
    })
}

pub struct AppState {
    pub cfg: std::sync::Mutex<Config>,
    pub http: reqwest::Client,
    pub daily: std::sync::Mutex<Option<(Instant, Value)>>,
    pub qr: std::sync::Mutex<crate::qr::QrState>,
}

impl AppState {
    pub fn client(&self) -> crate::client::ApiClient {
        let c = self.cfg.lock().unwrap();
        // 关键：复用共享连接池，不要每次请求都新建 reqwest::Client
        crate::client::ApiClient::with_http(self.http.clone(), &c.cookie, &c.heybox_id)
    }
    pub fn logged_in(&self) -> bool { !self.cfg.lock().unwrap().cookie.is_empty() }
    pub fn heybox_id(&self) -> String { self.cfg.lock().unwrap().heybox_id.clone() }
    pub fn cookie(&self) -> String { self.cfg.lock().unwrap().cookie.clone() }
    pub fn pc_cookie(&self) -> String { self.cfg.lock().unwrap().pc_cookie.clone() }
    pub fn app_cookie(&self) -> String { self.cfg.lock().unwrap().app_cookie.clone() }
}

const DAILY_KW_GAME: &[&str] = &["免费领", "喜加一", "限时免费", "免费入库", "兑换码", "激活码", "史低", "好价", "开抢", "优惠券"];
const DAILY_KW_LIFE: &[&str] = &["积分换", "话费", "返利", "补贴", "副业", "货源", "开店", "涨价", "缺货", "好价"];

fn daily_kind(text: &str) -> &'static str {
    let low = text.to_lowercase();
    let rules: &[(&str, &[&str])] = &[
        ("兑换码", &["兑换码", "cdk", "激活码", "邀请码", "礼包码", "送码"]),
        ("限时开抢", &["开抢", "即将开始", "开售", "整点", "秒杀", "抢购", "蹲", "限时活动"]),
        ("积分兑换", &["积分", "兑换商店", "兑换角色", "兑换券"]),
        ("免费领取", &["免费领", "喜加一", "限时免费", "免费入库", "白嫖", "免费玩", "入库"]),
        ("好价史低", &["史低", "低至", "好价", "骨折", "1折", "2折", "3折", "特惠", "折扣"]),
        ("优惠券", &["优惠券", "领券", "满减", "返利", "补贴", "撸券"]),
        ("生活服务", &["话费", "医保", "公积金", "租房", "装修", "退税", "信用卡", "水电"]),
        ("行情信号", &["涨价", "降价", "缺货", "复产", "断货", "缺芯", "价格上调", "价格下调"]),
        ("生意经", &["副业", "货源", "开店", "电商", "供应链", "进货", "利润", "创业"]),
    ];
    for (name, words) in rules {
        if words.iter().any(|w| low.contains(w)) { return name; }
    }
    "情报"
}

fn daily_steps(kind: &str, codes: &[String], has_qr: bool, urls: &[String]) -> Vec<String> {
    let v = |s: &[&str]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    if !codes.is_empty() {
        return v(&[
            "复制帖子里的兑换码",
            "打开对应平台的兑换页（帖子里的链接或官网）",
            "粘贴兑换码 → 确认 → 查收库存/邮件",
        ]);
    }
    if has_qr {
        return v(&["保存帖子里的二维码或点开链接", "用对应 App 扫码/打开，先领券再下单", "领取成功后在账户里确认"]);
    }
    if !urls.is_empty() {
        return v(&["点帖子里给的链接直接进活动页", "按页面提示领取（不用下载，加进库/券包即保留）", "回到账户确认已到账"]);
    }
    match kind {
        "免费领取" => v(&["打开帖子里的商店链接", "点「添加到账户」（不用下载，加进库即永久保留）", "在库里确认已入库"]),
        "兑换码" => v(&["复制帖子里的兑换码", "打开对应平台的兑换页", "粘贴 → 确认 → 查收库存"]),
        "优惠券" => v(&["打开帖子里的领券入口", "先领券再下单", "结算时确认券已抵扣"]),
        "好价史低" => v(&["打开商店链接核对价格", "对比历史低价，确认值得买再下单", "不需要就别囤"]),
        "限时开抢" => v(&["提前 5 分钟打开活动页", "整点刷新，页面卡住别反复退出", "抢到先看库存与发货时间，再决定付款"]),
        "积分兑换" => v(&["打开对应 App → 我的 → 积分商城", "优先兑话费/立减券", "兑换后查收短信或券包"]),
        "生活服务" => v(&["先看帖子里的具体渠道与截止时间", "按帖子给的入口进（App/小程序/官网）", "办理前截图留存规则"]),
        "行情信号" => v(&["确认涨价/缺货的是哪个具体型号", "查该型号现在的价格与库存", "如果确实要买，趁未普涨先下单；不买就别囤"]),
        "生意经" => v(&["看帖子给的是「方法」还是「渠道」", "能拿到具体入口/联系人再动手", "小成本先试一笔，跑通再放量"]),
        _ => v(&["记下这条信号对应的标的与时间点", "判断它是「已经发生」还是「即将发生」", "即将发生的才值得提前布局"]),
    }
}

pub(crate) fn strip_html(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn daily_text(raw: &Value) -> String {
    let s = match raw {
        Value::String(s) => s.clone(),
        v => v.to_string(),
    };
    let parsed: Value = serde_json::from_str(&s).unwrap_or(Value::Null);
    let text = if let Some(arr) = parsed.as_array() {
        arr.iter().map(|seg| v_str(seg, "text")).collect::<Vec<_>>().join(" ")
    } else {
        s
    };
    strip_html(&text).chars().take(900).collect()
}

pub async fn handle(st: &AppState, route: &str, q: &HashMap<String, String>, body: &HashMap<String, String>) -> Value {
    let c = st.client();

    match route {
        "/api/status" => {
            /* V252 · 带昵称（乐观置顶的评价卡上要显示自己的昵称） */
            let mut nick = String::new();
            if st.logged_in() {
                let c = st.client();
                let p: Vec<(String, String)> = vec![];
                let d = api(&c, "/account/restore_login", &p, 600, "GET").await;
                nick = d.pointer("/result/account_detail/username").and_then(|v| v.as_str()).unwrap_or("").to_string();
            }
            return json!({
                "ok": true,
                "logged_in": st.logged_in(),
                "pc_logged_in": !st.pc_cookie().is_empty(),
                "heybox_id": st.heybox_id(),
                "nickname": nick,
            });
        }
        "/api/theme" => {
            return json!({"ok": true, "mode": g(q, "mode", "dark")});
        }
        "/api/jslog" => {
            return json!({"ok": true});
        }
        "/api/visit" => {
            return json!({"ok": true});
        }
        "/api/feeds" => {
            if !g(q, "refresh", "").is_empty() {
                clear_cache_containing("/bbs/app/feeds");
            }
            let p = vec![
                ("pull".into(), g(q, "pull", "0")),
                ("offset".into(), g(q, "offset", "0")),
                ("dw".into(), "844".into()),
            ];
            let d = api(&c, "/bbs/app/feeds", &p, 20, "GET").await;
            let _links = d.pointer("/result/links").cloned().unwrap_or(Value::Null);
            if v_arr(&_links).is_empty() {
                /* V230 · 零点上游每日重置可能返回空：别缓存空结果 */
                crate::client::clear_cache_containing("/bbs/app/feeds");
            }
            return json!({"status": d.get("status"), "links": slim_links(&_links)});
        }
        "/api/topic" => {
            let mut p = vec![
                ("topic_id".into(), g(q, "id", "")),
                ("offset".into(), g(q, "offset", "0")),
                ("limit".into(), g(q, "limit", "10")),
            ];
            if !g(q, "lastval", "").is_empty() {
                p.push(("lastval".into(), g(q, "lastval", "")));
            }
            let d = api(&c, "/bbs/app/topic/feeds", &p, 20, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            return json!({"status": d.get("status"),
                "links": slim_links(r.get("links").unwrap_or(&Value::Null)),
                "lastval": r.get("lastval").cloned().unwrap_or(Value::Null)});
        }
        "/api/news" => {
            let p = vec![("offset".into(), g(q, "offset", "0")), ("limit".into(), "10".into())];
            let d = api(&c, "/bbs/app/feeds/news", &p, 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let links = if r.get("links").is_some() { r.get("links") } else { r.get("list") };
            return json!({"status": d.get("status"), "links": slim_links(links.unwrap_or(&Value::Null))});
        }
        "/api/game" => {
            let p = vec![("offset".into(), g(q, "offset", "0")), ("limit".into(), "10".into())];
            let d = api(&c, "/game/all_recommend/v2", &p, 120, "GET").await;
            return json!({"status": d.get("status"), "all_list": d.pointer("/result/all_list").cloned().unwrap_or(json!([]))});
        }
        "/api/searchfound" => {
            let p = vec![("force_refresh".into(), "false".into())];
            let d = api(&c, "/bbs/app/api/search/found", &p, 300, "GET").await;
            return json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))});
        }
        "/api/hot" => {
            let d = api(&c, "/bbs/app/api/search/welcome_page/v2", &[], 180, "GET").await;
            let mut items: Vec<Value> = vec![];
            if let Some(lists) = d.pointer("/result/Lists").and_then(|v| v.as_array()) {
                for blk in lists {
                    if v_str(blk, "head_text").trim() == "黑盒热议" {
                        for it in v_arr(blk.get("items").unwrap_or(&Value::Null)) {
                            let rep = it.get("report").cloned().unwrap_or(json!({}));
                            let lid = rep.get("id").cloned().unwrap_or(Value::Null);
                            if lid.is_null() { continue; }
                            let a = v_str(&it, "text");
                            let title = if !a.trim().is_empty() { a } else { v_str(&rep, "raw_text") };
                            items.push(json!({
                                "id": lid,
                                "title": title.trim(),
                                "type": v_str(&rep, "type"),
                                "tag": v_str(it.get("right_tag").unwrap_or(&Value::Null), "text").trim(),
                            }));
                        }
                        break;
                    }
                }
            }
            if items.is_empty() {
                let f = api(&c, "/bbs/app/feeds", &[("pull".into(), "0".into()), ("offset".into(), "0".into()), ("dw".into(), "844".into())], 120, "GET").await;
                for it in v_arr(f.pointer("/result/links").unwrap_or(&Value::Null)) {
                    let lid = it.get("linkid").cloned().unwrap_or(Value::Null);
                    if lid.is_null() { continue; }
                    let mut title = v_str(&it, "title");
                    if title.is_empty() { title = v_str(&it, "description"); }
                    if title.is_empty() { title = "无标题".into(); }
                    let tag = it.get("topics").and_then(|t| t.get(0)).map(|t| v_str(t, "name")).unwrap_or_default();
                    items.push(json!({"id": lid, "title": title.chars().take(80).collect::<String>(), "type": "link", "tag": tag}));
                }
            }
            return json!({"status": d.get("status"), "items": items.into_iter().take(10).collect::<Vec<_>>()});
        }
        "/api/topics" => {
            let d = api(&c, "/bbs/app/topic/categories", &[], 600, "GET").await;
            return json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))});
        }
        "/api/community" => {
            let tid = g(q, "id", "");
            let p: Vec<(String, String)> = if tid.is_empty() { vec![] } else { vec![("topic_id".into(), tid)] };
            let d = api(&c, "/bbs/app/topic/menu", &p, 300, "GET").await;
            return json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))});
        }
        "/api/community_feeds" => {
            let mut p = vec![
                ("topic_id".into(), g(q, "id", "")),
                ("limit".into(), g(q, "limit", "10")),
                ("offset".into(), g(q, "offset", "0")),
            ];
            for k in ["sort", "filter_id", "menu_id", "cate_id"] {
                let v = g(q, k, "");
                if !v.is_empty() { p.push((k.into(), v)); }
            }
            let d = api(&c, "/bbs/app/topic/feeds", &p, 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            return json!({
                "status": d.get("status"),
                "links": slim_links(r.get("links").unwrap_or(&Value::Null)),
                "filters": r.get("filters").cloned().unwrap_or(json!([])),
                "banner": r.get("banner").cloned().unwrap_or(json!([])),
                "sort_filter": r.get("sort_filter").cloned().unwrap_or(json!([])),
                "lastval": r.get("lastval").cloned().unwrap_or(json!("")),
            });
        }
        "/api/community_news" => {
            let mut p = vec![("topic_id".into(), g(q, "id", "")), ("limit".into(), g(q, "limit", "10"))];
            let lv = g(q, "lastval", "");
            if !lv.is_empty() { p.push(("lastval".into(), lv)); }
            let d = api(&c, "/bbs/app/topic/feeds/news", &p, 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let links = if r.get("links").is_some() { r.get("links") } else { r.get("list") };
            return json!({"status": d.get("status"), "links": slim_links(links.unwrap_or(&Value::Null)),
                          "lastval": r.get("lastval").cloned().unwrap_or(json!(""))});
        }
        "/api/post" => {
            let lid = g(q, "link_id", "");
            if lid.is_empty() { return json!({"error": "缺少 link_id"}); }
            let pages: i64 = g(q, "pages", "1").parse().unwrap_or(1).clamp(1, 20);
            let first_page: i64 = g(q, "page", "1").parse().unwrap_or(1);
            let mut all_floors: Vec<Value> = vec![];
            let mut link = json!({});
            let mut r = json!({});
            let mut last_d = json!({"status": "failed"});
            let mut seen = std::collections::HashSet::new();
            let mut total_page = 1i64;
            let mut has_more = 0i64;
            for i in 0..pages {
                let d = api(&c, "/bbs/app/link/tree", &[
                    ("link_id".into(), lid.clone()),
                    ("page".into(), (first_page + i).to_string()),
                    ("limit".into(), g(q, "limit", "20")),
                ], 20, "GET").await;
                last_d = d.clone();
                let stt = v_str(&d, "status");
                if stt != "ok" {
                    if all_floors.is_empty() {
                        return json!({"status": stt, "need_login": stt == "show_captcha", "msg": v_str(&d, "msg"), "cooldown": crate::client::captcha_left()});
                    }
                    break;
                }
                r = d.get("result").cloned().unwrap_or(json!({}));
                if link.as_object().map(|o| o.is_empty()).unwrap_or(true) {
                    let inner = r.get("link").cloned().unwrap_or(json!({}));
                    link = if inner.as_object().map(|o| o.is_empty()).unwrap_or(true) { r.clone() } else { inner };
                }
                let mut page_floors = floors_from_comments(&r);
                if page_floors.is_empty() {
                    // 退回 c.extract_floors 等价：从 r.comments 里取
                    page_floors = extract_floors(&r);
                }
                for f in norm_floors(page_floors) {
                    let cid = {
                        let a = v_str(&f, "commentid");
                        if a.is_empty() { v_str(&f, "floor_num") } else { a }
                    };
                    if !cid.is_empty() && !seen.insert(cid.clone()) { continue; }
                    all_floors.push(f);
                }
                total_page = r.get("total_page").and_then(|v| v.as_i64()).unwrap_or(1);
                has_more = r.get("has_more_floors").and_then(|v| v.as_i64()).unwrap_or(0);
                if has_more == 0 || first_page + i >= total_page { break; }
            }
            let games = post_games(&c, &link).await;
            return json!({
                "status": v_str(&last_d, "status"),
                "link": link,
                "floors": all_floors,
                "pages_loaded": pages.min(total_page - first_page + 1),
                "total_page": total_page,
                "has_more_floors": has_more,
                "games": games,
                "meta": meta_of(&r),
            });
        }
        "/api/floors" => {
            let lid = g(q, "link_id", "");
            // 正序/倒序不用 tree/v2（它被摊平成扁平字段、没有 user 对象，前端渲染不出头像昵称）。
            // link/tree 的同一页自带 user / top_comment，排序在本机按 create_at 排。
            let d = api(&c, "/bbs/app/link/tree", &[
                ("link_id".into(), lid),
                ("page".into(), g(q, "page", "1")),
                ("limit".into(), g(q, "limit", "50")),
            ], 20, "GET").await;
            let stt = v_str(&d, "status");
            if stt != "ok" {
                return json!({"status": stt, "need_login": stt == "show_captcha", "msg": v_str(&d, "msg"), "cooldown": crate::client::captcha_left()});
            }
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let mut floors = floors_from_comments(&r);
            if floors.is_empty() { floors = extract_floors(&r); }
            floors = norm_floors(floors);
            let srt = g(q, "sort", "");
            if srt == "time_aes" || srt == "time_desc" {
                floors.sort_by_key(|x| x.get("create_at").and_then(|v| v.as_i64()).unwrap_or(0));
                if srt == "time_desc" { floors.reverse(); }
            }
            return json!({"status": stt, "floors": floors, "meta": meta_of(&r)});
        }
        "/api/sub" => {
            let mut p = vec![
                ("root_comment_id".into(), if !g(q, "root_id", "").is_empty() { g(q, "root_id", "") } else { g(q, "root_comment_id", "") }),
                ("limit".into(), g(q, "limit", "20")),
            ];
            if !g(q, "lastval", "").is_empty() {
                p.push(("lastval".into(), g(q, "lastval", "")));
            } else {
                p.push(("offset".into(), g(q, "offset", "0")));
            }
            let d = api(&c, "/bbs/app/comment/sub/comments", &p, 30, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let mut cm = v_arr(r.get("comments").unwrap_or(&Value::Null));
            for x in cm.iter_mut() {
                if let Some(o) = x.as_object_mut() {
                    let imgs: Vec<Value> = v_arr(o.get("imgs").unwrap_or(&Value::Null)).iter().map(|im| {
                        let url = if !v_str(im, "url").is_empty() { v_str(im, "url") } else { v_str(im, "thumb") };
                        let thumb = if !v_str(im, "thumb").is_empty() { v_str(im, "thumb") } else { v_str(im, "url") };
                        json!({"url": url, "thumb": thumb, "w": im.get("width").and_then(|x| x.as_i64()).unwrap_or(0), "h": im.get("height").and_then(|x| x.as_i64()).unwrap_or(0)})
                    }).collect();
                    o.insert("imgs".into(), Value::Array(imgs));
                }
            }
            let lastval = cm.last().map(|x| {
                let a = v_str(x, "commentid");
                if a.is_empty() { x.get("id").cloned().unwrap_or(Value::Null) } else { Value::String(a) }
            });
            return json!({"status": d.get("status"), "comments": cm, "has_more": r.get("has_more").cloned().unwrap_or(Value::Null), "lastval": lastval});
        }
        "/api/linktime" => {
            let ids: Vec<String> = g(q, "ids", "").split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(12).collect();
            let mut times = Map::new();
            let mut favs = Map::new();
            for lid in ids {
                let d = api(&c, "/bbs/app/link/tree", &[("link_id".into(), lid.clone()), ("page".into(), "1".into()), ("limit".into(), "1".into())], 86400, "GET").await;
                let l = d.pointer("/result/link").cloned().unwrap_or(json!({}));
                times.insert(lid.clone(), json!(l.get("create_at").and_then(|v| v.as_i64()).unwrap_or(0)));
                favs.insert(lid, json!(l.get("favour_count").and_then(|v| v.as_i64()).unwrap_or(0)));
            }
            return json!({"status": "ok", "times": times, "favs": favs});
        }
        "/api/user" | "/api/userfull" => {
            let p = vec![("userid".into(), g(q, "userid", ""))];
            let d = api(&c, "/bbs/app/profile/user/profile", &p, 120, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            if route == "/api/userfull" {
                return json!({"status": d.get("status"), "result": r, "share_info": r.get("share_info").cloned().unwrap_or(json!({}))});
            }
            return json!({"status": d.get("status"), "result": r});
        }
        "/api/userposts_v2" => {
            let p = vec![
                ("userid".into(), g(q, "userid", "")),
                ("offset".into(), g(q, "offset", "0")),
                ("limit".into(), g(q, "limit", "30")),
                ("list_type".into(), g(q, "list_type", "all")),
                ("dw".into(), "1634.796875".into()),
            ];
            let d = api(&c, "/bbs/app/profile/user/link/list_v2", &p, 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            return json!({"status": d.get("status"),
                "links": slim_links(r.get("post_links").unwrap_or(&Value::Null)),
                "total_page": r.get("total_page").cloned().unwrap_or(Value::Null),
                "user": r.get("user").cloned().unwrap_or(json!({}))});
        }
        "/api/userfollow" => {
            let mut p = vec![("userid".into(), g(q, "userid", ""))];
            /* V158 · 可选分页：不传 offset/limit 时保持原样（loadFollowingSet 等整表调用不受影响） */
            if !g(q, "offset", "").is_empty() || !g(q, "limit", "").is_empty() {
                p.push(("offset".into(), g(q, "offset", "0")));
                p.push(("limit".into(), g(q, "limit", "20")));
            }
            let d = api(&c, "/bbs/app/profile/following/list", &p, 60, "GET").await;
            return json!({"status": d.get("status"), "users": d.get("follow_list").cloned().unwrap_or(json!([])), "cnt": d.get("follow_cnt").cloned().unwrap_or(json!({}))});
        }
        "/api/following" => {
            let p = vec![("userid".into(), g(q, "userid", "")), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", "20"))];
            let d = api(&c, "/bbs/app/profile/following/list", &p, 120, "GET").await;
            let lst = d.get("follow_list").cloned().or_else(|| d.pointer("/result/follow_list").cloned()).unwrap_or(json!([]));
            let cnt = d.get("follow_cnt").cloned().or_else(|| d.pointer("/result/follow_cnt").cloned()).unwrap_or(json!({}));
            return json!({"status": d.get("status"), "list": lst, "cnt": cnt});
        }
        "/api/followers" | "/api/userfans" => {
            let p = vec![("userid".into(), g(q, "userid", "")), ("offset".into(), g(q, "offset", "0")), ("limit".into(), g(q, "limit", if route == "/api/userfans" { "100" } else { "20" }))];
            let d = api(&c, "/bbs/app/profile/follower/list", &p, 120, "GET").await;
            let lst = d.get("follow_list").cloned().or_else(|| d.get("fans_list").cloned()).or_else(|| d.pointer("/result/follow_list").cloned()).unwrap_or(json!([]));
            let cnt = d.get("follow_cnt").cloned().or_else(|| d.pointer("/result/follow_cnt").cloned()).unwrap_or(json!({}));
            if route == "/api/userfans" {
                return json!({"status": d.get("status"), "users": lst, "cnt": cnt, "keys": []});
            }
            return json!({"status": d.get("status"), "list": lst, "cnt": cnt});
        }
        "/api/friendlist" => {
            let d = api(&c, "/chatroom/v2/friend/list", &[], 30, "GET").await;
            let fr = d.pointer("/result/friends").cloned().unwrap_or(json!({}));
            return json!({"status": d.get("status"),
                "friends": fr.get("friends").cloned().unwrap_or(json!([])),
                "rooms": fr.get("rooms").cloned().unwrap_or(json!([]))});
        }
        "/api/search" => {
            let qq = g(q, "q", "");
            if qq.is_empty() { return json!({"status": "empty", "items": []}); }
            let mut p = vec![
                ("q".into(), qq),
                ("search_type".into(), g(q, "type", "link")),
                ("offset".into(), g(q, "offset", "0")),
                ("limit".into(), "50".into()),
                ("is_pull_down".into(), "0".into()),
                ("dw".into(), "600".into()),
            ];
            if !g(q, "topic_id", "").is_empty() { p.push(("topic_id".into(), g(q, "topic_id", ""))); }
            if !g(q, "filter_tag", "").is_empty() { p.push(("filter_tag".into(), g(q, "filter_tag", ""))); }
            if !g(q, "sort", "").is_empty() { p.push(("sort_filter".into(), g(q, "sort", ""))); }
            if !g(q, "time", "").is_empty() { p.push(("time_range".into(), g(q, "time", ""))); }
            if !g(q, "game_type", "").is_empty() { p.push(("game_type".into(), g(q, "game_type", ""))); }
            let d = api(&c, "/bbs/app/api/general/search/v1", &p, 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            return json!({
                "status": d.get("status"),
                "items": r.get("items").cloned().unwrap_or(json!([])),
                "filter_list": r.get("filter_list").cloned().unwrap_or(json!([])),
                "sort_filter_list": r.get("sort_filter_list").cloned().unwrap_or(json!([])),
                "time_range_list": r.get("time_range_list").cloned().unwrap_or(json!([])),
                "game_type_list": r.get("game_type_list").cloned().unwrap_or(json!([])),
                "bottom_tips": r.get("bottom_tips").cloned().unwrap_or(json!("")),
            });
        }
        "/api/suggest" => {
            let d = api(&c, "/bbs/app/api/search/suggestion/v2", &[("q".into(), g(q, "q", ""))], 60, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let s = if r.get("suggestions").is_some() { r.get("suggestions") } else { r.get("list") };
            return json!({"status": d.get("status"), "suggestions": s.cloned().unwrap_or(json!([]))});
        }
        "/api/searchwelcome" => {
            let d = api(&c, "/bbs/app/api/search/welcome_page/v2", &[], 180, "GET").await;
            return json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))});
        }
        "/api/favcount" => {
            let lid = g(q, "link_id", "");
            if lid.is_empty() { return json!({"count": 0}); }
            let d = api(&c, "/bbs/app/link/tree", &[("link_id".into(), lid), ("page".into(), "1".into()), ("limit".into(), "1".into())], 20, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let link = if let Some(l) = r.get("link") { l.clone() } else { r.clone() };
            let n = link.get("favour_count").and_then(|v| v.as_i64()).unwrap_or_else(|| link.get("favorite_num").and_then(|v| v.as_i64()).unwrap_or(0));
            let topics = v_arr(link.get("topics").unwrap_or(&Value::Null));
            let t0 = topics.first().cloned().unwrap_or(json!({}));
            return json!({
                "count": n,
                "faved": if truthy(link.get("is_favour")) { 1 } else { 0 },
                "awarded": if link.get("is_award_link").and_then(|v| v.as_i64()).unwrap_or(0) == 1 { 1 } else { 0 },
                "article": if truthy(link.get("is_article")) { 1 } else { 0 },
                "created": link.get("create_at").and_then(|v| v.as_i64()).unwrap_or(0),
                "modified": link.get("modify_at").and_then(|v| v.as_i64()).unwrap_or(0),
                "up": link.get("link_award_num").or_else(|| link.get("up")).and_then(|v| v.as_i64()).unwrap_or(0),
                "comment": link.get("comment_num").and_then(|v| v.as_i64()).unwrap_or(0),
                "avatar": v_str(link.get("user").unwrap_or(&Value::Null), "avatar"),
                "name": v_str(link.get("user").unwrap_or(&Value::Null), "username"),
                "desc": v_str(&link, "description"),
                "thumb": pick_thumb(&link),
                "topic": v_str(&t0, "name"),
                "topic_pic": pick2(&v_str(&t0, "pic_url"), &v_str(&t0, "pic")),
            });
        }
        "/api/unreadnum" => {
            let d = api(&c, "/bbs/app/user/msg_unread_num", &[], 15, "GET").await;
            return json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))});
        }
        "/api/favfolders" => {
            let d = api(&c, "/bbs/app/profile/fav/folders", &[], 60, "GET").await;
            return json!({"status": d.get("status"), "result": d.get("result").cloned().unwrap_or(json!({}))});
        }
        "/api/follow" => {
            let target = g(q, "userid", "");
            let me = st.heybox_id();
            if !st.logged_in() { return json!({"ok": false, "msg": "需要登录后才能关注"}); }
            if target.is_empty() || target == me { return json!({"ok": false, "msg": "不能关注自己"}); }
            let d = c.request("/bbs/app/profile/follow/user", &[("following_id".into(), target), ("follower_id".into(), me)], "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            return json!({"ok": v_str(&d, "status") == "ok", "status": d.get("status"), "msg": v_str(&d, "msg")});
        }
        "/api/unfollow" => {
            let target = g(q, "userid", "");
            if !st.logged_in() { return json!({"ok": false, "msg": "需要登录后才能取消关注"}); }
            if target.is_empty() { return json!({"ok": false, "msg": "缺少 userid"}); }
            let d = c.request("/bbs/app/profile/follow/user/cancel", &[("following_id".into(), target)], "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            return json!({"ok": v_str(&d, "status") == "ok", "status": d.get("status"), "msg": v_str(&d, "msg")});
        }
        "/api/favour" => {
            if !st.logged_in() { return json!({"ok": false, "msg": "需要登录"}); }
            let lid = g(q, "linkid", "");
            if lid.is_empty() { return json!({"ok": false, "msg": "缺少 link_id"}); }
            let d = c.request("/bbs/app/link/favour", &[
                ("favour_type".into(), g(q, "ftype", "1")),
                ("link_id".into(), lid),
                ("userid".into(), st.heybox_id()),
            ], "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            return json!({"ok": v_str(&d, "status") == "ok", "status": d.get("status"), "msg": v_str(&d, "msg")});
        }
        "/api/like" => {
            /* 列表卡片点赞：action=add/cancel → award_type 1/0（实测 1=赞、0=取消） */
            if !st.logged_in() { return json!({"ok": false, "msg": "需要登录"}); }
            let lid = g(q, "linkid", "");
            if lid.is_empty() { return json!({"ok": false, "msg": "缺少 link_id"}); }
            let atype = if g(q, "action", "add") == "cancel" { "0" } else { "1" };
            let d = c.request("/bbs/app/profile/award/link", &[
                ("link_id".into(), lid),
                ("award_type".into(), atype.to_string()),
            ], "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            return json!({"ok": v_str(&d, "status") == "ok", "status": d.get("status"), "msg": v_str(&d, "msg"), "result": d.get("result").cloned().unwrap_or(Value::Null)});
        }
        "/api/award" => {
            if !st.logged_in() { return json!({"ok": false, "msg": "需要登录"}); }
            let d = c.request("/bbs/app/profile/award/link", &[
                ("link_id".into(), g(q, "linkid", "")),
                ("award_type".into(), g(q, "atype", "1")),
            ], "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            return json!({"ok": v_str(&d, "status") == "ok", "status": d.get("status"), "msg": v_str(&d, "msg"), "result": d.get("result").cloned().unwrap_or(Value::Null)});
        }
        "/api/comment" => {
            if !st.logged_in() { return json!({"ok": false, "msg": "需要登录"}); }
            let lid = g(q, "linkid", "");
            let text = q.get("text").cloned().unwrap_or_default();
            let is_cy_q = g(q, "is_cy", "0");
            let imgs0 = g(q, "imgs", "");
            if lid.is_empty() || (text.trim().is_empty() && is_cy_q != "1" && imgs0.trim().is_empty()) { return json!({"ok": false, "msg": "缺少 link_id 或内容"}); }
            let mut body = vec![
                ("is_cy".into(), is_cy_q),
                ("link_id".into(), lid),
                ("reply_id".into(), g(q, "replyid", "-1")),
                ("root_id".into(), g(q, "rootid", "-1")),
                ("text".into(), text),
            ];
            if !g(q, "imgs", "").is_empty() { body.push(("imgs".into(), g(q, "imgs", ""))); }
            let d = c.request("/bbs/app/comment/create", &body, "POST").await;
            crate::client::cache_map().lock().unwrap().clear();
            return json!({"ok": v_str(&d, "status") == "ok", "status": d.get("status"), "msg": v_str(&d, "msg"), "result": d.get("result").cloned().unwrap_or(Value::Null)});
        }
        "/api/subscribed" => {
            let mut p = vec![("limit".into(), g(q, "limit", "20"))];
            if !g(q, "lastval", "").is_empty() { p.push(("lastval".into(), g(q, "lastval", ""))); }
            else { p.push(("offset".into(), g(q, "offset", "0"))); }
            let d = api(&c, "/bbs/app/profile/subscribed/events", &p, 30, "GET").await;
            let r = d.get("result").cloned().unwrap_or(json!({}));
            let mut ms = r.get("moments").cloned().unwrap_or(json!([]));
            if let Some(o) = ms.as_object() {
                ms = Value::Array(o.values().cloned().collect());
            }
            return json!({"status": d.get("status"), "links": slim_links(&ms), "lastval": r.get("lastval").cloned().unwrap_or(json!(""))});
        }
        "/api/gamerank" => return gamerank(&c, q).await,
        "/api/epicfree" => return epicfree().await,
        "/api/daily" => return daily(st, &c, q).await,
        _ => {
            if let Some(v) = crate::routes_extra::handle(st, route, q, body).await {
                return v;
            }
            return json!({"status": "failed", "msg": format!("该接口尚未迁移到 Rust 后端：{}", route), "result": {}});
        }
    }
}

pub(crate) fn extract_floors(r: &Value) -> Vec<Value> {
    // 与 Python c.extract_floors 的常见结构：result.comments[].comment 或 result.comment 是对象/数组
    let mut out = vec![];
    let comments = r.get("comments").cloned().unwrap_or(Value::Null);
    if let Some(groups) = comments.as_array() {
        for grp in groups {
            if let Some(arr) = grp.get("comment").and_then(|v| v.as_array()) {
                for it in arr { out.push(it.clone()); }
            } else if grp.is_object() {
                out.push(grp.clone());
            }
        }
    }
    out
}

pub(crate) async fn post_games(c: &crate::client::ApiClient, link: &Value) -> Vec<Value> {
    let mut aids: Vec<String> = vec![];
    for t in v_arr(link.get("topics").unwrap_or(&Value::Null)) {
        let aid = v_str(&t, "app_id");
        if let Ok(n) = aid.parse::<i64>() {
            if n > 0 && !aids.contains(&n.to_string()) { aids.push(n.to_string()); }
        }
    }
    if aids.is_empty() { return vec![]; }
    aids.truncate(3);
    let d = api(c, "/game/get_game_infos", &[("appids".into(), aids.join(","))], 600, "GET").await;
    v_arr(d.pointer("/result/base_infos").unwrap_or(&Value::Null))
}

async fn gamerank(c: &crate::client::ApiClient, q: &HashMap<String, String>) -> Value {
    let mut p: Vec<(String, String)> = vec![
        ("offset".into(), g(q, "offset", "0")),
        ("limit".into(), g(q, "limit", "30")),
    ];
    for (src, dst) in [
        ("sort", "sort_type"), ("platform", "filter_head"), ("tag", "filter_tag"),
        ("price", "filter_price"), ("price_range", "filter_price_range"), ("score", "filter_score"),
        ("release", "filter_release"), ("os", "filter_os"), ("deck", "filter_steam_deck"),
        ("dlc", "show_dlc"), ("disc", "filter_discount_range"),
    ] {
        let v = g(q, src, "");
        if !v.is_empty() { p.push((dst.into(), v)); }
    }
    let d = api(c, "/game/get_game_list_v3/", &p, 60, "GET").await;
    let r = d.get("result").cloned().unwrap_or(json!({}));
    let mut out: Vec<Value> = vec![];
    for x in v_arr(r.get("games").unwrap_or(&Value::Null)) {
        let mut pinfo = Value::Null;
        for pi in v_arr(x.get("platform_infos").unwrap_or(&Value::Null)) {
            let pr0 = pi.get("price").cloned().unwrap_or(json!({}));
            if !v_str(&pr0, "current").is_empty() { pinfo = pr0; break; }
        }
        let mut price_src = x.get("price").cloned().unwrap_or(json!({}));
        if price_src.as_object().map(|o| o.is_empty()).unwrap_or(true) { price_src = pinfo; }
        let peak = x.get("history_peak_max").cloned().unwrap_or(json!({}));
        let tags: Vec<String> = v_arr(x.get("special_tags_v2").unwrap_or(&Value::Null)).iter()
            .map(|t| v_str(t, "desc")).filter(|s| !s.is_empty()).collect();
        out.push(json!({
            "appid": pick2(&v_str(&x, "appid"), &v_str(&x, "steam_appid")),
            "steam_appid": v_str(&x, "steam_appid"),
            "name": v_str(&x, "name"),
            "icon": v_str(&x, "appicon"),
            "image": v_str(&x, "image"),
            "score": x.get("score").cloned().unwrap_or(json!("")),
            "follow": x.get("follow_num").cloned().unwrap_or(json!(0)),
            "online": x.get("online_player").cloned().unwrap_or(json!("")),
            "price": price_src.get("current").cloned().unwrap_or(json!("")),
            "initial": price_src.get("initial").cloned().unwrap_or(json!("")),
            "discount": price_src.get("discount").cloned().unwrap_or(json!(0)),
            "lowest_price": price_src.get("lowest_price").cloned().unwrap_or(json!("")),
            "is_lowest": price_src.get("is_lowest").cloned().unwrap_or(json!(0)),
            "deadline": price_src.get("deadline_date").cloned().unwrap_or(json!("")),
            "region": price_src.get("region_name").cloned().unwrap_or(json!("")),
            "release_date": pick2(&v_str(&x, "release_date"), &v_str(&x, "release_date_desc")),
            "release_ts": x.get("release_timestamp").cloned().unwrap_or(json!(0)),
            "is_release": x.get("is_release").and_then(|v| v.as_bool()).unwrap_or(false),
            "week_change": x.get("week_peak_change").cloned().unwrap_or(json!(0)),
            "peak_max": peak.get("PeakMax").cloned().unwrap_or(json!(0)),
            "peak_max_time": peak.get("PeakTime").cloned().unwrap_or(json!(0)),
            "has_achievement": x.get("has_achievement").map(|v| v.as_i64().map(|n| n != 0).unwrap_or_else(|| v.as_bool().unwrap_or(false))).unwrap_or(false),
            "followed": follows(&v_str(&x, "follow_state")),
            "tags": tags,
            "platforms": x.get("platforms").cloned().unwrap_or(json!([])),
            "heybox_price": x.get("heybox_price").cloned().unwrap_or(json!({})),
            "owned": v_str(&x, "is_owned") == "1",
            "is_free": x.get("is_free").and_then(|v| v.as_bool()).unwrap_or(false),
        }));
    }
    json!({
        "status": d.get("status"),
        "list": out,
        "sorts": r.get("sort_types").cloned().unwrap_or(json!([])),
        "platforms": r.pointer("/filter_head/filters").cloned().unwrap_or(json!([])),
        "filters": r.get("filters").cloned().unwrap_or(json!([])),
    })
}

async fn daily(st: &AppState, c: &crate::client::ApiClient, q: &HashMap<String, String>) -> Value {
    let force = g(q, "force", "") == "1";
    {
        let guard = st.daily.lock().unwrap();
        if let Some((t, d)) = guard.as_ref() {
            if t.elapsed().as_secs() < 600 && !force {
                let mut out = d.clone();
                out["cached"] = json!(true);
                return out;
            }
            if force && t.elapsed().as_secs() < 90 {
                let mut out = d.clone();
                out["cached"] = json!(true);
                out["msg"] = json!(format!("刷新太快，{} 秒后再试", 90 - t.elapsed().as_secs()));
                return out;
            }
        }
    }

    let now = now_secs();
    let mut seen: HashMap<String, Value> = HashMap::new();
    for (group, words) in [("game", DAILY_KW_GAME), ("life", DAILY_KW_LIFE)] {
        for kw in words {
            let d = api(c, "/bbs/app/api/general/search/v1", &[
                ("q".into(), kw.to_string()),
                ("search_type".into(), "link".into()),
                ("offset".into(), "0".into()),
                ("limit".into(), "12".into()),
                ("is_pull_down".into(), "0".into()),
                ("dw".into(), "600".into()),
                ("sort_filter".into(), "create_date".into()),
                ("time_range".into(), "1d".into()),
            ], 600, "GET").await;
            if v_str(&d, "status") == "show_captcha" { break; }
            for it in v_arr(d.pointer("/result/items").unwrap_or(&Value::Null)) {
                if v_str(&it, "type") != "link" { continue; }
                let l = it.get("info").cloned().unwrap_or(json!({}));
                let lid = v_str(&l, "linkid");
                if lid.is_empty() { continue; }
                let ts = l.get("create_at").and_then(|v| v.as_i64()).unwrap_or(0);
                if ts == 0 || now - ts > 86400 { continue; }
                if let Some(e) = seen.get_mut(&lid) {
                    if let Some(kwv) = e.get_mut("kw") { if let Some(a) = kwv.as_array_mut() { a.push(json!(kw)); } }
                    continue;
                }
                let title = strip_html(&v_str(&l, "title"));
                if title.chars().count() < 6 { continue; }
                seen.insert(lid.clone(), json!({
                    "id": lid, "title": title.chars().take(70).collect::<String>(),
                    "desc": strip_html(&v_str(&l, "description")).chars().take(120).collect::<String>(),
                    "ts": ts, "h": ((now - ts) as f64 / 3600.0 * 10.0).round() / 10.0,
                    "like": l.get("link_award_num").and_then(|v| v.as_i64()).unwrap_or(0),
                    "cmt": l.get("comment_num").and_then(|v| v.as_i64()).unwrap_or(0),
                    "group": group, "kw": [kw],
                }));
            }
            tokio::time::sleep(Duration::from_millis(350)).await;
        }
    }

    let mut rows: Vec<Value> = seen.into_values().collect();
    rows.sort_by(|a, b| {
        let sa = score_row(a);
        let sb = score_row(b);
        sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal)
    });
    rows.truncate(12);

    let mut items: Vec<Value> = vec![];
    let mut titles: Vec<String> = vec![];
    for mut r in rows {
        let lid = v_str(&r, "id");
        let d = api(c, "/bbs/app/link/tree", &[("link_id".into(), lid.clone()), ("page".into(), "1".into()), ("limit".into(), "1".into())], 3600, "GET").await;
        let l = d.pointer("/result/link").cloned().unwrap_or(json!({}));
        let body = daily_text(l.get("text").unwrap_or(&Value::Null));
        if let Some(dts) = l.get("create_at").and_then(|v| v.as_i64()) {
            if dts > 0 {
                r["ts"] = json!(dts);
                r["h"] = json!(((now - dts) as f64 / 3600.0 * 10.0).round() / 10.0);
            }
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        let h = r.get("h").and_then(|v| v.as_f64()).unwrap_or(99.0);
        if h > 24.0 { continue; }
        let title = v_str(&r, "title");
        let text = format!("{} {}", title, body);
        let dead = ["已结束", "已领完", "领不到了", "活动结束", "已过期", "失效了", "已下架"];
        if dead.iter().any(|w| text.contains(w)) { continue; }
        let ask = ["求码", "求链接", "还有吗", "怎么领", "能不能领", "有人领到吗"];
        if ask.iter().any(|w| title.contains(w)) { continue; }
        let kind = daily_kind(&text);
        // 标题优先：若标题命中更具体类型，以标题为准
        let mut kind_final = "情报";
        for (name, words) in [
            ("兑换码", &["兑换码", "cdk", "激活码", "邀请码", "礼包码", "送码"][..]),
            ("限时开抢", &["开抢", "即将开始", "开售", "整点", "秒杀", "抢购", "蹲", "限时活动"][..]),
            ("积分兑换", &["积分", "兑换商店", "兑换角色", "兑换券"][..]),
            ("免费领取", &["免费领", "喜加一", "限时免费", "免费入库", "白嫖", "免费玩", "入库"][..]),
            ("好价史低", &["史低", "低至", "好价", "骨折", "1折", "2折", "3折", "特惠", "折扣"][..]),
            ("优惠券", &["优惠券", "领券", "满减", "返利", "补贴", "撸券"][..]),
            ("生活服务", &["话费", "医保", "公积金", "租房", "装修", "退税", "信用卡", "水电"][..]),
            ("行情信号", &["涨价", "降价", "缺货", "复产", "断货", "缺芯", "价格上调", "价格下调"][..]),
            ("生意经", &["副业", "货源", "开店", "电商", "供应链", "进货", "利润", "创业"][..]),
        ] {
            let lt = title.to_lowercase();
            if words.iter().any(|w| lt.contains(w)) { kind_final = name; break; }
        }
        let kind = if kind_final == "情报" { kind } else { kind_final };
        let sig: String = title.chars().filter(|ch| "[]【】《》!！?？,，.。 \t".find(*ch).is_none()).take(8).collect();
        if !sig.is_empty() && titles.contains(&sig) { continue; }
        titles.push(sig);

        // 链接与兑换码
        let urls: Vec<String> = {
            let mut v: Vec<String> = vec![];
            let re_url = regex_lite_urls(&body);
            for u in re_url {
                if !u.contains("max-c.com") && !u.contains("heybox") { v.push(u); }
            }
            v.truncate(2);
            v
        };
        let codes: Vec<String> = regex_lite_codes(&body);
        let has_qr = body.contains("扫码") || body.contains("二维码");
        let steps = daily_steps(kind, &codes, has_qr, &urls);
        r["kind"] = json!(kind);
        r["body"] = json!(body.chars().take(220).collect::<String>());
        r["links"] = json!(urls);
        r["codes"] = json!(codes);
        r["steps"] = json!(steps);
        r["risk"] = json!(if ["免费领取", "兑换码", "积分兑换"].contains(&kind) { "低" } else { "中" });
        r["top"] = json!(score_row(&r));
        items.push(r);
    }

    items.sort_by(|a, b| {
        let sa = a.get("top").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let sb = b.get("top").and_then(|v| v.as_f64()).unwrap_or(0.0);
        sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut used: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut take = |pred: &dyn Fn(&Value) -> bool, limit: usize| -> Vec<Value> {
        let mut out = vec![];
        for it in items.iter() {
            let id = v_str(it, "id");
            if used.contains(&id) { continue; }
            if pred(it) {
                used.insert(id);
                out.push(it.clone());
                if out.len() >= limit { break; }
            }
        }
        out
    };
    let mut sections: Vec<Value> = vec![];
    let mut add = |key: &str, name: &str, arr: Vec<Value>| { if !arr.is_empty() { sections.push(json!({"key": key, "name": name, "items": arr})); } };
    add("urgent", "今天要动手", take(&|x| {
        let k = v_str(x, "kind");
        (k == "限时开抢" || k == "免费领取" || k == "兑换码") && x.get("h").and_then(|v| v.as_f64()).unwrap_or(99.0) <= 24.0
    }, 4));
    add("codes", "兑换码", take(&|x| v_str(x, "kind") == "兑换码", 5));
    add("flash", "限时开抢", take(&|x| v_str(x, "kind") == "限时开抢", 5));
    add("free", "免费领取", take(&|x| v_str(x, "kind") == "免费领取", 5));
    add("deal", "折扣好价", take(&|x| { let k = v_str(x, "kind"); k == "好价史低" || k == "优惠券" }, 5));
    add("market", "行情信号", take(&|x| v_str(x, "kind") == "行情信号", 5));
    add("life", "生活 · 商业", take(&|x| {
        v_str(x, "group") == "life" || ["生活服务", "生意经", "积分兑换"].contains(&v_str(x, "kind").as_str())
    }, 5));
    add("intel", "情报趋势", take(&|_| true, 6));

    let out = json!({"status": "ok", "generated_at": now, "total": items.len(), "sections": sections});
    *st.daily.lock().unwrap() = Some((Instant::now(), out.clone()));
    out
}

fn score_row(x: &Value) -> f64 {
    let like = x.get("like").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let cmt = x.get("cmt").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let h = x.get("h").and_then(|v| v.as_f64()).unwrap_or(99.0);
    let kw = x.get("kw").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0) as f64;
    let a = ((like + cmt * 2.0) / 70.0).min(8.0);
    let b = (8.0 - h / 3.0).max(0.0);
    a + b + kw * 1.5
}

fn regex_lite_urls(text: &str) -> Vec<String> {
    let mut out = vec![];
    for tok in text.split_whitespace() {
        if let Some(i) = tok.find("http://").or_else(|| tok.find("https://")) {
            let u: String = tok[i..].chars().take_while(|ch| !"\"'<>".contains(*ch)).collect();
            if !u.is_empty() { out.push(u); }
        }
    }
    out
}

fn regex_lite_codes(text: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for tok in text.split(|ch: char| !ch.is_ascii_alphanumeric()) {
        if (10..=18).contains(&tok.len()) {
            let d = tok.chars().filter(|c| c.is_ascii_digit()).count();
            let a = tok.chars().filter(|c| c.is_ascii_alphabetic()).count();
            if d >= 3 && a >= 3 && out.len() < 2 { out.push(tok.to_string()); }
        }
    }
    // 邀请码/兑换码 后跟 6-16 位数字字母
    let markers = ["邀请码", "兑换码", "礼包码", "激活码", "口令"];
    for m in markers {
        if let Some(pos) = text.find(m) {
            let rest: String = text[pos + m.len()..].chars().take(24).collect();
            let code: String = rest.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
            if (6..=16).contains(&code.len()) && !out.contains(&code) { out.push(code); }
        }
    }
    out.truncate(2);
    out
}


/* ── Epic 喜加一：当前限免 + 即将开始（表单只留卡片字段） ───────── */
async fn epicfree() -> Value {
    let url = "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN";
    let body = match reqwest::get(url).await {
        Ok(r) => r.text().await.unwrap_or_default(),
        Err(_) => String::new(),
    };
    let d: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    let els = d
        .pointer("/data/Catalog/searchStore/elements")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let mut cur: Vec<Value> = Vec::new();
    let mut up: Vec<Value> = Vec::new();
    for e in &els {
        let promo = e.get("promotions");
        let mut cur_o: Option<Value> = None;
        let mut up_o: Option<Value> = None;
        for (kind, slot) in [("promotionalOffers", &mut cur_o), ("upcomingPromotionalOffers", &mut up_o)] {
            if let Some(arr) = promo.and_then(|p| p.get(kind)).and_then(|v| v.as_array()) {
                for grp in arr {
                    if let Some(o) = grp
                        .get("promotionalOffers")
                        .and_then(|v| v.as_array())
                        .and_then(|a| a.first())
                    {
                        *slot = Some(o.clone());
                        break;
                    }
                }
            }
        }
        let o = match cur_o.clone().or_else(|| up_o.clone()) {
            Some(v) => v,
            None => continue,
        };
        let imgs = e.get("keyImages").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        let mut wide = String::new();
        let mut tall = String::new();
        for k in &imgs {
            let t = k.get("type").and_then(|v| v.as_str()).unwrap_or("");
            let u = k.get("url").and_then(|v| v.as_str()).unwrap_or("");
            if wide.is_empty() && (t == "OfferImageWide" || t == "DieselStoreFrontWide") { wide = u.to_string(); }
            if tall.is_empty() && (t == "OfferImageTall" || t == "DieselStoreFrontTall") { tall = u.to_string(); }
        }
        let slug = match e.get("productSlug") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Array(a)) => a.first().and_then(|x| x.as_str()).unwrap_or("").to_string(),
            _ => e.get("urlSlug").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        };
        let page = if slug.is_empty() || slug.to_lowercase().contains("mysterygame") {
            "https://store.epicgames.com/zh-CN/free-games".to_string()
        } else {
            format!("https://store.epicgames.com/zh-CN/p/{}", slug)
        };
        let it = json!({
            "title": e.get("title").and_then(|v| v.as_str()).unwrap_or(""),
            "image": if wide.is_empty() { tall.clone() } else { wide.clone() },
            "tall": tall,
            "desc": e.get("description").and_then(|v| v.as_str()).unwrap_or(""),
            "url": page,
            "slug": slug,
            "start": o.get("startDate").and_then(|v| v.as_str()).unwrap_or(""),
            "end": o.get("endDate").and_then(|v| v.as_str()).unwrap_or(""),
        });
        if cur_o.is_some() {
            cur.push(it);
        } else if up_o.is_some() {
            up.push(it);
        }
    }
    json!({"current": cur, "upcoming": up})
}
