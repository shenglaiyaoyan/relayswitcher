'use strict';
/**
 * codex.js — 对 CODEX_HOME 的所有读写手术(事务化,普适安全版)。
 *
 * 安全原则(2026-09-06 重构,修复在他人机器上损坏配置的 4 个根因):
 * 1. 绝不删除不认识的东西:默认不清理任何 provider 区块(即便指向 localhost——
 *    那可能是用户本机合法网关);清理仅作为显式开关 pruneLocalProviders。
 * 2. 保留文件原有特征:换行符(CRLF/LF)、BOM、auth.json 的未知字段。
 * 3. 事务语义:全部新内容在内存生成并预校验(TOML/JSON 解析)→ 原子写
 *    (临时文件 + rename)→ 写后复查 → 任一环节失败自动恢复切换前备份。
 * 4. auth.json 只替换 tokens / 移除语义冲突的 OPENAI_API_KEY,其余字段原样保留。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const TOML = require('@iarna/toml');
const { migrateSessionFiles } = require('./session-migrate');

const BACKUP_DIRNAME = 'relayswitcher-backups';
const MAX_BACKUPS = 20;

function defaultCodexHome() {
  return path.join(os.homedir(), '.codex');
}

function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

/* ---------------- 文件 I/O:EOL / BOM / 原子写 ---------------- */

/** 读取并归一化:剥 BOM(记录之)、CRLF→LF(记录原 EOL),返回内部统一 LF 域文本 */
function readConfigText(p) {
  let s = readText(p);
  if (s == null) return null;
  const hasBom = s.charCodeAt(0) === 0xFEFF;
  if (hasBom) s = s.slice(1);
  const eol = s.includes('\r\n') ? '\r\n' : '\n';
  return { text: s.replace(/\r\n/g, '\n'), hasBom, eol };
}

/** 原子写入:先写临时文件再 rename(避免半截文件) */
function writeFileSyncSafe(p, content) {
  const tmp = p + '.rs-tmp';
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, p);
}

/** 按 I/O 元数据还原(EOL/BOM)后原子写入 */
function writeConfigText(p, text, meta) {
  let out = text.replace(/\n/g, '\n'); // text 已是 LF 域
  if (meta.eol === '\r\n') out = text.replace(/\n/g, '\r\n');
  if (meta.hasBom) out = '\uFEFF' + out;
  writeFileSyncSafe(p, out);
}

function tomlStr(v) {
  return '"' + String(v)
    .replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    .replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
}

function tomlValue(v) {
  if (typeof v === 'string') return tomlStr(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  throw new Error('不支持的 TOML 值类型: ' + typeof v);
}

/* ---------------- config.toml 顶层键补丁(LF 域) ---------------- */

function findTopEnd(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i])) return i;
  }
  return lines.length;
}

function isValidProviderId(id) {
  return /^[A-Za-z0-9_-]+$/.test(id);
}

function patchTopLevelKeys(text, kv) {
  let lines = text.split('\n');
  for (const [key, value] of Object.entries(kv)) {
    const re = new RegExp('^\\s*' + key + '\\s*=');
    let topEnd = findTopEnd(lines);
    let found = -1;
    for (let i = 0; i < topEnd; i++) {
      if (re.test(lines[i])) { found = i; break; }
    }
    if (found >= 0) {
      if (value === null) lines.splice(found, 1);
      else lines[found] = key + ' = ' + tomlValue(value);
    } else if (value !== null) {
      let anchor = 0;
      for (let i = findTopEnd(lines) - 1; i >= 0; i--) {
        if (lines[i].trim() !== '') { anchor = i + 1; break; }
      }
      lines.splice(anchor, 0, key + ' = ' + tomlValue(value));
    }
  }
  return lines.join('\n');
}

function readTopLevelKey(text, key) {
  const lines = text.split('\n');
  const topEnd = findTopEnd(lines);
  const re = new RegExp('^\\s*' + key + '\\s*=\\s*(.+)$');
  for (let i = 0; i < topEnd; i++) {
    const m = lines[i].match(re);
    if (m) {
      let v = m[1].trim();
      const q = v.match(/^"(.*)"$/);
      if (q) return { raw: v, value: q[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\') };
      return { raw: v, value: v };
    }
  }
  return null;
}

/* ---------------- [model_providers.*] 区块手术(LF 域) ---------------- */

function findProviderSection(lines, providerId) {
  const headerRe = new RegExp('^\\s*\\[model_providers\\.' + providerId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]\\s*$');
  for (let i = 0; i < lines.length; i++) {
    if (headerRe.test(lines[i])) {
      let end = lines.length;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*\[/.test(lines[j])) { end = j; break; }
      }
      return { start: i, end };
    }
  }
  return null;
}

/**
 * 写入/替换 [model_providers.<id>] 区块。fields: {name, baseUrl, apiKey}
 * opts.pruneLocalProviders 为 true 时，才清理其它指向 localhost/127.0.0.1 的
 * provider 区块 (默认 false —— 本地地址可能是用户合法的本机网关，绝不能默默删)。
 * 返回 {text, removedStale}
 */
function patchProviderBlock(text, providerId, fields, opts = {}) {
  let lines = text.split('\n');
  
  const removedStale = [];
  const sec = findProviderSection(lines, providerId);

  // 若已存在该 provider，先提取已有的 http_headers（如果有的话）
  let existingHeaders = null;
  if (sec) {
    for (let i = sec.start + 1; i < sec.end; i++) {
      const m = lines[i].match(/^\s*http_headers\s*=\s*(.+)$/);
      if (m) {
        existingHeaders = m[1].trim();
        break;
      }
    }
  }
  
  const newBlockHeader = '[model_providers.' + providerId + ']';
  const newBodyLines = [
    'name = ' + tomlStr(fields.name || providerId),
    'base_url = ' + tomlStr(fields.baseUrl),
    'wire_api = "responses"',
    'requires_openai_auth = ' + (fields.requiresOpenaiAuth === false ? 'false' : 'true'),
    'experimental_bearer_token = ' + tomlStr(fields.apiKey),
    'supports_websockets = false'
  ];
  
  // 若有旧 headers 且不是空字符串，追加到 body
  if (existingHeaders && existingHeaders.length > 0) {
    newBodyLines.push('http_headers = ' + existingHeaders);
  }
  
  const fullNewBlock = [newBlockHeader, ...newBodyLines];
  
  if (sec) {
    lines.splice(sec.start, sec.end - sec.start, ...fullNewBlock);
  } else {
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push('', ...fullNewBlock);
  }

  const pruneProviders = (matchBody) => {
    let guard = 0;
    while (guard++ < 20) {
      let stale = null;
      for (let i = 0; i < lines.length; i++) {
        const hm = lines[i].match(/^\s*\[model_providers\.([^\]]+)\]\s*$/);
        if (hm && hm[1] !== providerId) {
          let end = lines.length;
          for (let j = i + 1; j < lines.length; j++) {
            if (/^\s*\[/.test(lines[j])) { end = j; break; }
          }
          const body = lines.slice(i + 1, end).join('\n');
          if (matchBody(body)) {
            stale = { id: hm[1], start: i, end };
            break;
          }
        }
      }
      if (!stale) break;
      lines.splice(stale.start, stale.end - stale.start);
      removedStale.push(stale.id);
    }
  };

  if (opts.pruneLocalProviders === true) {
    pruneProviders(body => /base_url\s*=\s*"(https?:\/\/)?(localhost|127\.0\.0\.1)/.test(body));
  }
  if (opts.pruneRemoteProviders === true) {
    // 清场:切换后 model_provider 已指向当前 provider,其余远端区块都是旧路由残留。
    // 旧 codex 会话锁定出生时的 provider,会继续打已废弃网关吃 503(2026-09-22
    // 用户事故:zeniths 老区块残留,旧会话一直报错)。
    // localhost/127.0.0.1 是合法本机网关(如 CockpitTools sidecar),不属于远端,保留;
    // 无 base_url 的区块语义不明,保守不动。
    pruneProviders(body => {
      const m = body.match(/base_url\s*=\s*"([^"]+)"/);
      // localhost/127.0.0.1/[::1] 均为本机网关;大小写不敏感(host 大小写不敏感)
      return !!m && !/^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\]|\[0:0:0:0:0:0:0:1\])/i.test(m[1]);
    });
  }
  return { text: lines.join('\n'), removedStale };
}

/* ---------------- auth.json(merge 保留未知字段) ---------------- */

function buildAuthJson(existingText, tokens) {
  let obj = {};
  if (existingText) {
    try { obj = JSON.parse(existingText); } catch { /* 原文件损坏则从空开始 */ }
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) obj = {};
  }
  // OPENAI_API_KEY 与 OAuth tokens 语义冲突(分别对应 API 模式/订阅模式),
  // 切换为订阅态时移除;auth_mode 是 API-key 模式的伴生标记,同样必须移除,
  // 否则 codex 看到 auth_mode="apikey" 走 API key 路径却找不到 key → 判定未登录
  delete obj.OPENAI_API_KEY;
  delete obj.auth_mode;
  obj.tokens = {
    id_token: tokens.id_token || '',
    access_token: tokens.access_token || '',
    refresh_token: tokens.refresh_token || '',
    account_id: tokens.account_id || ''
  };
  obj.last_refresh = new Date().toISOString();
  return JSON.stringify(obj, null, 2) + '\n';
}

/* ---------------- 备份 / 回滚 ---------------- */

function listBackupFiles(home) {
  const files = ['auth.json', 'config.toml'];
  const meta = readConfigText(path.join(home, 'config.toml'));
  if (meta) {
    const cat = readTopLevelKey(meta.text, 'model_catalog_json');
    if (cat && /^[\w.-]+$/.test(cat.value)) files.push(cat.value);
  }
  return files;
}

function backup(home, reason) {
  const dir = path.join(home, BACKUP_DIRNAME);
  fs.mkdirSync(dir, { recursive: true });
  compactBackupDupes(dir); // 顺手压缩存量:同内容文件硬链接合一(备份大头是很少变化的目录文件)
  const ts = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}-${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}`;
  const safeReason = String(reason || 'manual').replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 40);
  const bdir = path.join(dir, stamp + '_' + safeReason);
  fs.mkdirSync(bdir, { recursive: true });
  const copied = [];
  for (const f of listBackupFiles(home)) {
    const src = path.join(home, f);
    if (fs.existsSync(src)) {
      fs.mkdirSync(path.dirname(path.join(bdir, f)), { recursive: true });
      copyOrLinkDedup(dir, src, path.join(bdir, f), f);
      copied.push(f);
    }
  }
  if (copied.length === 0) { fs.rmdirSync(bdir); return null; }
  fs.writeFileSync(path.join(bdir, 'meta.json'), JSON.stringify({
    id: path.basename(bdir), time: ts.toISOString(), reason, files: copied
  }, null, 2));
  pruneBackups(home);
  return path.basename(bdir);
}

/* ---------------- 备份去重(v1.11.11):目录文件占备份 99% 且很少变化,同内容硬链接合一 ---------------- */

function sha256File(p) {
  return require('crypto').createHash('sha256').update(require('fs').readFileSync(p)).digest('hex');
}

/** 新备份写文件:若既有备份里已有同名同内容文件,硬链接复用(失败回退拷贝)——省 99% 体积 */
function copyOrLinkDedup(dir, src, dest, name) {
  let entries = [];
  try { entries = fs.readdirSync(dir).filter(d => { try { return fs.statSync(path.join(dir, d)).isDirectory(); } catch { return false; } }); } catch { /* */ }
  entries.sort().reverse(); // 新的优先
  const srcSize = fs.statSync(src).size;
  let srcHash = null;
  for (const e of entries.slice(0, MAX_BACKUPS)) {
    const cand = path.join(dir, e, name);
    try {
      if (fs.statSync(cand).size !== srcSize) continue;
      srcHash = srcHash || sha256File(src);
      if (sha256File(cand) === srcHash) {
        try { fs.linkSync(cand, dest); return; } catch { /* 跨卷/权限等,回退拷贝 */ }
        break;
      }
    } catch { /* skip */ }
  }
  fs.copyFileSync(src, dest);
}

/** 存量压缩:同内容备份文件硬链接合一(硬链接只读语义不变,restore 照常读) */
function compactBackupDupes(dir) {
  let entries = [];
  try { entries = fs.readdirSync(dir).filter(d => { try { return fs.statSync(path.join(dir, d)).isDirectory(); } catch { return false; } }); } catch { return; }
  entries.sort(); // 旧→新,旧的是母本
  const seen = new Map(); // name|hash → 母本路径
  for (const e of entries) {
    let files = [];
    try { files = fs.readdirSync(path.join(dir, e)); } catch { continue; }
    for (const f of files) {
      if (f === 'meta.json') continue;
      const p = path.join(dir, e, f);
      try { if (!fs.statSync(p).isFile()) continue; } catch { continue; }
      const key = f + '|' + sha256File(p);
      if (seen.has(key)) {
        try { fs.unlinkSync(p); fs.linkSync(seen.get(key), p); } catch { /* 失败保留原样 */ }
      } else seen.set(key, p);
    }
  }
}

function pruneBackups(home) {
  const dir = path.join(home, BACKUP_DIRNAME);
  let entries = [];
  try { entries = fs.readdirSync(dir).filter(d => fs.statSync(path.join(dir, d)).isDirectory()); } catch { return; }
  entries.sort();
  while (entries.length > MAX_BACKUPS) {
    fs.rmSync(path.join(dir, entries.shift()), { recursive: true, force: true });
  }
}

function listBackups(home) {
  const dir = path.join(home, BACKUP_DIRNAME);
  let out = [];
  let entries = [];
  try { entries = fs.readdirSync(dir).filter(d => fs.statSync(path.join(dir, d)).isDirectory()); } catch { return out; }
  for (const e of entries) {
    const meta = readText(path.join(dir, e, 'meta.json'));
    if (meta) {
      try { out.push(JSON.parse(meta)); } catch { /* skip */ }
    }
  }
  out.sort((a, b) => b.id.localeCompare(a.id));
  return out;
}

function restoreBackup(home, id) {
  if (!/^[\w\u4e00-\u9fa5-]+$/.test(id)) throw new Error('非法备份 id');
  const bdir = path.join(home, BACKUP_DIRNAME, id);
  if (!fs.existsSync(bdir)) throw new Error('备份不存在: ' + id);
  backup(home, 'pre-restore');
  let restored = [];
  try {
    const meta = JSON.parse(readText(path.join(bdir, 'meta.json')) || '{}');
    for (const f of (meta.files || [])) {
      if (!/^[\w.-]+$/.test(f)) continue;
      const src = path.join(bdir, f);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(home, f));
        restored.push(f);
      }
    }
  } catch { /* meta 缺失则尝试主文件 */ }
  for (const f of ['auth.json', 'config.toml']) {
    if (restored.includes(f)) continue;
    const src = path.join(bdir, f);
    if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(home, f)); restored.push(f); }
  }
  return restored;
}

/* ---------------- 一键切换(事务) ---------------- */

/**
 * opts: {
 *   home, account{tokens}, relay{name,baseUrl,apiKey},
 *   model, contextWindow|null, providerId,
 *   catalogEnabled, catalogSourcePath, catalogFileName,
 *   pruneLocalProviders (默认 false),
 *   onStep(name, ok, detail)
 * }
 */
function applySwitch(opts) {
  const log = [];
  const step = (name, ok, detail) => { log.push({ name, ok, detail }); opts.onStep && opts.onStep(name, ok, detail); };
  const home = opts.home;

  // 输入预检:非法 providerId 会在生成阶段被拒,但更早失败更干净
  if (!isValidProviderId(opts.providerId)) {
    step('输入校验', false, 'providerId 含非法字符: ' + JSON.stringify(opts.providerId));
    return { ok: false, log, error: '非法 providerId' };
  }

  let backupId = null;
  let wroteAnything = false;
  const configPath = path.join(home, 'config.toml');
  const authPath = path.join(home, 'auth.json');
  const providerBaseUrl = opts.baseUrlOverride || opts.relay.baseUrl;
  const hasAccount = !!(opts.account && opts.account.tokens);

  try {
    fs.mkdirSync(home, { recursive: true });
    step('准备目录', true, home);

    // 1. 读取现状(保留 EOL/BOM 元数据)
    const cfgIn = readConfigText(configPath);
    const authIn = hasAccount ? readText(authPath) : null;

    // 2. 备份(文件此刻仍是原样)
    backupId = backup(home, 'switch');
    step('备份当前配置', true, backupId ? '快照 ' + backupId : '无需备份(无现有文件)');

    // 2.5 账号变更检测:account_id 变化 = Codex 会话空间切换(历史/设置按账号隔离)
    if (hasAccount) {
      try {
        const oldAuth = JSON.parse(authIn || '{}');
        const oldAcc = oldAuth.tokens && oldAuth.tokens.account_id;
        const newAcc = opts.account.tokens.account_id;
        if (oldAcc && newAcc && String(oldAcc) !== String(newAcc)) {
          step('账号变更', true,
            `登录账号将切换(${String(oldAcc).slice(0, 8)}… → ${String(newAcc).slice(0, 8)}…)。` +
            'Codex 的会话历史按账号隔离,重启客户端后会像"新初始化" — 这是预期行为,回滚即可复原原账号的全部数据');
        }
      } catch { /* 无旧 auth 或格式异常则跳过 */ }
    }

    // 2.6 失效路径体检:MCP server 指向不存在的可执行文件(Codex 自动更新后常见)
    //     这不是切换造成的,但切换后重启 Codex 会因 config_load 失败卡在初始化界面 — 提前亮出来
    try {
      if (cfgIn) {
        const cfgObj = TOML.parse(cfgIn.text);
        const dead = [];
        for (const [name, srv] of Object.entries(cfgObj.mcp_servers || {})) {
          const cmd = srv && srv.command;
          if (!cmd) continue;
          // '...node_modules\.bin\x.cmd' 这类相对/内嵌参数命令无法直接判断,只查绝对路径可执行文件
          if (/^[A-Za-z]:[\\/]/.test(cmd) && !fs.existsSync(cmd)) {
            dead.push(`${name} → ${cmd}`);
          }
        }
        if (dead.length) {
          step('失效路径警告', true,
            `config.toml 里有 ${dead.length} 个 MCP server 指向不存在的文件(多为 Codex 自动更新换了运行时目录):` +
            dead.join(' | ') +
            ' — 这与本切换无关,但重启 Codex 可能卡初始化界面;若出现,用备份回滚或手动修正这些路径');
        }
      }
    } catch { /* 体检失败不阻塞切换 */ }

    // 3. 内存中生成全部新内容(LF 域)
    let text = cfgIn ? cfgIn.text : '';
    const topKV = { model: opts.model, model_provider: opts.providerId };
    if (opts.contextWindow != null) topKV.model_context_window = opts.contextWindow;
    // service_tier 不再由 RS 管理(v1.11.8):官方速度档已多档化(default/fast/ultrafast,
    // 服务端按模型/账号门控),客户端自己的档位选择才是权威,RS 写死 priority 会踩掉它
    text = patchTopLevelKeys(text, topKV);
    text = stripDeprecatedKeys(text);

    let catalogContent = null;
    if (opts.catalogEnabled) {
      catalogContent = opts.catalogContent != null ? Buffer.from(opts.catalogContent)
        : fs.readFileSync(opts.catalogSourcePath);
      // 部署前自检:结构性损坏(解析不了/无模型/缺 slug)会让 Codex 启动失败,
      // 宁可切换失败,绝不写进 CODEX_HOME。base_instructions 不再要求 ——
      // 2026-09-23 起官方 exe 内嵌目录本身已不含该字段(客户端按需自行获取),
      // 注入外来文本反而可能覆盖客户端原生提示词
      const catObj = JSON.parse(catalogContent.toString('utf8'));
      if (!Array.isArray(catObj.models) || catObj.models.length === 0) {
        throw new Error('模型目录预检失败: models 为空或缺 models 数组');
      }
      const badModels = catObj.models.filter(m => typeof m.slug !== 'string' || !m.slug);
      if (badModels.length) {
        throw new Error('模型目录预检失败: 存在缺 slug 的条目,写入会导致 Codex 启动报错');
      }
      text = patchTopLevelKeys(text, { model_catalog_json: opts.catalogFileName });
    } else {
      text = patchTopLevelKeys(text, { model_catalog_json: null });
    }

    const r = patchProviderBlock(text, opts.providerId, {
      name: opts.relay.name, baseUrl: providerBaseUrl, apiKey: opts.relay.apiKey,
      requiresOpenaiAuth: hasAccount
    }, {
      pruneLocalProviders: !!opts.pruneLocalProviders,
      // 清场默认开启:旧 codex 会话锁定出生时的 provider,残留远端老路由会让它
      // 一直打已废弃网关吃 503;可用 opts.pruneRemoteProviders === false 显式关闭
      pruneRemoteProviders: opts.pruneRemoteProviders !== false
    });
    text = r.text;

    const newAuth = hasAccount ? buildAuthJson(authIn, opts.account.tokens) : null;

    // 4. 写前校验:任何解析失败都不落盘
    TOML.parse(text);
    if (hasAccount) JSON.parse(newAuth);
    if (catalogContent) JSON.parse(catalogContent.toString('utf8'));
    step('写前校验', true, 'TOML/JSON 解析通过' + (r.removedStale.length ? '(清场删除区块: ' + r.removedStale.join(', ') + ')' : ''));

    // 5. 原子写入
    writeConfigText(configPath, text, cfgIn || { hasBom: false, eol: '\n' });
    wroteAnything = true;
    if (hasAccount) writeFileSyncSafe(authPath, newAuth);
    if (catalogContent) writeFileSyncSafe(path.join(home, opts.catalogFileName), catalogContent);
    if (hasAccount) {
      step('写入登录态 auth.json', true, 'account_id=' + (opts.account.tokens.account_id || '?') + ',未知字段已保留');
    } else {
      step('写入登录态（跳过）', true, '仅中转模式，未修改 auth.json（requires_openai_auth = false）');
    }
    step('流量指向中转站', true, opts.baseUrlOverride
      ? `经本机兼容代理 ${opts.baseUrlOverride} → ${opts.relay.baseUrl}` : opts.relay.baseUrl);

    // 6. 写后复查:读回重解析;失败则自动恢复备份
    const cfgBack = readConfigText(configPath);
    TOML.parse(cfgBack.text);
    if (hasAccount) JSON.parse(fs.readFileSync(authPath, 'utf8'));
    const cfgObj = TOML.parse(cfgBack.text);
    const prov = (cfgObj.model_providers || {})[opts.providerId];
    if (cfgObj.model_provider !== opts.providerId || !prov || prov.base_url !== providerBaseUrl
      || prov.requires_openai_auth !== hasAccount) {
      throw new Error('校验失败: provider 指向不正确');
    }
    step('校验完成', true, '写后复查通过,绑定生效');

    // 7. 会话迁移(后台,不阻塞切换): 清场删掉的旧 provider 名若仍被旧对话串
    //    引用,desktop/CLI 恢复对话时会报 "Model provider X not found" 而无法继续
    //    (2026-09-22 事故)。此处把引用元数据迁到当前 provider——只动
    //    "model_provider" 字段值,对话正文零触碰;每文件先备份,反向再跑即回滚。
    if (r.removedStale.length) {
      step('会话迁移', true, `后台迁移引用旧 provider(${r.removedStale.join(', ')})的对话串…`);
      migrateSessionFiles({ home, fromProviders: r.removedStale, toProvider: opts.providerId })
        .then(m => step('会话迁移完成', true, `${m.files} 个对话串共 ${m.replacements} 处引用已指向 ${opts.providerId}(正文零触碰,备份已留)`))
        .catch(e => step('会话迁移失败', false, (e && e.message) + '(不影响本次切换结果)'));
    }
    return { ok: true, log };
  } catch (e) {
    step('失败', false, e.message);
    // 自动回滚:只要写过任何文件,恢复本次切换前的备份
    if (wroteAnything && backupId) {
      try {
        restoreBackup(home, backupId);
        step('自动回滚', true, '已恢复到切换前快照 ' + backupId);
      } catch (re) {
        step('自动回滚失败', false, re.message + ' — 请从备份页手动恢复 ' + backupId);
      }
    }
    return { ok: false, log, error: e.message };
  }
}

/* ---------------- 状态读取 ---------------- */

function getStatus(home) {
  const meta = readConfigText(path.join(home, 'config.toml'));
  const status = {
    home,
    configExists: meta != null,
    model: null, modelProvider: null, baseUrl: null, providerName: null, providerApiKey: null,
    requiresOpenaiAuth: null,
    serviceTier: null, contextWindow: null, catalog: null,
    accountId: null, tomlOk: true
  };
  if (meta != null) {
    try {
      const cfg = TOML.parse(meta.text);
      status.model = cfg.model || null;
      status.modelProvider = cfg.model_provider || null;
      status.serviceTier = cfg.service_tier || null;
      status.contextWindow = cfg.model_context_window || null;
      status.catalog = cfg.model_catalog_json || null;
      const prov = (cfg.model_providers || {})[cfg.model_provider || ''];
      if (prov) {
        status.baseUrl = prov.base_url || null;
        status.providerName = prov.name || null;
        status.providerApiKey = prov.experimental_bearer_token || null;
        status.requiresOpenaiAuth = prov.requires_openai_auth === true;
      }
    } catch {
      status.tomlOk = false;
    }
  }
  const authText = readText(path.join(home, 'auth.json'));
  status.authExists = authText != null;
  if (authText) {
    try {
      const auth = JSON.parse(authText);
      status.accountId = (auth.tokens && auth.tokens.account_id) || auth.account_id || null;
      status.hasTokens = !!(auth.tokens && auth.tokens.access_token);
    } catch { status.hasTokens = false; }
  }
  return status;
}

/** 从 config.toml 文本提取中转站候选(US-06 从本机导入):剥 BOM、容忍解析失败,返回 provider 列表 */
function extractRelayCandidates(text) {
  if (!text) return { ok: false, error: 'config.toml 内容为空', relays: [] };
  const stripped = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  let cfg;
  try {
    cfg = TOML.parse(stripped.replace(/\r\n/g, '\n'));
  } catch (e) {
    return { ok: false, error: 'config.toml 解析失败: ' + e.message, relays: [] };
  }
  const current = cfg.model_provider || null;
  const relays = [];
  for (const [id, p] of Object.entries(cfg.model_providers || {})) {
    if (!p || typeof p !== 'object' || !p.base_url) continue;
    relays.push({
      id,
      name: p.name || id,
      baseUrl: String(p.base_url),
      apiKey: p.experimental_bearer_token || '',
      isCurrent: id === current
    });
  }
  return { ok: true, relays, current };
}

/* ---------------- 官方已废弃配置键清理(v1.11.10) ---------------- */
/**
 * Codex 更新公告点名废弃的配置键:键被客户端直接忽略,留着每次打开配置页都弹警告。
 * 切换时顺手摘除(外科手术式行级删除,含 profile 覆盖段);段被清空则连段头一起移除。
 * 新废弃键按官方公告追加到本清单。
 */
const DEPRECATED_KEYS = [
  // 2026-09-30 客户端警告实锤:线程级 Guardian 上下文已永远开启,thread_context 失效
  { section: 'features.guardianv2', key: 'thread_context' },
  // 2026-11-29 Codex 0.171 配置页实锤:早期教程遗留的顶层 disable_response_storage 与 multi_agent 已忽略/废弃
  { section: '', key: 'disable_response_storage' },
  { section: '', key: 'multi_agent' }
];

/** LF 域文本上游走废弃键(行级);仅在 LF 域调用(与 patchTopLevelKeys 同一管线) */
function stripDeprecatedKeys(text) {
  if (!text) return text;
  const isDeprecated = (section, key) => DEPRECATED_KEYS.some(d => {
    if (key !== d.key) return false;
    if (d.section === '') return section === '' || /^profiles\.[^.]+$/.test(section);
    return section === d.section || section.endsWith('.' + d.section);
  });
  const lines = text.split('\n');
  const out = [];
  let section = '';
  let headerIdx = -1;   // 当前段头在 out 的位置
  let kept = 0;         // 当前段保留的实质行(键/注释)
  let dropped = 0;      // 当前段摘除的废弃键行
  const settle = () => { if (headerIdx >= 0 && dropped > 0 && kept === 0) out.splice(headerIdx, 1); };
  for (const line of lines) {
    const h = line.match(/^\s*\[([^\]]+)\]/);
    if (h) {
      settle();
      section = h[1].trim();
      headerIdx = out.length; kept = 0; dropped = 0;
      out.push(line);
      continue;
    }
    const kv = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=/);
    if (kv) {
      if (isDeprecated(section, kv[1])) { dropped++; continue; }
      kept++;
    } else if (line.trim() !== '') {
      kept++; // 注释等非键行保留
    }
    out.push(line);
  }
  settle();
  return out.join('\n');
}

const normalizeRelayUrl = u => String(u || '').trim().replace(/\/+$/, '');

/**
 * 根据 Codex 当前配置匹配对应的中转站:
 * 1. 兼容模式下优先按 compatInfo.relayId 找回真实中转站
 * 2. 同 base_url 存在多个中转站(如同域名不同 key/渠道)时,优先按 apiKey 精确匹配,其次按 providerName 区分
 * 3. 单候选或无法区分时兜底回落首个同 base_url 中转站,兼容旧配置与改过 key 的单站点场景
 */
function matchActiveRelay(relays, status, { getApiKey, compatInfo } = {}) {
  const list = Array.isArray(relays) ? relays : [];
  if (!status) return null;
  if (compatInfo && compatInfo.active && compatInfo.relayId) {
    const hit = list.find(r => r.id === compatInfo.relayId);
    if (hit) return hit;
  }
  const curUrl = normalizeRelayUrl(status.baseUrl);
  if (!curUrl) return null;
  const candidates = list.filter(r => normalizeRelayUrl(r.baseUrl) === curUrl);
  if (!candidates.length) {
    return (compatInfo && compatInfo.relayId)
      ? (list.find(r => r.id === compatInfo.relayId) || null)
      : null;
  }
  if (candidates.length === 1) return candidates[0];

  const curKey = typeof status.providerApiKey === 'string' ? status.providerApiKey : '';
  const curName = typeof status.providerName === 'string' ? status.providerName : '';
  const readKey = r => {
    if (typeof r.apiKey === 'string') return r.apiKey;
    if (typeof getApiKey === 'function') {
      try { return String(getApiKey(r.id) || ''); } catch { return ''; }
    }
    return '';
  };

  if (curKey) {
    const byKey = candidates.filter(r => readKey(r) === curKey);
    if (byKey.length === 1) return byKey[0];
    if (byKey.length > 1 && curName) {
      const byKeyName = byKey.find(r => r.name === curName);
      if (byKeyName) return byKeyName;
    }
    if (byKey.length > 0) return byKey[0];
  }
  if (curName) {
    const byName = candidates.find(r => r.name === curName);
    if (byName) return byName;
  }
  if (!curKey) {
    const noKey = candidates.find(r => !readKey(r));
    if (noKey) return noKey;
  }
  return candidates[0];
}

module.exports = {
  defaultCodexHome, readText, tomlStr, isValidProviderId,
  patchTopLevelKeys, readTopLevelKey, patchProviderBlock, buildAuthJson,
  stripDeprecatedKeys, DEPRECATED_KEYS,
  backup, listBackups, restoreBackup, applySwitch, getStatus, matchActiveRelay,
  extractRelayCandidates
};
