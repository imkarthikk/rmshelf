//! "<Book> — Highlights": one deterministic PDF of an EPUB's highlights (web reader and tablet),
//! laid out for the reMarkable's portrait page with the PDF built-in fonts.
use crate::auth::WebUser;
use crate::db::Db;
use crate::notebook::{pdf_str, winansi, write};
use crate::util::*;
use crate::{blobs, sync, St};
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

/// One passage. `page` is the tablet page for tablet highlights, `None` for web ones.
pub struct Item {
    pub text: String,
    pub color: String,
    pub note: String,
    pub page: Option<usize>,
}

// 1404 x 1872 px at 226 dpi, in points: one PDF point is one point on the glass.
const W: f32 = 447.0;
const H: f32 = 596.0;
const BAR: f32 = 42.0; // colour mark centre; the header starts at its left edge
const LEFT: f32 = 40.0;
const TEXT: f32 = 56.0; // quotes and notes
const RIGHT: f32 = W - 44.0;
const TOP: f32 = 60.0;
const BOTTOM: f32 = H - 58.0;

/// Font, size, grey level, letter spacing.
type Style = (F, f32, f32, f32);

#[derive(Clone, Copy)]
enum F {
    Roman,
    Italic,
    Bold,
    Sans,
}

/// AFM advance widths (1/1000 em) of ASCII 32..=126: Times-Roman, Times-Italic, Times-Bold, Helvetica.
#[rustfmt::skip]
const WIDTHS: [[u16; 95]; 4] = [
    [250,333,408,500,500,833,778,180,333,333,500,564,250,333,250,278,500,500,500,500,500,500,500,500,500,500,278,278,564,564,564,444,921,722,667,667,722,611,556,722,722,333,389,722,611,889,722,722,556,722,667,556,611,722,722,944,722,722,611,333,278,333,469,500,333,444,500,444,500,444,333,500,500,278,278,500,278,778,500,500,500,500,333,389,278,500,500,722,500,500,444,480,200,480,541],
    [250,333,420,500,500,833,778,214,333,333,500,675,250,333,250,278,500,500,500,500,500,500,500,500,500,500,333,333,675,675,675,500,920,611,611,667,722,611,611,722,722,333,444,667,556,833,667,722,611,722,611,500,556,722,611,833,611,556,556,389,278,389,422,500,333,500,500,444,500,444,278,500,500,278,278,444,278,722,500,500,500,500,389,389,278,500,444,667,444,444,389,400,275,400,541],
    [250,333,555,500,500,1000,833,278,333,333,500,570,250,333,250,278,500,500,500,500,500,500,500,500,500,500,333,333,570,570,570,500,930,722,667,722,722,667,611,778,778,389,500,778,667,944,722,778,611,778,722,556,667,722,722,1000,722,722,667,333,278,333,581,500,333,500,556,444,556,444,333,500,556,278,333,556,278,833,556,500,556,556,444,389,333,556,500,722,500,500,444,394,220,394,520],
    [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
];

/// Width in points. Outside ASCII: exact for quotes and dashes, a generous guess for the rest.
fn width(f: F, size: f32, s: &str) -> f32 {
    let w: u32 = s
        .chars()
        .map(|c| match winansi(c) {
            Some(b @ 32..=126) => u32::from(WIDTHS[f as usize][usize::from(b - 32)]),
            Some(0x91 | 0x92) => 333,
            Some(0x93 | 0x94 | 0xe0..) => 556,
            Some(0x85 | 0x97 | 0x89) => 1000,
            _ => 722,
        })
        .sum();
    w as f32 * size / 1000.0
}

/// One line of text, whitespace collapsed, every glyph the built-in fonts lack shown as '?' (counted).
fn clean(s: &str, bad: &mut usize) -> String {
    let mut o = String::new();
    for c in s.split_whitespace().collect::<Vec<_>>().join(" ").chars() {
        match c {
            '\u{ad}' | '\u{200b}'..='\u{200d}' | '\u{2060}' | '\u{feff}' => {} // invisible
            '\u{fb00}' => o += "ff",
            '\u{fb01}' => o += "fi",
            '\u{fb02}' => o += "fl",
            '\u{fb03}' => o += "ffi",
            '\u{fb04}' => o += "ffl",
            '\u{2010}'..='\u{2012}' | '\u{2212}' => o.push('-'),
            '\u{2032}' => o.push('\''),
            '\u{2033}' => o.push('"'),
            c if winansi(c).is_some() => o.push(c),
            _ => {
                *bad += 1;
                o.push('?');
            }
        }
    }
    o
}

/// Greedy word wrap by real glyph widths; a word wider than the line is split.
fn wrap(f: F, size: f32, s: &str, max: f32) -> Vec<String> {
    let mut out = vec![];
    let mut l = String::new();
    for word in s.split(' ') {
        let cand = if l.is_empty() {
            word.to_string()
        } else {
            format!("{l} {word}")
        };
        if width(f, size, &cand) <= max {
            l = cand;
            continue;
        }
        if !l.is_empty() {
            out.push(std::mem::take(&mut l));
        }
        for c in word.chars() {
            if !l.is_empty() && width(f, size, &format!("{l}{c}")) > max {
                out.push(std::mem::take(&mut l));
            }
            l.push(c);
        }
    }
    if !l.is_empty() || out.is_empty() {
        out.push(l);
    }
    out
}

/// Shortened with an ellipsis to fit `max`.
fn fit(f: F, size: f32, s: &str, max: f32) -> String {
    if width(f, size, s) <= max {
        return s.into();
    }
    let mut t: String = s.into();
    while !t.is_empty() && width(f, size, &format!("{t}\u{2026}")) > max {
        t.pop();
    }
    format!("{}\u{2026}", t.trim_end())
}

/// Highlight colours as e-ink can tell them apart: each has its own pattern, not just its hue
/// (a reMarkable 2 shows them all as grey). Paper Pro still gets the colour.
const COLORS: [(&str, &str); 4] = [
    ("yellow", "Yellow"),
    ("green", "Green"),
    ("blue", "Blue"),
    ("pink", "Pink"),
];

/// A vertical colour mark at `x` from `y0` to `y1` (top-down).
fn mark(c: &mut String, color: &str, x: f32, y0: f32, y1: f32) {
    let (a, b) = (H - y0, H - y1);
    let line = |x: f32| format!("{x:.2} {a:.2} m {x:.2} {b:.2} l S ");
    *c += &match color {
        "pink" => format!(
            "q 0.80 0.16 0.47 RG 1.1 w {}{}Q\n",
            line(x - 1.4),
            line(x + 1.4)
        ),
        "green" => format!("q 0.13 0.55 0.25 RG 3 w [3.5 2.2] 0 d {}Q\n", line(x)),
        "blue" => format!("q 0.16 0.40 0.80 RG 2.8 w 1 J [0 4.6] 0 d {}Q\n", line(x)),
        _ => format!("q 0.85 0.64 0.0 RG 3 w {}Q\n", line(x)),
    };
}

struct Doc {
    title: String,
    pages: Vec<String>,
    c: String,
    y: f32, // top of the next line box, from the top of the page
}

impl Doc {
    fn text(&mut self, (f, size, grey, track): Style, x: f32, base: f32, s: &str) {
        self.c += &format!(
            "BT /F{} {size} Tf {grey} g {track} Tc {x:.2} {:.2} Td {} Tj ET\n",
            f as usize + 1,
            H - base,
            pdf_str(s)
        );
    }

    fn end_page(&mut self) {
        let n = (self.pages.len() + 1).to_string();
        let x = (W - width(F::Sans, 8.0, &n)) / 2.0;
        self.text((F::Sans, 8.0, 0.45, 0.0), x, H - 30.0, &n);
        self.pages.push(std::mem::take(&mut self.c));
    }

    /// Ends this page and starts the next with a running head.
    fn new_page(&mut self) {
        self.end_page();
        let t = fit(F::Sans, 7.5, &self.title, RIGHT - LEFT);
        self.text((F::Sans, 7.5, 0.5, 0.3), LEFT, 36.0, &t);
        self.y = TOP;
    }

    fn room(&self, h: f32) -> bool {
        self.y + h <= BOTTOM
    }

    /// One line in a box of height `lead`, on a new page if this one is full. Returns its baseline.
    fn line(&mut self, st: Style, lead: f32, x: f32, s: &str) -> f32 {
        let size = st.1;
        if !self.room(lead) {
            self.new_page();
        }
        let base = self.y + (lead + size) / 2.0 - size * 0.22;
        self.text(st, x, base, s);
        self.y += lead;
        base
    }
}

const Q: (f32, f32) = (12.0, 16.5); // quote size, leading
const N: (f32, f32) = (10.5, 14.5); // note

/// The PDF content streams, one per page, and how many glyphs were shown as '?'.
fn layout(title: &str, author: &str, items: &[Item]) -> (Vec<String>, usize) {
    let mut bad = 0;
    let title = clean(title, &mut bad);
    let author = clean(author, &mut bad);
    let mut d = Doc {
        title: title.clone(),
        pages: vec![],
        c: String::new(),
        y: TOP,
    };
    d.text((F::Sans, 7.5, 0.45, 1.6), LEFT, 66.0, "HIGHLIGHTS");
    let mut base = 66.0 + 4.0;
    for l in wrap(F::Bold, 22.0, &title, RIGHT - LEFT) {
        base += 26.0;
        d.text((F::Bold, 22.0, 0.0, 0.0), LEFT, base, &l);
    }
    if !author.is_empty() {
        base += 20.0;
        let a = fit(F::Italic, 12.5, &author, RIGHT - LEFT);
        d.text((F::Italic, 12.5, 0.3, 0.0), LEFT, base, &a);
    }
    base += 15.0;
    d.c += &format!(
        "q 0.6 G 0.5 w {LEFT} {y:.2} m {RIGHT} {y:.2} l S Q\n",
        y = H - base
    );
    base += 16.0;
    let notes = items.iter().filter(|i| !i.note.trim().is_empty()).count();
    let plural = |n: usize, w: &str| format!("{n} {w}{}", if n == 1 { "" } else { "s" });
    let mut summary = plural(items.len(), "highlight");
    if notes > 0 {
        summary += &format!(" \u{b7} {}", plural(notes, "note"));
    }
    d.text((F::Sans, 8.0, 0.4, 0.0), LEFT, base, &summary);
    // a legend when the colours mean something to tell apart
    let used: Vec<_> = COLORS
        .iter()
        .filter(|(c, _)| items.iter().any(|i| i.color == *c))
        .collect();
    if used.len() > 1 {
        let mut x = RIGHT;
        for (c, name) in used.iter().rev() {
            x -= width(F::Sans, 8.0, name);
            d.text((F::Sans, 8.0, 0.4, 0.0), x, base, name);
            x -= 8.0;
            mark(&mut d.c, c, x, base - 7.5, base + 1.0);
            x -= 12.0;
        }
    }
    d.y = base + 30.0;

    let both = items.iter().any(|i| i.page.is_none()) && items.iter().any(|i| i.page.is_some());
    let (mut section, mut last_page) = (None, None);
    for it in items {
        let quote = wrap(F::Roman, Q.0, &clean(&it.text, &mut bad), RIGHT - TEXT);
        let note = clean(&it.note, &mut bad);
        let note = if note.is_empty() {
            vec![]
        } else {
            wrap(F::Italic, N.0, &note, RIGHT - TEXT)
        };
        let head = if both && section != Some(it.page.is_some()) {
            section = Some(it.page.is_some());
            Some(if it.page.is_some() {
                "FROM YOUR TABLET"
            } else {
                "FROM THE WEB READER"
            })
        } else {
            None
        };
        // keep a heading and a label with the start of their passage
        // a tablet page is named once, above its first passage
        let label = it
            .page
            .filter(|p| last_page != Some(*p))
            .map(|p| format!("PAGE {p}"));
        last_page = it.page;
        let lead_in = head.map_or(0.0, |_| 26.0)
            + label.as_ref().map_or(0.0, |_| 13.0)
            + Q.1 * quote.len().min(3) as f32;
        if !d.room(lead_in) {
            d.new_page();
        }
        if let Some(h) = head {
            d.line((F::Sans, 7.5, 0.45, 1.6), 16.0, LEFT, h);
            d.y += 10.0;
        }
        if let Some(l) = &label {
            d.line((F::Sans, 7.0, 0.5, 1.0), 13.0, TEXT, l);
        }
        let mut top = d.y + (Q.1 - Q.0) / 2.0;
        let mut pages = d.pages.len();
        let mut last = 0.0;
        for l in &quote {
            let b = d.line((F::Roman, Q.0, 0.0, 0.0), Q.1, TEXT, l);
            if d.pages.len() != pages {
                // the passage ran onto a new page: close its mark on the old one
                let tail = d.pages.last_mut().expect("a page was just pushed");
                mark(tail, &it.color, BAR, top, last + 3.0);
                (top, pages) = (TOP + (Q.1 - Q.0) / 2.0, d.pages.len());
            }
            last = b;
        }
        mark(&mut d.c, &it.color, BAR, top, last + 3.0);
        if !note.is_empty() {
            d.y += 5.0;
            for l in &note {
                d.line((F::Italic, N.0, 0.28, 0.0), N.1, TEXT, l);
            }
        }
        d.y += 18.0;
    }
    d.end_page();
    (d.pages, bad)
}

/// The PDF, its page count, and how many glyphs it shows as '?'. Same input, same bytes.
pub fn pdf(title: &str, author: &str, items: &[Item]) -> (Vec<u8>, usize, usize) {
    let (pages, bad) = layout(title, author, items);
    let n = pages.len();
    let font = |name: &str| {
        format!("<</Type/Font/Subtype/Type1/BaseFont/{name}/Encoding/WinAnsiEncoding>>")
            .into_bytes()
    };
    let bytes = write(
        vec![
            font("Times-Roman"),
            font("Times-Italic"),
            font("Times-Bold"),
            font("Helvetica"),
        ],
        "<</Font<</F1 3 0 R/F2 4 0 R/F3 5 0 R/F4 6 0 R>>>>",
        pages.into_iter().map(|c| (c, W, H)).collect(),
    );
    (bytes, n, bad)
}

/// Sort key for an EPUB CFI: its numbers in order, so passages sort in book order.
pub fn cfi_key(cfi: &str) -> Vec<u64> {
    cfi.split(|c: char| !c.is_ascii_digit())
        .filter_map(|n| n.parse().ok())
        .collect()
}

// ---------- in the library (behind HIGHLIGHTS_PDF) ----------

fn switch(k: &str) -> bool {
    std::env::var(k).is_ok_and(|v| v.trim() == "true")
}
/// Off by default: routes 404 and no hook runs.
static ON: LazyLock<bool> = LazyLock::new(|| switch("HIGHLIGHTS_PDF"));
/// Refresh sent PDFs after a tablet sync. Needs HIGHLIGHTS_PDF too.
static AUTO: LazyLock<bool> = LazyLock::new(|| *ON && switch("HIGHLIGHTS_PDF_AUTO"));
/// One send at a time: a double press or a press during a refresh never makes two PDFs or folders.
static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
const FOLDER: &str = "Highlights";

struct Rec {
    pdf_id: String,
    digest: String,
    epub_hash: String,
    gone: bool,
}

impl Db {
    fn hl_pdf(&self, uid: &str, epub: &str) -> rusqlite::Result<Option<Rec>> {
        self.c()
            .query_row(
                "SELECT pdf_id, digest, epub_hash, gone FROM highlight_pdfs WHERE user_id = ?1 AND epub_id = ?2",
                [uid, epub],
                |r| {
                    Ok(Rec {
                        pdf_id: r.get(0)?,
                        digest: r.get(1)?,
                        epub_hash: r.get(2)?,
                        gone: r.get(3)?,
                    })
                },
            )
            .optional()
    }

    fn set_hl_pdf(&self, uid: &str, epub: &str, r: &Rec) -> rusqlite::Result<()> {
        self.c().execute(
            "INSERT INTO highlight_pdfs(user_id, epub_id, pdf_id, digest, epub_hash, gone, created)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(user_id, epub_id) DO UPDATE SET
             pdf_id = excluded.pdf_id, digest = excluded.digest, epub_hash = excluded.epub_hash, gone = excluded.gone",
            params![uid, epub, r.pdf_id, r.digest, r.epub_hash, r.gone, now_rfc3339()],
        )?;
        Ok(())
    }

    /// Books whose PDF is still on the tablet, with the EPUB entry hash last seen.
    fn hl_pdfs_live(&self, uid: &str) -> rusqlite::Result<Vec<(String, String)>> {
        let c = self.c();
        let mut q = c.prepare(
            "SELECT epub_id, epub_hash FROM highlight_pdfs WHERE user_id = ?1 AND gone = 0 ORDER BY epub_id",
        )?;
        let v = q
            .query_map([uid], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect();
        v
    }
}

/// `<dc:title>` and the first `<dc:creator>` from the EPUB's package file, or empty.
fn epub_meta(b: &[u8]) -> (String, String) {
    use std::io::Read;
    let mut s = String::new();
    let ok = zip::ZipArchive::new(std::io::Cursor::new(b))
        .ok()
        .and_then(|mut z| {
            let n = z.file_names().find(|n| n.ends_with(".opf"))?.to_string();
            z.by_name(&n).ok()?.read_to_string(&mut s).ok()
        });
    if ok.is_none() {
        return Default::default();
    }
    let tag = |t: &str| -> String {
        let f = || {
            let i = s.find(&format!("<{t}"))?;
            let j = i + s[i..].find('>')? + 1;
            let k = j + s[j..].find(&format!("</{t}>"))?;
            Some(unescape(s[j..k].trim()))
        };
        f().unwrap_or_default()
    };
    (tag("dc:title"), tag("dc:creator"))
}

fn unescape(s: &str) -> String {
    let mut o = String::new();
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        o += &rest[..i];
        rest = &rest[i..];
        let Some(j) = rest.find(';').filter(|&j| j < 10) else {
            break;
        };
        let e = &rest[1..j];
        let c = match e {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => e
                .strip_prefix("#x")
                .map(|h| u32::from_str_radix(h, 16))
                .or_else(|| e.strip_prefix('#').map(str::parse))
                .and_then(Result::ok)
                .and_then(char::from_u32),
        };
        match c {
            Some(c) => {
                o.push(c);
                rest = &rest[j + 1..];
            }
            None => {
                o.push('&');
                rest = &rest[1..];
            }
        }
    }
    o + rest
}

#[derive(Debug, PartialEq)]
pub enum Sent {
    Created(String),
    Updated(String),
    Unchanged(String),
    /// Removed or trashed on the tablet: an automatic refresh leaves it gone.
    Gone,
    NoHighlights,
}

/// Builds the book's PDF and files it: creates it in the "Highlights" folder, replaces the PDF of
/// the one sent before, or does nothing when the PDF would be the same. `manual` (the user asked)
/// also creates one when none is on the tablet; a refresh never does.
pub async fn send(st: &St, uid: &str, epub: &str, manual: bool) -> Result<Sent, Response> {
    let _one = LOCK.lock().await;
    let (root, _) = sync::root_entries(st, uid).await?;
    let e = root
        .iter()
        .find(|e| e.name == epub)
        .ok_or_else(|| err_json(404, "document not found"))?;
    let files = sync::parse(&blobs::read(st, uid, &e.hash).await?).map_err(e500)?;
    let book = files
        .iter()
        .find(|f| f.name.ends_with(".epub"))
        .ok_or_else(|| err_json(400, "not an EPUB"))?;
    let (mut title, author) = epub_meta(&blobs::read(st, uid, &book.hash).await?);
    if title.is_empty() {
        title = sync::doc_info(st, uid, e)
            .await
            .map(|d| d.name)
            .unwrap_or_default();
    }
    let mut web = st.db.highlights(uid, epub).map_err(e500)?;
    web.sort_by_cached_key(|h| (cfi_key(&h.cfi), h.id));
    let mut items: Vec<Item> = web
        .into_iter()
        .map(|h| Item {
            text: h.text,
            color: h.color,
            note: h.note,
            page: None,
        })
        .collect();
    items.extend(
        crate::reading::tablet_list(st, uid, epub, &files)
            .await?
            .into_iter()
            .map(|(n, text, color)| Item {
                text,
                color: color.into(),
                note: String::new(),
                page: Some(n),
            }),
    );
    if items.is_empty() {
        return Ok(Sent::NoHighlights);
    }
    let (bytes, pages, bad) = pdf(&title, &author, &items);
    if bad > 0 {
        tracing::info!("highlights pdf {uid}/{epub}: {bad} glyphs shown as '?'");
    }
    let digest = hex::encode(Sha256::digest(&bytes));
    let rec = st.db.hl_pdf(uid, epub).map_err(e500)?;
    let alive = match rec.as_ref().filter(|r| !r.gone) {
        Some(r) => match root.iter().find(|e| e.name == r.pdf_id) {
            Some(p) => sync::doc_info(st, uid, p)
                .await
                .is_some_and(|d| !d.deleted && d.parent != "trash"),
            None => false,
        },
        None => false,
    };
    let save = |pdf_id: &str| {
        let r = Rec {
            pdf_id: pdf_id.into(),
            digest: digest.clone(),
            epub_hash: e.hash.clone(),
            gone: false,
        };
        st.db.set_hl_pdf(uid, epub, &r).map_err(e500)
    };
    match rec {
        Some(r) if alive && r.digest == digest => {
            save(&r.pdf_id)?;
            Ok(Sent::Unchanged(r.pdf_id))
        }
        Some(r) if alive => {
            replace(st, uid, &r.pdf_id, bytes, pages).await?;
            save(&r.pdf_id)?;
            Ok(Sent::Updated(r.pdf_id))
        }
        Some(r) if !manual => {
            if !r.gone {
                tracing::info!(
                    "highlights pdf {uid}/{} was removed on the tablet: not recreating",
                    r.pdf_id
                );
            }
            st.db
                .set_hl_pdf(
                    uid,
                    epub,
                    &Rec {
                        gone: true,
                        epub_hash: e.hash.clone(),
                        ..r
                    },
                )
                .map_err(e500)?;
            Ok(Sent::Gone)
        }
        None if !manual => Ok(Sent::Gone),
        _ => {
            let id = create(st, uid, &format!("{title} \u{2014} Highlights"), bytes).await?;
            save(&id)?;
            Ok(Sent::Created(id))
        }
    }
}

/// A new PDF doc in the root "Highlights" folder, made in the same commit when there is none.
async fn create(st: &St, uid: &str, name: &str, bytes: Vec<u8>) -> Result<String, Response> {
    let folder = sync::docs(st, uid)
        .await?
        .into_iter()
        .filter(|d| d.folder && d.name == FOLDER && d.parent.is_empty() && !d.deleted)
        .map(|d| d.id)
        .min(); // the same one every time if there are two
    let (fid, new_folder) = match folder {
        Some(f) => (f, None),
        None => {
            let f = uuid();
            let meta = sync::file_entry(
                st,
                uid,
                &format!("{f}.metadata"),
                sync::metadata(FOLDER, "CollectionType", ""),
            )
            .await
            .map_err(e500)?;
            let doc = sync::write_doc(st, uid, &f, vec![meta])
                .await
                .map_err(e500)?;
            (f, Some(doc))
        }
    };
    let id = uuid();
    let payload = sync::file_entry(st, uid, &format!("{id}.pdf"), bytes)
        .await
        .map_err(e500)?;
    let doc = sync::new_doc(st, uid, &id, name, "pdf", payload, &fid)
        .await
        .map_err(e500)?;
    let (doc, new_folder) = (&doc, &new_folder);
    sync::commit(st, uid, &uuid(), |mut es| async move {
        es.extend(new_folder.iter().cloned());
        es.push(doc.clone());
        Ok(es)
    })
    .await?;
    Ok(id)
}

/// Swaps only the PDF inside doc `id`. Its `.metadata` (name, folder, trash) is the tablet's and stays
/// as it is; `.content` too, unless it counts a different number of pages (then a fresh one, which
/// the tablet fills in again). Nothing is deleted: notes written on the old pages stay in the index.
async fn replace(
    st: &St,
    uid: &str,
    id: &str,
    bytes: Vec<u8>,
    pages: usize,
) -> Result<(), Response> {
    let payload = sync::file_entry(st, uid, &format!("{id}.pdf"), bytes)
        .await
        .map_err(e500)?;
    let payload = &payload;
    sync::commit(st, uid, &uuid(), |mut es| async move {
        let i = es
            .iter()
            .position(|e| e.name == id)
            .ok_or_else(|| err_json(404, "the highlights PDF is no longer in the library"))?;
        let mut files = sync::parse(&blobs::read(st, uid, &es[i].hash).await?).map_err(e500)?;
        let p = files
            .iter_mut()
            .find(|f| f.name.ends_with(".pdf"))
            .ok_or_else(|| e500("the highlights doc has no PDF"))?;
        *p = sync::Entry {
            name: p.name.clone(),
            ..payload.clone()
        };
        if let Some(c) = files.iter_mut().find(|f| f.name.ends_with(".content")) {
            let v: Value =
                serde_json::from_slice(&blobs::read(st, uid, &c.hash).await?).unwrap_or_default();
            let n = v["pageCount"].as_u64().unwrap_or(0);
            if n != 0 && n != pages as u64 {
                *c = sync::file_entry(st, uid, &c.name.clone(), sync::content("pdf"))
                    .await
                    .map_err(e500)?;
            }
        }
        es[i] = sync::write_doc(st, uid, id, files).await.map_err(e500)?;
        Ok(es)
    })
    .await
}

/// GET: `{"sent": bool}` (404 while the switch is off, which also hides the button).
pub async fn status(
    State(st): State<St>,
    w: WebUser,
    Path(id): Path<String>,
) -> Result<Response, Response> {
    if !*ON {
        return Err(empty(404));
    }
    let r = st.db.hl_pdf(&w.uid, &id).map_err(e500)?;
    Ok(Json(json!({"sent": r.is_some_and(|r| !r.gone)})).into_response())
}

/// POST: send (or refresh) the book's highlights PDF to the library.
pub async fn post(
    State(st): State<St>,
    w: WebUser,
    Path(id): Path<String>,
) -> Result<Response, Response> {
    if !*ON {
        return Err(empty(404));
    }
    let (status, id) = match send(&st, &w.uid, &id, true).await? {
        Sent::Created(id) => ("created", id),
        Sent::Updated(id) => ("updated", id),
        Sent::Unchanged(id) => ("unchanged", id),
        Sent::NoHighlights => return Err(err_json(400, "This book has no highlights yet.")),
        Sent::Gone => return Err(e500("not sent")), // manual sends always create
    };
    Ok(Json(json!({"status": status, "id": id, "folder": FOLDER})).into_response())
}

// ---------- automatic refresh (behind HIGHLIGHTS_PDF_AUTO) ----------

const DEBOUNCE: std::time::Duration =
    std::time::Duration::from_millis(if cfg!(test) { 50 } else { 30_000 });
type Pending = std::sync::Mutex<std::collections::HashMap<String, u64>>;
static PENDING: LazyLock<Pending> = LazyLock::new(Default::default);

/// Called when a tablet says it finished a sync. After a quiet spell, refreshes the PDF of every book
/// whose doc changed since its PDF was made. In the background; failures only log. The server's own
/// commits never come through here, and a refresh that changes nothing commits nothing, so a sync
/// the tablet makes to fetch a refreshed PDF ends there.
pub fn on_sync(st: &St, uid: &str) {
    if !*AUTO {
        return;
    }
    let n = {
        let mut p = PENDING.lock().unwrap_or_else(|e| e.into_inner());
        let n = p.entry(uid.into()).or_default();
        *n += 1;
        *n
    };
    let (st, uid) = (st.clone(), uid.to_string());
    tokio::spawn(async move {
        tokio::time::sleep(DEBOUNCE).await;
        if PENDING.lock().unwrap_or_else(|e| e.into_inner()).get(&uid) != Some(&n) {
            return; // a later sync restarted the wait
        }
        if let Err(e) = refresh(&st, &uid).await {
            tracing::warn!("highlights pdf refresh for {uid} failed: {}", e.status());
        }
    });
}

async fn refresh(st: &St, uid: &str) -> Result<(), Response> {
    let (root, _) = sync::root_entries(st, uid).await?;
    for (epub, seen) in st.db.hl_pdfs_live(uid).map_err(e500)? {
        if root.iter().any(|e| e.name == epub && e.hash != seen) {
            match send(st, uid, &epub, false).await {
                Ok(s) => tracing::info!("highlights pdf {uid}/{epub}: {s:?}"),
                Err(e) => tracing::warn!("highlights pdf {uid}/{epub}: {}", e.status()),
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(text: &str, color: &str, note: &str, page: Option<usize>) -> Item {
        Item {
            text: text.into(),
            color: color.into(),
            note: note.into(),
            page,
        }
    }

    fn sample() -> Vec<Item> {
        vec![
            item(
                "The keeper kept a ledger of small things.",
                "yellow",
                "",
                None,
            ),
            item(
                "Wind from the west. Lamp trimmed.",
                "pink",
                "Short entries on calm days.",
                None,
            ),
            item("the colour of the water at noon", "blue", "", Some(2)),
        ]
    }

    #[test]
    fn same_input_same_bytes_and_a_well_formed_pdf() {
        let (a, pages, bad) = pdf("A Book", "An Author", &sample());
        assert_eq!(a, pdf("A Book", "An Author", &sample()).0, "deterministic");
        assert_eq!((pages, bad), (1, 0));
        assert!(a.starts_with(b"%PDF-1.4\n") && a.ends_with(b"%%EOF\n"));
        let s = String::from_utf8_lossy(&a);
        assert!(s.contains("/Count 1") && s.contains("/MediaBox[0 0 447.0 596.0]"));
        for f in ["Times-Roman", "Times-Italic", "Times-Bold", "Helvetica"] {
            assert!(s.contains(&format!("/BaseFont/{f}/")), "{f}");
        }
        assert_eq!(
            a.len(),
            1489,
            "golden length: a layout change must be deliberate"
        );
    }

    #[test]
    fn header_sections_labels_and_marks() {
        let (p, _) = layout("A Book", "An Author", &sample());
        let c = &p[0];
        for s in [
            "(HIGHLIGHTS)",
            "(A Book)",
            "(An Author)",
            "(3 highlights \\267 1 note)",
            "(FROM THE WEB READER)",
            "(FROM YOUR TABLET)",
            "(PAGE 2)",
            "(Short entries on calm days.)",
            "(Pink)",          // legend: more than one colour
            "1 J [0 4.6] 0 d", // blue is dotted
        ] {
            assert!(c.contains(s), "{s} in {c}");
        }
        assert!(!c.contains("(Green)"), "only colours in use");
        let two = [
            item("a", "pink", "", Some(2)),
            item("b", "pink", "", Some(2)),
            item("c", "pink", "", Some(5)),
        ];
        let (p, _) = layout("A Book", "", &two);
        assert_eq!(p[0].matches("(PAGE 2)").count(), 1, "a page is named once");
        assert!(p[0].contains("(PAGE 5)"));
        let (p, _) = layout("A Book", "", &[item("x", "yellow", "", None)]);
        assert!(!p[0].contains("FROM ") && !p[0].contains("(Yellow)"));
    }

    #[test]
    fn wraps_by_glyph_width_and_splits_long_words() {
        let s = "the keeper kept a ledger of small things the hour the fog arrived ".repeat(4);
        let ls = wrap(F::Roman, 12.0, s.trim(), 200.0);
        assert!(ls.len() > 4);
        for l in &ls {
            assert!(width(F::Roman, 12.0, l) <= 200.0, "{l}");
        }
        assert_eq!(ls.join(" "), s.trim(), "no word lost");
        let w = wrap(F::Roman, 12.0, &"m".repeat(40), 100.0);
        assert!(w.len() > 1 && w.iter().all(|l| width(F::Roman, 12.0, l) <= 100.0));
        assert_eq!(wrap(F::Roman, 12.0, "", 100.0), vec![String::new()]);
    }

    #[test]
    fn unsupported_glyphs_show_as_question_marks_and_are_counted() {
        let mut bad = 0;
        assert_eq!(
            clean(
                "\u{fb01}ne \u{2014} caf\u{e9}\u{ad}  \u{1f30a}\n\u{4e2d}",
                &mut bad
            ),
            "fine \u{2014} caf\u{e9} ? ?"
        );
        assert_eq!(bad, 2);
        let (_, _, bad) = pdf("Title \u{1f4d6}", "", &[item("\u{3042}", "pink", "", None)]);
        assert_eq!(bad, 2);
    }

    #[test]
    fn long_passages_flow_onto_new_pages_with_a_running_head() {
        let long = "Some nights the beam swept over nothing at all for hours. ".repeat(60);
        let items: Vec<Item> = (0..3).map(|_| item(&long, "green", "", None)).collect();
        let (p, _) = layout("A Very Long Book Title", "", &items);
        assert!(p.len() >= 4, "{}", p.len());
        for (i, c) in p.iter().enumerate().skip(1) {
            assert!(
                c.contains("(A Very Long Book Title)"),
                "running head on {i}"
            );
            assert!(c.contains(&format!("({})", i + 1)), "page number on {i}");
            assert!(c.contains("[3.5 2.2] 0 d"), "the mark continues on {i}");
        }
    }

    #[test]
    fn cfis_sort_in_book_order() {
        let mut v = [
            "epubcfi(/6/14!/4/2/1:10)",
            "epubcfi(/6/4!/4/10/1:0)",
            "epubcfi(/6/14!/4/2/1:2)",
        ];
        v.sort_by_key(|c| cfi_key(c));
        assert_eq!(v[0], "epubcfi(/6/4!/4/10/1:0)");
        assert_eq!(v[1], "epubcfi(/6/14!/4/2/1:2)");
    }

    // ---------- routes, against a scratch library ----------
    use crate::notebook::tests::{file, glyph_block};
    use crate::test_util_ui::{in_child, ui, Ui};
    use std::io::Write;

    const ON_ENV: &[(&str, &str)] = &[("HIGHLIGHTS_PDF", "true")];
    const PDF: &str = "/ui/api/documents/eb1/highlights/pdf";

    fn epub() -> Vec<u8> {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let o = zip::write::SimpleFileOptions::default();
        z.start_file("OEBPS/content.opf", o).unwrap();
        z.write_all(br#"<package><metadata><dc:title id="t">The Ledger &amp; the Sea</dc:title><dc:creator opf:role="aut">Test Fixture</dc:creator></metadata></package>"#).unwrap();
        z.finish().unwrap().into_inner()
    }

    /// An EPUB doc `eb1` with one tablet highlight on page 2, uploaded as an .rmdoc.
    async fn book(u: &Ui, cookie: &str) {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let o = zip::write::SimpleFileOptions::default();
        let mut put = |n: &str, d: &[u8]| {
            z.start_file(n, o).unwrap();
            z.write_all(d).unwrap();
        };
        put(
            "eb1.metadata",
            br#"{"visibleName":"ledger","type":"DocumentType","parent":""}"#,
        );
        put("eb1.content", br#"{"fileType":"epub","cPages":{"pages":[{"id":"p1","idx":{"value":"a"}},{"id":"p2","idx":{"value":"b"}}]}}"#);
        put("eb1.epub", &epub());
        put(
            "eb1/p2.rm",
            &file(&[glyph_block(5, 9, 6, Some("the water"))]),
        );
        let z = z.finish().unwrap().into_inner();
        assert_eq!(
            u.upload(cookie, "root", &[("b.rmdoc", &z)]).await.status,
            200
        );
    }

    async fn doc(u: &Ui, id: &str) -> crate::sync::DocInfo {
        crate::sync::docs(&u.st, "a@x")
            .await
            .unwrap()
            .into_iter()
            .find(|d| d.id == id)
            .unwrap()
    }

    async fn pdf_of(u: &Ui, cookie: &str, id: &str) -> String {
        let r = u
            .req("GET", &format!("/ui/api/documents/{id}"), cookie, "")
            .await;
        assert_eq!(r.status, 200);
        r.body
    }

    #[tokio::test]
    async fn switch_off_hides_the_routes() {
        if switch("HIGHLIGHTS_PDF") {
            return;
        }
        let u = ui();
        u.register("a@x", "p").await;
        let a = u.session("a@x", "p").await;
        book(&u, &a).await;
        assert_eq!(u.req("GET", PDF, &a, "").await.status, 404);
        assert_eq!(u.req("POST", PDF, &a, "").await.status, 404);
        on_sync(&u.st, "a@x"); // a no-op: nothing is spawned
        assert!(PENDING.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn send_creates_once_then_is_up_to_date_then_updates_only_the_pdf() {
        if !in_child(
            "highlights::tests::send_creates_once_then_is_up_to_date_then_updates_only_the_pdf",
            ON_ENV,
        ) {
            return;
        }
        let u = ui();
        u.register("a@x", "p").await;
        let a = u.session("a@x", "p").await;
        assert_eq!(u.req("POST", PDF, "", "").await.status, 401);
        assert_eq!(u.req("POST", PDF, &a, "").await.status, 404, "no such doc");
        book(&u, &a).await;
        assert_eq!(
            u.req("GET", PDF, &a, "").await.json(),
            json!({"sent": false})
        );
        let r = u.req("POST", PDF, &a, "").await.json();
        assert_eq!(
            (r["status"].as_str(), r["folder"].as_str()),
            (Some("created"), Some("Highlights"))
        );
        let id = r["id"].as_str().unwrap().to_string();
        let d = doc(&u, &id).await;
        assert_eq!(
            (d.name.as_str(), d.typ.as_str()),
            ("The Ledger & the Sea \u{2014} Highlights", "pdf")
        );
        let folder = doc(&u, &d.parent).await;
        assert!(folder.folder && folder.name == "Highlights" && folder.parent.is_empty());
        let first = pdf_of(&u, &a, &id).await;
        assert!(first.starts_with("%PDF-1.4"));
        assert_eq!(
            u.req("GET", PDF, &a, "").await.json(),
            json!({"sent": true})
        );

        // the same highlights: nothing is written
        let root = u.st.db.root("a@x").unwrap();
        let r = u.req("POST", PDF, &a, "").await.json();
        assert_eq!(
            (r["status"].as_str(), r["id"].as_str()),
            (Some("unchanged"), Some(id.as_str()))
        );
        assert_eq!(u.st.db.root("a@x").unwrap(), root);

        // renamed and moved on the tablet, then a new web highlight: only the PDF changes
        let mv = json!({"documentId": id, "name": "Renamed", "parentId": ""}).to_string();
        assert_eq!(u.req("PUT", "/ui/api/documents", &a, &mv).await.status, 200);
        let hl = json!({"cfi": "epubcfi(/6/4!/4/2/1:0)", "text": "A web passage", "color": "pink", "note": "a note"});
        assert_eq!(
            u.req(
                "POST",
                "/ui/api/documents/eb1/highlights",
                &a,
                &hl.to_string()
            )
            .await
            .status,
            201
        );
        let r = u.req("POST", PDF, &a, "").await.json();
        assert_eq!(
            (r["status"].as_str(), r["id"].as_str()),
            (Some("updated"), Some(id.as_str()))
        );
        let d = doc(&u, &id).await;
        assert_eq!(
            (d.name.as_str(), d.parent.as_str()),
            ("Renamed", ""),
            "the tablet's metadata is kept"
        );
        assert_ne!(pdf_of(&u, &a, &id).await, first);
        let docs = crate::sync::docs(&u.st, "a@x").await.unwrap();
        assert_eq!(
            docs.iter().filter(|d| d.name == "Highlights").count(),
            1,
            "one folder"
        );
        assert_eq!(docs.len(), 3, "book, folder, pdf");
    }

    #[tokio::test]
    async fn update_keeps_page_ids_unless_the_page_count_changed() {
        if !in_child(
            "highlights::tests::update_keeps_page_ids_unless_the_page_count_changed",
            ON_ENV,
        ) {
            return;
        }
        let u = ui();
        u.register("a@x", "p").await;
        let a = u.session("a@x", "p").await;
        book(&u, &a).await;
        let id = u.req("POST", PDF, &a, "").await.json()["id"]
            .as_str()
            .unwrap()
            .to_string();
        // the tablet opened it: a 1-page .content with page ids
        let content = br#"{"fileType":"pdf","pageCount":1,"cPages":{"pages":[{"id":"x1"}]}}"#;
        let set_content = |c: &'static [u8]| {
            let (st, id) = (u.st.clone(), id.clone());
            async move {
                let (st, id) = (&st, &id);
                crate::sync::commit(st, "a@x", "dev", |mut es| async move {
                    let i = es.iter().position(|e| e.name == *id).unwrap();
                    let mut fs =
                        crate::sync::parse(&blobs::read(st, "a@x", &es[i].hash).await?).unwrap();
                    let f = fs
                        .iter_mut()
                        .find(|f| f.name.ends_with(".content"))
                        .unwrap();
                    *f = crate::sync::file_entry(st, "a@x", &f.name.clone(), c)
                        .await
                        .unwrap();
                    es[i] = crate::sync::write_doc(st, "a@x", id, fs).await.unwrap();
                    Ok(es)
                })
                .await
                .unwrap();
            }
        };
        let content_of = || {
            let (st, id) = (u.st.clone(), id.clone());
            async move {
                let (es, _) = crate::sync::root_entries(&st, "a@x").await.unwrap();
                let e = es.iter().find(|e| e.name == id).unwrap();
                let fs =
                    crate::sync::parse(&blobs::read(&st, "a@x", &e.hash).await.unwrap()).unwrap();
                let f = fs.iter().find(|f| f.name.ends_with(".content")).unwrap();
                String::from_utf8(blobs::read(&st, "a@x", &f.hash).await.unwrap().to_vec()).unwrap()
            }
        };
        set_content(content).await;
        let hl = |t: &str| {
            json!({"cfi": "epubcfi(/6/4!/4/2/1:0)", "text": t, "color": "yellow"}).to_string()
        };
        u.req(
            "POST",
            "/ui/api/documents/eb1/highlights",
            &a,
            &hl("one more"),
        )
        .await;
        assert_eq!(u.req("POST", PDF, &a, "").await.json()["status"], "updated");
        assert_eq!(
            content_of().await.as_bytes(),
            content,
            "same page count: page ids kept"
        );
        // enough text for a second page
        u.req(
            "POST",
            "/ui/api/documents/eb1/highlights",
            &a,
            &hl(&"long passage ".repeat(400)),
        )
        .await;
        assert_eq!(u.req("POST", PDF, &a, "").await.json()["status"], "updated");
        assert_eq!(
            content_of().await,
            crate::sync::content("pdf"),
            "fresh .content for the tablet to fill"
        );
    }

    #[tokio::test]
    async fn removed_on_the_tablet_stays_gone_for_a_refresh_and_a_press_makes_a_new_one() {
        if !in_child(
            "highlights::tests::removed_on_the_tablet_stays_gone_for_a_refresh_and_a_press_makes_a_new_one",
            ON_ENV,
        ) {
            return;
        }
        let u = ui();
        u.register("a@x", "p").await;
        let a = u.session("a@x", "p").await;
        book(&u, &a).await;
        let id = u.req("POST", PDF, &a, "").await.json()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let trash = json!({"documentId": id, "parentId": "trash"}).to_string();
        assert_eq!(
            u.req("PUT", "/ui/api/documents", &a, &trash).await.status,
            200
        );
        let root = u.st.db.root("a@x").unwrap();
        assert_eq!(send(&u.st, "a@x", "eb1", false).await.unwrap(), Sent::Gone);
        assert_eq!(
            u.st.db.root("a@x").unwrap(),
            root,
            "a refresh writes nothing"
        );
        assert!(
            u.st.db.hl_pdf("a@x", "eb1").unwrap().unwrap().gone,
            "recorded"
        );
        assert_eq!(
            doc(&u, &id).await.parent,
            "trash",
            "left where the tablet put it"
        );
        // deleted outright: the same
        assert_eq!(
            u.req("DELETE", &format!("/ui/api/documents/{id}"), &a, "")
                .await
                .status,
            200
        );
        assert_eq!(send(&u.st, "a@x", "eb1", false).await.unwrap(), Sent::Gone);
        assert_eq!(
            u.req("GET", PDF, &a, "").await.json(),
            json!({"sent": false})
        );
        // the user asks again: a new one
        let r = u.req("POST", PDF, &a, "").await.json();
        assert_eq!(r["status"], "created");
        assert_ne!(r["id"].as_str().unwrap(), id);
    }

    #[tokio::test]
    async fn a_book_without_highlights_or_not_an_epub_is_refused() {
        if !in_child(
            "highlights::tests::a_book_without_highlights_or_not_an_epub_is_refused",
            ON_ENV,
        ) {
            return;
        }
        let u = ui();
        u.register("a@x", "p").await;
        let a = u.session("a@x", "p").await;
        let r = u
            .upload(
                &a,
                "root",
                &[("bare.epub", &epub()), ("doc.pdf", b"%PDF-1.4")],
            )
            .await
            .json();
        let (e, p) = (r[0]["id"].as_str().unwrap(), r[1]["id"].as_str().unwrap());
        let r = u
            .req(
                "POST",
                &format!("/ui/api/documents/{e}/highlights/pdf"),
                &a,
                "",
            )
            .await;
        assert_eq!(
            (r.status, r.json()["error"].as_str()),
            (400, Some("This book has no highlights yet."))
        );
        assert_eq!(
            u.req(
                "POST",
                &format!("/ui/api/documents/{p}/highlights/pdf"),
                &a,
                ""
            )
            .await
            .status,
            400
        );
    }

    #[test]
    fn reads_title_and_author_from_the_package() {
        assert_eq!(
            epub_meta(&epub()),
            ("The Ledger & the Sea".into(), "Test Fixture".into())
        );
        assert_eq!(epub_meta(b"not a zip"), Default::default());
        assert_eq!(
            unescape("a &amp; b &#233; &#x2014; &bogus; & c"),
            "a & b \u{e9} \u{2014} &bogus; & c"
        );
    }

    /// A tablet user token for `uid`, as the device endpoints take it.
    fn device_token(uid: &str) -> String {
        let p = json!({"UserID": uid, "IsSocial": false, "Connection": "", "Name": "", "NickName": "",
            "GivenName": "", "FamilyName": "", "Email": uid, "EmailVerified": true, "CreatedAt": "", "UpdatedAt": ""});
        let t = now().as_secs() as i64;
        crate::auth::mint(
            crate::test_util_ui::SECRET,
            &json!({"auth0-profile": p, "device-id": "rm2", "scopes": "sync15", "version": 10, "level": "",
                "tectonic": "", "exp": t + 3600, "jti": "", "iat": t, "iss": "", "nbf": t, "sub": uid}),
        )
    }

    #[tokio::test]
    async fn tablet_syncs_refresh_a_changed_book_once_and_never_loop() {
        if !in_child(
            "highlights::tests::tablet_syncs_refresh_a_changed_book_once_and_never_loop",
            &[("HIGHLIGHTS_PDF", "true"), ("HIGHLIGHTS_PDF_AUTO", "true")],
        ) {
            return;
        }
        let u = ui();
        u.register("a@x", "p").await;
        let a = u.session("a@x", "p").await;
        book(&u, &a).await;
        let bearer = format!("Bearer {}", device_token("a@x"));
        let synced = || async {
            for path in ["/sync/v2/sync-complete", "/api/v1/sync-complete"] {
                let r = u
                    .call(
                        "POST",
                        path,
                        &crate::test_util_ui::ip(),
                        &[("authorization", &bearer)],
                        "{}",
                    )
                    .await;
                assert_eq!(r.status, 200, "{path}: {}", r.body);
            }
            tokio::time::sleep(DEBOUNCE * 6).await;
        };
        let generation = || u.st.db.root("a@x").unwrap().unwrap().1;

        synced().await;
        assert!(
            u.st.db.hl_pdf("a@x", "eb1").unwrap().is_none(),
            "never sent: never made"
        );
        let id = u.req("POST", PDF, &a, "").await.json()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let g = generation();
        synced().await; // the tablet fetches the new PDF and says so
        assert_eq!(
            generation(),
            g,
            "the book did not change: no commit, no loop"
        );

        // a new highlight on the tablet: the book's entry changes
        let st = &u.st;
        crate::sync::commit(st, "a@x", "rm2", |mut es| async move {
            let i = es.iter().position(|e| e.name == "eb1").unwrap();
            let mut fs = crate::sync::parse(&blobs::read(st, "a@x", &es[i].hash).await?).unwrap();
            let rm = file(&[
                glyph_block(5, 9, 6, Some("the water")),
                glyph_block(40, 4, 5, Some("rocks")),
            ]);
            let f = fs.iter_mut().find(|f| f.name == "eb1/p2.rm").unwrap();
            *f = crate::sync::file_entry(st, "a@x", "eb1/p2.rm", rm)
                .await
                .unwrap();
            es[i] = crate::sync::write_doc(st, "a@x", "eb1", fs).await.unwrap();
            Ok(es)
        })
        .await
        .unwrap();
        let before = pdf_of(&u, &a, &id).await;
        let g = generation();
        synced().await;
        assert_eq!(generation(), g + 1, "one refresh for the two sync calls");
        assert_ne!(pdf_of(&u, &a, &id).await, before);
        for _ in 0..2 {
            synced().await;
            assert_eq!(
                generation(),
                g + 1,
                "its own commit does not trigger another"
            );
        }
        // opened on the tablet (the entry changes, the highlights do not): nothing to write
        let st = &u.st;
        crate::sync::commit(st, "a@x", "rm2", |mut es| async move {
            let i = es.iter().position(|e| e.name == "eb1").unwrap();
            let mut fs = crate::sync::parse(&blobs::read(st, "a@x", &es[i].hash).await?).unwrap();
            fs.push(
                crate::sync::file_entry(st, "a@x", "eb1.pagedata", "x")
                    .await
                    .unwrap(),
            );
            es[i] = crate::sync::write_doc(st, "a@x", "eb1", fs).await.unwrap();
            Ok(es)
        })
        .await
        .unwrap();
        let g = generation();
        synced().await;
        assert_eq!(generation(), g, "same digest: no-op");
    }
}
