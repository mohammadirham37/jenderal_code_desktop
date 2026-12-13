//! `web_fetch`: download a web page for the model and turn HTML into
//! readable text. `web_search`: through the JenderalCode Cloud router when
//! the user is signed in (`CloudSearch`, `POST /api/desktop/search`; works on
//! networks that block DuckDuckGo, such as Internet Positif), else or when
//! that fails keyless through DuckDuckGo's HTML endpoint. Permission (approval, http(s) only) is handled by the policy
//! engine before these run.
//!
//! `web_fetch` follows redirects itself and checks every hop before
//! connecting (`check_destination`): link-local / cloud metadata,
//! unspecified and multicast addresses are never reached; loopback and
//! private ones only when the approved URL names that host itself (e.g.
//! `http://localhost:5173`), so neither a redirect from a public host nor
//! a public name resolving to a local address (DNS rebinding) gets there.
//! The request connects to the checked addresses (no second lookup, no
//! proxy).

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

/// Redirects followed by `web_fetch`; each hop is checked like the first.
const MAX_REDIRECTS: usize = 5;

pub async fn fetch(url: &str, raw: bool) -> Result<Fetched> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        bail!("only http(s) URLs can be fetched");
    }
    let approved = reqwest::Url::parse(url).context("invalid URL")?;
    let mut current = approved.clone();
    let mut redirects = 0;
    let resp = loop {
        let addrs = vet_destination(&current, &approved).await?;
        let host = current.host_str().unwrap_or_default().to_string();
        let mut builder = reqwest::Client::builder()
            .timeout(TIMEOUT)
            // Every hop is checked here, so the client follows none itself.
            .redirect(reqwest::redirect::Policy::none())
            // A proxy would resolve the host itself, bypassing the check.
            .no_proxy()
            .user_agent("Mozilla/5.0 (compatible; JenderalCode)");
        if host_ip(&current).is_none() {
            // Connect to exactly the addresses that were checked (no
            // second lookup that could answer differently).
            builder = builder.resolve_to_addrs(&host, &addrs);
        }
        let resp = builder.build()?.get(current.clone()).send().await.context("request failed")?;
        if !resp.status().is_redirection() {
            break resp;
        }
        let Some(location) = resp.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()) else {
            break resp;
        };
        if redirects == MAX_REDIRECTS {
            bail!("too many redirects (more than {MAX_REDIRECTS}) from {approved}");
        }
        let next = current.join(location).with_context(|| format!("invalid redirect from {current}"))?;
        if !matches!(next.scheme(), "http" | "https") {
            bail!("refused: {current} redirects to a non-http(s) URL");
        }
        redirects += 1;
        current = next;
    };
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

/// How a destination address may be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AddrClass {
    Public,
    /// Loopback, private (RFC 1918, fc00::/7) or CGNAT (100.64/10): only
    /// when the approved URL names that host itself.
    Local { loopback: bool },
    /// Link-local (incl. cloud metadata), unspecified, multicast,
    /// broadcast or reserved: never.
    Forbidden(&'static str),
}

/// Cloud metadata services by name (their addresses are link-local or
/// listed in `classify_ip`).
const METADATA_HOSTS: &[&str] = &[
    "metadata",
    "metadata.google.internal",
    "metadata.goog",
    "metadata.azure.internal",
    "instance-data",
    "instance-data.ec2.internal",
    "metadata.tencentyun.com",
    "100.100.100.200",
];

fn classify_ip(ip: std::net::IpAddr) -> AddrClass {
    use std::net::{IpAddr, Ipv4Addr};
    match ip {
        IpAddr::V4(v4) => classify_v4(v4),
        IpAddr::V6(v6) => {
            // IPv4 inside IPv6 (mapped, compatible, NAT64) is judged as IPv4.
            if let Some(v4) = v6.to_ipv4_mapped() {
                return classify_v4(v4);
            }
            let seg = v6.segments();
            if seg[0] == 0x64 && seg[1] == 0xff9b && seg[2..6] == [0, 0, 0, 0] {
                return classify_v4(Ipv4Addr::new((seg[6] >> 8) as u8, seg[6] as u8, (seg[7] >> 8) as u8, seg[7] as u8));
            }
            if v6.is_loopback() {
                return AddrClass::Local { loopback: true };
            }
            if v6.is_unspecified() {
                return AddrClass::Forbidden("an unspecified address");
            }
            if seg[0..6] == [0, 0, 0, 0, 0, 0] {
                // Deprecated IPv4-compatible form (::a.b.c.d).
                return classify_v4(Ipv4Addr::new((seg[6] >> 8) as u8, seg[6] as u8, (seg[7] >> 8) as u8, seg[7] as u8));
            }
            if v6.is_multicast() {
                return AddrClass::Forbidden("a multicast address");
            }
            if seg[0] & 0xffc0 == 0xfe80 {
                return AddrClass::Forbidden("a link-local address");
            }
            // AWS's IPv6 metadata endpoint (inside fc00::/7).
            if seg == [0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254] {
                return AddrClass::Forbidden("a cloud metadata address");
            }
            if seg[0] & 0xfe00 == 0xfc00 {
                return AddrClass::Local { loopback: false };
            }
            AddrClass::Public
        }
    }
}

fn classify_v4(ip: std::net::Ipv4Addr) -> AddrClass {
    let o = ip.octets();
    if o == [169, 254, 169, 254] || o == [100, 100, 100, 200] {
        return AddrClass::Forbidden("a cloud metadata address");
    }
    if ip.is_link_local() {
        return AddrClass::Forbidden("a link-local address");
    }
    if o[0] == 0 {
        return AddrClass::Forbidden("an unspecified address");
    }
    if ip.is_multicast() || ip.is_broadcast() || o[0] >= 240 {
        return AddrClass::Forbidden("a multicast or reserved address");
    }
    if ip.is_loopback() {
        return AddrClass::Local { loopback: true };
    }
    if ip.is_private() || (o[0] == 100 && (o[1] & 0xc0) == 64) {
        return AddrClass::Local { loopback: false };
    }
    AddrClass::Public
}

/// The URL's host when it is an IP address literal.
fn host_ip(url: &reqwest::Url) -> Option<std::net::IpAddr> {
    let host = url.host_str()?;
    host.trim_start_matches('[').trim_end_matches(']').parse().ok()
}

/// `localhost` and its subdomains, which resolve to loopback by definition.
fn is_localhost_name(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    host == "localhost" || host.ends_with(".localhost")
}

/// Whether `url` names a local host itself (`localhost`, or a loopback /
/// private address literal) rather than a name that happens to resolve
/// to one.
fn names_local_host(url: &reqwest::Url) -> Option<bool> {
    if is_localhost_name(url.host_str()?) {
        return Some(true);
    }
    match classify_ip(host_ip(url)?) {
        AddrClass::Local { loopback } => Some(loopback),
        _ => None,
    }
}

/// Check the addresses `url` resolves to. `approved` is the URL the user
/// (or a grant) allowed: local addresses are only reachable when it names
/// that local host itself, and a redirect may only stay on it (or, for a
/// loopback URL, move to another loopback name).
fn check_destination(url: &reqwest::Url, approved: &reqwest::Url, addrs: &[std::net::IpAddr]) -> Result<()> {
    let host = url.host_str().unwrap_or_default();
    if METADATA_HOSTS.contains(&host.trim_end_matches('.').to_ascii_lowercase().as_str()) {
        bail!("refused: {host} is a cloud metadata service");
    }
    if addrs.is_empty() {
        bail!("could not resolve {host}");
    }
    let approved_local = names_local_host(approved);
    let same_host = url.host_str() == approved.host_str();
    for ip in addrs {
        match classify_ip(*ip) {
            AddrClass::Public => {}
            AddrClass::Forbidden(what) => bail!("refused: {host} is {what} ({ip}); web_fetch never reaches it"),
            AddrClass::Local { loopback } => {
                let allowed = match approved_local {
                    Some(_) if same_host => names_local_host(url).is_some(),
                    // A loopback URL may redirect to another loopback name.
                    Some(true) => loopback && names_local_host(url) == Some(true),
                    _ => false,
                };
                if !allowed {
                    if same_host {
                        bail!(
                            "refused: {host} resolves to a local or private address ({ip}); web_fetch reaches local \
                             addresses only through a URL that names them directly, e.g. http://localhost:5173"
                        );
                    }
                    bail!("refused: redirect from {approved} to {url}, a local or private address ({ip})");
                }
            }
        }
    }
    Ok(())
}

/// Resolve `url`'s host once and check every address (see
/// `check_destination`); the request then connects to exactly these.
async fn vet_destination(url: &reqwest::Url, approved: &reqwest::Url) -> Result<Vec<std::net::SocketAddr>> {
    let host = url.host_str().context("the URL has no host")?;
    let port = url.port_or_known_default().unwrap_or(80);
    if METADATA_HOSTS.contains(&host.trim_end_matches('.').to_ascii_lowercase().as_str()) {
        bail!("refused: {host} is a cloud metadata service");
    }
    let addrs: Vec<std::net::SocketAddr> = match host_ip(url) {
        Some(ip) => vec![std::net::SocketAddr::new(ip, port)],
        None => tokio::net::lookup_host((host, port))
            .await
            .with_context(|| format!("could not resolve {host}"))?
            .collect(),
    };
    let ips: Vec<std::net::IpAddr> = addrs.iter().map(|a| a.ip()).collect();
    check_destination(url, approved, &ips)?;
    Ok(addrs)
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

/// The JenderalCode Cloud router's search endpoint and the device token.
#[derive(Clone)]
pub struct CloudSearch {
    /// Router origin, e.g. `https://chat.jenderalpanel.com` (no `/v1`).
    pub base: String,
    pub token: String,
}

impl std::fmt::Debug for CloudSearch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CloudSearch").field("base", &self.base).finish_non_exhaustive()
    }
}

impl CloudSearch {
    /// From the Cloud provider's base URL (`…/v1`) and its token.
    pub fn new(provider_base_url: &str, token: String) -> Option<Self> {
        let base = provider_base_url.trim().trim_end_matches('/');
        let base = base.strip_suffix("/v1").unwrap_or(base).trim_end_matches('/');
        let ok = base.starts_with("https://") || base.starts_with("http://127.0.0.1") || base.starts_with("http://localhost");
        (ok && !token.trim().is_empty()).then(|| Self { base: base.to_string(), token })
    }
}

/// Search through the Cloud router when available, falling back to
/// DuckDuckGo; when both fail the error names both causes.
pub async fn search_any(cloud: Option<&CloudSearch>, query: &str, max: usize) -> Result<Vec<SearchResult>> {
    let query = query.trim();
    if query.is_empty() {
        bail!("the search query is empty");
    }
    let Some(cloud) = cloud else {
        return search(query, max).await.map_err(explain_search_error);
    };
    let cloud_err = match search_cloud(cloud, query, max).await {
        Ok(r) => return Ok(r),
        Err(e) => e,
    };
    match search(query, max).await {
        Ok(r) => Ok(r),
        Err(e) => {
            let e = explain_search_error(e);
            bail!("web search failed. JenderalCode Cloud search: {cloud_err:#}. DuckDuckGo: {e:#}")
        }
    }
}

/// `POST {base}/api/desktop/search` with the device token.
pub async fn search_cloud(cloud: &CloudSearch, query: &str, max: usize) -> Result<Vec<SearchResult>> {
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("JenderalCode-Desktop")
        .build()?;
    let body = serde_json::json!({ "query": query, "count": max.min(10) });
    let resp = client
        .post(format!("{}/api/desktop/search", cloud.base))
        .bearer_auth(&cloud.token)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body.to_string())
        .send()
        .await
        .context("could not reach the JenderalCode Cloud search")?;
    let status = resp.status();
    let bytes = resp.bytes().await.context("reading search results")?;
    let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap_or_default();
    if !status.is_success() {
        let msg = value
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| format!("HTTP {status}"));
        bail!("{msg}");
    }
    Ok(parse_cloud_results(&value, max))
}

/// `{"results":[{"title","url","snippet"}]}`; http(s) URLs only.
pub fn parse_cloud_results(value: &serde_json::Value, max: usize) -> Vec<SearchResult> {
    let mut out: Vec<SearchResult> = Vec::new();
    for r in value.get("results").and_then(|v| v.as_array()).into_iter().flatten() {
        if out.len() >= max {
            break;
        }
        let s = |k: &str| r.get(k).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let url = s("url");
        if !(url.starts_with("https://") || url.starts_with("http://")) || out.iter().any(|o| o.url == url) {
            continue;
        }
        let title = s("title");
        out.push(SearchResult { title: if title.is_empty() { url.clone() } else { title }, url, snippet: s("snippet") });
    }
    out
}

/// A clearer message when the network blocks DuckDuckGo (Internet Positif
/// answers with its own, invalid certificate).
fn explain_search_error(e: anyhow::Error) -> anyhow::Error {
    let text = format!("{e:#}").to_lowercase();
    if text.contains("certificate") || text.contains("internetpositif") || text.contains("tls") || text.contains("ssl") {
        return anyhow::anyhow!(
            "DuckDuckGo could not be reached securely: this network appears to block it (e.g. Internet Positif). \
             Sign in to JenderalCode Cloud AI to search through it, or use web_fetch on a known URL"
        );
    }
    e
}

/// Search the web through DuckDuckGo; at most `max` results.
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
    fn cloud_search_results_and_base_url() {
        let v = serde_json::json!({"results": [
            {"title": "Go", "url": "https://go.dev", "snippet": "s"},
            {"title": "", "url": "https://example.com/a"},
            {"title": "bad", "url": "javascript:alert(1)"},
            {"title": "dup", "url": "https://go.dev"}
        ]});
        let r = parse_cloud_results(&v, 10);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0], SearchResult { title: "Go".into(), url: "https://go.dev".into(), snippet: "s".into() });
        assert_eq!(r[1].title, "https://example.com/a");
        assert_eq!(parse_cloud_results(&v, 1).len(), 1);
        assert!(parse_cloud_results(&serde_json::json!({}), 5).is_empty());

        let c = CloudSearch::new("https://chat.example.com/v1/", "jr-x".into()).unwrap();
        assert_eq!(c.base, "https://chat.example.com");
        assert!(CloudSearch::new("https://chat.example.com/v1", " ".into()).is_none());
        assert!(CloudSearch::new("http://evil.example/v1", "jr-x".into()).is_none());
        assert!(!format!("{c:?}").contains("jr-x"));
    }

    #[test]
    fn blocked_duckduckgo_gets_a_clear_message() {
        let e = explain_search_error(anyhow::anyhow!("search request failed: invalid peer certificate: Expired"));
        assert!(format!("{e}").contains("Internet Positif"));
        let e = explain_search_error(anyhow::anyhow!("HTTP 500"));
        assert_eq!(format!("{e}"), "HTTP 500");
    }

    #[tokio::test]
    async fn cloud_search_reports_the_router_error() {
        let body = r#"{"error":{"code":"rate_limited","message":"batas pencarian web tercapai"}}"#;
        let port = serve(format!(
            "HTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        ))
        .await;
        let c = CloudSearch::new(&format!("http://127.0.0.1:{port}/v1"), "jr-x".into()).unwrap();
        let e = search_cloud(&c, "q", 5).await.unwrap_err();
        assert_eq!(format!("{e}"), "batas pencarian web tercapai");
    }

    #[tokio::test]
    async fn cloud_search_returns_results() {
        let body = r#"{"query":"q","backend":"fake","results":[{"title":"Go","url":"https://go.dev","snippet":"s"}]}"#;
        let port = serve(format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        ))
        .await;
        let c = CloudSearch::new(&format!("http://127.0.0.1:{port}/v1"), "jr-x".into()).unwrap();
        let r = search_any(Some(&c), "q", 5).await.unwrap();
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].url, "https://go.dev");
    }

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

    fn url(s: &str) -> reqwest::Url {
        reqwest::Url::parse(s).unwrap()
    }

    #[test]
    fn addresses_are_classified() {
        let c = |s: &str| classify_ip(s.parse().unwrap());
        for public in ["93.184.216.34", "8.8.8.8", "2606:4700::1111", "100.128.0.1", "172.32.0.1"] {
            assert_eq!(c(public), AddrClass::Public, "{public}");
        }
        for lo in ["127.0.0.1", "127.9.9.9", "::1", "::ffff:127.0.0.1"] {
            assert_eq!(c(lo), AddrClass::Local { loopback: true }, "{lo}");
        }
        for private in ["10.0.0.1", "172.16.5.4", "192.168.1.1", "100.64.0.1", "100.127.255.254", "fd12::1", "fc00::5"] {
            assert_eq!(c(private), AddrClass::Local { loopback: false }, "{private}");
        }
        for never in [
            "169.254.169.254", "169.254.1.1", "100.100.100.200", "fe80::1", "fd00:ec2::254", "::ffff:169.254.169.254",
            "64:ff9b::a9fe:a9fe", "0.0.0.0", "::", "224.0.0.1", "255.255.255.255", "ff02::1", "240.0.0.1",
        ] {
            assert!(matches!(c(never), AddrClass::Forbidden(_)), "{never}");
        }
    }

    #[test]
    fn local_addresses_need_a_url_that_names_them() {
        let ip = |s: &str| -> std::net::IpAddr { s.parse().unwrap() };
        let ok = |u: &str, approved: &str, a: &[&str]| {
            check_destination(&url(u), &url(approved), &a.iter().map(|s| ip(s)).collect::<Vec<_>>())
        };
        // The agent fetching a local dev server on purpose.
        assert!(ok("http://localhost:5173/", "http://localhost:5173/", &["127.0.0.1"]).is_ok());
        assert!(ok("http://127.0.0.1:8080/x", "http://127.0.0.1:8080/", &["127.0.0.1"]).is_ok());
        assert!(ok("http://192.168.1.20/", "http://192.168.1.20/", &["192.168.1.20"]).is_ok());
        // Loopback may redirect to another loopback name, private hosts not.
        assert!(ok("http://127.0.0.1:5173/", "http://localhost:5173/", &["127.0.0.1"]).is_ok());
        assert!(ok("http://192.168.1.21/", "http://192.168.1.20/", &["192.168.1.21"]).is_err());
        // Public everywhere is fine, also after a local start.
        assert!(ok("https://example.com/", "https://example.com/", &["93.184.216.34"]).is_ok());
        assert!(ok("https://example.com/", "http://localhost:3000/", &["93.184.216.34"]).is_ok());

        // DNS rebinding: a public name resolving to a local address.
        let e = ok("https://evil.example/", "https://evil.example/", &["93.184.216.34", "127.0.0.1"]).unwrap_err();
        assert!(e.to_string().contains("names them directly"), "{e}");
        // Redirect from a public host to a local one.
        let e = ok("http://localhost:6379/", "https://evil.example/", &["127.0.0.1"]).unwrap_err();
        assert!(e.to_string().contains("refused: redirect from https://evil.example/"), "{e}");
        assert!(ok("http://10.0.0.5/", "https://evil.example/", &["10.0.0.5"]).is_err());
        // Metadata: never, even when named directly.
        let e = ok("http://169.254.169.254/latest/meta-data/", "http://169.254.169.254/latest/meta-data/", &["169.254.169.254"])
            .unwrap_err();
        assert!(e.to_string().contains("cloud metadata"), "{e}");
        let e = ok("http://metadata.google.internal/", "http://metadata.google.internal/", &["8.8.8.8"]).unwrap_err();
        assert!(e.to_string().contains("cloud metadata service"), "{e}");
        assert!(ok("http://[fe80::1]/", "http://[fe80::1]/", &["fe80::1"]).is_err());
        // Odd IPv4 spellings are normalised by the URL parser.
        assert_eq!(host_ip(&url("http://2130706433/")), Some(ip("127.0.0.1")));
        assert_eq!(host_ip(&url("http://0xa9.0xfe.0xa9.0xfe/")), Some(ip("169.254.169.254")));
    }

    /// A one-shot HTTP server on 127.0.0.1 answering every request with
    /// `response`.
    async fn serve(response: String) -> u16 {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let response = response.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = sock.read(&mut buf).await;
                    let _ = sock.write_all(response.as_bytes()).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        port
    }

    fn redirect_to(location: &str) -> String {
        format!("HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
    }

    #[tokio::test]
    async fn redirects_are_checked_hop_by_hop() {
        let page = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello";
        let target = serve(page.into()).await;
        // A local URL the agent names itself works.
        let f = fetch(&format!("http://127.0.0.1:{target}/"), true).await.unwrap();
        assert_eq!(f.text, "hello");
        // Redirect on loopback (to another loopback name) is followed.
        let hop = serve(redirect_to(&format!("http://localhost:{target}/x"))).await;
        let f = fetch(&format!("http://127.0.0.1:{hop}/"), true).await.unwrap();
        assert_eq!((f.text.as_str(), f.final_url.as_str()), ("hello", format!("http://localhost:{target}/x").as_str()));
        // Redirects to metadata or a private address are refused before
        // connecting.
        let meta = serve(redirect_to("http://169.254.169.254/latest/meta-data/")).await;
        let e = fetch(&format!("http://127.0.0.1:{meta}/"), true).await.err().unwrap();
        assert!(e.to_string().contains("cloud metadata"), "{e}");
        let private = serve(redirect_to("http://10.255.255.1/admin")).await;
        let e = fetch(&format!("http://127.0.0.1:{private}/"), true).await.err().unwrap();
        assert!(e.to_string().contains("refused: redirect from"), "{e}");
        let e = fetch("http://169.254.169.254/latest/meta-data/", true).await.err().unwrap();
        assert!(e.to_string().contains("cloud metadata"), "{e}");
    }
}
