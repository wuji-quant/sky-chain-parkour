/**
 * iframe Sandbox Hardening for itch.io, CrazyGames, Discord Activities & TapTap H5.
 * - Prevents Space / Arrow / PageUp / PageDown from scrolling outer host pages.
 * - Re-focuses iframe window & WebGL canvas on pointerdown for immediate keyboard resume.
 * - Wraps Pointer Lock calls so restricted iframe sandboxes never throw uncaught errors.
 * - Observes container size changes with ResizeObserver and dispatches debounced resize events.
 */

export interface IframeHardeningOptions {
  /** Override container observed by ResizeObserver (defaults to #root or document.body). */
  container?: HTMLElement;
}

const SCROLL_BLOCK_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
]);

const SCROLL_BLOCK_KEYS = new Set([
  ' ',
  'Spacebar',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
]);

let activeUninstall: (() => void) | null = null;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((target as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes(
      type
    );
  }
  return false;
}

/**
 * Safely requests Pointer Lock without throwing or producing unhandled Promise rejections
 * inside sandboxed iframes (where SecurityError / NotSupportedError may occur).
 * Returns `true` if pointer lock succeeded or was accepted, `false` if unavailable/blocked.
 */
export async function safeRequestPointerLock(
  el: Element | null | undefined
): Promise<boolean> {
  if (typeof document === 'undefined' || !el) return false;
  if (document.pointerLockElement === el) return true;
  if (typeof el.requestPointerLock !== 'function') return false;

  try {
    const maybePromise = el.requestPointerLock() as unknown as Promise<void> | undefined;
    if (maybePromise && typeof maybePromise.then === 'function') {
      await maybePromise;
    }
    return true;
  } catch {
    // Silently fall back to drag-to-look / touch / gamepad controls
    return false;
  }
}

/**
 * Safely exits Pointer Lock if currently active.
 */
export function safeExitPointerLock(): void {
  if (typeof document === 'undefined') return;
  try {
    if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      document.exitPointerLock();
    }
  } catch {
    // ignore
  }
}

export function isIframeHardeningInstalled(): boolean {
  return activeUninstall !== null;
}

/**
 * Installs iframe keyboard scroll guards, pointerdown canvas focus recovery,
 * silent pointerlockerror protection, and container ResizeObserver -> window resize forwarding.
 * Idempotent: returns a cleanup function that restores listeners cleanly.
 */
export function installIframeHardening(container?: HTMLElement): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  if (activeUninstall) {
    return activeUninstall;
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!SCROLL_BLOCK_CODES.has(e.code) && !SCROLL_BLOCK_KEYS.has(e.key)) return;
    if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;
    e.preventDefault();
  };

  const onPointerDown = (e: PointerEvent) => {
    if (isEditableTarget(e.target)) return;
    try {
      window.focus();
    } catch {
      // ignore cross-origin focus restrictions
    }

    const target = e.target;
    if (target instanceof HTMLCanvasElement) {
      try {
        if (!target.hasAttribute('tabindex')) {
          target.tabIndex = -1;
        }
        target.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
  };

  const onPointerLockError = () => {
    // Swallow pointerlockerror cleanly so sandboxed iframes continue with drag-to-look
  };

  window.addEventListener('keydown', onKeyDown, { capture: true, passive: false });
  window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  document.addEventListener('pointerlockerror', onPointerLockError);

  let resizeObserver: ResizeObserver | null = null;
  let resizeRafId: number | null = null;
  let lastWidth = -1;
  let lastHeight = -1;

  const targetEl = container ?? document.getElementById('root') ?? document.body;
  if (targetEl && typeof ResizeObserver !== 'undefined') {
    const rect = targetEl.getBoundingClientRect();
    lastWidth = Math.round(rect.width);
    lastHeight = Math.round(rect.height);

    resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      if (w === lastWidth && h === lastHeight) return;
      lastWidth = w;
      lastHeight = h;

      if (resizeRafId !== null) return;
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = null;
        window.dispatchEvent(new Event('resize'));
      });
    });

    try {
      resizeObserver.observe(targetEl);
    } catch {
      resizeObserver = null;
    }
  }

  const uninstall = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointerlockerror', onPointerLockError);
    if (resizeRafId !== null) {
      window.cancelAnimationFrame(resizeRafId);
      resizeRafId = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (activeUninstall === uninstall) {
      activeUninstall = null;
    }
  };

  activeUninstall = uninstall;
  return uninstall;
}
