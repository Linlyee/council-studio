/**
 * Antigravity 本地工作区原子落盘器 (Workspace Sync)
 *
 * 将已编译/定稿的 DCHP 交付包以“写 .tmp 再 renameSync”的原子方式落盘到用户本地目录，
 * 避免 Antigravity 在读取文件时读到半截内容。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { HandoffPackDTO } from '../../../shared/types';
import { getAppSettings, getDb } from '../db/index';

const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

/**
 * 构造兼容 Windows / macOS / Linux 的可读安全目录名片段（保留中文与字母数字）。
 */
export function buildSafeSlug(title: string, fallbackId: string): string {
  const cleaned = title
    .normalize('NFKC')
    // 剔除 Windows 非法路径字符与 ASCII 控制字符
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    // 合并空白与常见标点为短横线
    .replace(/[\s·•,，。!！?？;；()（）【】[\]{}]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 48)
    .replace(/[.-]+$/g, '');

  if (!cleaned || WINDOWS_RESERVED_NAMES.has(cleaned.toLowerCase())) {
    const safeFallback = fallbackId
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 24);
    return safeFallback || 'handoff';
  }
  return cleaned;
}

export function formatDateStamp(isoDate?: string): string {
  const d = isoDate ? new Date(isoDate) : new Date();
  const safeDate = Number.isNaN(d.getTime()) ? new Date() : d;
  const y = safeDate.getFullYear();
  const m = String(safeDate.getMonth() + 1).padStart(2, '0');
  const day = String(safeDate.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

export function buildPackFolderName(pack: HandoffPackDTO): string {
  const stamp = formatDateStamp(pack.createdAt);
  const slug = buildSafeSlug(pack.title || pack.payload?.meta?.title || '', pack.id);
  return `${stamp}-${slug}-v${pack.revision}`;
}

/**
 * 原子写入 UTF-8 文本文件：先写同目录随机 `.tmp` 文件，再 `renameSync` 替换目标。
 * Windows 下若遭遇杀软/索引短暂占用，重试最多 3 次。
 */
export function atomicWriteFileSync(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });

  const suffix = `${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = `${targetPath}.${suffix}.tmp`;

  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8' });

    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.renameSync(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
          throw err;
        }
        // 短暂同步让步（Windows 文件锁极短窗口）
        const waitUntil = Date.now() + 25 * (attempt + 1);
        while (Date.now() < waitUntil) {
          // busy-wait 25~75ms 仅在 Windows 极罕见锁冲突时触发
        }
      }
    }
    throw lastErr;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // 忽略清理异常
    }
    throw err;
  }
}

function buildLatestIndexMd(pack: HandoffPackDTO, packDir: string): string {
  const normalizedDir = packDir.replace(/\\/g, '/');
  const lines: string[] = [
    `# Antigravity 最新决策交付索引 (LATEST)`,
    '',
    `> 本文件由 **Council Studio · 智策工坊** 自动原子更新，可直接在 Antigravity 中引用本文件开始内容创作。`,
    '',
    `- **标题**：${pack.title}`,
    `- **Pack ID**：\`${pack.id}\` · 版本 \`v${pack.revision}\` · 状态 \`${pack.status}\` · 体裁 \`${pack.presetType}\``,
    `- **交付目录**：\`${normalizedDir}\``,
    `- **核心文件**：`,
    `  - \`${normalizedDir}/CREATION_PROMPT.md\`（推荐直接作为创作指令）`,
    `  - \`${normalizedDir}/BRIEF.md\`（人类可读完整方案书）`,
    `  - \`${normalizedDir}/handoff.json\`（DCHP v1.0 机器协议主干）`,
    `  - \`${normalizedDir}/DECISION_LOG.md\`（采纳/否决审计记录）`,
    `- **同步时间**：${new Date().toISOString()}`,
    '',
    '---',
    '',
    pack.creationPromptMd.trim(),
    '',
    '---',
    '',
    '<details>',
    '<summary>附：完整人类可读方案书 (BRIEF.md 折叠参考)</summary>',
    '',
    pack.briefMd.trim(),
    '',
    '</details>',
    '',
  ];
  return lines.join('\n');
}

/**
 * 同步交付包到本地 Antigravity 工作区目录并回写数据库路径。
 */
export async function syncHandoffToWorkspace(
  pack: HandoffPackDTO,
  workspaceDir?: string,
): Promise<string> {
  const configuredRoot =
    workspaceDir?.trim() || getAppSettings().antigravityWorkspaceDir;
  if (!configuredRoot) {
    throw new Error('未配置 Antigravity 本地工作区目录 (antigravityWorkspaceDir)');
  }

  const rootDir = path.resolve(configuredRoot);
  fs.mkdirSync(rootDir, { recursive: true });

  const folderName = buildPackFolderName(pack);
  const packDir = path.join(rootDir, folderName);
  fs.mkdirSync(packDir, { recursive: true });

  const handoffJsonText = `${JSON.stringify(pack.payload, null, 2)}\n`;

  atomicWriteFileSync(path.join(packDir, 'handoff.json'), handoffJsonText);
  atomicWriteFileSync(path.join(packDir, 'BRIEF.md'), pack.briefMd);
  atomicWriteFileSync(
    path.join(packDir, 'CREATION_PROMPT.md'),
    pack.creationPromptMd,
  );
  atomicWriteFileSync(path.join(packDir, 'DECISION_LOG.md'), pack.decisionLogMd);

  // 原子更新根目录 LATEST.md 与 LATEST.json，方便 Antigravity 一键直读
  atomicWriteFileSync(
    path.join(rootDir, 'LATEST.md'),
    buildLatestIndexMd(pack, packDir),
  );

  const latestJson = {
    updated_at: new Date().toISOString(),
    pack_id: pack.id,
    revision: pack.revision,
    status: pack.status,
    preset_type: pack.presetType,
    title: pack.title,
    pack_dir: packDir,
    files: {
      handoff_json: path.join(packDir, 'handoff.json'),
      brief_md: path.join(packDir, 'BRIEF.md'),
      creation_prompt_md: path.join(packDir, 'CREATION_PROMPT.md'),
      decision_log_md: path.join(packDir, 'DECISION_LOG.md'),
    },
    payload: pack.payload,
  };
  atomicWriteFileSync(
    path.join(rootDir, 'LATEST.json'),
    `${JSON.stringify(latestJson, null, 2)}\n`,
  );

  // 回写数据库 exported_workspace_path
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE handoff_packs
     SET exported_workspace_path = ?, updated_at = ?
     WHERE id = ?`,
  ).run(packDir, now, pack.id);

  return packDir;
}
