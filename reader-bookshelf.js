/** Shelf migration, per-book changes and paged rendering of the visible library. */
const ReaderBookshelf = {
    findBookshelfBookById(bookId) {
        return this.bookshelf.find(book => book.id === bookId);
    },

    getBookStorageKey(book) {
        return book?.id || book?.fileName || null;
    },

    findBookshelfIndexByKey(bookKey) {
        return this.bookshelf.findIndex(book => this.getBookStorageKey(book) === bookKey);
    },

    findBookshelfIndexForBook(bookInfo, options = {}) {
        const matchLegacyByFileName = options.matchLegacyByFileName ?? !bookInfo?.id;

        if (bookInfo?.id) {
            const idIndex = this.bookshelf.findIndex(book => book.id === bookInfo.id);
            if (idIndex >= 0) return idIndex;
        }

        if (matchLegacyByFileName && bookInfo?.fileName) {
            return this.bookshelf.findIndex(book => !book.id && book.fileName === bookInfo.fileName);
        }

        return -1;
    },

    loadBookshelf() {
        try {
            const data = localStorage.getItem('epub-bookshelf');
            const parsedBookshelf = data ? JSON.parse(data) : [];
            return this.normalizeBookshelf(parsedBookshelf);
        } catch (e) {
            console.error('加载书架失败:', e);
            return [];
        }
    },

    normalizeBookshelf(bookshelf) {
        if (!Array.isArray(bookshelf)) return [];

        return bookshelf.reduce((normalizedBooks, book) => {
            if (!book || typeof book !== 'object') return normalizedBooks;

            const key = this.getBookStorageKey(book);
            if (typeof key !== 'string' || !key) return normalizedBooks;
            const savedProgress = this.pendingProgress?.get(key) || this.storage?.loadProgress(key);
            const normalizedBook = { ...book };
            if (savedProgress && typeof savedProgress === 'object' &&
                Date.parse(savedProgress.lastRead) >= (Date.parse(book.lastRead) || 0)) {
                normalizedBook.progress = savedProgress.progress;
                normalizedBook.cfi = typeof savedProgress.cfi === 'string' ? savedProgress.cfi : book.cfi;
                normalizedBook.lastRead = savedProgress.lastRead;
            }
            normalizedBook.progress = this.normalizeProgress(normalizedBook.progress);
            if (typeof normalizedBook.fileName !== 'string') normalizedBook.fileName = '';
            if (typeof normalizedBook.cfi !== 'string') normalizedBook.cfi = null;
            if (typeof normalizedBook.lastRead !== 'string' || Number.isNaN(Date.parse(normalizedBook.lastRead))) {
                normalizedBook.lastRead = new Date(0).toISOString();
            }
            if (typeof normalizedBook.title !== 'string' || !normalizedBook.title.trim()) {
                normalizedBook.title = typeof normalizedBook.fileName === 'string' && normalizedBook.fileName
                    ? normalizedBook.fileName.replace(/\.epub$/i, '')
                    : '未知书籍';
            }
            if (typeof normalizedBook.author !== 'string' || !normalizedBook.author.trim()) {
                normalizedBook.author = '未知作者';
            }

            normalizedBooks.push(normalizedBook);
            return normalizedBooks;
        }, []);
    },

    async initializeBookshelf() {
        try {
            const legacy = this.loadBookshelf();
            await this.storage.migrateShelf(legacy);
            if (legacy.length) {
                try { localStorage.removeItem('epub-bookshelf'); }
                catch (error) { console.warn('无法移除已迁移的书架副本:', error); }
            }
            await this.refreshShelf();
        } catch (error) {
            this.bookshelf = this.loadBookshelf();
            console.warn('初始化书架失败:', error);
            this.showNotification(this.storageFailureMessage(error, '书架暂时不可用，仍可导入文件阅读'));
        }
    },

    async refreshShelf() {
        const request = ++this.shelfRevision;
        const books = await this.storage.readShelf();
        if (request !== this.shelfRevision) return;
        this.bookshelf = this.normalizeBookshelf(books);
        this.renderBookshelf();
    },

    async syncShelfEntry(key) {
        // Independent commits in two tabs can overlap. Merge only the changed key
        // so a local insertion cannot invalidate the pending read of another book.
        if (!key) return this.refreshShelf();
        const entry = await this.storage.get('shelf', key);
        const [book] = this.normalizeBookshelf([entry?.info]);
        if (book) this.upsertBookshelfBook(book);
        else {
            this.pendingProgress.delete(key);
            this.bookshelf = this.bookshelf.filter(item => this.getBookStorageKey(item) !== key);
            if (this.getBookStorageKey(this.currentBookInfo) === key) this.tools?.reloadMarks();
        }
        this.renderBookshelf();
    },

    bindShelfEvents() {
        const changed = data => {
            if (data?.type === 'shelf') this.syncShelfEntry(data.key).catch(error => console.warn('同步书架失败:', error));
            if (data?.type === 'marks' && data.key === this.getBookStorageKey(this.currentBookInfo)) {
                this.tools?.reloadMarks();
            }
        };
        if (typeof BroadcastChannel === 'function') {
            this.channel = new BroadcastChannel('epub-reader-changes');
            this.channel.onmessage = event => changed(event.data);
        }
        window.addEventListener('storage', event => {
            if (event.key === 'epub-event') {
                try { changed(JSON.parse(event.newValue)); } catch { /* Ignore incomplete notices. */ }
            } else if (event.key?.startsWith('epub-progress:') && event.newValue) {
                const index = this.findBookshelfIndexByKey(event.key.slice('epub-progress:'.length));
                if (index < 0) return;
                this.bookshelf[index] = this.normalizeBookshelf([this.bookshelf[index]])[0];
                this.renderBookshelf();
            }
        });
        this.shelfSearch.addEventListener('input', () => this.renderBookshelf());
        this.shelfSort.addEventListener('change', () => this.renderBookshelf());
        this.bookshelfList.addEventListener('scroll', () => {
            const list = this.bookshelfList;
            if (list.scrollTop + list.clientHeight >= list.scrollHeight - 240) this.appendShelfPage();
        });
        this.bookshelfList.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button) return;
            const key = button.closest('.bookshelf-item').dataset.key;
            if (button.classList.contains('read-btn')) this.openBookFromBookshelf(key);
            else if (confirm('从书架移除这本书及其书签和笔记？')) this.removeFromBookshelf(key);
        });
    },

    notifyChange(type, key) {
        if (this.channel) this.channel.postMessage({ type, key });
        else {
            try { localStorage.setItem('epub-event', JSON.stringify({ type, key, time: Date.now() })); }
            catch { /* The committed records are still available on reload. */ }
        }
    },

    async addToBookshelf(bookInfo, bookData) {
        await this.storage.saveBook(bookInfo, bookData);
        if (bookInfo.cover) bookInfo.coverStored = true;
        this.shelfRevision++;
        delete bookInfo.cover;
        this.upsertBookshelfBook(bookInfo, { matchLegacyByFileName: false });
        this.renderBookshelf();
        this.notifyChange('shelf', bookInfo.id);
        if (this.currentBookInfo === bookInfo) this.saveReadingProgress();
    },

    upsertBookshelfBook(bookInfo, options) {
        const existingIndex = this.findBookshelfIndexForBook(bookInfo, options);
        if (existingIndex >= 0) {
            this.bookshelf[existingIndex] = { ...this.bookshelf[existingIndex], ...bookInfo };
        } else {
            this.bookshelf.push({ ...bookInfo });
        }
    },

    updateBookshelfBook(bookInfo) {
        const index = this.findBookshelfIndexForBook(bookInfo);
        if (index >= 0) {
            const { cover, ...info } = bookInfo;
            this.bookshelf[index] = { ...this.bookshelf[index], ...info };
            this.scheduleReadingProgress(bookInfo);
        }
    },

    updateBookshelfProgress(bookInfo, progress, cfi) {
        const index = this.findBookshelfIndexForBook(bookInfo);
        if (index < 0) return;
        this.updateBookshelfBook({
            ...this.bookshelf[index], progress,
            cfi: cfi || this.bookshelf[index].cfi, lastRead: new Date().toISOString()
        });
    },

    async removeFromBookshelf(bookKey) {
        const book = this.bookshelf[this.findBookshelfIndexByKey(bookKey)];
        if (!book) return;
        try {
            await this.deleteBookData(book);
            this.shelfRevision++;
            this.bookshelf = this.bookshelf.filter(item => this.getBookStorageKey(item) !== bookKey);
            this.pendingProgress.delete(bookKey);
            try { this.storage.removeProgress(bookKey); }
            catch (error) { console.warn('清理旧进度失败:', error); }
            this.renderBookshelf();
            this.notifyChange('shelf', bookKey);
            if (this.getBookStorageKey(this.currentBookInfo) === bookKey) this.tools?.reloadMarks();
            this.showNotification('已从书架移除');
        } catch (error) {
            console.error('删除书籍失败:', error);
            this.showNotification(this.storageFailureMessage(error, '删除书籍失败，请检查浏览器存储后重试'));
        }
    },

    async openBookFromBookshelf(bookKey) {
        const sessionId = this.startBookSession();
        this.showNotification('正在加载书籍…', 'loading');
        try {
            await this.bookshelfReady;
            if (!this.isActiveSession(sessionId)) return;
            const bookInfo = this.bookshelf[this.findBookshelfIndexByKey(bookKey)];
            if (!bookInfo) { this.showNotification('书架中找不到该书籍'); return; }
            const bookData = await this.loadBookData(bookInfo);
            if (!this.isActiveSession(sessionId)) return;
            if (this.findBookshelfIndexByKey(bookKey) < 0) { this.showNotification('书架记录已更新，请重新选择'); return; }
            if (!bookData) { this.showNotification('无法加载书籍数据，请重新导入'); return; }
            const currentBookInfo = { ...bookInfo };
            if (!currentBookInfo.id) {
                try {
                    const id = await this.createBookId(bookData);
                    if (!this.isActiveSession(sessionId)) return;
                    if (bookInfo.coverStored) currentBookInfo.cover = (await this.storage.get('covers', bookKey))?.data;
                    if (!this.isActiveSession(sessionId)) return;
                    const migrated = { ...currentBookInfo, id, coverStored: !!currentBookInfo.cover };
                    await this.storage.saveBook(migrated, bookData, bookKey, this.openController.signal);
                    if (!this.isActiveSession(sessionId)) return;
                    this.notifyChange('shelf', bookKey);
                    this.notifyChange('shelf', id);
                    await this.refreshShelf();
                    Object.assign(currentBookInfo, this.findBookshelfBookById(id) || migrated);
                    try { this.storage.removeProgress(bookKey); } catch { /* Already migrated. */ }
                } catch (error) {
                    if (!this.isActiveSession(sessionId)) return;
                    console.warn('升级旧书籍标识失败:', error);
                    this.showNotification(this.storageFailureMessage(error, '书籍存储升级失败，本次使用原记录阅读'));
                }
            }
            if (!this.isActiveSession(sessionId)) return;
            await this.openBookData(bookData, currentBookInfo, sessionId);
            if (!this.isActiveSession(sessionId)) return;
            this.prepareLocations();
            this.closePanel(this.bookshelfPanel);
            this.showNotification('书籍加载成功！', 'success');
        } catch (error) {
            if (this.isStaleSessionError(error) || !this.isActiveSession(sessionId)) return;
            console.warn('从书架加载书籍失败:', error);
            this.showNotification(this.storageFailureMessage(error, '读取书籍失败，请检查浏览器存储后重试'));
        }
    },

    renderBookshelf() {
        if (!this.bookshelfPanel.classList.contains('active')) return;
        const query = this.shelfSearch.value.trim().toLowerCase();
        this.shelfResults = this.bookshelf.filter(book =>
            [book.title, book.author, book.fileName].some(text => text?.toLowerCase().includes(query))
        );
        this.shelfResults.sort(this.shelfSort.value === 'title'
            ? (a, b) => a.title.localeCompare(b.title, 'zh-CN')
            : (a, b) => Date.parse(b.lastRead) - Date.parse(a.lastRead));
        this.bookshelfList.replaceChildren();
        this.bookshelfList.scrollTop = 0;
        this.shelfOffset = 0;
        if (!this.shelfResults.length) {
            const placeholder = document.createElement('p');
            placeholder.className = 'placeholder-text';
            placeholder.textContent = query ? '没有找到匹配的书籍' : '书架是空的，点击工具栏的导入按钮添加书籍';
            this.bookshelfList.append(placeholder);
        } else this.appendShelfPage();
    },

    appendShelfPage() {
        const page = this.shelfResults?.slice(this.shelfOffset, this.shelfOffset + 16);
        if (!page?.length || !this.bookshelfPanel.classList.contains('active')) return;
        this.shelfOffset += page.length;
        const covers = new Map();
        const fragment = document.createDocumentFragment();
        page.forEach(book => {
            const bookItem = document.createElement('div');
            bookItem.className = 'bookshelf-item';

            const cover = this.createBookCover(book);
            const bookInfo = document.createElement('div');
            bookInfo.className = 'book-info';

            const title = document.createElement('h4');
            title.className = 'book-title';
            title.textContent = book.title || book.fileName || '未命名书籍';

            const author = document.createElement('div');
            author.className = 'book-author';
            author.textContent = book.author || '未知作者';

            const progressValue = this.normalizeProgress(book.progress);
            const progressContainer = document.createElement('div');
            progressContainer.className = 'book-progress';

            const progressBar = document.createElement('div');
            progressBar.className = 'progress-bar';
            const progress = document.createElement('div');
            progress.className = 'progress';
            progress.style.width = `${progressValue}%`;
            progressBar.appendChild(progress);

            const progressText = document.createElement('span');
            progressText.className = 'progress-text';
            progressText.textContent = `${Math.round(progressValue)}%`;

            progressContainer.append(progressBar, progressText);
            bookInfo.append(title, author, progressContainer);

            const actions = document.createElement('div');
            actions.className = 'book-actions';
            const readBtn = document.createElement('button');
            readBtn.className = 'book-action-btn read-btn';
            readBtn.type = 'button';
            readBtn.textContent = '阅读';
            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'book-action-btn delete-btn';
            deleteBtn.type = 'button';
            deleteBtn.textContent = '删除';
            actions.append(readBtn, deleteBtn);

            bookItem.append(cover, bookInfo, actions);
            const bookKey = this.getBookStorageKey(book);
            bookItem.dataset.key = bookKey;
            if (book.coverStored && !book.cover) covers.set(bookKey, cover);
            fragment.append(bookItem);
        });
        this.bookshelfList.append(fragment);
        if (!covers.size) return;
        this.storage.readCovers([...covers.keys()]).then(records => {
            for (const record of records) {
                const placeholder = covers.get(record?.id);
                if (!placeholder?.isConnected || !this.isSafeImageSource(record.data)) continue;
                const book = page.find(item => this.getBookStorageKey(item) === record.id);
                placeholder.replaceWith(this.createBookCover({ ...book, cover: record.data }));
            }
        }).catch(error => console.warn('读取封面失败:', error));
    },

    createBookCover(book) {
        if (this.isSafeImageSource(book.cover)) {
            const cover = document.createElement('img');
            cover.src = book.cover;
            cover.className = 'book-cover';
            cover.loading = 'lazy';
            cover.alt = book.title || book.fileName || '书籍封面';
            return cover;
        }

        const fallback = document.createElement('div');
        fallback.className = 'book-cover book-cover-default';
        fallback.textContent = Array.from(book.title || book.fileName || '书')[0];
        return fallback;
    },

    normalizeProgress(progress) {
        const value = Number(progress);
        if (!Number.isFinite(value)) return 0;
        return Math.max(0, Math.min(100, value));
    },

    loadBookData(bookInfo) {
        return this.storage.loadBook(bookInfo);
    },

    deleteBookData(bookInfo) {
        return this.storage.deleteBook(bookInfo, this.shouldDeleteLegacyBookData(bookInfo));
    },

    shouldDeleteLegacyBookData(bookInfo) {
        if (!bookInfo?.fileName) return false;
        if (!bookInfo.id) return true;
        return !this.bookshelf.some(book => book !== bookInfo && !book.id && book.fileName === bookInfo.fileName);
    }
};

if (typeof module !== 'undefined' && module.exports) module.exports = ReaderBookshelf;
