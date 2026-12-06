const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { detectCodeType, extractCodeBlocks } = require('../utils/codeDetector');

test('detectCodeType detects common content types', () => {
  assert.equal(detectCodeType('<!DOCTYPE html><html><body>Hello</body></html>'), 'html');
  assert.equal(detectCodeType('# Title\n\n- item'), 'markdown');
  assert.equal(detectCodeType('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'svg');
  assert.equal(detectCodeType('graph TD\nA-->B'), 'mermaid');
});

test('extractCodeBlocks extracts fenced mermaid blocks', () => {
  const fence = '`'.repeat(3);
  const blocks = extractCodeBlocks(`${fence}mermaid\ngraph TD\nA-->B\n${fence}`);

  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'mermaid');
});

// Full documents with markdown-looking text in inline scripts or styles
// must still be HTML, whatever the case of the doctype or <html> tag.
const FULL_DOCUMENTS = [
  '<!doctype html>\n<html><body><script>const s = "## a | b | **c** [x](y)";</script></body></html>',
  '<!DOCTYPE HTML>\n<html><body><script>const s = "## a | b | **c** [x](y)";</script></body></html>',
  '\uFEFF<!DocType html>\n<html><body><script>const s = "## a | b | **c** [x](y)";</script></body></html>',
  '<HTML lang="zh-CN"><body><script>const s = "## a | b | **c** [x](y)";</script></body></HTML>'
];

function loadClientDetectCodeType() {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/main.js'), 'utf8');
  const start = source.indexOf('  function detectCodeType(code) {');
  assert.ok(start >= 0, 'main.js defines detectCodeType');
  let index = source.indexOf('{', start);
  for (let depth = 0; ; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && --depth === 0) break;
  }
  return new Function('console', `${source.slice(start, index + 1)}\nreturn detectCodeType;`)({ log() {} });
}

test('server detectCodeType treats full documents as HTML regardless of doctype case', () => {
  for (const document of FULL_DOCUMENTS) {
    assert.equal(detectCodeType(document), 'html', document.slice(0, 20));
  }
});

test('homepage detectCodeType treats full documents as HTML regardless of doctype case', () => {
  const clientDetectCodeType = loadClientDetectCodeType();

  for (const document of FULL_DOCUMENTS) {
    assert.equal(clientDetectCodeType(document), 'html', document.slice(0, 20));
  }
});
