'use strict';
/**
 * codex-process.js — Windows 下 Codex Desktop (OpenAI.Codex MSIX) 与 codex CLI 的进程检测、完整止停与重新启动。
 * 精准匹配 OpenAI.Codex_* 目录下的 ChatGPT.exe / codex.exe / 辅助进程及独立 codex.exe，
 * 不误伤系统服务 codex-windows-sandbox-service 与独立的 ChatGPT 桌面端。
 */
const { execFile } = require('child_process');

const CODEX_PKG_RE = /[\\/]WindowsApps[\\/]OpenAI\.Codex_/i;
const IGNORED_NAMES = new Set(['codex-windows-sandbox-service']);
const CODEX_HELPER_NAMES = new Set(['codex-computer-use-swift', 'codex-code-mode-host']);

function defaultRunPs(script, timeout = 7000) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout || '')))
    );
  });
}

function isCodexProcess(proc) {
  const name = String(proc && proc.ProcessName || '').trim().toLowerCase();
  const exePath = String(proc && proc.Path || '').trim();
  if (!name || IGNORED_NAMES.has(name)) return false;
  if (name === 'codex' || CODEX_HELPER_NAMES.has(name)) return true;
  return CODEX_PKG_RE.test(exePath);
}

function parseProcessList(jsonText) {
  const raw = String(jsonText || '').trim();
  if (!raw) return { running: false, desktopRunning: false, cliRunning: false, pids: [], desktopPids: [], cliPids: [] };
  let parsed;
  try { parsed = JSON.parse(raw); } catch {
    return { running: false, desktopRunning: false, cliRunning: false, pids: [], desktopPids: [], cliPids: [] };
  }
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const pids = [];
  const desktopPids = [];
  const cliPids = [];
  const seen = new Set();
  for (const row of rows) {
    if (!isCodexProcess(row)) continue;
    const pid = String(row.Id ?? '').trim();
    if (!pid || !/^\d+$/.test(pid) || seen.has(pid)) continue;
    seen.add(pid);
    pids.push(pid);
    const exePath = String(row.Path || '');
    if (CODEX_PKG_RE.test(exePath)) desktopPids.push(pid);
    else cliPids.push(pid);
  }
  return {
    running: pids.length > 0,
    desktopRunning: desktopPids.length > 0,
    cliRunning: cliPids.length > 0,
    pids,
    desktopPids,
    cliPids
  };
}

const DETECT_PS = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '$list = Get-Process | Where-Object { ($_.ProcessName -eq "codex") -or ($_.ProcessName -eq "codex-computer-use-swift") -or ($_.ProcessName -eq "codex-code-mode-host") -or ($_.Path -like "*\\WindowsApps\\OpenAI.Codex_*") } | Select-Object ProcessName, Id, Path',
  'if ($list) { $list | ConvertTo-Json -Compress }'
].join('; ');

async function detectCodex({ runPs = defaultRunPs } = {}) {
  try {
    const out = await runPs(DETECT_PS, 6000);
    return parseProcessList(out);
  } catch {
    return { running: false, desktopRunning: false, cliRunning: false, pids: [], desktopPids: [], cliPids: [] };
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function stopCodex({ runPs = defaultRunPs, waitMs = 350, maxRounds = 3 } = {}) {
  let stoppedCount = 0;
  let last = await detectCodex({ runPs });
  if (!last.running) return { ok: true, running: false, desktopRunning: false, stoppedCount: 0 };

  for (let round = 0; round < maxRounds && last.running; round++) {
    const ids = last.pids.filter(id => /^\d+$/.test(id));
    if (ids.length) {
      stoppedCount += ids.length;
      const killPs = `$ErrorActionPreference = "SilentlyContinue"; Stop-Process -Id ${ids.join(',')} -Force`;
      try { await runPs(killPs, 6000); } catch { /* 个别进程已自行退出属正常 */ }
    }
    await sleep(waitMs);
    last = await detectCodex({ runPs });
  }
  return {
    ok: !last.running,
    running: last.running,
    desktopRunning: last.desktopRunning,
    stoppedCount
  };
}

const LAUNCH_PS = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '$pkg = Get-AppxPackage OpenAI.Codex | Select-Object -First 1',
  'if (-not $pkg) { Write-Output "NOT_INSTALLED"; exit 0 }',
  '$aumid = $null',
  '$mf = Join-Path $pkg.InstallLocation "AppxManifest.xml"',
  'if (Test-Path $mf) { try { [xml]$x = Get-Content $mf; $id = $x.Package.Applications.Application | Select-Object -First 1 -ExpandProperty Id; if ($id) { $aumid = "$($pkg.PackageFamilyName)!$id" } } catch {} }',
  'if (-not $aumid) { $aumid = "$($pkg.PackageFamilyName)!App" }',
  'Start-Process ("shell:AppsFolder\\" + $aumid)',
  'Write-Output ("LAUNCHED:" + $aumid)'
].join('; ');

async function launchCodexDesktop({ runPs = defaultRunPs } = {}) {
  try {
    const out = String(await runPs(LAUNCH_PS, 8000)).trim();
    if (out.includes('NOT_INSTALLED')) {
      return { ok: false, error: '未找到已安装的 Codex 桌面端（OpenAI.Codex）' };
    }
    const m = out.match(/LAUNCHED:([^\r\n]+)/);
    if (m) return { ok: true, aumid: m[1].trim() };
    return { ok: false, error: '启动 Codex 桌面端返回异常：' + (out || '无输出') };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

module.exports = {
  isCodexProcess,
  parseProcessList,
  detectCodex,
  stopCodex,
  launchCodexDesktop
};
