import assert from 'node:assert/strict';
import test from 'node:test';
import { candidatesFor, declarations, without } from '../src/candidates.mjs';

test('preserves overridden declarations and nested CSS source spans', () => {
  const css = '@media (width > 0) { .a { /* note */ color:red; color:blue; &:hover { padding:2px } } }';
  const spans = declarations(css);
  assert.deepEqual(spans.map(({ start, end }) => css.slice(start, end)), ['color:red;', 'color:blue;', 'padding:2px']);
  assert.equal(without(css, [spans[0]]), css.replace('color:red;', ''));
});

test('keeps punctuation inside strings, functions and custom-property blocks', () => {
  const css = '--theme:{ color: red; }; content:"a;b"; color:var(--ink, rgb(1 2 3))';
  const units = candidatesFor([{ kind: 'style', text: css }]);
  assert.deepEqual(units.map(({ value }) => value), ['--theme:{ color: red; };', 'content:"a;b";', 'color:var(--ink, rgb(1 2 3))']);
  assert.equal(without(css, units), '  ');
});

test('each class occurrence is independent and uses HTML whitespace', () => {
  const text = 'p-4\tp-4 hover:bg-blue\né';
  const units = candidatesFor([{ kind: 'class', text }]);
  assert.deepEqual(units.map(({ value }) => value), ['p-4', 'p-4', 'hover:bg-blue', 'é']);
  assert.equal(units.at(-1).bytes, 2);
  assert.equal(without(text, [units[1], units[3]]), 'p-4\t hover:bg-blue\n');
});
