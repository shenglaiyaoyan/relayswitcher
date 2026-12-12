'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { checkUpdate, parseLatestYmlVersion, isNewerVersion } = require('../electron/lib/auto-update.js');

test('parseLatestYmlVersion 与 isNewerVersion：正确解析 latest.yml 版本并按语义版本比较', () => {
  assert.equal(parseLatestYmlVersion("version: 1.21.2\nfiles:\n  - url: x.exe\n"), '1.21.2');
  assert.equal(parseLatestYmlVersion("version: '1.21.3'\n"), '1.21.3');
  assert.equal(parseLatestYmlVersion('version: "2.0.0-beta.1"\n'), '2.0.0-beta.1');
  assert.equal(parseLatestYmlVersion('invalid'), null);
  assert.equal(isNewerVersion('1.21.2', '1.21.1'), true);
  assert.equal(isNewerVersion('1.21.2', '1.21.2'), false);
  assert.equal(isNewerVersion('1.21.1', '1.21.2'), false);
  assert.equal(isNewerVersion('1.22.0', '1.21.9'), true);
});

test('checkUpdate：优先走 releases/latest/download/latest.yml，完全不触碰 api.github.com', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    return { ok: true, status: 200, text: async () => 'version: 1.21.3\npath: RelaySwitcher-Setup-1.21.3.exe\n' };
  };
  const r1 = await checkUpdate('1.21.2', { fetchImpl });
  assert.equal(r1.found, true);
  assert.equal(r1.version, '1.21.3');
  assert.equal(r1.error, undefined);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /releases\/latest\/download\/latest\.yml$/);

  const r2 = await checkUpdate('1.21.3', { fetchImpl });
  assert.equal(r2.found, false);
  assert.equal(r2.version, '1.21.3');
  assert.equal(r2.error, undefined);
  assert.equal(r2.message, '当前已是最新版本');
});

test('checkUpdate：latest.yml 失败时回落 GitHub API；两者均失败返回 error 而非伪装最新', async () => {
  const seen = [];
  const fallbackOk = async (url) => {
    seen.push(url);
    if (url.includes('latest.yml')) return { ok: false, status: 502, text: async () => '' };
    return { ok: true, status: 200, json: async () => ({ tag_name: 'v1.21.3' }) };
  };
  const rOk = await checkUpdate('1.21.2', { fetchImpl: fallbackOk });
  assert.equal(rOk.found, true);
  assert.equal(rOk.version, '1.21.3');
  assert.equal(seen.length, 2);

  const bothFail = async (url) => {
    if (url.includes('latest.yml')) return { ok: false, status: 502, text: async () => '' };
    return { ok: false, status: 403, json: async () => ({}) };
  };
  const rFail = await checkUpdate('1.21.2', { fetchImpl: bothFail });
  assert.equal(rFail.found, false);
  assert.ok(rFail.error, '失败必须返回 error');
});

test('主进程与前端：检查更新出错时发 error 事件并显示失败提示，不能伪装成绿勾已是最新', () => {
  const main = fs.readFileSync(path.join(__dirname, '../electron/main.js'), 'utf8');
  assert.match(main, /result\.error[\s\S]{0,120}ev:\s*'error'/);
  const settings = fs.readFileSync(path.join(__dirname, '../src/pages/Settings.jsx'), 'utf8');
  assert.match(settings, /updateResult\.error/);
  assert.match(settings, /!updateResult\.found\s*&&\s*!updateResult\.error/);
  assert.match(settings, /r\.error[\s\S]{0,80}'bad'/);
  const app = fs.readFileSync(path.join(__dirname, '../src/App.jsx'), 'utf8');
  assert.match(app, /toast\.kind === 'bad' \|\| toast\.kind === 'warn'/);
});
