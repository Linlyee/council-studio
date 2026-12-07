import { useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';
import { copyToClipboard } from '../../lib/format';

interface DarkTerminalBoxProps {
  filename: string;
  badge?: string;
  content: string;
  maxHeightClass?: string;
  onCopied?: () => void;
}

/**
 * 黑曜石暗色精密终端容器 (#090B10)
 * 专用于 JSON Schema、CREATION_PROMPT.md、mcp_config.json 等精密技术产物预览
 */
export function DarkTerminalBox({
  filename,
  badge,
  content,
  maxHeightClass = 'max-h-[460px]',
  onCopied,
}: DarkTerminalBoxProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyToClipboard(content);
    if (ok) {
      setCopied(true);
      onCopied?.();
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const lineCount = content ? content.split(/\r?\n/).length : 0;

  return (
    <div className="obsidian-stage rounded-xl overflow-hidden text-slate-200">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-white/10 bg-[#0D1017]/90">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-600/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-600/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-600/40" />
          </div>
          <Terminal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="font-mono text-[11.5px] text-slate-200 truncate">
            {filename}
          </span>
          {badge ? (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/25 text-sky-300 font-mono text-[10px] shrink-0">
              {badge}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-[10.5px] text-slate-500 tabular-nums hidden sm:inline">
            {lineCount} lines
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-all border ${
              copied
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40 optical-absorb-flash'
                : 'bg-white/6 hover:bg-white/12 text-slate-200 border-white/12'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-3 h-3" />
                已复制
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                复制
              </>
            )}
          </button>
        </div>
      </div>

      <pre
        className={`p-4 overflow-auto font-mono text-[12px] leading-6 text-slate-200 ${maxHeightClass}`}
      >
        <code>{content}</code>
      </pre>
    </div>
  );
}
