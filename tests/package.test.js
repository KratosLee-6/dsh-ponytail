#!/usr/bin/env node
// The README tells users to run `node scripts/uninstall.js`, so the npm package
// must actually ship it. Guard the files entry so it can't silently drop out.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

test('npm package ships the DSH bundle files', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const entry of ['dsh/', 'skills/', 'hooks/ponytail-config.js', 'hooks/ponytail-instructions.js', 'assets/logo-dark.png']) {
    assert.ok(pkg.files.includes(entry), `package.json "files" must include ${entry}`);
  }
  assert.equal(pkg.dsh.bundle.patch, './dsh/cordis.patch.yml');
  for (const file of ['dsh/cordis.patch.yml', 'dsh/index.mjs']) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} is missing on disk`);
  }
});

test('Claude keeps webhook task names off by default', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(manifest.userConfig.sendNames.default, false);
});
