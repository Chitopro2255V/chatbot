import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toHtml } from '../public/js/markdown.js';

const is = (md, html) => assert.equal(toHtml(md), html);

test('paragraphs and line breaks', () => {
  is('uno\ndos\n\ntres', '<p>uno<br>dos</p><p>tres</p>');
});

test('inline styles', () => {
  is('**a** *b* _c_ ~~d~~ `e`', '<p><strong>a</strong> <em>b</em> <em>c</em> <del>d</del> <code>e</code></p>');
  is('***x***', '<p><strong><em>x</em></strong></p>');
  is('snake_case_name y 2 * 3 * 4', '<p>snake_case_name y 2 * 3 * 4</p>');
  is('`**no**`', '<p><code>**no**</code></p>');
  is('\\*literal\\*', '<p>*literal*</p>');
});

test('headings start at h3 so they nest under the page title', () => {
  is('# A\n## B', '<h3>A</h3><h4>B</h4>');
  is('#sin-espacio', '<p>#sin-espacio</p>');
});

test('nested lists', () => {
  is('- a\n  - b\n- c', '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  is('3. a\n4. b', '<ol start="3"><li>a</li><li>b</li></ol>');
  is('1. a\n   - b\n2. c', '<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>');
});

test('loose lists keep a single list', () => {
  is('1. a\n\n2. b', '<ol><li>a</li><li>b</li></ol>');
  is('- a\n\n  más\n- b', '<ul><li><p>a</p><p>más</p></li><li>b</li></ul>');
});

test('code inside a list item', () => {
  assert.match(toHtml('1. a\n   ```js\n   x\n   ```\n2. b'), /^<ol><li>a<figure.*<\/figure><\/li><li>b<\/li><\/ol>$/s);
});

test('fenced code is escaped and labelled', () => {
  const html = toHtml('```html\n<b>hola</b>\n```');
  assert.match(html, /&lt;b&gt;hola&lt;\/b&gt;/);
  assert.match(html, /<figcaption>html/);
});

test('an unclosed fence renders as code while streaming', () => {
  assert.match(toHtml('```py\nprint(1)'), /<pre[^>]*><code>print\(1\)<\/code><\/pre>/);
});

test('quotes and rules', () => {
  is('> a\n> - b', '<blockquote><p>a</p><ul><li>b</li></ul></blockquote>');
  is('a\n\n---\n\nb', '<p>a</p><hr><p>b</p>');
});

test('tables', () => {
  const html = toHtml('| a | b |\n|---|--:|\n| 1 | **2** |');
  assert.match(html, /<th>a<\/th><th class="right">b<\/th>/);
  assert.match(html, /<td>1<\/td><td class="right"><strong>2<\/strong><\/td>/);
  assert.match(toHtml('| a \\| b |\n|---|\n| `x` |'), /<th>a \| b<\/th>/);
});

test('links only allow safe protocols', () => {
  is('[a](https://x.com/?q=1&r=2)', '<p><a href="https://x.com/?q=1&amp;r=2" target="_blank" rel="noopener noreferrer">a</a></p>');
  is('[w](https://es.wikipedia.org/wiki/A_(b))', '<p><a href="https://es.wikipedia.org/wiki/A_(b)" target="_blank" rel="noopener noreferrer">w</a></p>');
  is('ve https://x.com/a_b_c.', '<p>ve <a href="https://x.com/a_b_c" target="_blank" rel="noopener noreferrer">https://x.com/a_b_c</a>.</p>');
  is('[a](javascript:alert(1))', '<p>[a](javascript:alert(1))</p>');
});

test('never lets HTML through', () => {
  const attacks = [
    '<img src=x onerror=alert(1)>',
    '**<script>alert(1)</script>**',
    '[<img src=x onerror=alert(1)>](https://x.com)',
    '[a](https://x.com/"onmouseover="alert(1))',
    'https://x.com/"onmouseover="alert(1)',
    '```"><img src=x onerror=alert(1)>\nx\n```',
    '| <script> |\n|---|\n| <img src=x onerror=1> |',
    '# <svg onload=alert(1)>',
    '- <iframe src=x>',
    '\u00000\u0000 `<img src=x>` \u00005\u0000',
  ];
  const allowed = /^<\/?(p|br|strong|em|del|code|pre|figure|figcaption|button|a|h[3-6]|ul|ol|li|blockquote|hr|div|table|thead|tbody|tr|th|td)(\s(class|href|target|rel|type|start|tabindex|data-copy)(="[^"<>]*")?)*>$/;
  for (const attack of attacks) {
    for (const tag of toHtml(attack).match(/<[^>]*>/g) ?? []) assert.match(tag, allowed, attack);
  }
});

test('does not hang on hostile input', () => {
  const start = performance.now();
  for (const piece of ['*', '_', '[', '`', '> ', '- ', '|', '~~', '**a ', '[a](']) toHtml(piece.repeat(3_000));
  toHtml(Array.from({ length: 300 }, (_, i) => `${' '.repeat(i * 2)}- x`).join('\n'));
  assert.ok(performance.now() - start < 2_000);
});
