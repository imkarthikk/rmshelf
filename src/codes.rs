//! One-time pairing codes: 8 lowercase letters, 5 min TTL, one active code per user.
use crate::db::Db;
use crate::util::now;
use rand::Rng;
use rusqlite::{params, OptionalExtension, Result};

const TTL: i64 = 300;

fn generate() -> String {
    let mut r = rand::rngs::OsRng;
    (0..8).map(|_| r.gen_range(b'a'..=b'z') as char).collect()
}

pub fn new_code(db: &Db, uid: &str) -> Result<String> {
    let t = now().as_secs() as i64;
    let c = db.c();
    c.execute(
        "DELETE FROM codes WHERE user_id = ?1 OR expires < ?2",
        params![uid, t],
    )?;
    loop {
        let code = generate();
        if c.execute(
            "INSERT OR IGNORE INTO codes(code, user_id, expires) VALUES (?1, ?2, ?3)",
            params![code, uid, t + TTL],
        )? == 1
        {
            return Ok(code);
        }
    }
}

/// Single use: the code is deleted on lookup. `None` = unknown or expired.
pub fn consume(db: &Db, code: &str) -> Result<Option<String>> {
    db.c()
        .query_row(
            "DELETE FROM codes WHERE code = ?1 AND expires >= ?2 RETURNING user_id",
            params![code, now().as_secs() as i64],
            |r| r.get(0),
        )
        .optional()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_rules() {
        let db = Db::open(":memory:");
        let a = new_code(&db, "u").unwrap();
        assert!(
            a.len() == 8 && a.bytes().all(|b| b.is_ascii_lowercase()),
            "{a}"
        );
        let b = new_code(&db, "u").unwrap();
        assert_eq!(
            consume(&db, &a).unwrap(),
            None,
            "a new code deletes the old one"
        );
        assert_eq!(consume(&db, &b).unwrap(), Some("u".into()));
        assert_eq!(consume(&db, &b).unwrap(), None, "single use");
        let c = new_code(&db, "u").unwrap();
        db.c()
            .execute("UPDATE codes SET expires = expires - 301", [])
            .unwrap();
        assert_eq!(consume(&db, &c).unwrap(), None, "expires after 5 min");
        let ttl: i64 = {
            new_code(&db, "v").unwrap();
            db.c()
                .query_row("SELECT expires FROM codes WHERE user_id='v'", [], |r| {
                    r.get(0)
                })
                .unwrap()
        };
        assert_eq!(ttl - now().as_secs() as i64, TTL);
    }
}
