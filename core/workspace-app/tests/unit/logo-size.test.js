/**
 * The toolbar writes the logo's own width and height on the img, so a wide wordmark is not boxed
 * into a square (UIKit takes the ratio from those attributes). The size is read from the file.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const { imageSize, styleSettings } = require('../../workspaces');

const withFile = (name, body, fn) => {
  const file = path.join(PUBLIC, name);
  fs.writeFileSync(file, body);
  try { fn(); } finally { fs.unlinkSync(file); }
};

test('an SVG gives its viewBox, or its width and height', () => {
  withFile('zz-size-viewbox.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="30" viewBox="0 0 150 30"><path d="M0 0h1"/></svg>',
    () => assert.deepEqual(imageSize('zz-size-viewbox.svg'), { width: 150, height: 30 }));
  withFile('zz-size-attrs.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="224.5" height="46"><path d="M0 0h1"/></svg>',
    () => assert.deepEqual(imageSize('zz-size-attrs.svg'), { width: 224.5, height: 46 }));
});

test('a PNG gives the size in its header', () => {
  const { width, height } = imageSize('logo.png');
  assert.ok(width > 0 && height > 0, 'the shipped mark has a size');
});

test('a file that cannot be read keeps the square default', () => {
  assert.deepEqual(imageSize('zz-no-such-file.png'), { width: 400, height: 400 });
  withFile('zz-size-plain.svg', 'not an image', () => assert.deepEqual(imageSize('zz-size-plain.svg'), { width: 400, height: 400 }));
});

test('the style carries a size for both logos and the toolbar writes it', () => {
  const style = styleSettings();
  for (const k of ['logoOnLightSize', 'logoOnDarkSize']) assert.ok(style[k].width > 0 && style[k].height > 0, k);
  const server = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');
  assert.match(server, /width="\$\{style\.logoOnLightSize\.width\}" height="\$\{style\.logoOnLightSize\.height\}"/);
  assert.match(server, /width="\$\{style\.logoOnDarkSize\.width\}" height="\$\{style\.logoOnDarkSize\.height\}"/);
});
