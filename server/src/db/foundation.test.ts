import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  computeCredentialFingerprint,
  decryptSecret,
  encryptSecret,
  maskApiKey,
  resetMasterKeyCache,
  sanitizeLogText,
  validateBaseUrl,
} from '../crypto';
import {
  SEED_DEMO_PROVIDER_ID,
  SEED_PARTNER_ROLE_IDS,
  SEED_ROLE_IDS,
  appendRoomEvent,
  closeDb,
  getAppSettings,
  initDb,
  listRoomEventsAfter,
  mapProviderRow,
  mapRoleRow,
  updateAppSettings,
} from './index';

describe('Stage 1 地基验证：安全加密、SSRF 防护与 SQLite WAL 种子数据', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-studio-test-'));

  after(() => {
    closeDb();
    delete process.env.DATA_DIR;
    delete process.env.ALLOW_LOCAL_PROVIDERS;
    resetMasterKeyCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('AES-256-GCM 主密钥自动落盘 DATA_DIR/.master.key 且加解密往返一致', () => {
    process.env.DATA_DIR = tmpDir;
    resetMasterKeyCache();

    const plaintext = 'sk-test-council-studio-secret-9876543210';
    const enc = encryptSecret(plaintext);

    assert.ok(enc.ciphertext && enc.iv && enc.authTag);
    assert.notEqual(enc.ciphertext, plaintext);
    assert.equal(decryptSecret(enc), plaintext);

    const keyFile = path.join(tmpDir, '.master.key');
    assert.ok(fs.existsSync(keyFile), '应在 DATA_DIR 下自动生成 .master.key');

    // 重新清除缓存后从磁盘主密钥仍可正确解密
    resetMasterKeyCache();
    assert.equal(decryptSecret(enc), plaintext);
  });

  it('API Key 脱敏、日志清洗与凭证指纹计算正确', () => {
    assert.equal(maskApiKey('sk-proj-1234567890abcd'), 'sk-pro...abcd');
    assert.equal(maskApiKey('short'), '****');
    assert.equal(maskApiKey(''), '');

    const dirty = 'Failed auth with Bearer sk-abc1234567890xyz and x-api-key=secret_token_999';
    const clean = sanitizeLogText(dirty);
    assert.ok(!clean.includes('sk-abc1234567890xyz'));
    assert.ok(!clean.includes('secret_token_999'));

    const fp1 = computeCredentialFingerprint('https://api.openai.com/v1/', 'sk-111');
    const fp2 = computeCredentialFingerprint('https://api.openai.com/v1', 'sk-111');
    assert.equal(fp1, fp2);
  });

  it('SSRF 防护：阻断云元数据地址，本地模式默认放行 Ollama localhost', () => {
    delete process.env.ALLOW_LOCAL_PROVIDERS;
    assert.equal(validateBaseUrl('http://169.254.169.254/latest/meta-data').ok, false);
    assert.equal(validateBaseUrl('http://metadata.google.internal/computeMetadata').ok, false);
    assert.equal(validateBaseUrl('file:///etc/passwd').ok, false);

    const localOllama = validateBaseUrl('http://127.0.0.1:11434/v1/');
    assert.equal(localOllama.ok, true);
    if (localOllama.ok) {
      assert.equal(localOllama.isLocal, true);
      assert.equal(localOllama.normalizedUrl, 'http://127.0.0.1:11434/v1');
    }

    process.env.ALLOW_LOCAL_PROVIDERS = 'false';
    assert.equal(validateBaseUrl('http://127.0.0.1:11434/v1').ok, false);
    assert.equal(validateBaseUrl('https://api.openai.com/v1').ok, true);
    delete process.env.ALLOW_LOCAL_PROVIDERS;
  });

  it('SQLite 初始化建表、幂等种子数据（1 Demo + 4 角色 + settings）与事件递增正常', () => {
    const db = initDb(':memory:');

    const providers = db
      .prepare('SELECT * FROM model_providers')
      .all()
      .map((r) => mapProviderRow(r as Record<string, unknown>));
    assert.equal(providers.length, 1);
    assert.equal(providers[0].id, SEED_DEMO_PROVIDER_ID);
    assert.equal(providers[0].providerType, 'demo_simulator');
    assert.equal(providers[0].hasApiKey, false);

    const roles = db
      .prepare('SELECT * FROM roles')
      .all()
      .map((r) => mapRoleRow(r as Record<string, unknown>));
    assert.equal(roles.length, 8, '应包含 4 个经典分工角色 + 4 个顶尖合伙人 PM 角色');
    const roleIds = new Set(roles.map((r) => r.id));
    assert.ok(roleIds.has(SEED_ROLE_IDS.moderator));
    assert.ok(roleIds.has(SEED_ROLE_IDS.specialist));
    assert.ok(roleIds.has(SEED_ROLE_IDS.critic));
    assert.ok(roleIds.has(SEED_ROLE_IDS.synthesizer));
    assert.ok(roleIds.has(SEED_PARTNER_ROLE_IDS.growth));
    assert.ok(roleIds.has(SEED_PARTNER_ROLE_IDS.insight));
    assert.ok(roleIds.has(SEED_PARTNER_ROLE_IDS.logic));
    assert.ok(roleIds.has(SEED_PARTNER_ROLE_IDS.challenger));
    const partnerRoles = roles.filter((r) => r.capabilities.includes('partner_pm'));
    assert.equal(partnerRoles.length, 4);

    const settings = getAppSettings();
    assert.ok(settings.antigravityWorkspaceDir.endsWith('handoffs'));
    const updated = updateAppSettings({ defaultMaxDebateRounds: 2 });
    assert.equal(updated.defaultMaxDebateRounds, 2);

    // 验证事件追加与 Last-Event-ID 增量读取
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO rooms (id, title, orchestration_mode, config_json, status, created_at, updated_at)
       VALUES ('room_t1', '测试房间', 'delegated_council', '{}', 'idle', ?, ?)`,
    ).run(now, now);

    const seq1 = appendRoomEvent({
      type: 'run.stage_changed',
      roomId: 'room_t1',
      runId: 'run_t1',
      stage: 'INTAKE',
      round: 1,
      totalTokens: 0,
      totalCostUsd: 0,
      timestamp: now,
    });
    const seq2 = appendRoomEvent({
      type: 'run.stage_changed',
      roomId: 'room_t1',
      runId: 'run_t1',
      stage: 'EXECUTE',
      round: 1,
      totalTokens: 120,
      totalCostUsd: 0,
      timestamp: now,
    });
    assert.ok(seq2 > seq1);
    const missed = listRoomEventsAfter('room_t1', seq1);
    assert.equal(missed.length, 1);
    assert.equal(missed[0].seq, seq2);
  });

  it('P1-1 回归：老库旧版出厂预设角色自动升级为自然人话人设，且绝不覆盖用户自定义与已绑定模型', () => {
    const legacyDbPath = path.join(tmpDir, 'legacy-migration.db');
    const db = initDb(legacyDbPath);
    const now = new Date().toISOString();

    // 插入一个自定义真实模型，绑定到林深上验证迁移不破坏模型绑定
    db.prepare(
      `INSERT INTO model_providers (
        id, name, provider_type, scope, base_url,
        api_key_ciphertext, api_key_iv, api_key_tag, key_preview,
        model_name, default_params_json, capabilities_json,
        concurrency_limit, pricing_json, created_at, updated_at
      ) VALUES ('prov_user_custom', '我的模型', 'openai_compatible', 'global', 'https://api.openai.com/v1',
        '', '', '', 'sk-xx...1234', 'gpt-4o', '{}', '{}', 4, '{}', ?, ?)`,
    ).run(now, now);

    // 模拟旧版出厂人设（含 Principal PM / Antigravity / > 核心结论：）
    db.prepare(
      `UPDATE roles SET tagline = ?, system_prompt = ?, default_provider_id = 'prov_user_custom' WHERE id = ?`,
    ).run(
      '顶尖全栈 PM，擅长全局商业闭环',
      '你是「林深 · 战略增长合伙人」，一位拥有全局商业视野的顶尖项目经理（Principal PM）。',
      SEED_PARTNER_ROLE_IDS.growth,
    );
    db.prepare(`UPDATE roles SET tagline = ?, system_prompt = ? WHERE id = ?`).run(
      '裁决多方分歧，输出面向 Antigravity 的标准交付包',
      '最终产出必须直接服务于下游 Antigravity 创作 Agent。',
      SEED_ROLE_IDS.synthesizer,
    );
    db.prepare(`UPDATE roles SET system_prompt = ? WHERE id = ?`).run(
      '3. 输出格式规范：首行必须以「> 核心结论：...」写明结论。',
      SEED_ROLE_IDS.specialist,
    );

    // 模拟用户自己手动改写过的苏禾自定义人设（不应被迁移覆盖）
    const customTagline = '我自定义的播客策划搭子';
    const customPrompt = '你是我专属的播客内容搭档，聊每期选题时先给三个反差标题。';
    db.prepare(`UPDATE roles SET tagline = ?, system_prompt = ? WHERE id = ?`).run(
      customTagline,
      customPrompt,
      SEED_PARTNER_ROLE_IDS.insight,
    );

    // 模拟重启重新初始化旧数据库
    closeDb();
    const reopened = initDb(legacyDbPath);

    const growthRow = mapRoleRow(
      reopened
        .prepare('SELECT * FROM roles WHERE id = ?')
        .get(SEED_PARTNER_ROLE_IDS.growth) as Record<string, unknown>,
    );
    assert.ok(!growthRow.tagline.includes('顶尖全栈 PM'), '旧版林深 tagline 应升级');
    assert.ok(!growthRow.systemPrompt.includes('Principal PM'), '旧版林深 prompt 应升级为自然口语');
    assert.equal(
      growthRow.defaultProviderId,
      'prov_user_custom',
      '迁移绝不可覆盖用户已绑定的模型 Provider',
    );

    const synthRow = mapRoleRow(
      reopened
        .prepare('SELECT * FROM roles WHERE id = ?')
        .get(SEED_ROLE_IDS.synthesizer) as Record<string, unknown>,
    );
    assert.ok(!synthRow.tagline.includes('Antigravity'), '旧版终审 tagline 应去除 Antigravity 硬绑定');
    assert.ok(!synthRow.systemPrompt.includes('Antigravity'), '旧版终审 prompt 应去除 Antigravity 硬绑定');

    const specRow = mapRoleRow(
      reopened
        .prepare('SELECT * FROM roles WHERE id = ?')
        .get(SEED_ROLE_IDS.specialist) as Record<string, unknown>,
    );
    assert.ok(!specRow.systemPrompt.includes('首行必须以「> 核心结论：'), '旧版调研专家死板前缀应已升级');

    const insightRow = mapRoleRow(
      reopened
        .prepare('SELECT * FROM roles WHERE id = ?')
        .get(SEED_PARTNER_ROLE_IDS.insight) as Record<string, unknown>,
    );
    assert.equal(insightRow.tagline, customTagline, '用户自定义 tagline 绝不可被覆盖');
    assert.equal(insightRow.systemPrompt, customPrompt, '用户自定义 systemPrompt 绝不可被覆盖');
  });
});
