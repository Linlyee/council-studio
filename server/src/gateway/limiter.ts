import { computeCredentialFingerprint } from '../crypto';
import { GatewayError } from './types';

interface BucketState {
  active: number;
  limit: number;
  waiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
  }>;
}

/**
 * 按凭证指纹 sha256(baseUrl + apiKey) 管理的进程内并发信号量池。
 * 同一 API 凭证下多个角色并行请求时严格控并发，避免 429 RPM/TPM 重试风暴；
 * 本地 Ollama/LM Studio 自动收紧并发为 1，防止打爆本地显存。
 */
class CredentialLimiterPool {
  private buckets = new Map<string, BucketState>();

  async acquire(
    baseUrl: string,
    apiKey: string,
    limit: number,
    signal?: AbortSignal,
  ): Promise<() => void> {
    if (signal?.aborted) {
      throw new GatewayError('ABORTED', '请求已取消');
    }

    const safeLimit = Math.max(1, Math.min(20, Math.floor(limit || 1)));
    const key = computeCredentialFingerprint(baseUrl, apiKey);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { active: 0, limit: safeLimit, waiters: [] };
      this.buckets.set(key, bucket);
    } else {
      // 取较保守上限，防止同一 Key 不同配置击穿限额
      bucket.limit = Math.min(bucket.limit, safeLimit);
    }

    if (bucket.active < bucket.limit) {
      bucket.active += 1;
      return this.createRelease(key, bucket);
    }

    await new Promise<void>((resolve, reject) => {
      const waiter = { resolve, reject };
      bucket!.waiters.push(waiter);

      if (signal) {
        const onAbort = () => {
          const idx = bucket!.waiters.indexOf(waiter);
          if (idx >= 0) {
            bucket!.waiters.splice(idx, 1);
          }
          reject(new GatewayError('ABORTED', '排队等待并发槽位时请求已取消'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        const origResolve = waiter.resolve;
        waiter.resolve = () => {
          signal.removeEventListener('abort', onAbort);
          origResolve();
        };
      }
    });

    bucket.active += 1;
    return this.createRelease(key, bucket);
  }

  private createRelease(key: string, bucket: BucketState): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      bucket.active = Math.max(0, bucket.active - 1);
      const next = bucket.waiters.shift();
      if (next) {
        next.resolve();
      } else if (bucket.active === 0 && bucket.waiters.length === 0) {
        this.buckets.delete(key);
      }
    };
  }
}

export const credentialLimiter = new CredentialLimiterPool();

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new GatewayError('ABORTED', '操作已取消'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new GatewayError('ABORTED', '等待重试时请求已取消'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (!Number.isNaN(seconds) && seconds > 0) {
    return Math.min(30_000, Math.ceil(seconds * 1000));
  }
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(30_000, delta);
  }
  return undefined;
}
