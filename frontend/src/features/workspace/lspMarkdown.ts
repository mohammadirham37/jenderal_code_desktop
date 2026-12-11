/** A small, safe Markdown renderer for language-server docs (hover and
 *  completion info). Builds DOM nodes with `textContent` only: no HTML from
 *  the server is interpreted, links become plain text and images are
 *  dropped, so nothing can load remote resources or navigate. */

// Underscore emphasis is left out: it would mangle snake_case names.
const INLINE = /(`+)([\s\S]*?)\1|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|!?\[([^\]]*)\]\([^)]*\)/g;

function inline(parent: HTMLElement, text: string) {
  // Common HTML tags in docs (e.g. `<br>`, `<b>`) are dropped, keeping
  // their text; anything else (`Array<string>`) stays as written.
  const clean = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:a|b|i|em|strong|p|div|span|code|pre|ul|ol|li|h[1-6]|img|sup|sub|small|kbd|details|summary)\b[^>]*>/gi, "");
  let at = 0;
  for (const m of clean.matchAll(INLINE)) {
    if (m.index! > at) parent.appendChild(document.createTextNode(clean.slice(at, m.index)));
    at = m.index! + m[0].length;
    if (m[1]) {
      const c = document.createElement("code");
      c.textContent = m[2].trim();
      parent.appendChild(c);
    } else if (m[3]) {
      const b = document.createElement("strong");
      b.textContent = m[3];
      parent.appendChild(b);
    } else if (m[4]) {
      const i = document.createElement("em");
      i.textContent = m[4];
      parent.appendChild(i);
    } else if (m[0].startsWith("!")) {
      // image: dropped
    } else {
      parent.appendChild(document.createTextNode(m[5] ?? ""));
    }
  }
  if (at < clean.length) parent.appendChild(document.createTextNode(clean.slice(at)));
}

export function renderMarkdown(md: string): HTMLElement {
  const root = document.createElement("div");
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    const text = para.join("\n").trim();
    para = [];
    if (!text) return;
    const p = document.createElement("div");
    p.className = "cm-lsp-p";
    inline(p, text);
    root.appendChild(p);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i++]);
      const pre = document.createElement("pre");
      pre.className = "cm-lsp-code";
      pre.textContent = code.join("\n");
      if (code.join("").trim()) root.appendChild(pre);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      root.appendChild(document.createElement("hr"));
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const h = document.createElement("div");
      h.className = "cm-lsp-p cm-lsp-heading";
      inline(h, heading[1]);
      root.appendChild(h);
      continue;
    }
    if (!line.trim()) flush();
    else para.push(line);
  }
  flush();
  return root;
}
