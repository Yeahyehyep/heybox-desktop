//! 配置：读取 exe 同目录的 config.json；cookie 用 Windows DPAPI 加密保存

use base64::Engine;
use serde_json::{json, Value};
use std::path::PathBuf;

#[cfg(windows)]
mod dpapi {
    use std::ffi::c_void;

    #[repr(C)]
    struct DataBlob {
        cb: u32,
        pb: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            p_in: *const DataBlob,
            desc: *const u16,
            entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt: *const c_void,
            flags: u32,
            p_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            p_in: *const DataBlob,
            desc: *mut *mut u16,
            entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt: *const c_void,
            flags: u32,
            p_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(h: *mut c_void) -> *mut c_void;
    }

    pub fn protect(data: &[u8]) -> Option<Vec<u8>> {
        unsafe {
            let mut input = DataBlob { cb: data.len() as u32, pb: data.as_ptr() as *mut u8 };
            let mut out = DataBlob { cb: 0, pb: std::ptr::null_mut() };
            let ok = CryptProtectData(&mut input, std::ptr::null(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null(), 0x1, &mut out);
            if ok == 0 { return None; }
            let v = std::slice::from_raw_parts(out.pb, out.cb as usize).to_vec();
            LocalFree(out.pb as *mut c_void);
            Some(v)
        }
    }

    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
        unsafe {
            let mut input = DataBlob { cb: data.len() as u32, pb: data.as_ptr() as *mut u8 };
            let mut out = DataBlob { cb: 0, pb: std::ptr::null_mut() };
            let ok = CryptUnprotectData(&mut input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null(), 0x1, &mut out);
            if ok == 0 { return None; }
            let v = std::slice::from_raw_parts(out.pb, out.cb as usize).to_vec();
            LocalFree(out.pb as *mut c_void);
            Some(v)
        }
    }
}

pub fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn config_path() -> PathBuf {
    if let Ok(p) = std::env::var("XHH_CONFIG") {
        return PathBuf::from(p);
    }
    exe_dir().join("config.json")
}

#[derive(Clone)]
pub struct Config {
    pub cookie: String,
    pub heybox_id: String,
    pub pc_cookie: String,
    pub app_cookie: String,
    pub raw: Value,
}

pub fn load_config() -> Config {
    let p = config_path();
    let mut raw: Value = json!({});
    if let Ok(txt) = std::fs::read_to_string(&p) {
        if let Ok(v) = serde_json::from_str::<Value>(&txt) {
            raw = v;
        }
    }
    let mut cookie = raw.get("cookie").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut pc_cookie = raw.get("pc_cookie").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut app_cookie = raw.get("app_cookie").and_then(|v| v.as_str()).unwrap_or("").to_string();

    let migrated = raw.get("secrets_dpapi").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
    if migrated {
        if let Some(b64) = raw.get("secrets_dpapi").and_then(|v| v.as_str()) {
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                if let Some(plain) = dpapi::unprotect(&bytes) {
                    if let Ok(v) = serde_json::from_slice::<Value>(&plain) {
                        cookie = v.get("cookie").and_then(|x| x.as_str()).unwrap_or("").to_string();
                        pc_cookie = v.get("pc_cookie").and_then(|x| x.as_str()).unwrap_or("").to_string();
                        app_cookie = v.get("app_cookie").and_then(|x| x.as_str()).unwrap_or("").to_string();
                    }
                }
            }
        }
    } else if !cookie.is_empty() || !pc_cookie.is_empty() || !app_cookie.is_empty() {
        // 只在默认配置路径上做迁移，避免改动到显式指定的旧文件
        if std::env::var("XHH_CONFIG").is_err() {
            let _ = save_secret_block(&p, &cookie, &pc_cookie, &app_cookie, raw.get("heybox_id").and_then(|v| v.as_str()).unwrap_or(""));
            if let Ok(txt) = std::fs::read_to_string(&p) {
                if let Ok(v) = serde_json::from_str::<Value>(&txt) { raw = v; }
            }
        }
    }

    Config {
        cookie,
        heybox_id: raw.get("heybox_id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        pc_cookie,
        app_cookie,
        raw,
    }
}

fn save_secret_block(path: &PathBuf, cookie: &str, pc_cookie: &str, app_cookie: &str, heybox_id: &str) -> bool {
    let plain = serde_json::to_vec(&json!({
        "cookie": cookie, "pc_cookie": pc_cookie, "app_cookie": app_cookie,
        "heybox_id": heybox_id
    })).unwrap_or_default();
    // heybox_id 也需要在明文侧（账号身份），一起写
    let mut raw: Value = std::fs::read_to_string(path).ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .unwrap_or_else(|| json!({}));
    let wrote = if let Some(enc) = dpapi::protect(&plain) {
        if let Some(obj) = raw.as_object_mut() {
            obj.insert("secrets_dpapi".into(), Value::String(base64::engine::general_purpose::STANDARD.encode(enc)));
            obj.insert("cookie".into(), Value::String(String::new()));
            obj.insert("pc_cookie".into(), Value::String(String::new()));
            obj.insert("app_cookie".into(), Value::String(String::new()));
            obj.insert("heybox_id".into(), Value::String(heybox_id.to_string()));
        }
        true
    } else {
        false
    };
    if wrote {
        if let Ok(txt) = serde_json::to_string_pretty(&raw) {
            let _ = std::fs::write(path, txt);
        }
    }
    wrote
}

/// 登录成功 / 退出登录后落盘
pub fn persist(cookie: &str, pc_cookie: &str, app_cookie: &str, heybox_id: &str) -> bool {
    save_secret_block(&config_path(), cookie, pc_cookie, app_cookie, heybox_id)
}
