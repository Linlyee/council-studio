/**
 * DCHP 交付包纯内存 ZIP 打包器（基于 fflate）
 *
 * 打包 4 份标准交付文件（handoff.json / BRIEF.md / CREATION_PROMPT.md / DECISION_LOG.md）
 * 并附带简要 README，UTF-8 文件名兼容 Windows / macOS / Linux。
 */
import { strToU8, zipSync } from 'fflate';
import type { HandoffPackDTO } from '../../../shared/types';
import { buildPackFolderName } from './workspaceSync';

export interface BuiltZipArchive {
  filename: string;
  folderName: string;
  bytes: Uint8Array;
}

function buildArchiveReadme(pack: HandoffPackDTO): string {
  return [
    `Council Studio · 智策工坊 — Antigravity 决策交付包 (DCHP v1.0)`,
    `============================================================`,
    `标题：${pack.title}`,
    `Pack ID：${pack.id} (v${pack.revision} · ${pack.status})`,
    `目标体裁：${pack.presetType}`,
    `生成时间：${pack.createdAt}`,
    ``,
    `包含文件：`,
    `1. CREATION_PROMPT.md — 推荐直接复制或导入 Antigravity 执行内容创作`,
    `2. BRIEF.md           — 人类可读完整决策方案书（含目标、受众、大纲与约束）`,
    `3. handoff.json       — 机器友好 DCHP v1.0 唯一事实源（适合自动化工作流/MCP）`,
    `4. DECISION_LOG.md    — 多角色采纳/否决/分歧审计记录`,
    ``,
  ].join('\n');
}

export function buildHandoffZip(pack: HandoffPackDTO): BuiltZipArchive {
  const folderName = buildPackFolderName(pack);
  const handoffJsonText = `${JSON.stringify(pack.payload, null, 2)}\n`;

  const bytes = zipSync(
    {
      [`${folderName}/handoff.json`]: strToU8(handoffJsonText),
      [`${folderName}/BRIEF.md`]: strToU8(pack.briefMd),
      [`${folderName}/CREATION_PROMPT.md`]: strToU8(pack.creationPromptMd),
      [`${folderName}/DECISION_LOG.md`]: strToU8(pack.decisionLogMd),
      [`${folderName}/README.txt`]: strToU8(buildArchiveReadme(pack)),
    },
    { level: 6 },
  );

  return {
    filename: `${folderName}.zip`,
    folderName,
    bytes,
  };
}
