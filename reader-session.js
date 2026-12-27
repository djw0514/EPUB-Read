/** EPUB import, staged rendering and the lifetime of the active book. */
const ReaderSession = {
    startBookSession() {
        this.flushReadingProgress();
        this.openController?.abort();
        this.openController = new AbortController();
        return ++this.bookSessionId;
    },

    cancelBookLoad() {
        if (!this.openController) return;
        this.bookSessionId++;
        this.openController.abort();
        this.openController = null;
        this.showNotification('已取消加载');
    },

    isActiveSession(sessionId) {
        return sessionId === undefined || sessionId === this.bookSessionId;
    },

    createStaleSessionError() {
        const error = new Error('已取消的书籍加载');
        error.name = 'StaleBookSessionError';
        return error;
    },

    isStaleSessionError(error) {
        return error && error.name === 'StaleBookSessionError';
    },

    // epub.js signals some failures only through events, leaving its Promise pending.
    async waitForBook(promise, emitter, eventName, signal, timeout = 30000) {
        let timer, cancel, fail;
        const failure = new Promise((_, reject) => {
            cancel = () => reject(this.createStaleSessionError());
            fail = error => reject(error instanceof Error ? error : new Error(eventName));
            emitter.on(eventName, fail);
            signal?.addEventListener('abort', cancel, { once: true });
            timer = setTimeout(() => reject(new Error('加载电子书超时')), timeout);
            if (signal?.aborted) cancel();
        });
        try { return await Promise.race([promise, failure]); }
        finally {
            clearTimeout(timer);
            emitter.off(eventName, fail);
            signal?.removeEventListener('abort', cancel);
        }
    },

    handleFileSelect(e) {
        const file = e.target.files[0];
        e.target.value = '';
        if (file && this.isEpubFile(file)) {
            this.loadEpub(file);
        } else if (file) {
            this.showNotification('请选择 .epub 格式的电子书文件');
        }
    },

    handleDragOver(e) {
        e.preventDefault();
        e.stopPropagation();
        this.uploadArea.classList.add('dragover');
    },

    handleDragLeave(e) {
        e.preventDefault();
        e.stopPropagation();
        this.uploadArea.classList.remove('dragover');
    },

    handleDrop(e) {
        e.preventDefault();
        e.stopPropagation();
        this.uploadArea.classList.remove('dragover');

        const file = e.dataTransfer.files[0];
        if (file && this.isEpubFile(file)) {
            this.loadEpub(file);
        } else {
            this.showNotification('请上传 .epub 格式的电子书文件');
        }
    },

    isEpubFile(file) {
        return file && (
            file.name.toLowerCase().endsWith('.epub') ||
            file.type === 'application/epub+zip'
        );
    },

    async loadEpub(file) {
        const sessionId = this.startBookSession();
        this.showNotification('正在加载书籍…', 'loading');
        try {
            const [bookData] = await Promise.all([file.arrayBuffer(), this.bookshelfReady]);
            if (!this.isActiveSession(sessionId)) return;
            const bookId = await this.createBookId(bookData, file);
            if (!this.isActiveSession(sessionId)) return;
            const existingBook = this.findBookshelfBookById(bookId);
            const bookInfo = {
                ...existingBook, id: bookId,
                title: existingBook?.title || file.name.replace(/\.epub$/i, ''),
                author: existingBook?.author || '未知作者',
                cover: existingBook?.cover || null,
                fileName: file.name, fileSize: file.size, lastModified: file.lastModified || null,
                lastRead: new Date().toISOString(), progress: existingBook?.progress ?? 0,
                cfi: existingBook?.cfi || null
            };
            await this.openBookData(bookData, bookInfo, sessionId);
            if (!this.isActiveSession(sessionId)) return;
            try {
                await this.saveBookInfoWithMetadata(this.book, bookInfo, bookData, sessionId);
                if (this.isActiveSession(sessionId)) this.showNotification('电子书加载成功！', 'success');
            } catch (error) {
                if (!this.isActiveSession(sessionId)) return;
                console.error('保存书籍失败:', error);
                this.showNotification(this.storageFailureMessage(error, '书籍已打开，但未能保存到书架，请检查存储空间后重新导入'));
            } finally {
                if (this.currentBookInfo === bookInfo) this.prepareLocations();
            }
        } catch (error) {
            if (this.isStaleSessionError(error) || !this.isActiveSession(sessionId)) return;
            console.warn('加载电子书失败:', error);
            this.showNotification(error.message === '加载电子书超时' ? error.message : '加载电子书失败，请检查文件格式');
        }
    },

    async openBookData(bookData, bookInfo, sessionId) {
        if (!this.isActiveSession(sessionId)) throw this.createStaleSessionError();
        const signal = this.openController.signal;
        const book = ePub(bookData);
        const stage = document.createElement('div');
        stage.className = 'book-stage loading';
        try {
            await this.waitForBook(book.opened, book, 'openFailed', signal);
            if (!book.spine.first()) throw new Error('书中没有可阅读的章节');
            // Keep the current iframe alive. A hidden, full-size sibling can paginate before the swap.
            this.epubViewer.append(stage);
            const rendition = book.renderTo(stage, {
                width: '100%', height: '100%', flow: 'paginated',
                manager: 'default', spread: this.settings.spread, gap: this.settings.padding * 2
            });
            const isCurrent = () => this.book === book && this.rendition === rendition;
            rendition.hooks.content.register(contents => {
                if (signal.aborted) return;
                this.applySettingsToIframe(contents);
                if (isCurrent()) this.input.bindContent(contents, isCurrent);
            });
            rendition.on('relocated', location => {
                if (isCurrent()) this.relocated(location);
            });
            const display = cfi => this.displayTarget(rendition, cfi, signal);
            try { await display(bookInfo.cfi || undefined); }
            catch (error) {
                if (!bookInfo.cfi || signal.aborted || error.message === '加载电子书超时') throw error;
                await display();
            }
            if (signal.aborted || !this.isActiveSession(sessionId)) throw this.createStaleSessionError();
            this.releaseBook();
            this.book = book;
            this.rendition = rendition;
            this.currentBookInfo = bookInfo;
            this.currentStage = stage;
            this.readController = this.openController;
            this.openController = null;
            this.notification.hidden = true;
            this.epubViewer.dataset.viewer = this.settings.displayMode;
            this.uploadArea.hidden = true;
            document.body.classList.add('reading');
            stage.classList.remove('loading');
            for (const contents of rendition.getContents()) this.input.bindContent(contents, isCurrent);
            this.loadTableOfContents(book);
            this.tools?.attach(bookInfo, rendition);
            this.updatePageInfo();
            rendition.reportLocation();
            this.updateBookTitle();
        } catch (error) {
            if (this.book !== book) {
                stage.remove();
                this.disposeBook(book);
            }
            throw error;
        }
    },

    disposeBook(book) {
        try { book?.destroy(); }
        catch (error) { console.warn('清理电子书失败:', error); }
    },

    releaseBook() {
        this.readController?.abort();
        this.flushReadingProgress();
        this.cancelLayout();
        this.input.clearContent();
        this.tools?.detach();
        const old = this.book;
        this.book = this.rendition = this.currentLocation = this.currentBookInfo = null;
        this.disposeBook(old);
        this.currentStage?.remove();
        this.isChangingChapter = this.isTurningPage = false;
        this.toc = [];
        this.tocList.replaceChildren();
        this.indexReady = false;
        this.imageSections = null;
        this.seeking = false;
        this.updateProgressControl(0);
    },

    prepareLocations() {
        const book = this.book;
        const active = () => this.book === book;
        const key = this.getBookStorageKey(this.currentBookInfo);
        this.locationsReady = this.locations.prepare(book, key, active)
            .then(() => {
                if (!active()) return;
                this.indexReady = true;
                if (!book.locations.length()) {
                    // Image-only comics have no text CFIs. Use the spine in reading order.
                    this.imageSections = book.spine.spineItems.filter(section => section.linear);
                }
                this.updateProgress();
                this.saveReadingProgress();
            }).catch(error => {
                if (active()) console.warn('生成阅读位置索引失败:', error);
            });
    },

    updateBookTitle() {
        const title = this.currentBookInfo?.title || 'EPUB 在线阅读器';
        this.bookTitle.textContent = title;
        this.bookTitle.title = title;
    },

    async createBookId(bookData, file) {
        const cryptoApi = globalThis.crypto;
        if (cryptoApi && cryptoApi.subtle) {
            const hashBuffer = await cryptoApi.subtle.digest('SHA-256', bookData);
            const hashArray = Array.from(new Uint8Array(hashBuffer));
            return 'sha256:' + hashArray.map(byte => byte.toString(16).padStart(2, '0')).join('');
        }

        if (file) {
            return `file:${file.name}:${file.size}:${file.lastModified || 0}`;
        }

        throw new Error('无法生成书籍唯一标识');
    },

    async saveBookInfoWithMetadata(book, bookInfo, bookData, sessionId) {
        const [metadata, cover] = await Promise.all([
            book.loaded.metadata.catch(() => null),
            this.getPersistentCoverDataUrl(book).catch(() => null)
        ]);
        if (!this.isActiveSession(sessionId) || this.book !== book || this.currentBookInfo !== bookInfo) {
            throw this.createStaleSessionError();
        }
        if (metadata) {
            bookInfo.title = metadata.title || bookInfo.title;
            bookInfo.author = metadata.creator || bookInfo.author;
        }
        if (cover) bookInfo.cover = cover;
        this.updateBookTitle();
        await this.addToBookshelf(bookInfo, bookData);
    },

    async getPersistentCoverDataUrl(book) {
        if (!book || typeof book.coverUrl !== 'function') return null;

        const coverSource = await book.coverUrl();
        return this.coverSourceToDataUrl(coverSource);
    },

    async coverSourceToDataUrl(src) {
        if (!this.isSafeImageSource(src)) return null;

        const value = src.trim();
        if (/^data:image\//i.test(value)) {
            const small = this.limitCoverDataUrl(value);
            if (small) return small;
        }

        if (typeof fetch !== 'function') return null;

        const response = await fetch(value);
        if (!response.ok) return null;

        const blob = await response.blob();
        if (blob.type && !blob.type.startsWith('image/')) return null;

        if (blob.size < 145000) return this.limitCoverDataUrl(await this.blobToDataUrl(blob));
        if (typeof createImageBitmap !== 'function') return null;
        const bitmap = await createImageBitmap(blob);
        try {
            const scale = Math.min(1, 240 / bitmap.width, 320 / bitmap.height);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const context = canvas.getContext('2d');
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            return this.limitCoverDataUrl(canvas.toDataURL('image/jpeg', 0.82));
        } finally { bitmap.close(); }
    },

    blobToDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    },

    limitCoverDataUrl(dataUrl) {
        if (typeof dataUrl !== 'string') return null;
        if (!/^data:image\//i.test(dataUrl)) return null;
        return dataUrl.length <= this.maxCoverDataUrlLength ? dataUrl : null;
    },

    isSafeImageSource(src) {
        if (!src || typeof src !== 'string') return false;
        const value = src.trim();
        if (!value) return false;
        if (/^(blob:|data:image\/|https?:\/\/|\.{0,2}\/)/i.test(value)) return true;
        return !/^[a-z][a-z0-9+.-]*:/i.test(value);
    }
};

if (typeof module !== 'undefined' && module.exports) module.exports = ReaderSession;
