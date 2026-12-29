'use strict';

// 1:1 biuuu/ShinyColors transCover bilingual overlay (standalone, zero core player edits).
// Activated only when URL query contains ?transCover=on (e.g. &transCover=on).
// Keeps the native PIXI canvas dialogue 100% pure Japanese while rendering Chinese
// translations in an independent HTML multiply overlay along the bottom of the dialog box.
(function () {
    const params = new URLSearchParams(window.location.search || '');
    const flag = String(params.get('transCover') || '').toLowerCase();
    const isStudioPreview = params.get('studioPreview') === '1';
    let enabled = ['on', '1', 'true'].includes(flag);
    if (!enabled && !isStudioPreview) return;

    let boxEl = null;
    let uiHidden = false;
    let currentText = '';
    let typewriterTimerId = null;

    function stopTypewriter() {
        if (typewriterTimerId) {
            clearInterval(typewriterTimerId);
            typewriterTimerId = null;
        }
    }

    function ensureOverlay() {
        if (boxEl && document.body.contains(boxEl)) return boxEl;

        if (!document.getElementById('sczh-trans-cover-style')) {
            const style = document.createElement('style');
            style.id = 'sczh-trans-cover-style';
            style.textContent = [
                '#sczh-trans-cover {',
                '  color: #575453;',
                '  font-family: "Yuanti", "HummingStd-E-1", "HummingStd-E-2", sans-serif;',
                '  position: fixed;',
                '  transform-origin: left center;',
                '  text-align: left;',
                '  font-size: 18px;',
                '  line-height: 1.35;',
                '  mix-blend-mode: multiply;',
                '  pointer-events: none;',
                '  user-select: none;',
                '  white-space: pre-wrap;',
                '  z-index: 20;',
                '}',
                '#sczh-trans-cover.hide {',
                '  display: none;',
                '}',
            ].join('\n');
            document.head.appendChild(style);
        }

        const existing = document.querySelectorAll('#sczh-trans-cover');
        if (existing.length > 0) {
            boxEl = existing[0];
            for (let i = 1; i < existing.length; i += 1) {
                existing[i].remove();
            }
        } else {
            boxEl = document.createElement('div');
            boxEl.id = 'sczh-trans-cover';
            boxEl.className = 'hide';
            document.body.appendChild(boxEl);
        }

        if (document.fonts && typeof document.fonts.load === 'function') {
            document.fonts.load('18px "Yuanti"', '中文测试').catch(() => {});
        }

        if (!window.__sczhTransCoverBound) {
            window.__sczhTransCoverBound = true;
            let resizeTimer = null;
            const schedulePos = () => {
                if (resizeTimer) clearTimeout(resizeTimer);
                resizeTimer = setTimeout(() => updatePosition(), 80);
            };
            window.addEventListener('resize', schedulePos);

            // Mirror DebugController F4 (hide UI) / F1 (reset) visibility (standalone viewer only)
            if (!isStudioPreview) {
                document.addEventListener('keydown', (e) => {
                    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
                    if (e.code === 'F4') {
                        uiHidden = !uiHidden;
                        syncVisibility();
                    } else if (e.code === 'F1') {
                        uiHidden = false;
                        syncVisibility();
                    }
                });
            }
        }

        updatePosition();
        return boxEl;
    }

    function getCanvasBox() {
        const canvas = document.getElementById('ShinyColors');
        if (canvas) {
            const rect = canvas.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                return { cw: rect.width, ch: rect.height, offsetLeft: rect.left, offsetTop: rect.top };
            }
        }
        const h = window.innerHeight;
        const w = window.innerWidth;
        if (h / w > 9 / 16) {
            const cw = w;
            const ch = w * 9 / 16;
            return { cw, ch, offsetLeft: 0, offsetTop: (h - ch) / 2 };
        }
        const ch = h;
        const cw = h * 16 / 9;
        return { cw, ch, offsetLeft: (w - cw) / 2, offsetTop: 0 };
    }

    function updatePosition(measuredText = null) {
        if (!boxEl) return;
        const { cw, ch, offsetLeft, offsetTop } = getCanvasBox();
        const scale = (cw / 1600) * 1.6;
        const maxUnscaledW = 540;

        boxEl.style.width = 'max-content';
        boxEl.style.maxWidth = `${maxUnscaledW}px`;
        boxEl.style.transform = `scale(${scale.toFixed(3)}) translateY(-50%)`;
        boxEl.style.top = `${Math.floor(offsetTop + 0.928 * ch)}px`;

        // Place in center-right of the dialogue box (anchor center at 58% of canvas width,
        // clamped safely inside [22%, 80%] so it never touches the right-hand UI buttons).
        const refText = measuredText != null ? measuredText : currentText;
        let finalW = 0;
        if (refText) {
            const prevText = boxEl.textContent;
            const wasHidden = boxEl.classList.contains('hide');
            const prevVis = boxEl.style.visibility;
            if (wasHidden) {
                boxEl.style.visibility = 'hidden';
                boxEl.classList.remove('hide');
            }
            boxEl.textContent = refText;
            finalW = boxEl.getBoundingClientRect().width;
            boxEl.textContent = prevText;
            if (wasHidden) {
                boxEl.classList.add('hide');
                boxEl.style.visibility = prevVis;
            }
        }
        const minLeft = offsetLeft + 0.22 * cw;
        const maxRight = offsetLeft + 0.80 * cw;
        const idealLeft = offsetLeft + 0.58 * cw - finalW / 2;
        const clampedLeft = Math.max(minLeft, Math.min(maxRight - finalW, idealLeft));
        boxEl.style.left = `${Math.floor(clampedLeft)}px`;
    }

    function syncVisibility() {
        if (!boxEl) return;
        if (!enabled || uiHidden || !currentText) {
            boxEl.classList.add('hide');
        } else {
            boxEl.style.visibility = 'visible';
            boxEl.classList.remove('hide');
        }
    }

    function setTransCover(text, interval = 100) {
        const box = ensureOverlay();
        stopTypewriter();
        const normalized = String(text || '').replace(/\r\n|\r/g, '\n').trim();
        currentText = normalized;
        box.textContent = '';

        if (!normalized) {
            syncVisibility();
            return;
        }

        if (!enabled) {
            box.textContent = normalized;
            syncVisibility();
            return;
        }

        updatePosition(normalized);
        syncVisibility();

        if (!interval || interval <= 0) {
            box.textContent = normalized;
            return;
        }

        const chars = Array.from(normalized);
        let index = 0;
        typewriterTimerId = setInterval(() => {
            if (index < chars.length) {
                box.textContent += chars[index++];
            } else {
                stopTypewriter();
            }
        }, interval);
    }

    window.__sczhTransCover = {
        setImmediate(text) {
            setTransCover(text, 0);
        },
        setText(text, interval = 100) {
            setTransCover(text, interval);
        },
        clear() {
            setTransCover('', 0);
        },
        finish() {
            stopTypewriter();
            if (boxEl && currentText) {
                boxEl.textContent = currentText;
                updatePosition(currentText);
            }
            syncVisibility();
        },
        setOptions(opts = {}) {
            if (opts.enabled !== undefined) enabled = Boolean(opts.enabled);
            if (opts.uiHidden !== undefined) uiHidden = Boolean(opts.uiHidden);
            if (boxEl) {
                syncVisibility();
                if (enabled && !uiHidden && currentText) updatePosition(currentText);
            }
        },
        reposition() {
            if (boxEl && currentText) updatePosition(currentText);
        },
    };

    function hookTrackManager() {
        if (typeof TrackManager === 'undefined' || !TrackManager.prototype) return;
        const proto = TrackManager.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'currentTrack');
        if (!desc || typeof desc.get !== 'function') return;

        const originalGetter = desc.get;
        const lastTrackValues = new WeakMap();

        Object.defineProperty(proto, 'currentTrack', {
            get: function () {
                const currentValue = originalGetter.call(this);
                const oldValue = lastTrackValues.get(this);
                if (currentValue !== oldValue) {
                    lastTrackValues.set(this, currentValue);
                    if (!currentValue || currentValue.label === 'end' || currentValue.textFrame === 'off') {
                        setTransCover('');
                    } else if (currentValue.text) {
                        const cn = typeof currentValue.text_cn === 'string' ? currentValue.text_cn.trim() : '';
                        setTransCover(cn && cn !== currentValue.text.trim() ? cn : '');
                    }
                }
                return currentValue;
            },
            set: desc.set,
            enumerable: desc.enumerable,
            configurable: true,
        });
    }

    hookTrackManager();
})();
