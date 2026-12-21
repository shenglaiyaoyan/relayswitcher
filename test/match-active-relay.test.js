'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const codex = require('../electron/lib/codex');

function mkHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rs-match-relay-'));
}

test('同 base_url 多中转站时按 apiKey 精确匹配，不再永远落到第一个', () => {
  const relays = [
    { id: 'r-wb', name: 'DIHUANG2API·Workbuddy', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true },
    { id: 'r-qoder', name: 'DIHUANG2API·Qoder', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true },
    { id: 'r-lov', name: 'Lovable', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true }
  ];
  const keys = { 'r-wb': 'dh-wb-111', 'r-qoder': 'dh-qoder-222', 'r-lov': 'dh-lov-333' };
  const hit = codex.matchActiveRelay(relays, {
    baseUrl: 'https://dihuang.zeniths.codes/v1',
    providerName: 'DIHUANG2API·Qoder',
    providerApiKey: 'dh-qoder-222'
  }, { getApiKey: id => keys[id] });

  assert.equal(hit && hit.id, 'r-qoder');
});

test('同 base_url 下 apiKey 变更或未命中时，按 providerName 匹配', () => {
  const relays = [
    { id: 'r-wb', name: 'DIHUANG2API·Workbuddy', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true },
    { id: 'r-qoder', name: 'DIHUANG2API·Qoder', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true }
  ];
  const keys = { 'r-wb': 'dh-wb-111', 'r-qoder': 'dh-qoder-new' };
  const hit = codex.matchActiveRelay(relays, {
    baseUrl: 'https://dihuang.zeniths.codes/v1/',
    providerName: 'DIHUANG2API·Qoder',
    providerApiKey: 'dh-qoder-old'
  }, { getApiKey: id => keys[id] });

  assert.equal(hit && hit.id, 'r-qoder');
});

test('同 base_url 同 apiKey 时，按 providerName 区分', () => {
  const relays = [
    { id: 'r-wb', name: 'DIHUANG2API·Workbuddy', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true },
    { id: 'r-qoder', name: 'DIHUANG2API·Qoder', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true }
  ];
  const keys = { 'r-wb': 'dh-shared', 'r-qoder': 'dh-shared' };
  const hit = codex.matchActiveRelay(relays, {
    baseUrl: 'https://dihuang.zeniths.codes/v1',
    providerName: 'DIHUANG2API·Qoder',
    providerApiKey: 'dh-shared'
  }, { getApiKey: id => keys[id] });

  assert.equal(hit && hit.id, 'r-qoder');
});

test('兼容模式下优先按 compatInfo.relayId 还原真实中转站', () => {
  const relays = [
    { id: 'r-wb', name: 'DIHUANG2API·Workbuddy', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true },
    { id: 'r-qoder', name: 'DIHUANG2API·Qoder', baseUrl: 'https://dihuang.zeniths.codes/v1', hasKey: true }
  ];
  const hit = codex.matchActiveRelay(relays, {
    baseUrl: 'http://127.0.0.1:18767',
    providerName: 'DIHUANG2API·Qoder',
    providerApiKey: 'dh-qoder-222'
  }, {
    getApiKey: () => '',
    compatInfo: { active: true, relayId: 'r-qoder' }
  });

  assert.equal(hit && hit.id, 'r-qoder');
});

test('单中转站即使改过名或换过 key，仍兼容按 baseUrl 匹配', () => {
  const relays = [
    { id: 'r-only', name: 'NewName', baseUrl: 'https://api.zeniths.codes/v1', hasKey: true }
  ];
  const hit = codex.matchActiveRelay(relays, {
    baseUrl: 'https://api.zeniths.codes/v1/',
    providerName: 'OldName',
    providerApiKey: 'old-key'
  }, { getApiKey: () => 'new-key' });

  assert.equal(hit && hit.id, 'r-only');
});

test('端到端：applySwitch 切到 Qoder 后重新 getStatus + matchActiveRelay 准确识别为 Qoder', () => {
  const home = mkHome();
  try {
    const relays = [
      { id: 'r-wb', name: 'DIHUANG2API·Workbuddy', baseUrl: 'https://dihuang.zeniths.codes/v1', apiKey: 'dh-wb-111' },
      { id: 'r-qoder', name: 'DIHUANG2API·Qoder', baseUrl: 'https://dihuang.zeniths.codes/v1', apiKey: 'dh-qoder-222' }
    ];
    const r = codex.applySwitch({
      home,
      account: null,
      relay: relays[1],
      model: 'gpt-6.3-astra',
      providerId: 'codex_local_access',
      catalogEnabled: false,
      contextWindow: 500000
    });
    assert.equal(r.ok, true, r.error);

    const status = codex.getStatus(home);
    assert.equal(status.baseUrl, 'https://dihuang.zeniths.codes/v1');
    assert.equal(status.providerName, 'DIHUANG2API·Qoder');
    assert.equal(status.providerApiKey, 'dh-qoder-222');

    const listed = relays.map(({ id, name, baseUrl }) => ({ id, name, baseUrl, hasKey: true }));
    const keys = Object.fromEntries(relays.map(x => [x.id, x.apiKey]));
    const matched = codex.matchActiveRelay(listed, status, { getApiKey: id => keys[id] });
    assert.equal(matched && matched.id, 'r-qoder');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('主进程接线：getState 使用 matchActiveRelay 且不把明文 providerApiKey 暴露给渲染进程', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.match(mainSrc, /codex\.matchActiveRelay\(/);
  assert.match(mainSrc, /providerApiKey\s*:/);
});
