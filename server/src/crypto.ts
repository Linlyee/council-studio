import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
}

export interface UrlValidationSuccess {
  ok: true;
  normalizedUrl: string;
  isLocal: boolean;
}

export interface UrlValidationFailure {
  ok: false;
  error: string;
}

export type UrlValidationResult = UrlValidationSuccess | UrlValidationFailure;

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;

let cachedMasterKey: Buffer | null = null;
let cachedKeySource: string | null = null;

/**
 * 统一数据目录，默认指向工作目录下 ./data（可通过环境变量 DATA_DIR 覆盖）。
 */
export function getDataDir(): string {
  return process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');
}

/**
 * 清除内存中的主密钥缓存（仅用于单元测试切换临时 DATA_DIR 或密钥场景）。
 */
export function resetMasterKeyCache(): void {
  cachedMasterKey = null;
  cachedKeySource = null;
}

function parseMasterKeyMaterial(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  // 容错：若用户填入任意口令字符串，通过 SHA-256 稳定派生 32-byte 密钥
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

/**
 * 获取 AES-256-GCM 主密钥：
 * 优先级：process.env.MASTER_ENCRYPTION_KEY -> DATA_DIR/.master.key（首次自动原子生成落盘）。
 * 严格落实 #11 裁决：不写入非挂载目录 .env.local，确保 Windows 与 Docker 数据卷持久化不丢密钥。
 */
export function getMasterKey(): Buffer {
  const envKey = process.env.MASTER_ENCRYPTION_KEY?.trim();
  if (envKey) {
    const source = `env:${envKey.length}`;
    if (cachedMasterKey && cachedKeySource === source) {
      return cachedMasterKey;
    }
    cachedMasterKey = parseMasterKeyMaterial(envKey);
    cachedKeySource = source;
    return cachedMasterKey;
  }

  const dataDir = getDataDir();
  const keyFile = path.join(dataDir, '.master.key');
  const source = `file:${keyFile}`;

  if (cachedMasterKey && cachedKeySource === source) {
    return cachedMasterKey;
  }

  fs.mkdirSync(dataDir, { recursive: true });

  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, 'utf8');
    cachedMasterKey = parseMasterKeyMaterial(raw);
    cachedKeySource = source;
    return cachedMasterKey;
  }

  // 首次运行自动生成 32-byte 随机主密钥并原子写入 DATA_DIR/.master.key
  const generated = crypto.randomBytes(KEY_BYTES);
  const hex = generated.toString('hex');
  const tmpFile = `${keyFile}.${process.pid}.${Date.now()}.tmp`;

  fs.writeFileSync(tmpFile, `${hex}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, keyFile);

  console.info(
    `[security] 已自动生成加密主密钥并保存至 ${keyFile}。请妥善备份此文件（或在生产环境通过 MASTER_ENCRYPTION_KEY 环境变量注入），丢失后已加密存储的 API Key 将无法解密。`,
  );

  cachedMasterKey = generated;
  cachedKeySource = source;
  return generated;
}

/**
 * 使用 AES-256-GCM 加密明文密钥（每次随机生成 12-byte IV，输出 16-byte AuthTag）。
 */
export function encryptSecret(plaintext: string): EncryptedSecret {
  if (!plaintext) {
    return { ciphertext: '', iv: '', authTag: '' };
  }
  const key = getMasterKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

/**
 * 使用 AES-256-GCM 解密已加密的 API Key。
 */
export function decryptSecret(secret: EncryptedSecret): string {
  if (!secret.ciphertext || !secret.iv || !secret.authTag) {
    return '';
  }
  const key = getMasterKey();
  const iv = Buffer.from(secret.iv, 'base64');
  const authTag = Buffer.from(secret.authTag, 'base64');
  const ciphertext = Buffer.from(secret.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * 计算按凭证分桶限流的稳定指纹：sha256(normalized_base_url + "::" + api_key)
 * 避免多个角色共用同一个厂商 API Key 时各自并发触发 429 RPM 限流风暴。
 */
export function computeCredentialFingerprint(
  baseUrl: string,
  apiKey: string,
): string {
  const normalized = baseUrl.trim().replace(/\/+$/, '').toLowerCase();
  return crypto
    .createHash('sha256')
    .update(`${normalized}::${apiKey.trim()}`, 'utf8')
    .digest('hex');
}

/**
 * 将 API Key 脱敏为仅可用于 UI 展示的掩码（如 sk-pro...a9F2）。
 */
export function maskApiKey(rawKey: string | null | undefined): string {
  const key = (rawKey ?? '').trim();
  if (!key) return '';
  if (key.length <= 8) {
    return '****';
  }
  if (key.length <= 14) {
    return `${key.slice(0, 3)}...${key.slice(-3)}`;
  }
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

/**
 * 清洗日志或异常信息中的潜在敏感凭据，杜绝明文 Key 流入终端或前端错误提示。
 */
export function sanitizeLogText(text: string): string {
  if (!text) return '';
  return text
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]{10,}/gi, 'Bearer [REDACTED]')
    .replace(/((?:x-api-key|api[_-]?key|authorization)\s*[:=]\s*["']?)[^\s"',;}]+/gi, '$1[REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_\-]{12,})\b/g, 'sk-[REDACTED]')
    .replace(/\b(AIza[0-9A-Za-z_\-]{20,})\b/g, 'AIza[REDACTED]')
    .replace(/\b(gsk_[A-Za-z0-9_\-]{16,})\b/g, 'gsk_[REDACTED]');
}

// ==================== 自定义 Base URL 的 SSRF 安全校验 ====================

const METADATA_HOSTS = new Set([
  '169.254.169.254',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'fd00:ec2::254',
]);

function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').trim().toLowerCase();
}

function isIpv4MetadataOrLinkLocal(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  // 0.0.0.0/8（未指定）、169.254.0.0/16（云元数据 & 链路本地）、100.64.0.0/10（CGNAT/云内网元数据）
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isIpv4Loopback(ip: string): boolean {
  return ip.startsWith('127.');
}

function isIpv4Private(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isIpv6LocalOrPrivate(ip: string): {
  isMetadataOrLinkLocal: boolean;
  isLoopback: boolean;
  isPrivate: boolean;
} {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '0:0:0:0:0:0:0:1') {
    return { isMetadataOrLinkLocal: false, isLoopback: true, isPrivate: false };
  }
  if (lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return { isMetadataOrLinkLocal: true, isLoopback: false, isPrivate: false };
  }
  // IPv4-mapped IPv6（如 ::ffff:169.254.169.254 / ::ffff:127.0.0.1）
  const v4Match = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Match) {
    const v4 = v4Match[1];
    return {
      isMetadataOrLinkLocal: isIpv4MetadataOrLinkLocal(v4),
      isLoopback: isIpv4Loopback(v4),
      isPrivate: isIpv4Private(v4),
    };
  }
  if (lower.startsWith('fc') || lower.startsWith('fd')) {
    return { isMetadataOrLinkLocal: false, isLoopback: false, isPrivate: true };
  }
  return { isMetadataOrLinkLocal: false, isLoopback: false, isPrivate: false };
}

/**
 * 校验用户填写的模型 API Base URL：
 * - 强制仅允许 http/https，禁止内嵌凭据；
 * - 始终封禁云元数据地址（169.254.169.254 / 100.100.100.200 / metadata.google.internal 等）与链路本地段；
 * - 本地单机模式默认 ALLOW_LOCAL_PROVIDERS !== 'false'，放行 localhost / 127.0.0.1 / ::1 / host.docker.internal（支持本机 Ollama / LM Studio）；
 * - 公网部署设置 ALLOW_LOCAL_PROVIDERS=false 时一并封禁所有本机与私网地址。
 */
export function validateBaseUrl(rawUrl: string): UrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Base URL 不能为空' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Base URL 格式非法，请以 http:// 或 https:// 开头' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: `不支持的协议 "${parsed.protocol}"，仅允许 http/https` };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL 不允许内嵌用户名或密码' };
  }

  const host = normalizeHostname(parsed.hostname);
  if (!host) {
    return { ok: false, error: 'Base URL 缺少有效主机名' };
  }

  if (METADATA_HOSTS.has(host)) {
    return { ok: false, error: `安全拦截：禁止访问云元数据地址 "${host}"` };
  }

  const allowLocalProviders = process.env.ALLOW_LOCAL_PROVIDERS !== 'false';
  const ipVersion = net.isIP(host);

  let isLocal = false;

  if (host === 'localhost' || host.endsWith('.localhost') || host === 'host.docker.internal') {
    isLocal = true;
    if (!allowLocalProviders) {
      return {
        ok: false,
        error: '安全拦截：当前部署已禁用本地端点（ALLOW_LOCAL_PROVIDERS=false）',
      };
    }
  } else if (ipVersion === 4) {
    if (isIpv4MetadataOrLinkLocal(host)) {
      return { ok: false, error: `安全拦截：禁止访问链路本地或云元数据网段 "${host}"` };
    }
    if (isIpv4Loopback(host)) {
      isLocal = true;
      if (!allowLocalProviders) {
        return { ok: false, error: '安全拦截：已禁用本机环回地址访问' };
      }
    } else if (isIpv4Private(host)) {
      isLocal = true;
      if (!allowLocalProviders) {
        return { ok: false, error: `安全拦截：禁止访问内网地址 "${host}"` };
      }
    }
  } else if (ipVersion === 6) {
    const v6 = isIpv6LocalOrPrivate(host);
    if (v6.isMetadataOrLinkLocal) {
      return { ok: false, error: `安全拦截：禁止访问 IPv6 链路本地/元数据地址 "${host}"` };
    }
    if (v6.isLoopback || v6.isPrivate) {
      isLocal = true;
      if (!allowLocalProviders) {
        return { ok: false, error: `安全拦截：已禁用本地/内网 IPv6 地址 "${host}"` };
      }
    }
  }

  // 去掉尾部多余斜杠，保留有效路径（如 /v1）
  const normalizedUrl = parsed.toString().replace(/\/+$/, '');
  return { ok: true, normalizedUrl, isLocal };
}
