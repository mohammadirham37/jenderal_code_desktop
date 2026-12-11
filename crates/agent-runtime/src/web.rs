//! `web_fetch`: download a web page for the model and turn HTML into
//! readable text. `web_search`: keyless search through DuckDuckGo's HTML
//! endpoint. Permission (approval, http(s) only) is handled by the policy
//! engine before these run.

use anyhow::{bail, Context, Result};
use futures::StreamExt;
use regex::Regex;
use std::sync::OnceLock;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_BODY_BYTES: usize = 5 * 1024 * 1024;

pub struct Fetched {
    pub final_url: String,
    pub content_type: String,
    pub text: String,
    pub bytes: usize,
}

pub async fn fetch(url: &str, raw: bool) -> Result<Fetched> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        bail!("only http(s) URLs can be fetched");
    }
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (compatible; JenderalCode)")
        .build()?;
    let resp = client.get(url).send().await.context("request failed")?;
    let status = resp.status();
    let final_url = resp.url().to_string();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !status.is_success() {
        bail!("HTTP {status} for {final_url}");
    }
    let textual = content_type.is_empty()
        || content_type.starts_with("text/")
        || ["json", "xml", "javascript", "yaml", "markdown"].iter().any(|t| content_type.contains(t));
    if !textual {
        bail!("{final_url} is not a text page ({content_type})");
    }
    let mut body = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.context("reading response")?;
        if body.len() + chunk.len() > MAX_BODY_BYTES {
            body.extend_from_slice(&chunk[..MAX_BODY_BYTES - body.len()]);
            break;
        }
        body.extend_from_slice(&chunk);
    }
    let bytes = body.len();
    let body = String::from_utf8_lossy(&body).into_owned();
    let is_html = content_type.contains("html") || (content_type.is_empty() && body.trim_start().starts_with('<'));
    let text = if is_html && !raw { html_to_text(&body) } else { body };
    Ok(Fetched { final_url, content_type, text, bytes })
}

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("valid regex"))
}

/// Readable text from HTML: drops scripts/styles/navigation chrome, keeps
/// headings, list items, links (as `text (url)`) and code blocks.
pub fn html_to_text(html: &str) -> String {
    static DROP: OnceLock<Regex> = OnceLock::new();
    static COMMENT: OnceLock<Regex> = OnceLock::new();
    static HEADING: OnceLock<Regex> = OnceLock::new();
    static LINK: OnceLock<Regex> = OnceLock::new();
    static BLOCK: OnceLock<Regex> = OnceLock::new();
    static LI: OnceLock<Regex> = OnceLock::new();
    static TAG: OnceLock<Regex> = OnceLock::new();
    static ENTITY: OnceLock<Regex> = OnceLock::new();
    static SPACES: OnceLock<Regex> = OnceLock::new();
    static BLANKS: OnceLock<Regex> = OnceLock::new();

    let s = re(&COMMENT, r"(?s)<!--.*?-->").replace_all(html, "");
    let s = re(&DROP, r"(?is)<(script|style|noscript|svg|head|nav|footer|iframe|template)\b[^>]*>.*?</(script|style|noscript|svg|head|nav|footer|iframe|template)>")
        .replace_all(&s, "");
    let s = re(&HEADING, r"(?is)<h([1-6])\b[^>]*>(.*?)</h[1-6]>").replace_all(&s, |c: &regex::Captures| {
        let level = c[1].parse::<usize>().unwrap_or(1);
        format!("\n\n{} {}\n\n", "#".repeat(level), c[2].trim())
    });
    let s = re(&LINK, r#"(?is)<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>(.*?)</a>"#).replace_all(&s, |c: &regex::Captures| {
        let href = &c[1];
        let text = c[2].trim();
        if href.starts_with('#') || href.starts_with("javascript:") || text.is_empty() {
            text.to_string()
        } else {
            format!("{text} ({href})")
        }
    });
    let s = re(&LI, r"(?i)<li\b[^>]*>").replace_all(&s, "\n- ");
    let s = re(&BLOCK, r"(?i)<(br|/p|p|/div|div|/tr|tr|/ul|/ol|/table|pre|/pre|/section|/article|/header|/blockquote)\b[^>]*>")
        .replace_all(&s, "\n");
    let s = re(&TAG, r"(?s)<[^>]+>").replace_all(&s, "");
    let s = re(&ENTITY, r"&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);").replace_all(&s, |c: &regex::Captures| {
        let e = &c[1];
        let decoded = match e {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            _ if e.starts_with("#x") => u32::from_str_radix(&e[2..], 16).ok().and_then(char::from_u32),
            _ if e.starts_with('#') => e[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        decoded.map(String::from).unwrap_or_else(|| c[0].to_string())
    });
    let s = re(&SPACES, r"[ \t\x0B\f\r]+").replace_all(&s, " ");
    let lines: Vec<&str> = s.lines().map(str::trim).collect();
    let joined = lines.join("\n");
    re(&BLANKS, r"\n{3,}").replace_all(&joined, "\n\n").trim().to_string()
}

/// DuckDuckGo's script-free results page (no API key needed).
const SEARCH_URL: &str = "https://html.duckduckgo.com/html/";
pub const SEARCH_DEFAULT_RESULTS: usize = 8;
pub const SEARCH_MAX_RESULTS: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

/// Search the web; at most `max` results.
pub async fn search(query: &str, max: usize) -> Result<Vec<SearchResult>> {
    let query = query.trim();
    if query.is_empty() {
        bail!("the search query is empty");
    }
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(3))
        .user_agent("Mozilla/5.0 (compatible; JenderalCode)")
        .build()?;
    let url = format!("{SEARCH_URL}?q={}", url_encode(query));
    let resp = client.get(&url).send().await.context("search request failed")?;
    let status = resp.status();
    if !status.is_success() {
        bail!("the search engine answered HTTP {status}; try again later or use web_fetch on a known URL");
    }
    let mut body = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        body.extend_from_slice(&chunk.context("reading search results")?);
        if body.len() > MAX_BODY_BYTES {
            break;
        }
    }
    let html = String::from_utf8_lossy(&body);
    let results = parse_search_results(&html, max);
    if results.is_empty() && html.contains("anomaly") {
        bail!("the search engine refused the request (rate limited); try again later");
    }
    Ok(results)
}

/// Results from a DuckDuckGo HTML page: each result's title link
/// (`a.result__a`) and snippet (`.result__snippet`). Redirect wrappers
/// (`/l/?uddg=<target>`) are unwrapped; ads (`/y.js`) are skipped.
pub fn parse_search_results(html: &str, max: usize) -> Vec<SearchResult> {
    static TITLE: OnceLock<Regex> = OnceLock::new();
    static SNIPPET: OnceLock<Regex> = OnceLock::new();
    let title_re = re(&TITLE, r#"(?is)<a\b([^>]*\bclass\s*=\s*["'][^"']*\bresult__a\b[^"']*["'][^>]*)>(.*?)</a>"#);
    let snippet_re = re(
        &SNIPPET,
        r#"(?is)<(a|div|span|td)\b[^>]*\bclass\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>(.*?)</(?:a|div|span|td)>"#,
    );
    let titles: Vec<_> = title_re.captures_iter(html).collect();
    let mut out: Vec<SearchResult> = Vec::new();
    for (i, cap) in titles.iter().enumerate() {
        if out.len() >= max {
            break;
        }
        let Some(url) = attr(&cap[1], "href").and_then(|h| result_url(&h)) else { continue };
        if out.iter().any(|r| r.url == url) {
            continue;
        }
        // The snippet sits between this title and the next one.
        let start = cap.get(0).map_or(0, |m| m.end());
        let end = titles.get(i + 1).and_then(|c| c.get(0)).map_or(html.len(), |m| m.start());
        let snippet = snippet_re.captures(&html[start..end]).map(|c| inline_text(&c[2])).unwrap_or_default();
        let title = inline_text(&cap[2]);
        out.push(SearchResult { title: if title.is_empty() { url.clone() } else { title }, url, snippet });
    }
    out
}

/// A compact numbered list for the model.
pub fn format_results(query: &str, results: &[SearchResult]) -> String {
    if results.is_empty() {
        return format!("No results for \"{query}\". Try other words.");
    }
    let mut out = format!("Search results for \"{query}\":\n");
    for (i, r) in results.iter().enumerate() {
        out.push_str(&format!("\n{}. {}\n   {}\n", i + 1, r.title, r.url));
        if !r.snippet.is_empty() {
            out.push_str(&format!("   {}\n", r.snippet));
        }
    }
    out.push_str("\nUse web_fetch on a result URL to read the page.");
    out
}

fn attr(attrs: &str, name: &str) -> Option<String> {
    static ATTR: OnceLock<Regex> = OnceLock::new();
    re(&ATTR, r#"(?is)\b([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')"#)
        .captures_iter(attrs)
        .find(|c| c[1].eq_ignore_ascii_case(name))
        .and_then(|c| c.get(2).or(c.get(3)).map(|m| decode_entities(m.as_str())))
}

/// The real target of a result link: DuckDuckGo wraps results in
/// `//duckduckgo.com/l/?uddg=<encoded url>&rut=…`. Ads and anything that is
/// not http(s) are dropped.
fn result_url(href: &str) -> Option<String> {
    let href = href.trim();
    let target = if href.contains("duckduckgo.com/l/") || href.starts_with("/l/") {
        let query = href.split_once('?')?.1;
        percent_decode(query.split('&').find_map(|kv| kv.strip_prefix("uddg="))?)
    } else {
        href.to_string()
    };
    let target = if target.starts_with("//") { format!("https:{target}") } else { target };
    let http = target.starts_with("http://") || target.starts_with("https://");
    (http && !target.contains("duckduckgo.com/y.js")).then_some(target)
}

/// Text of an inline HTML fragment, on one line.
fn inline_text(html: &str) -> String {
    static TAG: OnceLock<Regex> = OnceLock::new();
    let s = re(&TAG, r"(?s)<[^>]+>").replace_all(html, "");
    decode_entities(&s).split_whitespace().collect::<Vec<_>>().join(" ")
}

fn decode_entities(s: &str) -> String {
    static ENTITY: OnceLock<Regex> = OnceLock::new();
    re(&ENTITY, r"&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);")
        .replace_all(s, |c: &regex::Captures| {
            let e = &c[1];
            let decoded = match e {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                _ if e.starts_with("#x") => u32::from_str_radix(&e[2..], 16).ok().and_then(char::from_u32),
                _ if e.starts_with('#') => e[1..].parse().ok().and_then(char::from_u32),
                _ => None,
            };
            decoded.map(String::from).unwrap_or_else(|| c[0].to_string())
        })
        .into_owned()
}

/// Percent-encode a query-string value (form encoding).
fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| s.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match (bytes[i], hex) {
            (_, Some(b)) => {
                out.push(b);
                i += 3;
            }
            (b'+', _) => {
                out.push(b' ');
                i += 1;
            }
            (b, _) => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A small synthetic page in the shape of DuckDuckGo's HTML results.
    const SEARCH_FIXTURE: &str = r#"<html><body>
      <div class="result results_links result--ad">
        <h2 class="result__title"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=x.com&amp;u3=1">Sponsored thing</a></h2>
        <a class="result__snippet" href="https://duckduckgo.com/y.js?x">Buy now</a>
      </div>
      <div class="result results_links web-result">
        <h2 class="result__title">
          <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fdocs.example.dev%2Ftokio%2Fselect.html&amp;rut=abc">select in <b>tokio</b> - Rust</a>
        </h2>
        <a class="result__url" href="//duckduckgo.com/l/?uddg=x">docs.example.dev/tokio</a>
        <a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">Waits on several branches, returning when the <b>first</b> completes &amp; cancels the rest.</a>
      </div>
      <div class="result results_links web-result">
        <h2 class="result__title"><a class="result__a" href="https://example.org/tutorial/select">Select | Tutorial</a></h2>
      </div>
      <div class="result web-result">
        <h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fq%3D1%2B2&amp;rut=z">Third &#8211; example</a></h2>
        <div class="result__snippet">Plain   snippet
          text</div>
      </div>
    </body></html>"#;

    #[test]
    fn search_results_are_parsed_from_html() {
        let results = parse_search_results(SEARCH_FIXTURE, 10);
        assert_eq!(results.len(), 3, "{results:#?}");
        assert_eq!(results[0].title, "select in tokio - Rust");
        assert_eq!(results[0].url, "https://docs.example.dev/tokio/select.html");
        assert_eq!(results[0].snippet, "Waits on several branches, returning when the first completes & cancels the rest.");
        assert_eq!(results[1].url, "https://example.org/tutorial/select");
        assert_eq!(results[1].snippet, "", "no snippet borrowed from the next result");
        assert_eq!(results[2].title, "Third \u{2013} example");
        assert_eq!(results[2].url, "https://example.com/a?q=1+2");
        assert_eq!(results[2].snippet, "Plain snippet text");
        assert_eq!(parse_search_results(SEARCH_FIXTURE, 1).len(), 1);

        let text = format_results("tokio select", &results);
        assert!(text.starts_with("Search results for \"tokio select\":"), "{text}");
        assert!(text.contains("\n1. select in tokio - Rust\n   https://docs.example.dev/"), "{text}");
        assert!(text.contains("3. Third"));
        assert!(format_results("x", &[]).contains("No results"));
    }

    #[test]
    fn query_encoding_round_trips() {
        assert_eq!(url_encode("a b&c/é"), "a+b%26c%2F%C3%A9");
        assert_eq!(percent_decode("a+b%26c%2F%C3%A9"), "a b&c/é");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz"), "%zz");
    }

    /// `cargo test -p jcode-agent-runtime live_web_search -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn live_web_search() {
        let results = search("rust programming language", 5).await.unwrap();
        println!("{}", format_results("rust programming language", &results));
        assert!(!results.is_empty());
        assert!(results.iter().all(|r| r.url.starts_with("http")));
    }

    #[test]
    fn html_becomes_readable_text() {
        let html = r#"<html><head><title>T</title><style>p{}</style></head><body>
            <nav>menu</nav>
            <h1>Pricing</h1>
            <p>Model &amp; price: <b>$1</b>&nbsp;per&#32;token</p>
            <ul><li>One</li><li><a href="https://x.dev/a">Docs</a></li></ul>
            <script>alert(1)</script><!-- hidden -->
            </body></html>"#;
        let t = html_to_text(html);
        assert!(t.contains("# Pricing"), "{t}");
        assert!(t.contains("Model & price: $1 per token"), "{t}");
        assert!(t.contains("- One"));
        assert!(t.contains("Docs (https://x.dev/a)"));
        for gone in ["menu", "alert", "hidden", "p{}", "<"] {
            assert!(!t.contains(gone), "{gone} in {t}");
        }
    }

    #[tokio::test]
    async fn rejects_non_http_urls() {
        assert!(fetch("file:///etc/passwd", false).await.is_err());
    }
}
