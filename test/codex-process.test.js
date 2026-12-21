'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('../electron/lib/codex-process');

test('parseProcessList 精准识别 Codex Desktop(ChatGPT/codex/辅助进程) 与独立 CLI，不误伤无关进程', () => {
  const sample = JSON.stringify([
    { ProcessName: 'ChatGPT', Id: 5240, Path: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0\\app\\ChatGPT.exe' },
    { ProcessName: 'codex', Id: 16644, Path: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0\\app\\resources\\codex.exe' },
    { ProcessName: 'codex-code-mode-host', Id: 49464, Path: 'D:\\WindowsApps\\OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0\\app\\resources\\codex-code-mode-host.exe' },
    { ProcessName: 'codex-computer-use-swift', Id: 20464, Path: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0\\app\\resources\\codex-computer-use-swift.exe' },
    { ProcessName: 'node_repl', Id: 47628, Path: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0\\app\\resources\\cua_node\\bin\\node_repl.exe' },
    // 独立 CLI
    { ProcessName: 'codex', Id: 8800, Path: 'C:\\Users\\73283\\AppData\\Roaming\\npm\\codex.exe' },
    // 必须忽略的无关进程
    { ProcessName: 'ChatGPT', Id: 9999, Path: 'C:\\Program Files\\WindowsApps\\OpenAI.ChatGPT-Desktop_1.0_x64__abc\\app\\ChatGPT.exe' },
    { ProcessName: 'codex-windows-sandbox-service', Id: 14356, Path: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0\\app\\resources\\codex-windows-sandbox-service.exe' },
    { ProcessName: 'node', Id: 1234, Path: 'C:\\Program Files\\nodejs\\node.exe' }
  ]);

  const res = cp.parseProcessList(sample);
  assert.equal(res.running, true);
  assert.equal(res.desktopRunning, true);
  assert.equal(res.cliRunning, true);
  assert.deepEqual(res.pids, ['5240', '16644', '49464', '20464', '47628', '8800']);
});

test('parseProcessList 兼容单个对象(ConvertTo-Json 单元素不包数组)与空输出', () => {
  const single = JSON.stringify({ ProcessName: 'codex', Id: 42, Path: 'C:\\tools\\codex.exe' });
  const r1 = cp.parseProcessList(single);
  assert.equal(r1.running, true);
  assert.equal(r1.desktopRunning, false);
  assert.equal(r1.cliRunning, true);
  assert.deepEqual(r1.pids, ['42']);

  const r2 = cp.parseProcessList('');
  assert.equal(r2.running, false);
  assert.deepEqual(r2.pids, []);
});

test('detectCodex 在 PowerShell 超时或异常时安全降级为未运行', async () => {
  const res = await cp.detectCodex({
    runPs: async () => { throw new Error('timeout'); }
  });
  assert.equal(res.running, false);
  assert.deepEqual(res.pids, []);
});

test('stopCodex 关闭所有命中的 Codex 进程并复查确认退出', async () => {
  let step = 0;
  const killed = [];
  const res = await cp.stopCodex({
    waitMs: 1,
    runPs: async (script) => {
      if (script.includes('Stop-Process')) {
        killed.push(script);
        return '';
      }
      step++;
      if (step === 1) {
        return JSON.stringify([
          { ProcessName: 'ChatGPT', Id: 101, Path: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0\\app\\ChatGPT.exe' },
          { ProcessName: 'codex', Id: 202, Path: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0\\app\\resources\\codex.exe' }
        ]);
      }
      return '';
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.running, false);
  assert.equal(res.stoppedCount, 2);
  assert.equal(killed.length, 1);
  assert.match(killed[0], /101/);
  assert.match(killed[0], /202/);
});

test('launchCodexDesktop 动态解析 AUMID 并通过 shell:AppsFolder 启动', async () => {
  const seen = [];
  const res = await cp.launchCodexDesktop({
    runPs: async (script) => {
      seen.push(script);
      return 'LAUNCHED:OpenAI.Codex_2p2nqsd0c76g0!App\n';
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.aumid, 'OpenAI.Codex_2p2nqsd0c76g0!App');
  assert.equal(seen.length, 1);
  assert.match(seen[0], /Get-AppxPackage OpenAI\.Codex/);
  assert.match(seen[0], /shell:AppsFolder/);
});

test('launchCodexDesktop 未安装 OpenAI.Codex 时返回明确失败原因', async () => {
  const res = await cp.launchCodexDesktop({
    runPs: async () => 'NOT_INSTALLED\n'
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /未找到/);
});

test('端到端接线：store 默认 autoRestartCodex=true，IPC/preload/Dashboard 完整接通', () => {
  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'lib', 'store.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.js'), 'utf8');
  const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'Dashboard.jsx'), 'utf8');

  assert.match(storeSrc, /autoRestartCodex\s*:\s*true/);
  assert.match(mainSrc, /rs:startCodex/);
  assert.match(mainSrc, /codex-process/);
  assert.match(preloadSrc, /startCodex\s*:/);
  assert.match(dashSrc, /startCodex/);
  assert.match(dashSrc, /autoRestartCodex/);
});
