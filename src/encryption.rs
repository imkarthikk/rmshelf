//! EXPERIMENTAL scaffold: blob encryption at rest with XChaCha20-Poly1305.
//! Not wired into blob reads/writes yet; a later step wraps the BlobBackend with it.
//! `BLOB_ENCRYPTION=none|xchacha20` (default none). Key: DATADIR/.blob_key (32 random bytes, hex, mode 0600).
//! Format: 24-byte random nonce || ciphertext+tag.
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use std::path::Path;

pub type Key = [u8; 32];

/// The key when `BLOB_ENCRYPTION=xchacha20`, created on first use. `None` = encryption off.
pub fn key_from_env(datadir: &Path) -> std::io::Result<Option<Key>> {
    match std::env::var("BLOB_ENCRYPTION")
        .unwrap_or_default()
        .as_str()
    {
        "" | "none" => Ok(None),
        "xchacha20" => load_or_create(&datadir.join(".blob_key")).map(Some),
        v => Err(std::io::Error::other(format!(
            "BLOB_ENCRYPTION={v}: use none or xchacha20"
        ))),
    }
}

fn load_or_create(p: &Path) -> std::io::Result<Key> {
    if let Ok(s) = std::fs::read_to_string(p) {
        let b = hex::decode(s.trim()).map_err(std::io::Error::other)?;
        return b
            .try_into()
            .map_err(|_| std::io::Error::other(".blob_key must be 32 bytes of hex"));
    }
    let k: Key = rand::random();
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    std::io::Write::write_all(&mut o.open(p)?, hex::encode(k).as_bytes())?;
    Ok(k)
}

pub fn encrypt(key: &Key, plain: &[u8]) -> Vec<u8> {
    let nonce: [u8; 24] = rand::random();
    let mut out = nonce.to_vec();
    out.extend(
        XChaCha20Poly1305::new(key.into())
            .encrypt(XNonce::from_slice(&nonce), plain)
            .expect("encrypt"),
    );
    out
}

/// `None` when the data is short, tampered or made with another key.
pub fn decrypt(key: &Key, data: &[u8]) -> Option<Vec<u8>> {
    if data.len() < 24 {
        return None;
    }
    let (n, ct) = data.split_at(24);
    XChaCha20Poly1305::new(key.into())
        .decrypt(XNonce::from_slice(n), ct)
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_tamper() {
        let k: Key = rand::random();
        let c = encrypt(&k, b"hello blob");
        assert_eq!(decrypt(&k, &c).unwrap(), b"hello blob");
        assert_ne!(encrypt(&k, b"hello blob"), c, "fresh nonce each time");
        let mut bad = c.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert!(decrypt(&k, &bad).is_none(), "tag check");
        assert!(decrypt(&rand::random(), &c).is_none(), "wrong key");
        assert!(decrypt(&k, &c[..10]).is_none(), "short");
    }

    #[test]
    fn key_file_is_stable_and_private() {
        let d = std::env::temp_dir().join(format!("rmshelf-key-{}", rand::random::<u64>()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join(".blob_key");
        let k = load_or_create(&p).unwrap();
        assert_eq!(load_or_create(&p).unwrap(), k);
        #[cfg(unix)]
        assert_eq!(
            std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&p).unwrap().permissions())
                & 0o777,
            0o600
        );
        std::fs::remove_dir_all(&d).unwrap();
    }
}
