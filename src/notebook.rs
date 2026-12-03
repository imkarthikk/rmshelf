//! Notebook pages (`.rm` v6, firmware 3.x) -> vector PDF for the web viewer and "Download PDF".
//! shortcut: pen strokes only (no typed text, no templates, no layer/anchor offsets, no PDF/EPUB
//! annotation overlay); upgrade to a full scene tree when those are needed.

use flate2::{write::ZlibEncoder, Compression};
use std::io::Write;

const HEADER: &[u8] = b"reMarkable .lines file, version=6";
const HEADER_LEN: usize = 43;
const W: f32 = 1404.0; // device px
const H: f32 = 1872.0;
const PT: f32 = 72.0 / 226.0; // device px -> pt (226 dpi)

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

/// Pen strokes of one v6 page, or None if it is not a v6 file.
pub fn strokes(b: &[u8]) -> Option<Vec<Stroke>> {
    if !b.starts_with(HEADER) || b.len() < HEADER_LEN {
        return None;
    }
    let mut r = Rd {
        b,
        pos: HEADER_LEN,
        bad: false,
    };
    let mut out = vec![];
    while r.pos + 8 <= b.len() {
        let size = r.u32() as usize;
        r.take(2); // unknown, min version
        let (version, kind) = (r.u8(), r.u8());
        let end = r.pos + size;
        if end > b.len() {
            break;
        }
        if kind == 5 {
            r.b = &b[..end]; // a stroke never reads past its block
            out.extend(line(&mut r, version));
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

/// One PDF page per entry; `None` is a page that was never written on.
pub fn pdf(pages: &[Option<Vec<Stroke>>]) -> Vec<u8> {
    let mut objs: Vec<Vec<u8>> = vec![vec![], vec![], b"<</Type/ExtGState/CA 0.35>>".to_vec()];
    let mut kids = vec![];
    for p in pages {
        let p = p.as_deref().unwrap_or(&[]);
        // v6 pages scroll down: grow the page to the lowest stroke
        let h = p
            .iter()
            .flat_map(|s| s.pts.iter().map(|q| q.1 + s.width))
            .fold(H, f32::max);
        let mut c = format!("{PT} 0 0 {} 0 {} cm 1 J 1 j\n", -PT, h * PT);
        for s in p {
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
                "<</Type/Page/Parent 2 0 R/MediaBox[0 0 {:.1} {:.1}]/Contents {n} 0 R/Resources<</ExtGState<</A 3 0 R>>>>>>",
                W * PT,
                h * PT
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

/// Visible page ids in order, from a `.content` file (firmware 3.x `cPages`, else the old `pages`).
pub fn page_ids(content: &[u8]) -> Vec<String> {
    let v: serde_json::Value = serde_json::from_slice(content).unwrap_or_default();
    let s = |v: &serde_json::Value| v.as_str().unwrap_or_default().to_string();
    if let Some(ps) = v["cPages"]["pages"].as_array() {
        let mut ps: Vec<_> = ps
            .iter()
            .filter(|p| p["deleted"]["value"].as_i64().unwrap_or(0) == 0)
            .collect();
        ps.sort_by_key(|p| s(&p["idx"]["value"]));
        return ps.iter().map(|p| s(&p["id"])).collect();
    }
    v["pages"]
        .as_array()
        .map(|a| a.iter().map(s).collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One fineliner stroke with two points, built like the tablet writes it.
    fn page() -> Vec<u8> {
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
        let mut f = HEADER.to_vec();
        f.resize(HEADER_LEN, b' ');
        f.extend((blk.len() as u32).to_le_bytes());
        f.extend([0, 2, 2, 5]);
        f.extend(blk);
        f
    }

    #[test]
    fn reads_a_v6_stroke_and_writes_a_pdf() {
        let s = strokes(&page()).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!((s[0].tool, s[0].width, s[0].pts[0]), (17, 2.0, (0.0, 50.0)));
        assert!(strokes(b"reMarkable .lines file, version=5          ").is_none());
        let p = pdf(&[Some(s), None]);
        let t = String::from_utf8_lossy(&p);
        assert!(t.starts_with("%PDF-1.4") && t.ends_with("%%EOF\n"));
        assert!(t.contains("/Count 2"));
    }

    #[test]
    fn orders_pages_and_drops_deleted() {
        let c = br#"{"cPages":{"pages":[{"id":"b","idx":{"value":"bb"}},{"id":"x","idx":{"value":"ab"},"deleted":{"value":1}},{"id":"a","idx":{"value":"ba"}}]}}"#;
        assert_eq!(page_ids(c), ["a", "b"]);
        assert_eq!(page_ids(br#"{"pages":["p1","p2"]}"#), ["p1", "p2"]);
    }
}
