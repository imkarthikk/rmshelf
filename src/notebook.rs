//! Notebook pages (`.rm` v6, firmware 3.x) -> vector PDF for the web viewer and "Download PDF".
//! Draws pen strokes, typed text (plain Helvetica, WinAnsi only) and built-in templates.
//! shortcut: no group/layer/anchor offsets, no text styles (bold, headings, bullets), approximate
//! word wrap, custom templates draw blank, no PDF/EPUB annotation overlay; upgrade to a full scene
//! tree when those are needed.

use flate2::{write::ZlibEncoder, Compression};
use std::collections::{HashMap, HashSet};
use std::io::Write;

/// Bump on every change to the PDF output: the export cache file name carries it.
pub const RENDER_VERSION: u32 = 2;

const HEADER: &[u8] = b"reMarkable .lines file, version=6";
const HEADER_LEN: usize = 43;
const W: f32 = 1404.0; // device px
const H: f32 = 1872.0;
const PT: f32 = 72.0 / 226.0; // device px -> pt (226 dpi)

#[derive(Default)]
pub struct Page {
    strokes: Vec<Stroke>,
    text: Option<Text>,
    glyphs: Vec<Glyph>,
}

/// A highlight on a PDF/EPUB page: the tablet stores the text it covers (one item per line).
struct Glyph {
    start: Option<u32>,
    len: u32,
    color: u32,
    text: String,
}

/// The page's typed text block: position and width in device px, text in reading order.
struct Text {
    x: f32,
    y: f32,
    w: f32,
    s: String,
}

pub struct Stroke {
    tool: u32,
    color: u32,
    argb: Option<u32>,
    width: f32,
    pts: Vec<(f32, f32)>,
}

struct Rd<'a> {
    b: &'a [u8],
    pos: usize,
    bad: bool,
}

impl Rd<'_> {
    fn take(&mut self, n: usize) -> &[u8] {
        if self.bad || self.pos + n > self.b.len() {
            self.bad = true;
            return &[0; 8][..n.min(8)];
        }
        self.pos += n;
        &self.b[self.pos - n..self.pos]
    }
    fn u8(&mut self) -> u8 {
        self.take(1)[0]
    }
    fn u16(&mut self) -> u16 {
        let b = self.take(2);
        u16::from_le_bytes([b[0], b[1]])
    }
    fn u32(&mut self) -> u32 {
        let b = self.take(4);
        u32::from_le_bytes([b[0], b[1], b[2], b[3]])
    }
    fn f32(&mut self) -> f32 {
        f32::from_bits(self.u32())
    }
    fn var(&mut self) -> u64 {
        let mut v = 0;
        for shift in (0..64).step_by(7) {
            let c = self.u8();
            v |= u64::from(c & 0x7f) << shift;
            if c & 0x80 == 0 || self.bad {
                break;
            }
        }
        v
    }
    /// A tagged CRDT id: part1 byte, part2 varint.
    fn id(&mut self) -> (u16, u64) {
        self.var();
        (u16::from(self.u8()), self.var())
    }
    /// Opens subblock `idx`; returns its end.
    fn sub(&mut self, idx: u64) -> Option<usize> {
        if self.bad || self.pos >= self.b.len() || self.peek() != (idx, 0xc) {
            return None;
        }
        self.var();
        let n = self.u32() as usize;
        Some(self.pos + n)
    }
    fn peek(&mut self) -> (u64, u64) {
        let p = self.pos;
        let t = self.var();
        self.pos = p;
        (t >> 4, t & 0xf)
    }
    /// Skips one tagged value; returns its type.
    fn skip(&mut self) -> u64 {
        let t = self.var() & 0xf;
        match t {
            0xf => {
                self.u8();
                self.var();
            }
            0xc => {
                let n = self.u32() as usize;
                self.take(n);
            }
            8 => drop(self.take(8)),
            4 => drop(self.take(4)),
            1 => drop(self.take(1)),
            _ => self.bad = true,
        }
        t
    }
}

/// Strokes and typed text of one v6 page, or None if it is not a v6 file.
pub fn page(b: &[u8]) -> Option<Page> {
    if !b.starts_with(HEADER) || b.len() < HEADER_LEN {
        return None;
    }
    let mut r = Rd {
        b,
        pos: HEADER_LEN,
        bad: false,
    };
    let mut out = Page::default();
    while r.pos + 8 <= b.len() {
        let size = r.u32() as usize;
        r.take(2); // unknown, min version
        let (version, kind) = (r.u8(), r.u8());
        let end = r.pos + size;
        if end > b.len() {
            break;
        }
        if kind == 3 || kind == 5 || kind == 7 {
            r.b = &b[..end]; // an item never reads past its block
            if kind == 3 {
                out.glyphs.extend(glyph(&mut r).filter(|_| !r.bad));
            } else if kind == 5 {
                out.strokes.extend(line(&mut r, version));
            } else {
                out.text = root_text(&mut r).filter(|_| !r.bad); // undecodable: no text
            }
            r.b = b;
            r.bad = false;
        }
        r.pos = end;
    }
    Some(out)
}

/// SceneLineItemBlock: parent, item, left, right ids, deleted length, then the value subblock.
fn line(r: &mut Rd, version: u8) -> Option<Stroke> {
    for _ in 0..5 {
        r.skip();
    }
    if r.bad || r.pos >= r.b.len() || r.peek().1 != 0xc {
        return None; // deleted item: no value
    }
    r.var();
    r.u32();
    if r.u8() != 3 {
        return None;
    }
    r.var();
    let tool = r.u32();
    r.var();
    let color = r.u32();
    r.skip(); // thickness scale
    r.skip(); // starting length
    r.var();
    let n = r.u32() as usize;
    let size = if version < 2 { 24 } else { 14 };
    let (mut pts, mut wsum) = (Vec::with_capacity(n / size), 0.0);
    for _ in 0..n / size {
        let (x, y) = (r.f32() + W / 2.0, r.f32()); // v6 x is centred on the page
        let w = if version < 2 {
            r.take(8);
            let w = r.f32();
            r.take(4);
            w
        } else {
            r.u16();
            let w = f32::from(r.u16()) / 4.0;
            r.take(2);
            w
        };
        wsum += w;
        pts.push((x, y));
    }
    if r.bad || pts.is_empty() {
        return None;
    }
    let mut argb = None; // highlighter colours carry an ARGB value at tag 8
    while r.pos < r.b.len() && !r.bad {
        if r.peek() == (8, 4) {
            r.var();
            argb = Some(r.u32());
        } else {
            r.skip();
        }
    }
    let width = wsum / pts.len() as f32;
    Some(Stroke {
        tool,
        color,
        argb,
        width,
        pts,
    })
}

/// SceneGlyphItemBlock (rmscene): the item header as for a line, then start, length, colour,
/// the covered text and its rectangles.
fn glyph(r: &mut Rd) -> Option<Glyph> {
    for _ in 0..5 {
        r.skip();
    }
    let end = r.sub(6)?; // deleted item: no value
    if r.u8() != 1 {
        return None;
    }
    let mut g = Glyph {
        start: None,
        len: 0,
        color: 0,
        text: String::new(),
    };
    while r.pos < end && !r.bad {
        match r.peek() {
            (2, 4) => {
                g.start = Some({
                    r.var();
                    r.u32()
                })
            }
            (3, 4) => {
                g.len = {
                    r.var();
                    r.u32()
                }
            }
            (4, 4) => {
                g.color = {
                    r.var();
                    r.u32()
                }
            }
            (5, 0xc) => {
                r.var();
                r.u32();
                let n = r.var() as usize;
                r.u8(); // is ascii
                g.text = String::from_utf8_lossy(r.take(n)).into_owned();
            }
            _ => {
                r.skip();
            }
        }
    }
    (!g.text.trim().is_empty()).then_some(g)
}

/// Tablet highlights of one page as (text, colour name) in text order, lines of one highlight
/// merged: the tablet writes a multi-line selection as one item per line, back to back in the text.
pub fn highlights(b: &[u8]) -> Vec<(String, &'static str)> {
    let mut gs = page(b).map(|p| p.glyphs).unwrap_or_default();
    gs.sort_by_key(|g| g.start.unwrap_or(u32::MAX));
    let mut out: Vec<(Glyph, &str)> = vec![];
    for g in gs {
        let name = color_name(g.color);
        // A highlight over another colour is its own highlight, so only merge into the
        // latest one of the same colour (a pink line, a yellow word, then the pink's next line).
        if let Some((p, _)) = out.iter_mut().rev().find(|(_, n)| *n == name) {
            let (a, b) = (p.start.unwrap_or(u32::MAX), g.start.unwrap_or(u32::MAX));
            if p.start.is_some() && g.start.is_some() && b >= a && b + g.len <= a + p.len {
                continue; // the same range written twice
            }
            if p.start.is_some() && g.start.is_some() && b >= a && b <= a + p.len + 2 {
                let gap = if p.text.ends_with(char::is_whitespace) {
                    ""
                } else {
                    " "
                };
                p.text = format!("{}{gap}{}", p.text, g.text.trim_start());
                p.len = g.start.unwrap_or(0) + g.len - p.start.unwrap_or(0);
                continue;
            }
        }
        out.push((g, name));
    }
    out.into_iter()
        .map(|(g, n)| (g.text.trim().to_string(), n))
        .collect()
}

/// rmscene PenColor ids, folded onto the web reader's four colours.
fn color_name(c: u32) -> &'static str {
    match c {
        4 | 10 => "green",
        5 | 7 | 12 => "pink",
        6 | 11 => "blue",
        _ => "yellow",
    }
}

/// RootTextBlock (layout as in rmscene): block id, CRDT text items, formats, position, width.
fn root_text(r: &mut Rd) -> Option<Text> {
    r.skip();
    let all = r.sub(2)?;
    r.sub(1)?;
    r.sub(1)?;
    type K = (u16, u64);
    let (start, end): (K, K) = ((256, 0), (257, 0)); // 0:0 is the sequence start or end
    let side = |k: K, m: K| if k == (0, 0) { m } else { k };
    // One entry per character (rmscene expand_text_item); None = deleted or a format marker.
    let mut chars: HashMap<K, Option<char>> = HashMap::new();
    let mut edges = HashSet::new();
    for _ in 0..r.var() {
        let e = r.sub(0)?;
        let (mut id, mut left, right) = (r.id(), r.id(), r.id());
        r.var();
        let del = r.u32() as usize;
        let mut s: Vec<Option<char>> = vec![None; del.max(1)];
        if del == 0 && r.pos < e && r.peek() == (6, 0xc) {
            r.var();
            r.u32();
            let n = r.var() as usize;
            r.u8(); // is ascii
            let t: Vec<_> = String::from_utf8_lossy(r.take(n))
                .chars()
                .map(Some)
                .collect();
            if !t.is_empty() {
                s = t;
            }
        }
        if r.bad {
            return None;
        }
        r.pos = e;
        for (i, c) in s.iter().enumerate() {
            let next = if i + 1 == s.len() {
                right
            } else {
                (id.0, id.1 + 1)
            };
            chars.insert(id, *c);
            edges.insert((side(left, start), id)); // after its left neighbour
            edges.insert((id, side(next, end))); // before its right neighbour
            (left, id) = (id, (id.0, id.1 + 1));
        }
    }
    // Topological sort in waves, ties by id (rmscene toposort_items).
    let mut succ: HashMap<K, Vec<K>> = HashMap::new();
    let mut deg: HashMap<K, usize> = HashMap::new();
    for &(a, b) in &edges {
        succ.entry(a).or_default().push(b);
        *deg.entry(b).or_default() += 1;
        deg.entry(a).or_default();
    }
    let mut wave: Vec<K> = deg.iter().filter(|e| *e.1 == 0).map(|e| *e.0).collect();
    let (mut s, mut seen) = (String::new(), 0);
    while !wave.is_empty() {
        wave.sort();
        let mut next = vec![];
        for k in wave {
            if let Some(c) = chars.get(&k) {
                seen += 1;
                s.extend(*c);
            }
            for n in succ.get(&k).into_iter().flatten() {
                let d = deg.get_mut(n)?;
                *d -= 1;
                if *d == 0 {
                    next.push(*n);
                }
            }
        }
        wave = next;
    }
    if seen != chars.len() {
        return None; // cycle: the order is unknown
    }
    r.pos = all;
    let pos = r.sub(3)?;
    let f64 = |r: &mut Rd| f64::from_bits(u64::from(r.u32()) | u64::from(r.u32()) << 32);
    let (x, y) = (f64(r), f64(r));
    r.pos = pos;
    r.var();
    let w = r.f32();
    Some(Text {
        x: x as f32 + W / 2.0,
        y: y as f32,
        w,
        s,
    })
}

const FS: f32 = 36.0; // typed text size and line pitch, device px (measured on a tablet thumbnail)
const LH: f32 = 88.0;

/// Word-wrapped lines; shortcut: assumes an average Helvetica glyph of half the font size.
fn wrap(t: &Text) -> Vec<String> {
    let max = ((t.w / (FS * 0.5)) as usize).max(1);
    let mut out = vec![];
    for para in t.s.split('\n') {
        let mut l = String::new();
        for word in para.split(' ') {
            if !l.is_empty() && l.chars().count() + 1 + word.chars().count() > max {
                out.push(std::mem::take(&mut l));
            } else if !l.is_empty() {
                l.push(' ');
            }
            l += word;
        }
        out.push(l);
    }
    out
}

/// The WinAnsiEncoding byte for `c`, if the built-in fonts have it.
pub(crate) fn winansi(c: char) -> Option<u8> {
    Some(match c {
        ' '..='~' | '\u{a0}'..='\u{ff}' => c as u32 as u8,
        '\u{20ac}' => 0x80,
        '\u{201a}' => 0x82,
        '\u{0192}' => 0x83,
        '\u{201e}' => 0x84,
        '\u{2026}' => 0x85,
        '\u{2020}' => 0x86,
        '\u{2021}' => 0x87,
        '\u{02c6}' => 0x88,
        '\u{2030}' => 0x89,
        '\u{0160}' => 0x8a,
        '\u{2039}' => 0x8b,
        '\u{0152}' => 0x8c,
        '\u{017d}' => 0x8e,
        '\u{2018}' => 0x91,
        '\u{2019}' => 0x92,
        '\u{201c}' => 0x93,
        '\u{201d}' => 0x94,
        '\u{2022}' => 0x95,
        '\u{2013}' => 0x96,
        '\u{2014}' => 0x97,
        '\u{02dc}' => 0x98,
        '\u{2122}' => 0x99,
        '\u{0161}' => 0x9a,
        '\u{203a}' => 0x9b,
        '\u{0153}' => 0x9c,
        '\u{017e}' => 0x9e,
        '\u{0178}' => 0x9f,
        _ => return None,
    })
}

/// A PDF string literal in WinAnsiEncoding; glyphs outside it are dropped.
pub(crate) fn pdf_str(s: &str) -> String {
    let mut o = String::from("(");
    for b in s.chars().filter_map(winansi) {
        match b {
            b'(' | b')' | b'\\' => o.extend(['\\', b as char]),
            0x80.. => o += &format!("\\{b:03o}"),
            _ => o.push(b as char),
        }
    }
    o + ")"
}

/// Built-in template lines (Blank, lined, grid, dots; others blank), tiled down to `h`.
fn template(c: &mut String, name: &str, h: f32) {
    let (step, dots, cols) = match name {
        n if n.contains("Dots") => (if n.contains("large") { 104.0 } else { 52.0 }, true, true),
        n if n.contains("Grid") => (70.0, false, true),
        n if n.contains("Line") => (70.0, false, false),
        _ => return,
    };
    *c += "q 0.78 g 0.78 G 1 w ";
    let mut y = step;
    while y < h {
        if dots {
            let mut x = step;
            while x < W {
                *c += &format!("{x:.0} {y:.0} m {x:.0} {y:.0} l ");
                x += step;
            }
        } else {
            *c += &format!("0 {y:.0} m {W} {y:.0} l ");
        }
        y += step;
    }
    if cols && !dots {
        let mut x = step;
        while x < W {
            *c += &format!("{x:.0} 0 m {x:.0} {h:.0} l ");
            x += step;
        }
    }
    *c += if dots { "4 w S Q\n" } else { "S Q\n" };
}

fn rgb(s: &Stroke) -> (f32, f32, f32) {
    if let Some(c) = s.argb.filter(|_| s.color == 9) {
        let f = |sh: u32| ((c >> sh) & 0xff) as f32 / 255.0;
        return (f(16), f(8), f(0));
    }
    let hex: u32 = match s.color {
        1 | 8 => 0x7d7d7d,
        2 => 0xffffff,
        3 | 13 => 0xfbe85b,
        4 | 10 => 0x5fbf5f,
        5 | 12 => 0xf06bb0,
        6 => 0x3b6fe0,
        7 => 0xd9342b,
        11 => 0x4fc4d8,
        _ => 0x000000,
    };
    let f = |sh: u32| ((hex >> sh) & 0xff) as f32 / 255.0;
    (f(16), f(8), f(0))
}

/// One PDF page per entry, with its template name; `None` is a page that was never written on.
pub fn pdf(pages: &[(Option<Page>, String)]) -> Vec<u8> {
    let mut pages_out = vec![];
    let blank = Page::default();
    for (p, tpl) in pages {
        let p = p.as_ref().unwrap_or(&blank);
        let lines = p.text.as_ref().map(wrap).unwrap_or_default();
        // v6 pages scroll down: grow the page to the lowest stroke or text line
        let h = p
            .strokes
            .iter()
            .flat_map(|s| s.pts.iter().map(|q| q.1 + s.width))
            .chain(p.text.iter().map(|t| t.y + lines.len() as f32 * LH))
            .fold(H, f32::max);
        let mut c = format!("{PT} 0 0 {} 0 {} cm 1 J 1 j\n", -PT, h * PT);
        template(&mut c, tpl, h);
        if let Some(t) = &p.text {
            c += &format!(
                "BT 0 g /F1 {FS} Tf {LH} TL 1 0 0 -1 {:.1} {:.1} Tm ",
                t.x, t.y
            );
            for l in &lines {
                c += &pdf_str(l);
                c += "'\n"; // next line, then show
            }
            c += "ET\n";
        }
        for s in &p.strokes {
            if s.tool == 8 {
                continue; // eraser area: the tablet already removed what it covered
            }
            let hl = matches!(s.tool, 5 | 18 | 23);
            let (r, g, b) = if s.tool == 6 { (1.0, 1.0, 1.0) } else { rgb(s) };
            c += &format!(
                "{}{r:.3} {g:.3} {b:.3} RG {:.1} w ",
                if hl { "q /A gs " } else { "" },
                s.width.max(1.0)
            );
            for (i, (x, y)) in s.pts.iter().enumerate() {
                c += &format!("{x:.1} {y:.1} {} ", if i == 0 { "m" } else { "l" });
            }
            c += if s.pts.len() == 1 { "h S" } else { "S" };
            c += if hl { " Q\n" } else { "\n" };
        }
        pages_out.push((c, W * PT, h * PT));
    }
    write(
        vec![
            b"<</Type/ExtGState/CA 0.35>>".to_vec(),
            b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>".to_vec(),
        ],
        "<</ExtGState<</A 3 0 R>>/Font<</F1 4 0 R>>>>",
        pages_out,
    )
}

/// A whole PDF: catalog, page tree, `shared` objects (numbered from 3, for `res` to name), then one
/// compressed content stream and page per (content, width, height) in points.
pub(crate) fn write(shared: Vec<Vec<u8>>, res: &str, pages: Vec<(String, f32, f32)>) -> Vec<u8> {
    let mut objs: Vec<Vec<u8>> = vec![vec![], vec![]];
    objs.extend(shared);
    let mut kids = vec![];
    for (c, w, h) in pages {
        let mut z = ZlibEncoder::new(vec![], Compression::default());
        z.write_all(c.as_bytes()).expect("write to Vec");
        let z = z.finish().expect("write to Vec");
        let n = objs.len() + 1;
        let mut stream = format!("<</Length {}/Filter/FlateDecode>>stream\n", z.len()).into_bytes();
        stream.extend(z);
        stream.extend(b"\nendstream");
        objs.push(stream);
        objs.push(
            format!(
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 {w:.1} {h:.1}]/Contents {n} 0 R/Resources{res}>>"
            )
            .into_bytes(),
        );
        kids.push(format!("{} 0 R", n + 1));
    }
    objs[0] = b"<</Type/Catalog/Pages 2 0 R>>".to_vec();
    objs[1] = format!(
        "<</Type/Pages/Kids[{}]/Count {}>>",
        kids.join(" "),
        kids.len()
    )
    .into_bytes();
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut xref = format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1);
    for (i, o) in objs.iter().enumerate() {
        xref += &format!("{:010} 00000 n \n", out.len());
        out.extend(format!("{} 0 obj\n", i + 1).bytes());
        out.extend(o);
        out.extend(b"\nendobj\n");
    }
    let start = out.len();
    out.extend(xref.bytes());
    out.extend(
        format!(
            "trailer\n<</Size {}/Root 1 0 R>>\nstartxref\n{start}\n%%EOF\n",
            objs.len() + 1
        )
        .bytes(),
    );
    out
}

/// Visible (page id, template name) in order, from a `.content` file (firmware 3.x `cPages`, else
/// the old `pages`, whose templates live elsewhere and draw blank).
pub fn page_ids(content: &[u8]) -> Vec<(String, String)> {
    let v: serde_json::Value = serde_json::from_slice(content).unwrap_or_default();
    let s = |v: &serde_json::Value| v.as_str().unwrap_or_default().to_string();
    if let Some(ps) = v["cPages"]["pages"].as_array() {
        let mut ps: Vec<_> = ps
            .iter()
            .filter(|p| p["deleted"]["value"].as_i64().unwrap_or(0) == 0)
            .collect();
        ps.sort_by_key(|p| s(&p["idx"]["value"]));
        return ps
            .iter()
            .map(|p| (s(&p["id"]), s(&p["template"]["value"])))
            .collect();
    }
    v["pages"]
        .as_array()
        .map(|a| a.iter().map(|p| (s(p), String::new())).collect())
        .unwrap_or_default()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn sb(b: &mut Vec<u8>, idx: u8, body: &[u8]) {
        b.push(idx << 4 | 0xc);
        b.extend((body.len() as u32).to_le_bytes());
        b.extend(body);
    }

    pub(crate) fn file(blocks: &[(u8, Vec<u8>)]) -> Vec<u8> {
        let mut f = HEADER.to_vec();
        f.resize(HEADER_LEN, b' ');
        for (kind, blk) in blocks {
            f.extend((blk.len() as u32).to_le_bytes());
            f.extend([0, 2, 2, *kind]);
            f.extend(blk);
        }
        f
    }

    /// A RootText block whose CRDT items are stored out of reading order, one deleted.
    fn text() -> Vec<u8> {
        let id = |b: &mut Vec<u8>, i: u8, p2: u8| b.extend([i << 4 | 0xf, 1, p2]);
        let item = |me: u8, left: u8, right: u8, del: u32, s: &str| {
            let mut v = vec![];
            id(&mut v, 2, me);
            for (i, x) in [(3, left), (4, right)] {
                v.extend([i << 4 | 0xf, u8::from(x > 0), x]);
            }
            v.push(5 << 4 | 4);
            v.extend(del.to_le_bytes());
            if !s.is_empty() {
                let mut t = vec![s.len() as u8, 1];
                t.extend(s.bytes());
                sb(&mut v, 6, &t);
            }
            let mut o = vec![];
            sb(&mut o, 0, &v);
            o
        };
        let mut items = vec![4];
        items.extend(item(10, 7, 0, 0, "lo"));
        items.extend(item(20, 11, 0, 1, ""));
        items.extend(item(21, 20, 0, 0, " (\u{e9}\u{4e2d})"));
        items.extend(item(5, 0, 0, 0, "Hel"));
        let (mut a, mut b, mut c) = (vec![], vec![], vec![]);
        sb(&mut a, 1, &items);
        sb(&mut b, 1, &a);
        let mut fmt = vec![];
        sb(&mut fmt, 1, &[0]);
        sb(&mut b, 2, &fmt);
        id(&mut c, 1, 0);
        sb(&mut c, 2, &b);
        let mut pos = (-468f64).to_le_bytes().to_vec();
        pos.extend(234f64.to_le_bytes());
        sb(&mut c, 3, &pos);
        c.push(4 << 4 | 4);
        c.extend(936f32.to_le_bytes());
        file(&[(7, c)])
    }

    /// One fineliner stroke with two points, built like the tablet writes it.
    fn v6() -> Vec<u8> {
        let id = |b: &mut Vec<u8>, i: u8| b.extend([i << 4 | 0xf, 0, 1]);
        let mut pts = vec![];
        for x in [-702f32, 100.0] {
            pts.extend(x.to_le_bytes());
            pts.extend(50f32.to_le_bytes());
            pts.extend(0u16.to_le_bytes());
            pts.extend(8u16.to_le_bytes()); // 2 px
            pts.extend([0, 255]);
        }
        let mut item = vec![3, 1 << 4 | 4];
        item.extend(17u32.to_le_bytes());
        item.push(2 << 4 | 4);
        item.extend(0u32.to_le_bytes());
        item.push(3 << 4 | 8);
        item.extend(1f64.to_le_bytes());
        item.push(4 << 4 | 4);
        item.extend(0f32.to_le_bytes());
        item.push(5 << 4 | 0xc);
        item.extend((pts.len() as u32).to_le_bytes());
        item.extend(&pts);
        id(&mut item, 6);
        let mut blk = vec![];
        for i in 1..=4 {
            id(&mut blk, i);
        }
        blk.push(5 << 4 | 4);
        blk.extend(0u32.to_le_bytes());
        blk.push(6 << 4 | 0xc);
        blk.extend((item.len() as u32).to_le_bytes());
        blk.extend(&item);
        file(&[(5, blk)])
    }

    #[test]
    fn reads_a_v6_stroke_and_writes_a_pdf() {
        let p = page(&v6()).unwrap();
        let s = &p.strokes;
        assert_eq!(s.len(), 1);
        assert_eq!((s[0].tool, s[0].width, s[0].pts[0]), (17, 2.0, (0.0, 50.0)));
        assert!(page(b"reMarkable .lines file, version=5          ").is_none());
        let p = pdf(&[(Some(p), "P Grid medium".into()), (None, "Blank".into())]);
        let t = String::from_utf8_lossy(&p);
        assert!(t.starts_with("%PDF-1.4") && t.ends_with("%%EOF\n"));
        assert!(t.contains("/Count 2"));
    }

    #[test]
    fn orders_crdt_text_and_drops_deleted() {
        let t = page(&text()).unwrap().text.unwrap();
        assert_eq!(t.s, "Hello (\u{e9}\u{4e2d})");
        assert_eq!((t.x, t.y, t.w), (234.0, 234.0, 936.0));
        assert_eq!(pdf_str(&t.s), "(Hello \\(\\351\\))");
        let lines = wrap(&Text {
            s: "aaaa bbbb cc\nd".into(),
            w: FS * 0.5 * 9.0,
            ..t
        });
        assert_eq!(lines, ["aaaa bbbb", "cc", "d"]);
        // a truncated block keeps the strokes and drops the text
        let mut f = text();
        f.truncate(f.len() - 30);
        let n = f.len() - HEADER_LEN - 8;
        f[HEADER_LEN..HEADER_LEN + 4].copy_from_slice(&(n as u32).to_le_bytes());
        assert!(page(&f).unwrap().text.is_none());
    }

    #[test]
    fn draws_built_in_templates() {
        let draw = |n: &str| {
            let mut c = String::new();
            template(&mut c, n, H * 2.0);
            c
        };
        assert!(draw("Blank").is_empty() && draw("abc:p").is_empty());
        assert_eq!(
            draw("P Lines medium").matches(" m ").count(),
            (H * 2.0 / 70.0) as usize
        );
        assert!(draw("P Dots S").contains("4 w S"));
        assert!(
            draw("P Grid small").matches(" m ").count()
                > draw("P Lines medium").matches(" m ").count()
        );
    }

    /// A glyph (highlight) item as the tablet writes it; `None` text = a deleted item with no value.
    pub(crate) fn glyph_block(start: u32, len: u32, color: u32, s: Option<&str>) -> (u8, Vec<u8>) {
        let id = |b: &mut Vec<u8>, i: u8| b.extend([i << 4 | 0xf, 0, 1]);
        let mut blk = vec![];
        for i in 1..=4 {
            id(&mut blk, i);
        }
        blk.push(5 << 4 | 4);
        blk.extend(u32::from(s.is_none()).to_le_bytes());
        if let Some(s) = s {
            let mut item = vec![1];
            for (tag, v) in [(2u8, start), (3, len), (4, color)] {
                item.push(tag << 4 | 4);
                item.extend(v.to_le_bytes());
            }
            let mut t = vec![s.len() as u8, 1];
            t.extend(s.bytes());
            sb(&mut item, 5, &t);
            let mut rects = vec![1];
            rects.extend([0u8; 32]);
            sb(&mut item, 6, &rects);
            item.extend([10 << 4 | 4, 1, 0, 0, 0, 0xff]); // firmware 3.30 ends the value like this
            sb(&mut blk, 6, &item);
        }
        (3, blk)
    }

    #[test]
    fn reads_tablet_highlights_and_merges_lines() {
        let mut blocks = vec![
            glyph_block(16, 6, 3, Some("world.")), // second line first: order comes from `start`
            glyph_block(0, 0, 3, None),
            glyph_block(100, 3, 6, Some("far")),
            glyph_block(10, 5, 3, Some("Hello")),
            glyph_block(23, 4, 5, Some("next")), // touches, but another colour: its own highlight
        ];
        let stroke = v6();
        blocks.push((5, stroke[HEADER_LEN + 8..].to_vec()));
        let f = file(&blocks);
        assert_eq!(
            highlights(&f),
            [
                ("Hello world.".to_string(), "yellow"),
                ("next".to_string(), "pink"),
                ("far".to_string(), "blue")
            ]
        );
        assert_eq!(page(&f).unwrap().strokes.len(), 1, "strokes still read");
        // a truncated glyph block is dropped, never half-read
        let mut t = file(&[glyph_block(1, 5, 3, Some("Hello"))]);
        t.truncate(t.len() - 20);
        let n = t.len() - HEADER_LEN - 8;
        t[HEADER_LEN..HEADER_LEN + 4].copy_from_slice(&(n as u32).to_le_bytes());
        assert!(highlights(&t).is_empty());
        assert!(highlights(b"not a page").is_empty());
    }

    /// The shape of a real firmware 3.30 page: a deleted item, a yellow word, then a pink
    /// two-line highlight over it and a second pink two-line highlight further on.
    #[test]
    fn merges_lines_per_colour_around_an_overlapping_highlight() {
        let f = file(&[
            glyph_block(0, 0, 3, None),
            glyph_block(70, 4, 3, Some("tide")),
            glyph_block(41, 27, 5, Some("the lamp was trimmed at")),
            glyph_block(70, 4, 5, Some("tide")),
            glyph_block(412, 35, 5, Some("the keeper kept a ledger of")),
            glyph_block(449, 56, 5, Some("small things")),
            glyph_block(449, 56, 5, Some("small things")), // written twice
        ]);
        assert_eq!(
            highlights(&f),
            [
                ("the lamp was trimmed at tide".to_string(), "pink"),
                ("tide".to_string(), "yellow"),
                (
                    "the keeper kept a ledger of small things".to_string(),
                    "pink"
                ),
            ]
        );
    }

    #[test]
    fn orders_pages_and_drops_deleted() {
        let c = br#"{"cPages":{"pages":[{"id":"b","idx":{"value":"bb"}},{"id":"x","idx":{"value":"ab"},"deleted":{"value":1}},{"id":"a","idx":{"value":"ba"}}]}}"#;
        let c2 = br#"{"cPages":{"pages":[{"id":"a","idx":{"value":"a"},"template":{"value":"P Dots S"}}]}}"#;
        let ids = |c: &[u8]| page_ids(c).into_iter().map(|p| p.0).collect::<Vec<_>>();
        assert_eq!(ids(c), ["a", "b"]);
        assert_eq!(ids(br#"{"pages":["p1","p2"]}"#), ["p1", "p2"]);
        assert_eq!(page_ids(c2)[0].1, "P Dots S");
    }
}
