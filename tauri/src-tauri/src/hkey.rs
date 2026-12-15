//! 小黑盒 hkey 签名（Rust 移植，与 Python 版逐字节对齐）

const CHARSET: &[u8] = b"AB45STUVWZEFGJ6CH01D237IXYPQRKLMN89"; // 34 位

fn vm(e: u8) -> u8 {
    if e & 128 != 0 { (e << 1) ^ 27 } else { e << 1 }
}
fn qm(e: u8) -> u8 { vm(e) ^ e }
fn dollar_m(e: u8) -> u8 { qm(vm(e)) }
fn ym(e: u8) -> u8 { dollar_m(qm(vm(e))) }
fn gm(e: u8) -> u8 { ym(e) ^ dollar_m(e) ^ qm(e) }

fn km_full(arr: [u8; 4]) -> [u8; 4] {
    let e = arr;
    [
        gm(e[0]) ^ ym(e[1]) ^ dollar_m(e[2]) ^ qm(e[3]),
        qm(e[0]) ^ gm(e[1]) ^ ym(e[2]) ^ dollar_m(e[3]),
        dollar_m(e[0]) ^ qm(e[1]) ^ gm(e[2]) ^ ym(e[3]),
        ym(e[0]) ^ dollar_m(e[1]) ^ qm(e[2]) ^ gm(e[3]),
    ]
}

/// 按 charCode % len 映射；n 为截取字符集长度
fn av(s: &str, n: usize) -> String {
    let cs = &CHARSET[..n];
    let m = cs.len() as u8;
    s.bytes().map(|b| cs[(b % m) as usize] as char).collect()
}

fn sv(s: &str) -> String {
    let m = CHARSET.len() as u8;
    s.bytes().map(|b| CHARSET[(b % m) as usize] as char).collect()
}

pub fn normalize_path(path: &str) -> String {
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    format!("/{}/", parts.join("/"))
}

pub fn get_hkey(url_path: &str, timestamp: i64, nonce: &str) -> String {
    let path = normalize_path(url_path);
    let c1 = av(&timestamp.to_string(), CHARSET.len() - 2);
    let c2 = sv(&path);
    let c3 = sv(nonce);

    let comps = [&c1, &c2, &c3];
    let max_len = comps.iter().map(|c| c.len()).max().unwrap_or(0);
    let mut inter: String = String::new();
    'outer: for k in 0..max_len {
        for c in comps.iter() {
            if k < c.len() {
                inter.push(c.as_bytes()[k] as char);
                if inter.len() >= 20 { break 'outer; }
            }
        }
    }
    let md5_hex = format!("{:x}", md5::compute(inter.as_bytes()));

    let prefix = av(&md5_hex[..5], CHARSET.len() - 4);

    let last6 = &md5_hex[md5_hex.len() - 6..];
    let b = last6.as_bytes();
    let km = km_full([b[0], b[1], b[2], b[3]]);
    // 与 Python 一致：只变换前 4 个字节，第 5、6 个字节原样参与求和
    let sum: u32 = km.iter().map(|&x| x as u32).sum::<u32>() + b[4] as u32 + b[5] as u32;
    let checksum = format!("{:02}", sum % 100);
    format!("{}{}", prefix, checksum)
}

pub fn gen_nonce() -> String {
    use rand::Rng;
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let r: f64 = rand::thread_rng().gen();
    let raw = format!("{}{}", ms, r);
    format!("{:X}", md5::compute(raw.as_bytes()))
}


pub fn debug_parts(path: &str, ts: i64, nonce: &str) -> String {
    let path = normalize_path(path);
    let c1 = av(&ts.to_string(), CHARSET.len() - 2);
    let c2 = sv(&path);
    let c3 = sv(nonce);
    let comps = [&c1, &c2, &c3];
    let max_len = comps.iter().map(|c| c.len()).max().unwrap_or(0);
    let mut inter = String::new();
    'outer: for k in 0..max_len {
        for c in comps.iter() {
            if k < c.len() {
                inter.push(c.as_bytes()[k] as char);
                if inter.len() >= 20 { break 'outer; }
            }
        }
    }
    let md5_hex = format!("{:x}", md5::compute(inter.as_bytes()));
    let prefix = av(&md5_hex[..5], CHARSET.len() - 4);
    let last6 = &md5_hex[md5_hex.len() - 6..];
    let b = last6.as_bytes();
    let km = km_full([b[0], b[1], b[2], b[3]]);
    let sum: u32 = km.iter().map(|&x| x as u32).sum::<u32>() + b[4] as u32 + b[5] as u32;
    format!("c1={}\nc2={}\nc3={}\ninter={}\nmd5={}\nprefix={}\nkm={:?} sum={}", c1, c2, c3, inter, md5_hex, prefix, km, sum % 100)
}
