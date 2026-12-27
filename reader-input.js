/** Input handlers shared by the outer page and EPUB iframe documents. */
class ReaderInput {
    constructor(reader) {
        this.reader = reader;
        this.contentBindings = new Map();
        this.wheelDelta = 0;
        this.lastWheelTime = 0;
        this.lastTurnTime = -Infinity;
    }

    isControl(target) {
        return !!target?.closest?.('input, textarea, select, button, [contenteditable]:not([contenteditable="false"]), [role="slider"]');
    }

    keyboard(event) {
        if (event.defaultPrevented || event.isComposing) return;
        if (event.key === 'Escape') {
            if (this.reader.panels.some(panel => panel.classList.contains('active'))) this.reader.closePanels();
            else this.reader.tools?.setFocusMode(false);
            return;
        }
        if (!this.reader.rendition || this.isControl(event.target)) return;
        if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                event.key === 'ArrowLeft' ? this.reader.prevPage() : this.reader.nextPage();
            }
        } else if ((event.ctrlKey || event.metaKey) && !event.altKey) {
            const key = event.key.toLowerCase();
            if (!event.shiftKey && (key === 'f' || key === 'd')) {
                event.preventDefault();
                if (key === 'f') this.reader.tools.open('search');
                else this.reader.tools.toggleBookmark();
            } else if (['+', '=', '-'].includes(event.key)) {
                event.preventDefault();
                this.reader.adjustFontSize(event.key === '-' ? -2 : 2);
            }
        }
    }

    wheel(event, fromContent = false) {
        if (!this.reader.rendition || event.defaultPrevented || this.isControl(event.target) || event.ctrlKey || event.metaKey) return;
        if (!fromContent && !this.reader.epubViewer.contains(event.target)) return;
        if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        event.preventDefault();
        const now = performance.now();
        if (now - this.lastTurnTime < 300) return;
        if (now - this.lastWheelTime > 200 || Math.sign(this.wheelDelta) !== Math.sign(event.deltaY)) this.wheelDelta = 0;
        this.lastWheelTime = now;
        this.wheelDelta += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 500 : 1);
        if (Math.abs(this.wheelDelta) < 40) return;
        this.lastTurnTime = now;
        this.wheelDelta > 0 ? this.reader.nextPage() : this.reader.prevPage();
        this.wheelDelta = 0;
    }

    bindContent(contents, isActive) {
        const doc = contents.document;
        if (!doc || this.contentBindings.has(doc)) return;
        for (const [previous, cleanup] of this.contentBindings) {
            if (!previous.defaultView?.frameElement?.isConnected) { cleanup(); this.contentBindings.delete(previous); }
        }
        const listeners = [];
        const on = (type, handler, options) => {
            const guarded = event => { if (isActive()) handler(event); };
            doc.addEventListener(type, guarded, options);
            listeners.push(() => doc.removeEventListener(type, guarded, options));
        };
        on('keydown', event => this.keyboard(event));
        on('click', () => {
            this.reader.closePanels();
            if (!doc.getSelection()?.toString()) this.reader.tools.clearSelection();
        });
        on('wheel', event => this.wheel(event, true), { passive: false });
        let start = null;
        on('touchstart', event => {
            start = event.touches.length === 1 && !this.isControl(event.target) ? {
                x: event.touches[0].clientX, y: event.touches[0].clientY, time: performance.now()
            } : null;
        }, { passive: true });
        on('touchmove', event => {
            if (event.touches.length !== 1) start = null;
        }, { passive: true });
        on('touchcancel', () => { start = null; }, { passive: true });
        on('touchend', event => {
            const origin = start;
            start = null;
            if (!origin || event.touches.length || !event.changedTouches.length || event.defaultPrevented) return;
            if (doc.getSelection()?.toString() || performance.now() - origin.time > 800) return;
            const dx = event.changedTouches[0].clientX - origin.x;
            const dy = event.changedTouches[0].clientY - origin.y;
            if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
            event.preventDefault();
            dx < 0 ? this.reader.nextPage() : this.reader.prevPage();
        }, { passive: false });
        this.contentBindings.set(doc, () => listeners.forEach(cleanup => cleanup()));
    }

    clearContent() {
        this.contentBindings.forEach(cleanup => cleanup());
        this.contentBindings.clear();
        this.wheelDelta = 0;
        this.lastTurnTime = -Infinity;
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = ReaderInput;
