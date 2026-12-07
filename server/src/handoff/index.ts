/**
 * Council Studio · Handoff & Antigravity MCP Bridge 统一导出入口
 *
 * 严格实现并校验 server/src/handoff/contract.ts 锁定的 4 个核心入口。
 */
import type { HandoffBridgeExports } from './contract';
import {
  approveHandoffPack,
  buildHandoffSectionView,
  buildHandoffSummaryView,
  compileAndSaveHandoff,
  computeDchpContentHash,
  getHandoffPackById,
  getLatestHandoffPack,
  listHandoffPacks,
  loadHandoffRenderContext,
  loadRoomReactionsByRoomId,
  loadRoomTasksByRoomId,
} from './compiler';
import { createMcpRouter } from './mcp';
import { renderHandoffDocuments } from './renderer';
import { createHandoffsRouter } from './routes';
import {
  recordCreationFeedback,
  validateDraftAgainstHandoff,
} from './validator';
import { syncHandoffToWorkspace } from './workspaceSync';
import { buildHandoffZip } from './zipBuilder';

// 编译期强断言：确保导出签名与 contract.ts 100% 一致
const _contractCheck = {
  compileAndSaveHandoff,
  syncHandoffToWorkspace,
  createHandoffsRouter,
  createMcpRouter,
} satisfies HandoffBridgeExports;
void _contractCheck;

export {
  compileAndSaveHandoff,
  syncHandoffToWorkspace,
  createHandoffsRouter,
  createMcpRouter,
  // 供单元测试与高级场景复用的辅助函数
  approveHandoffPack,
  buildHandoffSectionView,
  buildHandoffSummaryView,
  buildHandoffZip,
  computeDchpContentHash,
  getHandoffPackById,
  getLatestHandoffPack,
  listHandoffPacks,
  loadHandoffRenderContext,
  loadRoomReactionsByRoomId,
  loadRoomTasksByRoomId,
  recordCreationFeedback,
  renderHandoffDocuments,
  validateDraftAgainstHandoff,
};

export type {
  CompileHandoffInput,
  CompileHandoffParticipant,
  CompileHandoffResult,
  HandoffBridgeExports,
} from './contract';
export type {
  DraftValidationReport,
  DraftViolationItem,
  RecordedCreationFeedback,
} from './validator';
export type { RoundtableRenderContext } from './renderer';
