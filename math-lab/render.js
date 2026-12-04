/* ========================================================================== *
 *  Markdown + LaTeX renderer
 *  Order matters: code fences and math are lifted out BEFORE any block or
 *  inline transform, so that `*`, `_`, `|`, `>` inside a formula or a code
 *  block can never be read as markup.  Everything is HTML-escaped exactly
 *  once, at the point it re-enters the document.
 * ========================================================================== */
const ESC = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;')
                          .replace(/>/g,'&gt;').replace(/"/g,'&quot;');

// Markdown joins soft line breaks; model answers that end in a strict
// `VERDICT:` / `P_TRUE:` block do not want that.  Toggled from the UI.
let KEEP_BREAKS = false;

function inline(s){
  s = ESC(s);
  s = s.replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>');
  s = s.replace(/__([^_\n]+)__/g,'<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*/g,'$1<em>$2</em>');
  s = s.replace(/(^|[^_\w])_([^_\n]+)_/g,'$1<em>$2</em>');
  s = s.replace(/~~([^~\n]+)~~/g,'<del>$1</del>');
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g,
                '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,
                '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  s = s.replace(/ {2,}\n/g,'<br>');
  s = s.replace(/\n/g, KEEP_BREAKS ? '<br>' : ' ');
  return s;
}

function blocks(src){
  const lines = src.split('\n');
  const out = [];
  let i = 0;
  // a line that begins a new block, so a paragraph must stop before it
  const starts = t => /^(#{1,6}\s|>\s?|[-*+]\s|\d+\.\s|-{3,}\s*$|\*{3,}\s*$|_{3,}\s*$)/.test(t);
  while (i < lines.length){
    const t = lines[i];
    if (!t.trim()){ i++; continue; }

    // a lifted code fence must stay block-level: wrapping <pre> in <p> is
    // invalid and the browser would split the paragraph around it
    if (/^\u0002F\d+\u0002$/.test(t.trim())){ out.push(t.trim()); i++; continue; }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(t)){ out.push('<hr>'); i++; continue; }

    let m = /^(#{1,6})\s+(.+?)\s*$/.exec(t);
    if (m){ const n = m[1].length; out.push(`<h${n}>${inline(m[2])}</h${n}>`); i++; continue; }

    if (/^>\s?/.test(t)){
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])){
        buf.push(lines[i].replace(/^>\s?/,'')); i++;
      }
      out.push('<blockquote>'+blocks(buf.join('\n'))+'</blockquote>');
      continue;
    }

    // table: header row followed by a |---|---| separator
    if (t.includes('|') && i+1 < lines.length &&
        /^\s*\|?[\s:|-]*-[\s:|-]*\|/.test(lines[i+1])){
      const rows = [t]; i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')){
        rows.push(lines[i]); i++;
      }
      const cells = r => r.replace(/^\s*\|/,'').replace(/\|\s*$/,'')
                           .split('|').map(c => c.trim());
      let html = '<table><thead><tr>' +
        cells(rows[0]).map(c=>`<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
      for (const r of rows.slice(1)){
        html += '<tr>' + cells(r).map(c=>`<td>${inline(c)}</td>`).join('') + '</tr>';
      }
      out.push(html+'</tbody></table>');
      continue;
    }

    // list (single level; continuation lines join the item)
    if (/^\s*([-*+]|\d+\.)\s+/.test(t)){
      const ordered = /^\s*\d+\./.test(t);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])){
        let it = lines[i].replace(/^\s*([-*+]|\d+\.)\s+/,'');
        i++;
        while (i < lines.length && lines[i].trim() &&
               !/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) && !starts(lines[i])){
          it += ' ' + lines[i].trim(); i++;
        }
        items.push(`<li>${inline(it)}</li>`);
      }
      out.push(ordered ? '<ol>'+items.join('')+'</ol>' : '<ul>'+items.join('')+'</ul>');
      continue;
    }

    const buf = [t]; i++;
    while (i < lines.length && lines[i].trim() && !starts(lines[i])){
      buf.push(lines[i]); i++;
    }
    out.push('<p>'+inline(buf.join('\n'))+'</p>');
  }
  return out.join('\n');
}

function render(raw){
  const fences = [], codes = [], maths = [];

  // 1. fenced code
  let s = String(raw).replace(/\u0002/g, '').replace(/```([\w+#.-]*)[ \t]*\n?([\s\S]*?)```/g, (m, lang, body) => {
    fences.push({lang, body});
    return `\u0002F${fences.length-1}\u0002`;
  });
  // 2. inline code
  s = s.replace(/`([^`\n]+)`/g, (m, c) => {
    codes.push(c); return `\u0002C${codes.length-1}\u0002`;
  });
  // 3. math — display forms first, then inline.  `$x$` refuses to span a newline,
  //    must hug its delimiters ($ x $ is not math), and must not sit behind a
  //    backslash.  Without the hug rule "costs $5 and $10" becomes a formula.
  s = s.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$(?![\s$])([^$\n]*?[^\s$])\$/g,
    (m, d1, d2, i1, i2) => {
      const display = d1 !== undefined || d2 !== undefined;
      const tex = d1 ?? d2 ?? i1 ?? i2;
      maths.push({tex, display});
      return `\u0002M${maths.length-1}\u0002`;
    });

  // 4. block structure (escaping happens inside inline())
  let html = blocks(s);

  // 5. put the lifted material back, escaped exactly once
  html = html.replace(/\u0002M(\d+)\u0002/g, (m, n) => {
    const x = maths[+n];
    const body = ESC(x.tex).trim();
    return x.display ? `\\[${body}\\]` : `\\(${body}\\)`;
  });
  html = html.replace(/\u0002C(\d+)\u0002/g, (m, n) => `<code>${ESC(codes[+n])}</code>`);
  html = html.replace(/\u0002F(\d+)\u0002/g, (m, n) => {
    const f = fences[+n];
    const cls = f.lang ? ` class="language-${ESC(f.lang)}"` : '';
    return `<pre><code${cls}>${ESC(f.body.replace(/\n$/,''))}</code></pre>`;
  });
  return html;
}

// MathJax 3 requires serialized typesetting and clearing before replacing DOM.
let mathQueue = Promise.resolve();
function showMathWarning() {
  const warning = document.getElementById('mjwarn');
  if (warning) { warning.hidden = false; warning.textContent = '公式渲染未就绪；当前保留 LaTeX 源码。请刷新页面。'; }
}
function typeset(el) {
  mathQueue = mathQueue.then(async () => {
    if (!el.isConnected) return;
    if (!window.MathJax?.startup?.promise) { showMathWarning(); return; }
    await MathJax.startup.promise;
    await MathJax.typesetPromise([el]);
  }).catch(showMathWarning);
  return mathQueue;
}
const revisions = new WeakMap();
function renderInto(el, source) {
  const rev = (revisions.get(el) || 0) + 1;
  revisions.set(el, rev);
  mathQueue = mathQueue.then(async () => {
    if (revisions.get(el) !== rev || !el.isConnected) return;
    const ready = window.MathJax?.startup?.promise;
    if (ready) await ready;
    if (revisions.get(el) !== rev) return;
    if (window.MathJax?.typesetClear) MathJax.typesetClear([el]);
    el.innerHTML = render(source);
    if (window.MathJax?.typesetPromise) await MathJax.typesetPromise([el]);
    else showMathWarning();
  }).catch(showMathWarning);
  return mathQueue;
}
