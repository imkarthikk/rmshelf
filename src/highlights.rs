//! "<Book> — Highlights": one deterministic PDF of an EPUB's highlights (web reader and tablet),
//! laid out for the reMarkable's portrait page with the PDF built-in fonts.
use crate::notebook::{pdf_str, winansi, write};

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
    fn text(&mut self, f: F, size: f32, grey: f32, track: f32, x: f32, base: f32, s: &str) {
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
        self.text(F::Sans, 8.0, 0.45, 0.0, x, H - 30.0, &n);
        self.pages.push(std::mem::take(&mut self.c));
    }

    /// Ends this page and starts the next with a running head.
    fn new_page(&mut self) {
        self.end_page();
        let t = fit(F::Sans, 7.5, &self.title, RIGHT - LEFT);
        self.text(F::Sans, 7.5, 0.5, 0.3, LEFT, 36.0, &t);
        self.y = TOP;
    }

    fn room(&self, h: f32) -> bool {
        self.y + h <= BOTTOM
    }

    /// One line in a box of height `lead`, on a new page if this one is full. Returns its baseline.
    fn line(&mut self, f: F, size: f32, lead: f32, grey: f32, track: f32, x: f32, s: &str) -> f32 {
        if !self.room(lead) {
            self.new_page();
        }
        let base = self.y + (lead + size) / 2.0 - size * 0.22;
        self.text(f, size, grey, track, x, base, s);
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
    d.text(F::Sans, 7.5, 0.45, 1.6, LEFT, 66.0, "HIGHLIGHTS");
    let mut base = 66.0 + 4.0;
    for l in wrap(F::Bold, 22.0, &title, RIGHT - LEFT) {
        base += 26.0;
        d.text(F::Bold, 22.0, 0.0, 0.0, LEFT, base, &l);
    }
    if !author.is_empty() {
        base += 20.0;
        let a = fit(F::Italic, 12.5, &author, RIGHT - LEFT);
        d.text(F::Italic, 12.5, 0.3, 0.0, LEFT, base, &a);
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
    d.text(F::Sans, 8.0, 0.4, 0.0, LEFT, base, &summary);
    // a legend when the colours mean something to tell apart
    let used: Vec<_> = COLORS
        .iter()
        .filter(|(c, _)| items.iter().any(|i| i.color == *c))
        .collect();
    if used.len() > 1 {
        let mut x = RIGHT;
        for (c, name) in used.iter().rev() {
            x -= width(F::Sans, 8.0, name);
            d.text(F::Sans, 8.0, 0.4, 0.0, x, base, name);
            x -= 8.0;
            mark(&mut d.c, c, x, base - 7.5, base + 1.0);
            x -= 12.0;
        }
    }
    d.y = base + 30.0;

    let both = items.iter().any(|i| i.page.is_none()) && items.iter().any(|i| i.page.is_some());
    let mut section = None;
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
        let label = it.page.map(|p| format!("PAGE {p}"));
        let lead_in = head.map_or(0.0, |_| 26.0)
            + label.as_ref().map_or(0.0, |_| 13.0)
            + Q.1 * quote.len().min(3) as f32;
        if !d.room(lead_in) {
            d.new_page();
        }
        if let Some(h) = head {
            d.line(F::Sans, 7.5, 16.0, 0.45, 1.6, LEFT, h);
            d.y += 10.0;
        }
        if let Some(l) = &label {
            d.line(F::Sans, 7.0, 13.0, 0.5, 1.0, TEXT, l);
        }
        let mut top = d.y + (Q.1 - Q.0) / 2.0;
        let mut pages = d.pages.len();
        let mut last = 0.0;
        for l in &quote {
            let b = d.line(F::Roman, Q.0, Q.1, 0.0, 0.0, TEXT, l);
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
                d.line(F::Italic, N.0, N.1, 0.28, 0.0, TEXT, l);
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
}
