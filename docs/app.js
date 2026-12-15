"use strict";

// ---------------------------------------------------------------------------
// The shared task prompt (kept in sync with tasks/event-card.txt in the repo).
// ---------------------------------------------------------------------------
const PROMPT = `Build a polished, responsive event card for a fictional venue. On a light background, use a dark blue accent, readable typography, and deliberate spacing. On desktop arrange the event information and its date badge side by side. On small screens stack them without horizontal overflow.

Use the following exact visible text:
- Heading: Night at the Observatory
- Date badge: 18 OCT
- Location: North Ridge Observatory
- Primary action: Reserve a seat
- Expandable section: What to bring
- Expanded content: Bring a warm layer and a red torch.

Use a native link or button for the primary action, with id="reserve", and give it a visible hover and keyboard-focus treatment. Use a native <details id="packing"> with a <summary> for the expandable section, closed initially. The page must include a mobile viewport meta tag.

Return one complete HTML document, starting with <!doctype html>, as your entire final response. Embed all styling in <style> or style attributes. Use plain CSS or embedded, precompiled utility CSS. Use system fonts, no JavaScript, no animations, no external assets, no network requests, and no build step.`;

// ---------------------------------------------------------------------------
// Raw CSS scanning (keeps declarations exactly as written, shorthands intact)
// ---------------------------------------------------------------------------

function parseDecls(block) {
  const decls = [];
  for (const part of block.split(";")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const prop = part.slice(0, idx).trim();
    let value = part.slice(idx + 1).trim();
    if (!prop || !value) continue;
    let important = false;
    const imp = value.match(/\s*!\s*important\s*$/i);
    if (imp) { important = true; value = value.slice(0, imp.index).trim(); }
    decls.push({ prop, value, important });
  }
  return decls;
}

function parseRawRules(cssText) {
  const css = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = []; // { selector, decls, state, order }
  let order = 0;

  function scan(from, nested) {
    let i = from;
    while (i < css.length) {
      const brace = css.indexOf("{", i);
      if (brace < 0) break;
      const head = css.slice(i, brace).trim();
      let depth = 1;
      let j = brace + 1;
      while (j < css.length && depth > 0) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}") depth--;
        j++;
      }
      const body = css.slice(brace + 1, j - 1);
      if (head.startsWith("@")) {
        const name = head.slice(1).trim().split(/\s/)[0].toLowerCase();
        if (name === "media" || name === "supports" || name === "layer" || name === "container") {
          scan(body, true); // nested rules are condition-dependent; counted but not judged
        }
        // keyframes, font-face, import, charset: skipped entirely
      } else if (head) {
        rules.push({
          selector: head,
          decls: parseDecls(body),
          // :hover/:focus/::before or @media-nested rules only apply conditionally
          state: nested || /::?[\w-]/.test(head),
          order: order++,
        });
      }
      i = j;
    }
  }

  scan(0, false);
  return rules;
}

// Expand one declaration into its longhand form using a probe element.
const probe = document.createElement("div");
function expandDecl(decl) {
  probe.setAttribute("style", `${decl.prop}: ${decl.value}`);
  const out = [];
  for (let i = 0; i < probe.style.length; i++) {
    const prop = probe.style[i];
    out.push({ prop, value: probe.style.getPropertyValue(prop) });
  }
  if (out.length === 0) return [{ prop: decl.prop, value: decl.value }]; // invalid or unknown
  return out;
}

// ---------------------------------------------------------------------------
// Selector helpers
// ---------------------------------------------------------------------------

function specificity(selectorPart) {
  const s = selectorPart.replace(/::?[\w-]+(\([^)]*\))?/g, " ");
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) || []).length;
  const types = (s.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|:[\w-]+/g, " ")
    .match(/(^|[\s>+~])([a-zA-Z][\w-]*)/g) || []).length;
  return [ids, classes, types];
}

function cmpSpec(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function selectorMatchesElement(selectorText, el) {
  return selectorText.split(",").some((part) => {
    try {
      return el.matches(part.trim());
    } catch (e) {
      return false;
    }
  });
}

function declBytes(decl) {
  return new TextEncoder().encode(`${decl.prop}: ${decl.value};`).length;
}

function describeEl(el) {
  let d = el.tagName.toLowerCase();
  if (el.id) d += `#${el.id}`;
  const cls = (el.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
  if (cls) d += "." + cls;
  return d;
}

// ---------------------------------------------------------------------------
// The analysis itself
// ---------------------------------------------------------------------------

function analyze(htmlText) {
  const doc = new DOMParser().parseFromString(htmlText, "text/html");
  const elements = Array.from(doc.querySelectorAll("body, body *"));

  // Stylesheet rules, exactly as written.
  const rules = [];
  for (const styleEl of doc.querySelectorAll("style")) {
    rules.push(...parseRawRules(styleEl.textContent));
  }

  // Inline style attributes, split raw so shorthands stay intact.
  const inlineByEl = new Map(); // element -> [{prop, value, important}]
  for (const el of elements) {
    const styleAttr = el.getAttribute("style");
    if (!styleAttr) continue;
    const list = parseDecls(styleAttr);
    if (list.length) inlineByEl.set(el, list);
  }

  // ---- Cascade simulation over static (non-state) rules.
  // ruleWins: el -> Map(prop -> { important, spec, order, value })
  const ruleWins = new Map();
  function beats(a, b) {
    if (a.important !== b.important) return a.important;
    const c = cmpSpec(a.spec, b.spec);
    if (c !== 0) return c > 0;
    return a.order > b.order;
  }
  function consider(el, prop, entry) {
    let m = ruleWins.get(el);
    if (!m) { m = new Map(); ruleWins.set(el, m); }
    const cur = m.get(prop);
    const tie = cur && entry.important === cur.important &&
      cmpSpec(entry.spec, cur.spec) === 0 && entry.order === cur.order;
    if (!cur || beats(entry, cur) || tie) m.set(prop, entry);
  }

  for (const rule of rules) {
    if (rule.state) continue; // :hover/:focus/::before rules only apply in a state; skip
    const spec = specificity(rule.selector);
    const matching = elements.filter((el) => selectorMatchesElement(rule.selector, el));
    rule._matching = matching;
    for (const el of matching) {
      for (const decl of rule.decls) {
        for (const L of expandDecl(decl)) {
          consider(el, L.prop, { important: decl.important, spec, order: rule.order, value: L.value });
        }
      }
    }
  }

  // ---- Flag unnecessary declarations.
  const flagged = []; // { where, decl, reason, bytes }
  const flag = (where, decl, reason) => flagged.push({ where, decl, reason, bytes: declBytes(decl) });

  let totalDecls = 0;
  let totalBytes = 0;

  for (const rule of rules) {
    totalDecls += rule.decls.length;
    totalBytes += rule.decls.reduce((s, d) => s + declBytes(d), 0);
    if (rule.state) continue; // counted, but state styling cannot be judged statically

    const matching = rule._matching || [];
    if (matching.length === 0) {
      for (const decl of rule.decls) flag(`rule "${rule.selector}"`, decl, "selector matches no element in the page");
      continue;
    }
    for (const decl of rule.decls) {
      const longhands = expandDecl(decl);
      // A longhand "loses" only when another declaration wins with a DIFFERENT value.
      // Equal values are kept conservatively: deleting this declaration could still
      // change elements that rely on it alone.
      const losesEverywhere = matching.every((el) =>
        longhands.every((L) => {
          const m = ruleWins.get(el);
          const w = m && m.get(L.prop);
          return w && w.value !== L.value;
        })
      );
      if (losesEverywhere) {
        const m0 = ruleWins.get(matching[0]);
        const w0 = m0 && m0.get(longhands[0].prop);
        const dupInRule = w0 && w0.order === rule.order && w0.value !== longhands[0].value;
        flag(
          `rule "${rule.selector}"`,
          decl,
          dupInRule
            ? "duplicate of a later declaration in the same rule"
            : "overridden on every element it matches (stronger specificity, later source order, or !important)"
        );
      }
    }
  }

  for (const [el, decls] of inlineByEl) {
    totalDecls += decls.length;
    totalBytes += decls.reduce((s, d) => s + declBytes(d), 0);
    for (const decl of decls) {
      const longhands = expandDecl(decl);
      const m = ruleWins.get(el);
      let pureDup = true;
      let overriddenBySheet = true;
      for (const L of longhands) {
        const w = m && m.get(L.prop);
        if (!w || w.value !== L.value) pureDup = false;
        if (!w || !w.important) overriddenBySheet = false;
      }
      if (pureDup) {
        flag(`style attribute on <${describeEl(el)}>`, decl, "inline style duplicates what the stylesheet already applies");
      } else if (overriddenBySheet) {
        flag(`style attribute on <${describeEl(el)}>`, decl, "inline style is overridden by an !important stylesheet rule");
      }
    }
  }

  const removableDecls = flagged.length;
  const removableBytes = flagged.reduce((s, f) => s + f.bytes, 0);

  const breakdown = {};
  for (const f of flagged) {
    const key = f.reason.startsWith("selector") ? "unused"
      : f.reason.startsWith("duplicate") ? "duplicate"
      : f.reason.startsWith("overridden") ? "overridden"
      : "inlineDup";
    if (!breakdown[key]) breakdown[key] = { count: 0, bytes: 0 };
    breakdown[key].count++;
    breakdown[key].bytes += f.bytes;
  }

  return {
    totalDecls,
    totalBytes,
    removableDecls,
    removableBytes,
    pctDecls: totalDecls ? (100 * removableDecls) / totalDecls : 0,
    pctBytes: totalBytes ? (100 * removableBytes) / totalBytes : 0,
    breakdown,
    flagged,
  };
}

// ---------------------------------------------------------------------------
// Paste sanitizing: chat exports sometimes arrive escaped (&#x20; entities,
// backslashes around tags). Clean those so selectors stay valid.
// ---------------------------------------------------------------------------

function safeFromCodePoint(cp) {
  try {
    const s = String.fromCodePoint(cp);
    return s || null;
  } catch (e) {
    return null;
  }
}

function sanitizePaste(text) {
  let s = text;
  const notes = [];
  if (/&#x[0-9a-fA-F]+;|&#\d+;/.test(s)) {
    s = s
      .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => {
        const c = safeFromCodePoint(parseInt(h, 16));
        return c === null ? m : c;
      })
      .replace(/&#(\d+);/g, (m, d) => {
        const c = safeFromCodePoint(Number(d));
        return c === null ? m : c;
      });
    notes.push("decoded character references like &#x20;");
  }
  const before = s;
  s = s
    .replace(/\\([<>])/g, "$1")
    .replace(/([<>])\\/g, "$1")
    .replace(/\\(\r?\n)/g, "$1");
  if (s !== before) notes.push("removed escape backslashes around tags and at line ends");
  return { text: s, notes };
}

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);

$("prompt-text").textContent = PROMPT;

$("copy-prompt").addEventListener("click", async () => {
  const btn = $("copy-prompt");
  try {
    await navigator.clipboard.writeText(PROMPT);
    btn.textContent = "Copied ✓";
  } catch (e) {
    // Fallback for pages not served over https/localhost
    const ta = document.createElement("textarea");
    ta.value = PROMPT;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    btn.textContent = "Copied ✓";
  }
  setTimeout(() => (btn.textContent = "Copy prompt"), 1600);
});

let lastResult = null;

$("run-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const errEl = $("form-error");
  errEl.hidden = true;

  const model = $("f-model").value.trim();
  const output = $("f-output").value.trim();

  if (!model) {
    errEl.textContent = "The model name is required.";
    errEl.hidden = false;
    $("f-model").focus();
    return;
  }
  if (!output) {
    errEl.textContent = "Paste the model's HTML output first.";
    errEl.hidden = false;
    $("f-output").focus();
    return;
  }

  let result;
  const sanitized = sanitizePaste(output);
  const notice = $("paste-notice");
  if (sanitized.notes.length) {
    notice.textContent =
      "Note: the pasted text looked escaped (" + sanitized.notes.join(" and ") + "). It was cleaned automatically before analysis.";
    notice.hidden = false;
  } else {
    notice.hidden = true;
  }
  try {
    result = analyze(sanitized.text);
  } catch (e) {
    errEl.textContent = "Could not analyze the pasted HTML: " + e.message;
    errEl.hidden = false;
    return;
  }

  lastResult = {
    date: new Date().toISOString(),
    model,
    quant: $("f-quant").value.trim(),
    context: $("f-context").value.trim(),
    harness: $("f-harness").value.trim(),
    result,
  };

  renderResults(lastResult);
  $("results-card").hidden = false;
  $("results-card").scrollIntoView({ behavior: "smooth", block: "start" });
});

const BREAKDOWN_LABELS = {
  unused: "Rules whose selectors match no element in the page",
  overridden: "Declarations overridden on every element they match",
  duplicate: "Duplicate declarations inside the same rule",
  inlineDup: "Inline styles that duplicate the stylesheet",
};

function pct(n) { return (Math.round(n * 10) / 10).toFixed(1) + "%"; }

function renderResults(run) {
  const r = run.result;
  $("pct-decls").textContent = pct(r.pctDecls);
  $("pct-bytes").textContent = pct(r.pctBytes);
  $("result-summary").textContent =
    `${r.removableDecls} of ${r.totalDecls} declarations and ${r.removableBytes} of ${r.totalBytes} CSS bytes look unnecessary in this answer (${run.model}${run.quant ? ", " + run.quant : ""}).`;

  const bd = $("breakdown");
  bd.innerHTML = "";
  const keys = Object.keys(r.breakdown);
  if (keys.length) {
    const ul = document.createElement("ul");
    for (const key of keys) {
      const li = document.createElement("li");
      li.textContent = `${BREAKDOWN_LABELS[key] || key}: ${r.breakdown[key].count} declaration${r.breakdown[key].count === 1 ? "" : "s"}, ${r.breakdown[key].bytes} bytes`;
      ul.appendChild(li);
    }
    bd.appendChild(ul);
  } else {
    bd.innerHTML = '<p class="hint">No unnecessary declarations detected by the heuristic.</p>';
  }

  const tbody = $("samples-table").querySelector("tbody");
  tbody.innerHTML = "";
  const shown = r.flagged.slice(0, 50);
  for (const f of shown) {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    td1.textContent = f.where;
    const td2 = document.createElement("td");
    const code = document.createElement("code");
    code.textContent = `${f.decl.prop}: ${f.decl.value}${f.decl.important ? " !important" : ""};`;
    td2.appendChild(code);
    const td3 = document.createElement("td");
    td3.textContent = f.reason;
    tr.append(td1, td2, td3);
    tbody.appendChild(tr);
  }
  $("sample-count").textContent = String(r.flagged.length);
  $("samples-wrap").hidden = r.flagged.length === 0;
}

// ---- Saved runs (localStorage) ----

const STORE_KEY = "frb-checker-runs";

function loadRuns() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch (e) { return []; }
}
function saveRuns(runs) {
  localStorage.setItem(STORE_KEY, JSON.stringify(runs));
}

$("save-run").addEventListener("click", () => {
  if (!lastResult) return;
  const runs = loadRuns();
  runs.push({
    date: lastResult.date,
    model: lastResult.model,
    quant: lastResult.quant,
    context: lastResult.context,
    harness: lastResult.harness,
    pctDecls: lastResult.result.pctDecls,
    pctBytes: lastResult.result.pctBytes,
    totalDecls: lastResult.result.totalDecls,
  });
  saveRuns(runs);
  renderRuns();
});

$("clear-runs").addEventListener("click", () => {
  if (!confirm("Delete all saved runs from this browser?")) return;
  localStorage.removeItem(STORE_KEY);
  renderRuns();
});

$("export-runs").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(loadRuns(), null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "redundancy-checker-runs.json";
  a.click();
  URL.revokeObjectURL(a.href);
});

function renderRuns() {
  const runs = loadRuns();
  $("runs-card").hidden = runs.length === 0;
  const tbody = $("runs-table").querySelector("tbody");
  tbody.innerHTML = "";
  for (const run of runs) {
    const tr = document.createElement("tr");
    const cells = [
      new Date(run.date).toLocaleString(),
      run.model,
      run.quant || "–",
      run.context || "–",
      run.harness || "–",
      pct(run.pctDecls),
      pct(run.pctBytes),
    ];
    for (const c of cells) {
      const td = document.createElement("td");
      td.textContent = c;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

renderRuns();
