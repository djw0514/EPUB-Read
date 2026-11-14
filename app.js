/**
 * EPUB 在线阅读器 - 主应用程序
 * 支持文字和图片显示，字体调整，背景主题切换，双页/单页模式，鼠标滚轮翻页，书架功能等
 */

const ReaderStorageClass = typeof module !== 'undefined' && module.exports ? require('./reader-storage') : ReaderStorage;
const ReaderInputClass = typeof module !== 'undefined' && module.exports ? require('./reader-input') : ReaderInput;
const ReaderLocationsClass = typeof module !== 'undefined' && module.exports ? require('./reader-locations') : ReaderLocations;
const ReaderSettingsClass = typeof module !== 'undefined' && module.exports ? require('./reader-settings') : ReaderSettings;

class EpubReader {
    constructor() {
        if (typeof ePub === 'undefined') {
            alert("Epub.js library not loaded. Please check the local libs folder.");
            return;
        }

        // EPUB 阅读器实例
        this.book = null;
        this.rendition = null;
        this.currentLocation = null;
        this.bookData = null;
        this.toc = [];
        this.currentBookInfo = null;
        this.isChangingChapter = false;
        this.resizeTimer = null;
        this.bookSessionId = 0;
        this.storage = new ReaderStorageClass();
        this.input = new ReaderInputClass(this);
        this.locations = new ReaderLocationsClass(this.storage);
        this.pendingProgress = new Map();
        this.progressTimer = null;
        this.storageWarningShown = false;
        this.isTurningPage = false;
        this.maxCoverDataUrlLength = 200000;

        // 加载并校验阅读设置。
        this.preferences = new ReaderSettingsClass();
        this.settings = this.preferences.load();

        // 书架数据
        this.bookshelf = this.loadBookshelf();

        // 初始化界面
        this.initElements();
        this.bindEvents();
        this.applySettings();
        this.applyInitialSettings(); // 应用加载的设置到UI
        this.renderBookshelf();
        this.bookshelfReady = this.restoreBookshelfAssets();
    }

    /**
     * 初始化DOM元素引用
     */
    initElements() {
        // 主要元素
        this.fileInput = document.getElementById('fileInput');
        this.uploadArea = document.getElementById('uploadArea');
        this.epubViewer = document.getElementById('epubViewer');
        this.tocList = document.getElementById('tocList');
        this.pageInfo = document.getElementById('pageInfo');
        this.progressBar = document.getElementById('progress');

        // 按钮
        this.prevBtn = document.getElementById('prevBtn');
        this.nextBtn = document.getElementById('nextBtn');
        this.settingsBtn = document.getElementById('settingsBtn');
        this.tocBtn = document.getElementById('tocBtn');
        this.importBtn = document.getElementById('importBtn');
        this.bookshelfBtn = document.getElementById('bookshelfBtn');
        this.closeToc = document.getElementById('closeToc');
        this.closeSettings = document.getElementById('closeSettings');
        this.closeBookshelf = document.getElementById('closeBookshelf');

        // 设置面板元素
        this.fontSizeDisplay = document.getElementById('fontSizeDisplay');
        this.fontFamilySelect = document.getElementById('fontFamily');
        this.decreaseFontBtn = document.getElementById('decreaseFont');
        this.increaseFontBtn = document.getElementById('increaseFont');
        this.themeBtns = document.querySelectorAll('.theme-btn');
        this.customBgColor = document.getElementById('customBgColor');
        this.customTextColor = document.getElementById('customTextColor');
        this.lineHeightSlider = document.getElementById('lineHeight');
        this.lineHeightDisplay = document.getElementById('lineHeightDisplay');
        this.paddingSlider = document.getElementById('padding');
        this.paddingDisplay = document.getElementById('paddingDisplay');
        this.brightnessSlider = document.getElementById('brightness');
        this.brightnessDisplay = document.getElementById('brightnessDisplay');
        this.displayModeSelect = document.getElementById('displayMode');

        // 面板
        this.tocPanel = document.getElementById('tocPanel');
        this.settingsPanel = document.getElementById('settingsPanel');
        this.bookshelfPanel = document.getElementById('bookshelfPanel');
        this.bookshelfList = document.getElementById('bookshelfList');
    }

    /**
     * 绑定事件监听器
     */
    bindEvents() {
        // 文件上传事件
        this.fileInput.addEventListener('change', (e) => this.handleFileSelect(e));

        // 拖拽上传事件
        this.uploadArea.addEventListener('dragover', (e) => this.handleDragOver(e));
        this.uploadArea.addEventListener('dragleave', (e) => this.handleDragLeave(e));
        this.uploadArea.addEventListener('drop', (e) => this.handleDrop(e));

        // 导航按钮
        this.prevBtn.addEventListener('click', () => this.prevPage());
        this.nextBtn.addEventListener('click', () => this.nextPage());

        // 面板切换
        this.settingsBtn.addEventListener('click', () => this.togglePanel(this.settingsPanel));
        this.tocBtn.addEventListener('click', () => this.togglePanel(this.tocPanel));
        this.importBtn.addEventListener('click', () => this.fileInput.click());
        this.bookshelfBtn.addEventListener('click', () => this.togglePanel(this.bookshelfPanel));
        this.closeToc.addEventListener('click', () => this.closePanel(this.tocPanel));
        this.closeSettings.addEventListener('click', () => this.closePanel(this.settingsPanel));
        this.closeBookshelf.addEventListener('click', () => this.closePanel(this.bookshelfPanel));

        // 点击外部关闭面板
        document.addEventListener('click', (e) => {
            if (!this.settingsPanel.contains(e.target) && !this.settingsBtn.contains(e.target)) {
                this.closePanel(this.settingsPanel);
            }
            if (!this.tocPanel.contains(e.target) && !this.tocBtn.contains(e.target)) {
                this.closePanel(this.tocPanel);
            }
            if (!this.bookshelfPanel.contains(e.target) && !this.bookshelfBtn.contains(e.target)) {
                this.closePanel(this.bookshelfPanel);
            }
        });

        // 字体大小控制
        this.decreaseFontBtn.addEventListener('click', () => this.adjustFontSize(-2));
        this.increaseFontBtn.addEventListener('click', () => this.adjustFontSize(2));

        // 字体样式选择
        this.fontFamilySelect.addEventListener('change', (e) => {
            this.settings.fontFamily = e.target.value;
            this.applySettingsToAllContent();
            this.saveSettings(); // 保存设置
        });

        // 显示模式选择
        this.displayModeSelect.addEventListener('change', (e) => {
            this.settings.displayMode = e.target.value;
            this.settings.spread = this.settings.displayMode === 'double' ? 'auto' : 'none';
            this.changeDisplayMode();
            this.saveSettings(); // 保存设置
        });

        // 主题切换
        this.themeBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const theme = btn.dataset.theme;
                this.setTheme(theme);
                this.updateThemeButtons(theme);
                this.applySettingsToAllContent(); // Ensure theme applies immediately
            });
        });

        // 自定义颜色
        this.customBgColor.addEventListener('input', (e) => {
            this.settings.customBgColor = e.target.value;
            this.settings.theme = 'custom';
            this.setTheme('custom');
            this.updateThemeButtons('custom');
            this.updateCustomThemePreview();
            this.applySettingsToAllContent();
            this.saveSettings(); // 保存设置
        });

        this.customTextColor.addEventListener('input', (e) => {
            this.settings.customTextColor = e.target.value;
            this.settings.theme = 'custom';
            this.setTheme('custom');
            this.updateThemeButtons('custom');
            this.updateCustomThemePreview();
            this.applySettingsToAllContent();
            this.saveSettings(); // 保存设置
        });

        // 行距控制
        this.lineHeightSlider.addEventListener('input', (e) => {
            this.settings.lineHeight = parseFloat(e.target.value);
            this.lineHeightDisplay.textContent = this.settings.lineHeight;
            this.applySettingsToAllContent();
            this.saveSettings(); // 保存设置
        });

        // 页边距控制
        this.paddingSlider.addEventListener('input', (e) => {
            this.settings.padding = parseInt(e.target.value);
            this.paddingDisplay.textContent = this.settings.padding + 'px';
            this.applySettingsToAllContent();
            this.saveSettings(); // 保存设置
        });

        // 亮度控制
        this.brightnessSlider.addEventListener('input', (e) => {
            this.settings.brightness = parseInt(e.target.value);
            this.brightnessDisplay.textContent = this.settings.brightness + '%';
            this.applySettings();
            this.saveSettings(); // 保存设置
        });

        // 键盘快捷键
        document.addEventListener('keydown', (e) => this.input.keyboard(e));

        // 鼠标滚轮翻页
        window.addEventListener('wheel', (e) => this.input.wheel(e), { passive: false });
        window.addEventListener('pagehide', () => this.flushReadingProgress());
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') this.flushReadingProgress();
        });

        window.addEventListener('resize', () => {
            if (this.rendition) {
                // 使用防抖动，避免拖动窗口时频繁计算导致卡顿
                clearTimeout(this.resizeTimer);
                this.resizeTimer = setTimeout(() => {
                    this.rendition?.resize();
                }, 100);
            }
        });
    }

    togglePanel(panel) {
        if (panel === this.settingsPanel) {
            this.closePanel(this.tocPanel);
            this.closePanel(this.bookshelfPanel);
        } else if (panel === this.tocPanel) {
            this.closePanel(this.settingsPanel);
            this.closePanel(this.bookshelfPanel);
        } else if (panel === this.bookshelfPanel) {
            this.closePanel(this.settingsPanel);
            this.closePanel(this.tocPanel);
            this.renderBookshelf();
        }

        panel.classList.toggle('active');

    }

    /**
     * 清理当前阅读实例，避免重新导入或打开书架书籍时残留旧 iframe 和事件状态。
     */
    resetReader() {
        this.flushReadingProgress();
        clearTimeout(this.resizeTimer);
        this.input.clearContent();
        // Book.destroy() also destroys its rendition.
        if (this.book && typeof this.book.destroy === 'function') this.book.destroy();
        else this.rendition?.destroy();
        this.rendition = null;
        this.book = null;
        this.bookData = null;
        this.currentBookInfo = null;
        this.currentLocation = null;
        this.isChangingChapter = false;
        this.isTurningPage = false;
        this.toc = [];
        this.tocList.replaceChildren();
        this.epubViewer.replaceChildren();
        this.progressBar.style.width = '0%';
        this.updatePageInfo();
    }

    startBookSession() {
        this.flushReadingProgress();
        this.bookSessionId += 1;
        return this.bookSessionId;
    }

    isActiveSession(sessionId) {
        return sessionId === undefined || sessionId === this.bookSessionId;
    }

    createStaleSessionError() {
        const error = new Error('已取消的书籍加载');
        error.name = 'StaleBookSessionError';
        return error;
    }

    isStaleSessionError(error) {
        return error && error.name === 'StaleBookSessionError';
    }

    createRendition() {
        const book = this.book;
        const rendition = this.book.renderTo('epubViewer', {
            width: '100%', height: '100%', flow: 'paginated',
            manager: 'default', spread: this.settings.spread
        });
        this.rendition = rendition;
        const isActive = () => this.book === book && this.rendition === rendition;
        this.epubViewer.setAttribute('data-viewer', this.settings.displayMode);
        rendition.hooks.content.register(contents => {
            if (!isActive()) return;
            this.applySettingsToIframe(contents);
            this.input.bindContent(contents, isActive);
        });
        rendition.on('relocated', location => {
            if (!isActive()) return;
            this.currentLocation = location;
            this.updatePageInfo();
            this.updateProgress();
            this.saveReadingProgress();
        });
    }

    displayCurrentBook(targetCfi, sessionId) {
        const book = this.book;
        const rendition = this.rendition;
        const isActive = () => this.isActiveSession(sessionId) && this.book === book && this.rendition === rendition;
        return rendition.display(targetCfi || undefined).catch(error => {
            if (!isActive()) throw this.createStaleSessionError();
            if (!targetCfi) throw error;
            console.warn('恢复阅读位置失败，改为从开头打开:', error);
            return rendition.display();
        }).then(() => {
            if (!isActive()) throw this.createStaleSessionError();
            this.uploadArea.style.display = 'none';
            this.epubViewer.style.display = 'block';
            this.loadTableOfContents(book, sessionId);
            this.updatePageInfo();
            this.applySettingsToAllContent();
            // Indexing runs in the background; importing a book need not wait for it.
            const isCurrentBook = () => this.book === book && this.rendition === rendition;
            this.locationsReady = this.locations.prepare(book, this.getBookStorageKey(this.currentBookInfo), isCurrentBook)
                .then(() => {
                    if (!isCurrentBook()) return;
                    this.updateProgress();
                    this.saveReadingProgress();
                }).catch(error => {
                    if (isCurrentBook()) console.warn('生成阅读位置索引失败:', error);
                });
        });
    }
    /**
     * 在现有阅读实例中切换分页布局，保留位置索引和正文事件。
     */
    changeDisplayMode() {
        const rendition = this.rendition;
        if (!rendition) return Promise.resolve();
        const cfi = this.currentLocation?.start?.cfi;
        const sessionId = this.bookSessionId;
        this.epubViewer.setAttribute('data-viewer', this.settings.displayMode);
        rendition.spread(this.settings.spread);
        return rendition.display(cfi || undefined).catch(error => {
            if (!this.isActiveSession(sessionId) || this.rendition !== rendition) return;
            console.error('切换显示模式失败:', error);
            this.showNotification('切换显示模式失败');
        });
    }
    /**
     * 处理鼠标滚轮翻页 (Fix: Prevent blocking sidebar scroll)
     */

    handleFileSelect(e) {
        const file = e.target.files[0];
        e.target.value = '';
        if (file && this.isEpubFile(file)) {
            this.loadEpub(file);
        } else if (file) {
            this.showNotification('请选择 .epub 格式的电子书文件');
        }
    }

    handleDragOver(e) {
        e.preventDefault();
        e.stopPropagation();
        this.uploadArea.classList.add('dragover');
    }

    handleDragLeave(e) {
        e.preventDefault();
        e.stopPropagation();
        this.uploadArea.classList.remove('dragover');
    }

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
    }

    isEpubFile(file) {
        return file && (
            file.name.toLowerCase().endsWith('.epub') ||
            file.type === 'application/epub+zip'
        );
    }

    async loadEpub(file) {
        const sessionId = this.startBookSession();
        this.showNotification('正在加载书籍...');
        try {
            const bookData = await file.arrayBuffer();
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
                if (this.isActiveSession(sessionId)) this.showNotification('电子书加载成功！');
            } catch (error) {
                if (!this.isActiveSession(sessionId)) return;
                console.error('保存书籍失败:', error);
                this.showNotification(this.storageFailureMessage(error, '书籍已打开，但未能保存到书架，请检查存储空间后重新导入'));
            }
        } catch (error) {
            if (this.isStaleSessionError(error) || !this.isActiveSession(sessionId)) return;
            console.error('加载电子书失败:', error);
            this.showNotification('加载电子书失败，请检查文件格式');
        }
    }

    async openBookData(bookData, bookInfo, sessionId) {
        if (!this.isActiveSession(sessionId)) throw this.createStaleSessionError();
        this.resetReader();
        this.bookData = bookData;
        this.book = ePub(bookData);
        this.currentBookInfo = bookInfo;
        this.createRendition();
        await this.displayCurrentBook(bookInfo.cfi, sessionId);
    }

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
    }

    findBookshelfBookById(bookId) {
        return this.bookshelf.find(book => book.id === bookId);
    }

    getBookStorageKey(book) {
        return book?.id || book?.fileName || null;
    }

    findBookshelfIndexByKey(bookKey) {
        return this.bookshelf.findIndex(book => this.getBookStorageKey(book) === bookKey);
    }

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
    }

    // 辅助方法：分离元数据获取逻辑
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
        await this.addToBookshelf(bookInfo, bookData);
    }

    async getPersistentCoverDataUrl(book) {
        if (!book || typeof book.coverUrl !== 'function') return null;

        const coverSource = await book.coverUrl();
        return this.coverSourceToDataUrl(coverSource);
    }

    async coverSourceToDataUrl(src) {
        if (!this.isSafeImageSource(src)) return null;

        const value = src.trim();
        if (/^data:image\//i.test(value)) {
            return this.limitCoverDataUrl(value);
        }

        if (typeof fetch !== 'function') return null;

        const response = await fetch(value);
        if (!response.ok) return null;

        const blob = await response.blob();
        if (blob.type && !blob.type.startsWith('image/')) return null;

        const dataUrl = await this.blobToDataUrl(blob);
        return this.limitCoverDataUrl(dataUrl);
    }

    blobToDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    limitCoverDataUrl(dataUrl) {
        if (typeof dataUrl !== 'string') return null;
        if (!/^data:image\//i.test(dataUrl)) return null;
        return dataUrl.length <= this.maxCoverDataUrlLength ? dataUrl : null;
    }

    loadTableOfContents(book = this.book, sessionId) {
        book.loaded.navigation.then((nav) => {
            if (!this.isActiveSession(sessionId) || this.book !== book) return;
            this.toc = nav.toc;
            this.renderToc(this.toc);
        }).catch((error) => {
            if (!this.isActiveSession(sessionId) || this.book !== book) return;
            console.warn('加载目录失败:', error);
            this.toc = [];
            this.renderToc([]);
        });
    }

    renderToc(toc, level = 0) {
        if (!Array.isArray(toc)) toc = [];
        if(level === 0) this.tocList.replaceChildren();

        toc.forEach(item => {
            const tocItem = document.createElement('div');
            tocItem.className = `toc-item level-${level + 1}`;
            tocItem.textContent = (item.label || '').trim() || '无标题';
            tocItem.dataset.href = item.href;

            tocItem.addEventListener('click', () => {
                const rendition = this.rendition;
                if (rendition) {
                    this.isChangingChapter = true;
                    rendition.display(item.href).then(() => {
                        if (this.rendition === rendition) this.isChangingChapter = false;
                    }).catch((error) => {
                        if (this.rendition !== rendition) return;
                        this.isChangingChapter = false;
                        console.warn('跳转目录失败:', error);
                        this.showNotification('无法跳转到该章节');
                    });
                    this.closePanel(this.tocPanel);
                }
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
    }

    prevPage() {
        return this.turnPage('prev');
    }

    nextPage() {
        return this.turnPage('next');
    }

    async turnPage(direction) {
        const rendition = this.rendition;
        if (!rendition || this.isChangingChapter || this.isTurningPage) return;
        this.isTurningPage = true;
        try { await rendition[direction](); }
        catch (error) {
            if (this.rendition === rendition) console.warn('翻页失败:', error);
        } finally {
            if (this.rendition === rendition) this.isTurningPage = false;
        }
    }

    updatePageInfo() {
        if (this.rendition && this.currentLocation) {
            // Note: Epub.js locations can be vague depending on generation
            // Simplified display
            this.pageInfo.textContent = `阅读中`;

            // Try to get real page info if available via locations
            if(this.currentLocation.start && this.currentLocation.start.displayed) {
                 const currentPage = this.currentLocation.start.displayed.page;
                 const totalPages = this.currentLocation.start.displayed.total;
                 if(currentPage && totalPages) {
                    this.pageInfo.textContent = `${currentPage} / ${totalPages}`;
                 }
            }

            this.prevBtn.disabled = false;
            this.nextBtn.disabled = false;
        } else {
            this.pageInfo.textContent = '0 / 0';
            this.prevBtn.disabled = true;
            this.nextBtn.disabled = true;
        }
    }

    updateProgress() {
        if (this.rendition && this.currentLocation && this.book && this.book.locations.length() > 0) {
            try {
                const progress = this.currentLocation.start.cfi ?
                    this.book.locations.percentageFromCfi(this.currentLocation.start.cfi) : 0;
                const percentage = Math.max(0, Math.min(100, progress * 100));
                this.progressBar.style.width = percentage + '%';

                if (this.currentBookInfo) {
                    const cfi = this.currentLocation.start.cfi;
                    this.currentBookInfo.progress = percentage;
                    this.currentBookInfo.cfi = cfi;

                }
            } catch (e) {
                console.warn('更新进度失败:', e);
            }
        }
    }

    saveReadingProgress() {
        if (!this.currentBookInfo || !this.currentLocation?.start?.cfi) return;
        this.currentBookInfo.lastRead = new Date().toISOString();
        this.currentBookInfo.cfi = this.currentLocation.start.cfi;
        this.updateBookshelfBook(this.currentBookInfo);
    }

    scheduleReadingProgress(bookInfo) {
        const key = this.getBookStorageKey(bookInfo);
        this.pendingProgress.set(key, {
            progress: this.normalizeProgress(bookInfo.progress),
            cfi: bookInfo.cfi || null, lastRead: bookInfo.lastRead
        });
        if (!this.progressTimer) {
            this.progressTimer = setTimeout(() => this.flushReadingProgress(), 300);
        }
    }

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

    adjustFontSize(delta) {
        const newSize = this.settings.fontSize + delta;
        if (newSize >= 12 && newSize <= 32) {
            this.settings.fontSize = newSize;
            this.fontSizeDisplay.textContent = newSize + 'px';
            this.applySettingsToAllContent();
            this.saveSettings(); // 保存设置
        }
    }

    setTheme(theme) {
        this.settings.theme = theme;
        document.body.classList.remove('theme-light', 'theme-sepia', 'theme-dark', 'theme-green', 'theme-custom');
        document.body.classList.add(`theme-${theme}`);
        this.saveSettings(); // 保存设置
    }

    updateThemeButtons(activeTheme) {
        this.themeBtns.forEach(btn => {
            if (btn.dataset.theme === activeTheme) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
    }

    updateCustomThemePreview() {
        const customPreview = document.querySelector('.custom-preview');
        if (customPreview) {
            customPreview.style.background = `linear-gradient(135deg, ${this.settings.customBgColor} 50%, ${this.settings.customTextColor} 50%)`;
        }
    }

    applySettings() {
        if(this.epubViewer) {
            this.epubViewer.style.filter = `brightness(${this.settings.brightness}%)`;
        }
    }

    applySettingsToAllContent() {
        if (!this.rendition) return;
        this.epubViewer.querySelectorAll('iframe').forEach(iframe => this.applySettingsToIframe(iframe));
    }

    applySettingsToIframe(target) {
        let doc;

        // 处理不同类型的 target
        if (target && target.document) {
            // target 是 contents 对象（epub.js）
            doc = target.document;
        } else if (target && target.contentDocument) {
            // target 是 iframe 元素
            doc = target.contentDocument;
        } else {
            // 获取当前活跃的 iframe
            const iframe = this.epubViewer.querySelector('iframe');
            if (!iframe) return;
            doc = iframe.contentDocument;
        }

        if (!doc) return;
        if (!doc.head) {
            const head = doc.createElement('head');
            const target = doc.documentElement || doc;
            target.insertBefore(head, target.firstChild);
        }

        this.preferences.apply(doc, this.settings);
    }

    closePanel(panel) {
        panel.classList.remove('active');
    }

    showNotification(message) {
        const notification = document.createElement('div');
        notification.className = 'notification fade-in';
        notification.textContent = message;
        notification.style.cssText = `
            position: fixed; top: 80px; left: 50%; transform: translateX(-50%);
            background-color: rgba(0, 0, 0, 0.8); color: white; padding: 12px 24px;
            border-radius: 8px; z-index: 2000; font-size: 14px; text-align: center;
        `;
        document.body.appendChild(notification);
        setTimeout(() => {
            notification.style.opacity = '0';
            notification.style.transition = 'opacity 0.3s ease';
            setTimeout(() => notification.remove(), 300);
        }, 3000);
    }

    storageFailureMessage(error, fallback) {
        return error?.name === 'DatabaseBlockedError'
            ? '存储升级被其他页面占用，请关闭其他阅读器标签页后重试'
            : fallback;
    }

    loadBookshelf() {
        try {
            const data = localStorage.getItem('epub-bookshelf');
            const parsedBookshelf = data ? JSON.parse(data) : [];
            return this.normalizeBookshelf(parsedBookshelf);
        } catch (e) {
            console.error('加载书架失败:', e);
            return [];
        }
    }

    normalizeBookshelf(bookshelf) {
        if (!Array.isArray(bookshelf)) return [];

        return bookshelf.reduce((normalizedBooks, book) => {
            if (!book || typeof book !== 'object') return normalizedBooks;

            const key = this.getBookStorageKey(book);
            const savedProgress = key && this.storage?.loadProgress(key);
            const normalizedBook = { ...book };
            if (savedProgress && typeof savedProgress === 'object' &&
                Date.parse(savedProgress.lastRead) >= (Date.parse(book.lastRead) || 0)) {
                normalizedBook.progress = savedProgress.progress;
                normalizedBook.cfi = typeof savedProgress.cfi === 'string' ? savedProgress.cfi : book.cfi;
                normalizedBook.lastRead = savedProgress.lastRead;
            }
            if (!this.getBookStorageKey(normalizedBook)) return normalizedBooks;

            normalizedBook.progress = this.normalizeProgress(normalizedBook.progress);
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
    }

    saveBookshelf() {
        const metadata = this.bookshelf.map(book => {
            const { cover, ...info } = book;
            // Retain an old inline cover until its IndexedDB migration succeeds.
            return cover && !book.coverStored ? { ...info, cover } : info;
        });
        localStorage.setItem('epub-bookshelf', JSON.stringify(metadata));
    }

    async restoreBookshelfAssets() {
        let changed = false;
        for (const book of [...this.bookshelf]) {
            const key = this.getBookStorageKey(book);
            try {
                if (book.cover && !book.coverStored) {
                    await this.storage.put('covers', { id: key, data: book.cover });
                    book.coverStored = true;
                    changed = true;
                } else if (book.coverStored && !book.cover) {
                    const stored = await this.storage.get('covers', key);
                    if (stored) book.cover = stored.data;
                }
            } catch (error) {
                console.warn('迁移或读取封面失败:', error);
            }
        }
        if (changed) {
            try { this.saveBookshelf(); }
            catch (error) {
                console.warn('保存书架迁移结果失败:', error);
                this.showNotification('书架迁移未保存，请检查浏览器存储空间');
            }
        }
        this.renderBookshelf();
    }
    /**
     * 保存设置到本地存储
     */
    saveSettings() {
        try { this.preferences.save(this.settings); }
        catch (error) {
            console.error('保存设置失败:', error);
            this.showNotification('设置未保存，请检查浏览器存储空间');
        }
    }
    /**
     * 应用加载的设置到UI控件
     */
    applyInitialSettings() {
        // 更新UI控件的值
        if (this.fontSizeDisplay) {
            this.fontSizeDisplay.textContent = this.settings.fontSize + 'px';
        }
        if (this.fontFamilySelect) {
            this.fontFamilySelect.value = this.settings.fontFamily;
        }
        if (this.displayModeSelect) {
            this.displayModeSelect.value = this.settings.displayMode;
        }
        if (this.lineHeightSlider) {
            this.lineHeightSlider.value = this.settings.lineHeight;
            this.lineHeightDisplay.textContent = this.settings.lineHeight;
        }
        if (this.paddingSlider) {
            this.paddingSlider.value = this.settings.padding;
            this.paddingDisplay.textContent = this.settings.padding + 'px';
        }
        if (this.brightnessSlider) {
            this.brightnessSlider.value = this.settings.brightness;
            this.brightnessDisplay.textContent = this.settings.brightness + '%';
        }
        if (this.customBgColor) {
            this.customBgColor.value = this.settings.customBgColor;
        }
        if (this.customTextColor) {
            this.customTextColor.value = this.settings.customTextColor;
        }

        // 应用主题
        this.setTheme(this.settings.theme);
        this.updateThemeButtons(this.settings.theme);
        this.updateCustomThemePreview();
    }

    async addToBookshelf(bookInfo, bookData) {
        await this.storage.saveBook(bookInfo.id, bookData, bookInfo.fileName, bookInfo.cover);
        if (bookInfo.cover) bookInfo.coverStored = true;
        const previousShelf = [...this.bookshelf];
        this.upsertBookshelfBook(bookInfo, { matchLegacyByFileName: false });
        try { this.saveBookshelf(); }
        catch (error) { this.bookshelf = previousShelf; throw error; }
        this.renderBookshelf();
    }

    upsertBookshelfBook(bookInfo, options) {
        const existingIndex = this.findBookshelfIndexForBook(bookInfo, options);
        if (existingIndex >= 0) {
            this.bookshelf[existingIndex] = { ...this.bookshelf[existingIndex], ...bookInfo };
        } else {
            this.bookshelf.push({ ...bookInfo });
        }
    }

    updateBookshelfBook(bookInfo) {
        const index = this.findBookshelfIndexForBook(bookInfo);
        if (index >= 0) {
            this.bookshelf[index] = { ...this.bookshelf[index], ...bookInfo };
            this.scheduleReadingProgress(bookInfo);
        }
    }

    updateBookshelfProgress(bookInfo, progress, cfi) {
        const index = this.findBookshelfIndexForBook(bookInfo);
        if (index < 0) return;
        this.updateBookshelfBook({
            ...this.bookshelf[index], progress,
            cfi: cfi || this.bookshelf[index].cfi, lastRead: new Date().toISOString()
        });
    }

    async removeFromBookshelf(bookKey) {
        const index = this.findBookshelfIndexByKey(bookKey);
        if (index < 0) return;
        const book = this.bookshelf[index];
        this.bookshelf.splice(index, 1);
        try {
            // Persist the list before deleting the file, so a quota failure cannot lose the file.
            this.saveBookshelf();
            await this.deleteBookData(book);
            this.pendingProgress.delete(bookKey);
            try { this.storage.removeProgress(bookKey); }
            catch (error) { console.warn('清理旧进度失败:', error); }
            this.renderBookshelf();
            this.showNotification('已从书架移除');
        } catch (error) {
            if (this.findBookshelfIndexByKey(bookKey) < 0) this.bookshelf.splice(index, 0, book);
            try { this.saveBookshelf(); } catch (saveError) { console.warn('恢复书架记录失败:', saveError); }
            this.renderBookshelf();
            console.error('删除书籍失败:', error);
            this.showNotification(this.storageFailureMessage(error, '删除书籍失败，请检查浏览器存储后重试'));
        }
    }

    async openBookFromBookshelf(bookKey) {
        const bookInfo = this.bookshelf[this.findBookshelfIndexByKey(bookKey)];
        if (!bookInfo) { this.showNotification('书架中找不到该书籍'); return; }
        const sessionId = this.startBookSession();
        this.showNotification('正在加载书籍...');
        try {
            await this.bookshelfReady;
            if (!this.isActiveSession(sessionId)) return;
            const bookData = await this.loadBookData(bookInfo);
            if (!this.isActiveSession(sessionId) || this.findBookshelfIndexByKey(bookKey) < 0) return;
            if (!bookData) { this.showNotification('无法加载书籍数据，请重新导入'); return; }
            const currentBookInfo = { ...bookInfo };
            if (!currentBookInfo.id) {
                try {
                    const id = await this.createBookId(bookData);
                    if (!this.isActiveSession(sessionId)) return;
                    await this.storage.saveBook(id, bookData, currentBookInfo.fileName, currentBookInfo.cover);
                    if (!this.isActiveSession(sessionId)) return;
                    const migrated = { ...currentBookInfo, id, coverStored: !!currentBookInfo.cover };
                    const previousShelf = [...this.bookshelf];
                    this.upsertBookshelfBook(migrated, { matchLegacyByFileName: true });
                    try { this.saveBookshelf(); }
                    catch (error) { this.bookshelf = previousShelf; throw error; }
                    Object.assign(currentBookInfo, migrated);
                } catch (error) {
                    if (!this.isActiveSession(sessionId)) return;
                    console.warn('升级旧书籍标识失败:', error);
                    this.showNotification(this.storageFailureMessage(error, '书籍存储升级失败，本次使用原记录阅读'));
                }
            }
            if (!this.isActiveSession(sessionId)) return;
            await this.openBookData(bookData, currentBookInfo, sessionId);
            if (!this.isActiveSession(sessionId)) return;
            this.closePanel(this.bookshelfPanel);
            this.showNotification('书籍加载成功！');
        } catch (error) {
            if (this.isStaleSessionError(error) || !this.isActiveSession(sessionId)) return;
            console.error('从书架加载书籍失败:', error);
            this.showNotification(this.storageFailureMessage(error, '读取书籍失败，请检查浏览器存储后重试'));
        }
    }

    renderBookshelf() {
        this.bookshelfList.replaceChildren();
        if (this.bookshelf.length === 0) {
            const placeholder = document.createElement('p');
            placeholder.className = 'placeholder-text';
            placeholder.textContent = '书架是空的，点击工具栏的导入按钮添加书籍';
            this.bookshelfList.appendChild(placeholder);
            return;
        }
        const sortedBooks = [...this.bookshelf].sort((a, b) => new Date(b.lastRead) - new Date(a.lastRead));
        sortedBooks.forEach(book => {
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
            bookItem.querySelector('.read-btn').addEventListener('click', (e) => { e.stopPropagation(); this.openBookFromBookshelf(bookKey); });
            bookItem.querySelector('.delete-btn').addEventListener('click', (e) => { e.stopPropagation(); if(confirm('删除?')) this.removeFromBookshelf(bookKey); });
            this.bookshelfList.appendChild(bookItem);
        });
    }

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
        fallback.textContent = '...';
        return fallback;
    }

    isSafeImageSource(src) {
        if (!src || typeof src !== 'string') return false;
        const value = src.trim();
        if (!value) return false;
        if (/^(blob:|data:image\/|https?:\/\/|\.{0,2}\/)/i.test(value)) return true;
        return !/^[a-z][a-z0-9+.-]*:/i.test(value);
    }

    normalizeProgress(progress) {
        const value = Number(progress);
        if (!Number.isFinite(value)) return 0;
        return Math.max(0, Math.min(100, value));
    }

    loadBookData(bookInfo) {
        return this.storage.loadBook(bookInfo);
    }

    deleteBookData(bookInfo) {
        return this.storage.deleteBook(bookInfo, this.shouldDeleteLegacyBookData(bookInfo));
    }

    shouldDeleteLegacyBookData(bookInfo) {
        if (!bookInfo?.fileName) return false;
        if (!bookInfo.id) return true;
        return !this.bookshelf.some(book => book !== bookInfo && !book.id && book.fileName === bookInfo.fileName);
    }

    hasLegacyBookshelfEntry(fileName) {
        if (!Array.isArray(this.bookshelf)) return false;
        return this.bookshelf.some(book => !book?.id && book.fileName === fileName);
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => { window.epubReader = new EpubReader(); });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = EpubReader;
}
