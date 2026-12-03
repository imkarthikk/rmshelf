use std::path::PathBuf;

pub struct Config {
    pub port: u16,
    pub datadir: PathBuf,
    pub secret: Vec<u8>,
    /// Public base URL, no trailing slash.
    pub storage_url: String,
    /// Host part of `storage_url` (Go `url.Host`).
    pub host: String,
}

fn var(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

impl Config {
    pub fn from_env() -> Config {
        let port = var("PORT").and_then(|p| p.parse().ok()).unwrap_or(3100);
        let datadir = PathBuf::from(var("DATADIR").unwrap_or_else(|| "data".into()));
        std::fs::create_dir_all(&datadir).expect("cannot create DATADIR");
        let secret = match var("JWT_SECRET_KEY") {
            Some(s) => s.into_bytes(),
            None => {
                // Must stay stable across restarts or every tablet pairing dies, so persist it.
                let p = datadir.join(".jwt_secret");
                if let Ok(s) = std::fs::read_to_string(&p) {
                    s.trim().as_bytes().to_vec()
                } else {
                    let s = hex::encode(rand::random::<[u8; 32]>());
                    std::fs::write(&p, &s).expect("cannot write .jwt_secret");
                    tracing::warn!("JWT_SECRET_KEY not set: generated {}", p.display());
                    s.into_bytes()
                }
            }
        };
        let storage_url = var("STORAGE_URL")
            .unwrap_or_else(|| "https://local.appspot.com".into())
            .trim_end_matches('/')
            .to_string();
        let host = storage_url
            .split("://")
            .last()
            .unwrap_or("")
            .split('/')
            .next()
            .unwrap_or("")
            .to_string();
        Config {
            port,
            datadir,
            secret,
            storage_url,
            host,
        }
    }
}
