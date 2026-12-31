/**
 * Inline Blob-URL Web Worker runner (Section 4.1 & 5).
 * Works cleanly under file:// where external worker script files are blocked.
 * Supports progress reporting and cooperative / hard cancellation within 2s.
 */

export interface WorkerJobHandle<T> {
  promise: Promise<T>;
  cancel: () => void;
}

export function runCancellableInlineJob(
  durationMs: number,
  onProgress: (done: number, total: number, note: string) => void
): WorkerJobHandle<{ completed: boolean; ticks: number }> {
  const workerSource = `
    let cancelled = false;
    self.onmessage = function(ev) {
      const msg = ev.data;
      if (msg.type === 'cancel') {
        cancelled = true;
        return;
      }
      if (msg.type === 'start') {
        const total = msg.durationMs;
        const step = 100;
        let elapsed = 0;
        let ticks = 0;
        const timer = setInterval(() => {
          if (cancelled) {
            clearInterval(timer);
            self.postMessage({ type: 'cancelled', ticks });
            return;
          }
          elapsed += step;
          ticks++;
          self.postMessage({
            type: 'progress',
            done: Math.min(elapsed, total),
            total,
            note: 'Worker tick ' + ticks + ' (main thread free)'
          });
          if (elapsed >= total) {
            clearInterval(timer);
            self.postMessage({ type: 'result', data: { completed: true, ticks } });
          }
        }, step);
      }
    };
  `;

  let worker: Worker | null = null;
  let blobUrl: string | null = null;
  let rejectRef: ((err: Error) => void) | null = null;
  let settled = false;

  const cleanup = () => {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
  };

  const promise = new Promise<{ completed: boolean; ticks: number }>((resolve, reject) => {
    rejectRef = reject;
    try {
      const blob = new Blob([workerSource], { type: 'text/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
      worker.onmessage = (ev) => {
        const d = ev.data;
        if (d.type === 'progress') {
          onProgress(d.done, d.total, d.note);
        } else if (d.type === 'result') {
          settled = true;
          cleanup();
          resolve(d.data);
        } else if (d.type === 'cancelled') {
          settled = true;
          cleanup();
          reject(new Error('Job cancelled'));
        }
      };
      worker.onerror = (err) => {
        settled = true;
        cleanup();
        reject(new Error(err.message || 'Worker error'));
      };
      worker.postMessage({ type: 'start', durationMs });
    } catch {
      // Graceful fallback if Blob workers are blocked in a restricted sandbox
      let elapsed = 0;
      let ticks = 0;
      const timer = setInterval(() => {
        if (settled) {
          clearInterval(timer);
          return;
        }
        elapsed += 100;
        ticks++;
        onProgress(Math.min(elapsed, durationMs), durationMs, `Fallback tick ${ticks}`);
        if (elapsed >= durationMs) {
          clearInterval(timer);
          settled = true;
          resolve({ completed: true, ticks });
        }
      }, 100);
    }
  });

  const cancel = () => {
    if (settled) return;
    if (worker) {
      worker.postMessage({ type: 'cancel' });
      setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          rejectRef?.(new Error('Job cancelled (terminated)'));
        }
      }, 1500);
    } else {
      settled = true;
      rejectRef?.(new Error('Job cancelled'));
    }
  };

  return { promise, cancel };
}
