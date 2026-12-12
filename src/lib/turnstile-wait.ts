/**
 * Turnstile tokeni hali tayyor bo'lmagan paytda formani yuborish bosilganda
 * eng ko'pi timeoutMs (default 10 s) kutish uchun yordamchi kontroller.
 */
export interface TokenWaiter {
  wait(timeoutMs?: number): Promise<string | null>;
  resolve(token: string | null): void;
  cancel(): void;
}

export function createTokenWaiter(): TokenWaiter {
  let pendingResolve: ((token: string | null) => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pendingResolve = null;
  };

  return {
    wait(timeoutMs = 10_000): Promise<string | null> {
      if (pendingResolve) {
        const prev = pendingResolve;
        cleanup();
        prev(null);
      }

      return new Promise<string | null>((resolvePromise) => {
        pendingResolve = resolvePromise;
        timer = setTimeout(() => {
          const done = pendingResolve;
          cleanup();
          done?.(null);
        }, timeoutMs);
      });
    },

    resolve(token: string | null) {
      if (!token || !pendingResolve) return;
      const done = pendingResolve;
      cleanup();
      done(token);
    },

    cancel() {
      if (!pendingResolve) {
        cleanup();
        return;
      }
      const done = pendingResolve;
      cleanup();
      done(null);
    },
  };
}
