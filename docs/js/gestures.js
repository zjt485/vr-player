/**
 * Pointer Events based single-finger drag, two-finger pinch, wheel zoom, tap
 * and double-tap. The app decides whether view edits are currently allowed.
 */
export class GestureController {
  constructor(element, handlers = {}) {
    this.element = element;
    this.handlers = handlers;
    this.canEditView = handlers.canEditView || (() => true);
    this.isViewLocked = handlers.isViewLocked || (() => false);
    this.pointers = new Map();
    this.dragging = false;
    this.multi = false;
    this.pinch = null;
    this.lastTapTime = -Infinity;
    this.lastTapX = 0;
    this.lastTapY = 0;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    element.addEventListener('pointerdown', (event) => this._onPointerDown(event), { signal });
    element.addEventListener('pointermove', (event) => this._onPointerMove(event), { signal });
    element.addEventListener('pointerup', (event) => this._onPointerUp(event, false), { signal });
    element.addEventListener('pointercancel', (event) => this._onPointerUp(event, true), { signal });
    element.addEventListener('lostpointercapture', (event) => {
      if (this.pointers.has(event.pointerId)) this._onPointerUp(event, true);
    }, { signal });
    element.addEventListener('wheel', (event) => this._onWheel(event), { passive: false, signal });
    element.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
    window.addEventListener('blur', () => this.reset(), { signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset();
    }, { signal });
  }

  setCanEditView(fn) {
    this.canEditView = fn;
  }

  reset() {
    for (const pointerId of [...this.pointers.keys()]) {
      try { this.element.releasePointerCapture(pointerId); } catch { /* synthetic pointer */ }
    }
    this.pointers.clear();
    this.dragging = false;
    this.multi = false;
    this.pinch = null;
  }

  _onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!this.canEditView()) return;
    try { this.element.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    event.preventDefault();
    this.pointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      moved: false,
      pointerType: event.pointerType || 'mouse',
    });
    if (this.pointers.size === 1) {
      this.dragging = false;
      this.multi = false;
      this.pinch = null;
    } else if (this.pointers.size === 2) {
      this.multi = true;
      this.dragging = false;
      if (this.isViewLocked()) {
        this.pinch = null;
        this.handlers.onLockedAttempt?.();
        return;
      }
      const points = [...this.pointers.values()];
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      this.pinch = {
        initialDistance: Math.max(distance, 1),
        initialHfov: Number(this.handlers.getHfov?.()) || 90,
      };
    }
  }

  _onPointerMove(event) {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    if (!this.canEditView()) {
      this.reset();
      return;
    }
    event.preventDefault();
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 5) {
      pointer.moved = true;
    }

    if (this.pointers.size >= 2) {
      if (this.isViewLocked()) {
        this.handlers.onLockedAttempt?.();
        return;
      }
      const points = [...this.pointers.values()].slice(0, 2);
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      if (this.pinch && this.pinch.initialDistance > 0) {
        const nextHfov = this.pinch.initialHfov * this.pinch.initialDistance / Math.max(distance, 1);
        this.handlers.onPinch?.(nextHfov);
      }
      return;
    }

    if (this.pointers.size === 1 && !this.multi) {
      if (!this.dragging && pointer.moved) {
        this.dragging = true;
        // The first few pixels only cross the drag threshold.
        pointer.moved = true;
      }
      if (this.dragging) {
        if (this.isViewLocked()) this.handlers.onLockedAttempt?.();
        else this.handlers.onDrag?.(dx, dy);
      }
    }
  }

  _onPointerUp(event, cancelled) {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    const wasSingle = this.pointers.size === 1 && !this.multi;
    const wasMulti = this.multi || this.pointers.size > 1;
    const totalMove = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY);
    const duration = performance.now() - pointer.startTime;
    this._clearPointer(event.pointerId);
    if (this.pointers.size === 0) {
      const isTap = !cancelled && wasSingle && !wasMulti && totalMove < 8 && duration < 420;
      this.dragging = false;
      this.multi = false;
      this.pinch = null;
      if (isTap) this._handleTap(event, pointer);
    } else if (this.pointers.size === 1) {
      // After a pinch, keep the remaining pointer inert until it lifts.
      this.dragging = false;
      this.pinch = null;
      this.multi = true;
    }
  }

  _clearPointer(pointerId) {
    this.pointers.delete(pointerId);
    try { this.element.releasePointerCapture(pointerId); } catch { /* synthetic pointer */ }
  }

  _handleTap(event, pointer) {
    const now = performance.now();
    const isDouble = now - this.lastTapTime < 330
      && Math.hypot(event.clientX - this.lastTapX, event.clientY - this.lastTapY) < 42;
    if (isDouble) {
      this.lastTapTime = -Infinity;
      if (this.isViewLocked()) this.handlers.onLockedAttempt?.();
      else this.handlers.onDoubleTap?.();
    } else {
      this.lastTapTime = now;
      this.lastTapX = event.clientX;
      this.lastTapY = event.clientY;
      this.handlers.onTap?.({ pointerType: pointer.pointerType });
    }
  }

  _onWheel(event) {
    if (!this.canEditView()) return;
    event.preventDefault();
    if (this.isViewLocked()) {
      this.handlers.onLockedAttempt?.();
      return;
    }
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    this.handlers.onWheel?.(event.deltaY * unit);
  }

  destroy() {
    this.abortController.abort();
    this.pointers.clear();
  }
}
