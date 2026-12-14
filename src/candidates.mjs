const cssTokens = /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\(?:[0-9a-f]{1,6}\s?|[\s\S])|[()[\]{};:]/gi;
const trivia = /^(?:\s+|\/\*[\s\S]*?\*\/)*/;
const property = /^(?:[-_a-z\u0080-\uffff]|\\[^\n])(?:[-\w\u0080-\uffff]|\\(?:[0-9a-f]{1,6}\s?|[^\n]))*$/i;

// Keep source spans so duplicates, fallbacks and shorthand declarations are
// tested exactly as authored. CSSOM normalizes or drops some of these.
export function declarations(text, inline = false) {
  const found = [];
  let depth = inline ? 1 : 0;
  let componentDepth = 0;
  let start = 0;
  let colon = -1;

  function propertyAt(end) {
    return text.slice(start, end).replace(trivia, '').replace(/\/\*[\s\S]*?\*\//g, '').trimEnd();
  }

  function finish(end, semicolon = false) {
    if (depth && colon >= start && property.test(propertyAt(colon))) {
      const source = text.slice(start, end);
      const first = start + source.match(trivia)[0].length;
      const last = semicolon ? end + 1 : first + text.slice(first, end).trimEnd().length;
      found.push({ start: first, end: last });
    }
    start = end + 1;
    colon = -1;
  }

  for (const { 0: token, index } of text.matchAll(cssTokens)) {
    if (token === '(' || token === '[' || (componentDepth && token === '{')) {
      componentDepth++;
    } else if (componentDepth) {
      if (token === ')' || token === ']' || token === '}') componentDepth--;
    } else if (token === ':' && colon < start) {
      colon = index;
    } else if (token === '{') {
      if (colon >= start && /^--/.test(propertyAt(colon))) componentDepth++;
      else {
        depth++;
        start = index + 1;
        colon = -1;
      }
    } else if (token === ';') {
      finish(index, true);
    } else if (token === '}') {
      finish(index);
      depth = Math.max(0, depth - 1);
    }
  }
  finish(text.length);
  return found;
}

export function candidatesFor(sources) {
  return sources.flatMap(({ kind, text, label }, source) => {
    const ranges = kind === 'class'
      ? [...text.matchAll(/[^ \t\r\n\f]+/g)].map(({ 0: token, index }) => ({ start: index, end: index + token.length }))
      : declarations(text, kind === 'style');
    return ranges.map((range) => {
      const value = text.slice(range.start, range.end);
      return { ...range, source, kind, label, value, bytes: Buffer.byteLength(value) };
    });
  });
}

export function without(text, ranges) {
  let end = 0;
  let output = '';
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    output += text.slice(end, range.start);
    end = range.end;
  }
  return output + text.slice(end);
}
