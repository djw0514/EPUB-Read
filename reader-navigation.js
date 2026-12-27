/** Pagination, navigation and per-book reading position persistence. */
const ReaderNavigation = {
    relocated(location) {
        if (!location?.start || this.layoutTarget || this.isChangingChapter) return;
        this.currentLocation = location;
        this.updatePageInfo();
        this.updateProgress();
        this.saveReadingProgress();
        this.highlightChapter();
        this.tools?.onLocation();
    },

    cancelLayout() {
        clearTimeout(this.resizeTimer);
        this.layoutTarget = null;
        this.layoutRevision++;
    },

    // Keep the first visible CFI stable across an entire slider gesture.
    scheduleLayout({ resize = false, delay = 130 } = {}) {
        if (!this.rendition) return;
        const anchor = this.layoutTarget || { cfi: this.currentLocation?.start?.cfi };
        anchor.resize ||= resize;
        this.layoutTarget = anchor;
        const revision = ++this.layoutRevision;
        clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => this.restoreLayout(revision), delay);
    },

    async restoreLayout(revision) {
        const rendition = this.rendition;
        const valid = () => this.layoutRevision === revision && this.rendition === rendition;
        const target = this.layoutTarget;
        if (!target || !valid()) return;
        try {
            // epub.js sets inline !important horizontal padding to half the column gap.
            const gap = this.settings.padding * 2;
            if (rendition.manager.settings.gap !== gap) {
                rendition.manager.settings.gap = gap;
                rendition.manager.updateLayout();
            }
            if (target.resize) rendition.resize();
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            if (!valid()) return;
            if (target.cfi) await this.waitForBook(rendition.display(target.cfi), rendition, 'displayerror', this.readController.signal);
        } catch (error) {
            if (valid()) console.warn('恢复排版位置失败:', error);
        } finally {
            if (valid()) {
                this.layoutTarget = null;
                rendition.reportLocation();
            }
        }
    },

    async changeDisplayMode() {
        if (!this.rendition) return;
        this.epubViewer.dataset.viewer = this.settings.displayMode;
        this.scheduleLayout();
        clearTimeout(this.resizeTimer);
        this.rendition.spread(this.settings.spread);
        await this.restoreLayout(this.layoutRevision);
    },

    async displayTarget(rendition, target, signal) {
        const display = destination => this.waitForBook(rendition.display(destination), rendition, 'displayerror', signal);
        const anchored = typeof target === 'string' && (target.startsWith('epubcfi(') || target.includes('#'));
        if (anchored) {
            const section = rendition.book.spine.get(target);
            const visible = rendition.getContents().some(contents => contents.sectionIndex === section?.index);
            if (section && !visible) {
                // epub.js computes offsets before the new iframe's content hook applies our font.
                await display(section.href);
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                if (signal.aborted) throw this.createStaleSessionError();
            }
        }
        await display(target);
    },

    async goTo(target) {
        const rendition = this.rendition;
        if (!rendition || this.isChangingChapter) return false;
        this.cancelLayout();
        this.isChangingChapter = true;
        try {
            await this.displayTarget(rendition, target, this.readController.signal);
            return this.rendition === rendition;
        } catch (error) {
            if (this.rendition === rendition) {
                console.warn('跳转失败:', error);
                this.showNotification('无法跳转到该位置');
            }
            return false;
        } finally {
            if (this.rendition === rendition) {
                this.isChangingChapter = false;
                rendition.reportLocation();
            }
        }
    },

    loadTableOfContents(book = this.book) {
        book.loaded.navigation.then((nav) => {
            if (this.book !== book) return;
            this.toc = nav.toc;
            this.renderToc(this.toc);
            this.highlightChapter();
        }).catch((error) => {
            if (this.book !== book) return;
            console.warn('加载目录失败:', error);
            this.toc = [];
            this.renderToc([]);
        });
    },

    renderToc(toc, level = 0) {
        if (!Array.isArray(toc)) toc = [];
        if (level === 0) this.tocList.replaceChildren();

        toc.forEach(item => {
            const tocItem = document.createElement('button');
            tocItem.type = 'button';
            tocItem.className = `toc-item level-${level + 1}`;
            tocItem.textContent = (item.label || '').trim() || '无标题';
            tocItem.dataset.href = item.href;

            tocItem.addEventListener('click', () => {
                this.goTo(item.href);
                this.closePanel(this.tocPanel);
            });

            this.tocList.appendChild(tocItem);

            if (Array.isArray(item.subitems) && item.subitems.length > 0) {
                this.renderToc(item.subitems, level + 1);
            }
        });

        if (toc.length === 0 && level === 0) {
            const placeholder = document.createElement('p');
            placeholder.className = 'placeholder-text';
            placeholder.textContent = '该电子书没有目录';
            this.tocList.appendChild(placeholder);
        }
    },

    highlightChapter() {
        const start = this.currentLocation?.start;
        if (!start || (this.activeChapter === start.href && this.tocList.querySelector('.active'))) return;
        this.activeChapter = start.href;
        const items = this.tocList.querySelectorAll('.toc-item');
        let active;
        for (const item of items) {
            item.classList.remove('active');
            item.removeAttribute('aria-current');
            if (!active && item.dataset.href.split('#')[0] === start.href?.split('#')[0]) active = item;
        }
        if (active) {
            active.classList.add('active');
            active.setAttribute('aria-current', 'location');
        }
    },

    chapterName() {
        return this.tocList.querySelector('.active')?.textContent || this.currentBookInfo?.title || '正文';
    },

    prevPage() {
        return this.turnPage('prev');
    },

    nextPage() {
        return this.turnPage('next');
    },

    async turnPage(direction) {
        const rendition = this.rendition;
        if (!rendition || this.isChangingChapter || this.isTurningPage || this.layoutTarget) return;
        this.isTurningPage = true;
        try { await rendition[direction](); }
        catch (error) {
            if (this.rendition === rendition) console.warn('翻页失败:', error);
        } finally {
            if (this.rendition === rendition) this.isTurningPage = false;
        }
    },

    updatePageInfo() {
        const location = this.currentLocation;
        const displayed = location?.start?.displayed;
        this.pageInfo.textContent = displayed?.total ? displayed.page + ' / ' + displayed.total : '0 / 0';
        this.prevBtn.disabled = !location || !!location.atStart;
        this.nextBtn.disabled = !location || !!location.atEnd;
    },

    updateProgressControl(percentage) {
        if (!this.progressBar) return;
        this.progressBar.disabled = !this.indexReady || (!this.book?.locations.length() && !(this.imageSections?.length > 1));
        this.progressBar.title = this.imageSections ? '按图片章节跳转' : '拖动跳转到全书位置';
        if (this.seeking) return;
        this.progressBar.value = percentage;
        this.progressBar.style.setProperty('--progress', percentage + '%');
        this.progressText.textContent = Math.round(percentage) + '%';
    },

    updateProgress() {
        const location = this.currentLocation;
        if (!location?.start?.cfi || !this.currentBookInfo) return;
        let progress = this.currentBookInfo.progress || 0;
        if (location.atEnd) progress = 100;
        else if (location.atStart) progress = 0;
        else if (this.imageSections?.length > 1) {
            const position = this.imageSections.findIndex(section => section.index === location.start.index);
            if (position >= 0) progress = position / (this.imageSections.length - 1) * 100;
        } else if (this.indexReady && this.book.locations.length()) {
            const ratio = this.book.locations.percentageFromCfi(location.start.cfi);
            progress = Math.min(99, this.normalizeProgress(ratio * 100));
        }
        this.currentBookInfo.progress = progress;
        this.updateProgressControl(progress);
    },

    bindProgressControl() {
        const bar = this.progressBar;
        bar.addEventListener('input', () => {
            this.seeking = true;
            this.progressText.textContent = bar.value + '%';
            bar.style.setProperty('--progress', bar.value + '%');
        });
        bar.addEventListener('change', async () => {
            const ratio = Number(bar.value) / 100;
            this.seeking = false;
            if (!this.indexReady || bar.disabled) return;
            let target;
            if (this.imageSections?.length) {
                target = this.imageSections[Math.round(ratio * (this.imageSections.length - 1))].href;
            } else if (ratio > 0) {
                target = this.book.locations.cfiFromPercentage(ratio);
                const spine = this.book.spine;
                if (ratio === 1 && spine.get(target) !== spine.last()) target = spine.last().href;
            }
            if (!await this.goTo(target)) this.updateProgress();
        });
        bar.addEventListener('pointercancel', () => { this.seeking = false; this.updateProgress(); });
    },

    saveReadingProgress() {
        if (!this.currentBookInfo || !this.currentLocation?.start?.cfi) return;
        this.currentBookInfo.lastRead = new Date().toISOString();
        this.currentBookInfo.cfi = this.currentLocation.start.cfi;
        this.updateBookshelfBook(this.currentBookInfo);
    },

    scheduleReadingProgress(bookInfo) {
        const key = this.getBookStorageKey(bookInfo);
        this.pendingProgress.set(key, {
            progress: this.normalizeProgress(bookInfo.progress),
            cfi: bookInfo.cfi || null, lastRead: bookInfo.lastRead
        });
        if (!this.progressTimer) {
            this.progressTimer = setTimeout(() => this.flushReadingProgress(), 300);
        }
    },

    flushReadingProgress() {
        clearTimeout(this.progressTimer);
        this.progressTimer = null;
        if (!this.pendingProgress) return;
        for (const [key, progress] of this.pendingProgress) {
            try {
                this.storage.saveProgress(key, progress);
                this.pendingProgress.delete(key);
            } catch (error) {
                console.error('保存阅读进度失败:', error);
                if (!this.storageWarningShown) this.showNotification('阅读进度未保存，请检查浏览器存储空间');
                this.storageWarningShown = true;
            }
        }
        if (!this.pendingProgress.size) this.storageWarningShown = false;
    }
};

if (typeof module !== 'undefined' && module.exports) module.exports = ReaderNavigation;
