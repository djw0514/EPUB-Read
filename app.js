/**
 * EPUB 在线阅读器 - 主应用程序
 * 支持文字和图片显示，字体调整，背景主题切换，双页/单页模式，鼠标滚轮翻页，书架功能等
 */

class EpubReader {
    constructor() {
        if (typeof ePub === 'undefined') {
            alert("Epub.js library not loaded. Please check internet connection or CDN links.");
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
        this.dbName = 'EpubReaderDB';
        this.dbVersion = 3;
        this.bookStoreName = 'bookFiles';
        this.legacyBookStoreName = 'books';
        this.maxCoverDataUrlLength = 200000;

        // 设置选项（默认值）
        this.settings = {
            fontSize: 18,
            fontFamily: 'default',
            theme: 'light',
            lineHeight: 1.6,
            padding: 40,
            brightness: 100,
            customBgColor: '#ffffff',
            customTextColor: '#333333',
            displayMode: 'single', // single 或 double
            spread: 'none' // none 或 auto (双页模式)
        };

        // 加载保存的设置
        this.loadSettings();
        this.normalizeSettings();

        // 书架数据
        this.bookshelf = this.loadBookshelf();

        // 初始化界面
        this.initElements();
        this.bindEvents();
        this.applySettings();
        this.applyInitialSettings(); // 应用加载的设置到UI
        this.renderBookshelf();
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
            this.recreateRendition();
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
        document.addEventListener('keydown', (e) => this.handleKeyboard(e));

        // 鼠标滚轮翻页
        window.addEventListener('wheel', (e) => this.handleWheel(e), { passive: false });

        window.addEventListener('resize', () => {
            if (this.rendition) {
                // 使用防抖动，避免拖动窗口时频繁计算导致卡顿
                clearTimeout(this.resizeTimer);
                this.resizeTimer = setTimeout(() => {
                    this.rendition.resize(); 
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
        
        // 等待 CSS 动画 (0.3s) 完成后刷新阅读器尺寸
        if(this.rendition) {
            setTimeout(() => {
                this.rendition.resize();
            }, 350); 
        }
    }

    /**
     * 清理当前阅读实例，避免重新导入或打开书架书籍时残留旧 iframe 和事件状态。
     */
    resetReader() {
        if (this.rendition) {
            this.rendition.destroy();
            this.rendition = null;
        }
        if (this.book && typeof this.book.destroy === 'function') {
            this.book.destroy();
        }

        this.book = null;
        this.currentLocation = null;
        this.toc = [];
        this.epubViewer.replaceChildren();
        this.progressBar.style.width = '0%';
        this.updatePageInfo();
    }

    startBookSession() {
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
        this.rendition = this.book.renderTo('epubViewer', {
            width: '100%',
            height: '100%',
            flow: 'paginated',
            manager: 'default',
            spread: this.settings.spread
        });

        this.epubViewer.setAttribute('data-viewer', this.settings.displayMode);
        this.rendition.hooks.content.register((contents) => {
            this.applySettingsToIframe(contents);
        });

        this.rendition.on('relocated', (location) => {
            this.currentLocation = location;
            this.updatePageInfo();
            this.updateProgress();
            this.saveReadingProgress();
        });
    }

    displayCurrentBook(targetCfi, sessionId) {
        const book = this.book;
        const rendition = this.rendition;
        const displayTarget = targetCfi || undefined;
        const displayPromise = displayTarget ? rendition.display(displayTarget) : rendition.display();

        return displayPromise.catch((error) => {
            if (!this.isActiveSession(sessionId)) throw this.createStaleSessionError();
            if (!displayTarget) throw error;
            console.warn('恢复阅读位置失败，改为从开头打开:', error);
            return rendition.display();
        }).then(() => {
            if (!this.isActiveSession(sessionId) || this.book !== book || this.rendition !== rendition) {
                throw this.createStaleSessionError();
            }

            this.uploadArea.style.display = 'none';
            this.epubViewer.style.display = 'block';
            this.loadTableOfContents(book, sessionId);
            this.updatePageInfo();
            this.applySettingsToAllContent();
            return book.locations.generate(1000).then(() => {
                if (!this.isActiveSession(sessionId) || this.book !== book) return;
                this.updateProgress();
            }).catch((error) => {
                if (this.isStaleSessionError(error)) return;
                console.warn('生成阅读位置索引失败:', error);
            });
        });
    }

    /**
     * 重新创建rendition
     */
    recreateRendition() {
        if (!this.rendition || !this.currentLocation) return;

        const currentCfi = this.currentLocation?.start?.cfi;
        if (!currentCfi) return;

        this.rendition.destroy();
        this.rendition = null;
        this.epubViewer.replaceChildren();

        this.createRendition();
        this.displayCurrentBook(currentCfi).catch((error) => {
            if (this.isStaleSessionError(error)) return;
            console.error('重新创建阅读器失败:', error);
            this.showNotification('切换显示模式失败');
        });
    }

    /**
     * 处理鼠标滚轮翻页 (Fix: Prevent blocking sidebar scroll)
     */
    handleWheel(e) {
        if (!this.rendition) return;
        
        // BUG FIX: Only trigger wheel page turn if hovering over the viewer
        if (!this.epubViewer.contains(e.target)) return;

        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (e.ctrlKey) return;

        e.preventDefault();
        e.stopPropagation();

        if (e.deltaY > 0) {
            this.nextPage();
        } else {
            this.prevPage();
        }
    }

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

    loadEpub(file) {
        const sessionId = this.startBookSession();
        const reader = new FileReader();
        reader.onload = async (e) => {
            if (!this.isActiveSession(sessionId)) return;

            const bookData = e.target.result;
            this.bookData = bookData;
            const fileName = file.name;

            try {
                const bookId = await this.createBookId(bookData, file);
                if (!this.isActiveSession(sessionId)) return;

                const existingBook = this.findBookshelfBookById(bookId);
                this.resetReader();
                this.book = ePub(bookData);
                const book = this.book;
                
                // 默认信息，防止 metadata 加载失败
                const bookInfo = {
                    ...existingBook,
                    id: bookId,
                    title: existingBook?.title || fileName.replace(/\.epub$/i, ''),
                    author: existingBook?.author || '未知作者',
                    cover: existingBook?.cover || null,
                    fileName: fileName,
                    fileSize: file.size,
                    lastModified: file.lastModified || null,
                    lastRead: new Date().toISOString(),
                    progress: existingBook?.progress ?? 0,
                    cfi: existingBook?.cfi || null
                };
                this.currentBookInfo = bookInfo;

                this.createRendition();
                this.displayCurrentBook(bookInfo.cfi, sessionId).then(() => {
                    this.saveBookInfoWithMetadata(book, bookInfo, bookData, sessionId);
                    this.showNotification('电子书加载成功！');
                }).catch(err => {
                    if (this.isStaleSessionError(err) || !this.isActiveSession(sessionId)) return;
                    console.error("Rendering error:", err);
                    this.showNotification("渲染书籍时出错");
                });

            } catch (error) {
                console.error('加载电子书失败:', error);
                this.showNotification('加载电子书失败，请检查文件格式');
            }
        };
        reader.onerror = () => {
            if (!this.isActiveSession(sessionId)) return;
            this.showNotification('读取电子书文件失败');
        };
        reader.readAsArrayBuffer(file);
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
    saveBookInfoWithMetadata(book, bookInfo, bookData, sessionId) {
        Promise.all([
            book.loaded.metadata.catch(() => null),
            this.getPersistentCoverDataUrl(book).catch(() => null)
        ]).then(([metadata, coverDataUrl]) => {
            if (!this.isActiveSession(sessionId) || this.currentBookInfo !== bookInfo || this.book !== book) {
                return;
            }

            if (metadata) {
                bookInfo.title = metadata.title || bookInfo.title;
                bookInfo.author = metadata.creator || bookInfo.author;
            }
            if (coverDataUrl) {
                bookInfo.cover = coverDataUrl;
            }
            this.addToBookshelf(bookInfo, bookData);
        }).catch((error) => {
            if (!this.isActiveSession(sessionId)) return;
            console.warn('保存书籍元数据失败:', error);
        });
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
                if (this.rendition) {
                    this.isChangingChapter = true;
                    this.rendition.display(item.href).then(() => {
                        this.isChangingChapter = false;
                    }).catch((error) => {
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
        if (!this.rendition || this.isChangingChapter) return;
        
        const startCfi = this.currentLocation ? this.currentLocation.start.cfi : null;
        
        this.rendition.prev().then(() => {
            // 检查是否真的翻页了
            if (this.currentLocation && startCfi && this.currentLocation.start.cfi === startCfi) {
                // 没有翻页，可能已经到达开头
                // this.showNotification('已经是第一页了');
            }
        }).catch(() => {
            // this.showNotification('已经是第一页了');
        });
    }

    nextPage() {
        if (!this.rendition || this.isChangingChapter) return;
        
        const startCfi = this.currentLocation ? this.currentLocation.start.cfi : null;
        
        this.rendition.next().then(() => {
            // 检查是否真的翻页了
            if (this.currentLocation && startCfi && this.currentLocation.start.cfi === startCfi) {
                // 没有翻页，可能已经到达结尾
                // this.showNotification('已经是最后一页了');
            }
        }).catch(() => {
            // this.showNotification('已经是最后一页了');
        });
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
                    this.updateBookshelfProgress(this.currentBookInfo, percentage, cfi);
                }
            } catch (e) {
                console.warn('更新进度失败:', e);
            }
        }
    }

    saveReadingProgress() {
        if (this.currentBookInfo && this.currentLocation) {
            this.currentBookInfo.lastRead = new Date().toISOString();
            if (this.currentLocation.start && this.currentLocation.start.cfi) {
                this.currentBookInfo.cfi = this.currentLocation.start.cfi;
            }
            this.updateBookshelfBook(this.currentBookInfo);
        }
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

        // Apply to current view
        this.applySettingsToIframe();

        // Apply to any other iframes in the viewer (for spread mode)
        const iframes = this.epubViewer.querySelectorAll('iframe');
        iframes.forEach(iframe => {
            this.applySettingsToIframe(iframe);
        });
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

        const fontSize = this.settings.fontSize + 'px';
        
        // 改进字体设置，确保中文显示正常
        let fontFamily;
        if (this.settings.fontFamily === 'default') {
            // 默认使用系统字体栈，优先中文字体
            fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", "微软雅黑", "PingFang SC", "Hiragino Sans GB", "Heiti SC", "WenQuanYi Micro Hei", sans-serif';
        } else {
            fontFamily = this.settings.fontFamily;
        }

        let bgColor, textColor;
        switch (this.settings.theme) {
            case 'light': bgColor = '#ffffff'; textColor = '#333333'; break;
            case 'sepia': bgColor = '#f4ecd8'; textColor = '#5c4b37'; break;
            case 'dark': bgColor = '#2d2d2d'; textColor = '#e0e0e0'; break;
            case 'green': bgColor = '#e8f5e9'; textColor = '#2e7d32'; break;
            case 'custom': bgColor = this.settings.customBgColor; textColor = this.settings.customTextColor; break;
            default: bgColor = '#ffffff'; textColor = '#333333';
        }

        const cssId = 'reader-custom-styles';
        let styleEl = doc.getElementById(cssId);
        if(!styleEl) {
            styleEl = doc.createElement('style');
            styleEl.id = cssId;
            doc.head.appendChild(styleEl);
        }

        styleEl.textContent = `
            * {
                box-sizing: border-box !important;
            }
            html {
                margin: 0 !important;
                padding: 0 !important;
            }
            body {
                font-size: ${fontSize} !important;
                font-family: ${fontFamily} !important;
                line-height: ${this.settings.lineHeight} !important;
                color: ${textColor} !important;
                background-color: ${bgColor} !important;
                margin: 0 !important;
                padding: ${this.settings.padding}px !important;
            }
            p { 
                margin-bottom: 1em !important; 
            }
            img { 
                max-width: 100% !important; 
                height: auto !important; 
                display: inline-block !important;
                vertical-align: middle !important;
            }
        `;
    }

    // togglePanel(panel) {
    //     if (panel === this.settingsPanel) {
    //         this.closePanel(this.tocPanel);
    //         this.closePanel(this.bookshelfPanel);
    //     } else if (panel === this.tocPanel) {
    //         this.closePanel(this.settingsPanel);
    //         this.closePanel(this.bookshelfPanel);
    //     } else if (panel === this.bookshelfPanel) {
    //         this.closePanel(this.settingsPanel);
    //         this.closePanel(this.tocPanel);
    //         this.renderBookshelf();
    //     }
    //     panel.classList.toggle('active');
    // }

    closePanel(panel) {
        panel.classList.remove('active');
    }

    handleKeyboard(e) {
        if (!this.rendition) return;
        switch (e.key) {
            case 'ArrowLeft': e.preventDefault(); this.prevPage(); break;
            case 'ArrowRight': e.preventDefault(); this.nextPage(); break;
            case '+':
            case '=': 
                if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.adjustFontSize(2); } 
                break;
            case '-': 
                if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.adjustFontSize(-2); } 
                break;
        }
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

            const normalizedBook = { ...book };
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
        try {
            localStorage.setItem('epub-bookshelf', JSON.stringify(this.bookshelf));
        } catch (e) {
            console.error('保存书架失败:', e);
        }
    }

    /**
     * 加载保存的设置
     */
    loadSettings() {
        try {
            const data = localStorage.getItem('epub-reader-settings');
            if (data) {
                const savedSettings = JSON.parse(data);
                // 合并保存的设置到默认设置
                if (savedSettings && typeof savedSettings === 'object') {
                    this.settings = { ...this.settings, ...savedSettings };
                }
            }
        } catch (e) {
            console.error('加载设置失败:', e);
        }
    }

    normalizeSettings() {
        const validThemes = ['light', 'sepia', 'dark', 'green', 'custom'];
        const validFontFamilies = [
            'default',
            "'SimSun', 'STSong', serif",
            "'Microsoft YaHei', 'PingFang SC', 'Hiragino Sans GB', sans-serif",
            "'SimHei', 'STHeiti', sans-serif",
            "'KaiTi', 'STKaiti', serif",
            "'FangSong', 'STFangsong', serif",
            "'Courier New', 'Consolas', monospace"
        ];

        this.settings.fontSize = this.clampNumber(this.settings.fontSize, 12, 32, 18);
        this.settings.lineHeight = this.clampNumber(this.settings.lineHeight, 1, 3, 1.6);
        this.settings.padding = this.clampNumber(this.settings.padding, 0, 100, 40);
        this.settings.brightness = this.clampNumber(this.settings.brightness, 50, 150, 100);

        if (!validThemes.includes(this.settings.theme)) {
            this.settings.theme = 'light';
        }
        if (!validFontFamilies.includes(this.settings.fontFamily)) {
            this.settings.fontFamily = 'default';
        }

        this.settings.customBgColor = this.normalizeColor(this.settings.customBgColor, '#ffffff');
        this.settings.customTextColor = this.normalizeColor(this.settings.customTextColor, '#333333');
        this.settings.displayMode = this.settings.displayMode === 'double' ? 'double' : 'single';
        this.settings.spread = this.settings.displayMode === 'double' ? 'auto' : 'none';
    }

    clampNumber(value, min, max, fallback) {
        const number = Number(value);
        if (!Number.isFinite(number)) return fallback;
        return Math.max(min, Math.min(max, number));
    }

    normalizeColor(value, fallback) {
        return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
    }

    /**
     * 保存设置到本地存储
     */
    saveSettings() {
        try {
            localStorage.setItem('epub-reader-settings', JSON.stringify(this.settings));
        } catch (e) {
            console.error('保存设置失败:', e);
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

    addToBookshelf(bookInfo, bookData) {
        return this.saveBookData(bookInfo.id, bookData, bookInfo.fileName).then(() => {
            this.upsertBookshelfBook(bookInfo, { matchLegacyByFileName: false });
            this.saveBookshelf();
        }).catch((error) => {
            console.error('保存书籍数据失败:', error);
            this.showNotification('书籍文件保存失败，稍后可能无法从书架打开');
        });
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
            this.saveBookshelf();
        }
    }

    updateBookshelfProgress(bookInfo, progress, cfi) {
        const index = this.findBookshelfIndexForBook(bookInfo);
        if (index >= 0) {
            this.bookshelf[index].progress = progress;
            if (cfi) {
                this.bookshelf[index].cfi = cfi;
            }
            this.bookshelf[index].lastRead = new Date().toISOString();
            this.saveBookshelf();
        }
    }

    removeFromBookshelf(bookKey) {
        const index = this.findBookshelfIndexByKey(bookKey);
        if (index >= 0) {
            const [book] = this.bookshelf.splice(index, 1);
            this.saveBookshelf();
            this.deleteBookData(book);
            this.renderBookshelf();
            this.showNotification('已从书架移除');
        }
    }

    openBookFromBookshelf(bookKey) {
        const bookInfo = this.bookshelf[this.findBookshelfIndexByKey(bookKey)];
        if (!bookInfo) {
            this.showNotification('书架中找不到该书籍');
            return;
        }

        const sessionId = this.startBookSession();
        this.showNotification('正在加载书籍...');
        this.loadBookData(bookInfo).then(async bookData => {
            if (!this.isActiveSession(sessionId)) return;

            if (bookData) {
                try {
                    this.resetReader();
                    this.bookData = bookData;
                    this.book = ePub(bookData);

                    const currentBookInfo = { ...bookInfo };
                    if (!currentBookInfo.id) {
                        try {
                            currentBookInfo.id = await this.createBookId(bookData);
                            if (!this.isActiveSession(sessionId)) return;
                            await this.saveBookData(currentBookInfo.id, bookData, currentBookInfo.fileName);
                            this.upsertBookshelfBook(currentBookInfo, { matchLegacyByFileName: true });
                            this.saveBookshelf();
                        } catch (error) {
                            console.warn('升级旧书籍标识失败:', error);
                        }
                    }

                    this.currentBookInfo = currentBookInfo;

                    this.createRendition();
                    this.displayCurrentBook(this.currentBookInfo?.cfi, sessionId).then(() => {
                        this.closePanel(this.bookshelfPanel);
                        this.showNotification('书籍加载成功！');
                    }).catch((error) => {
                        if (this.isStaleSessionError(error) || !this.isActiveSession(sessionId)) return;
                        console.error('从书架加载书籍失败:', error);
                        this.showNotification('书籍加载失败');
                    });
                } catch (error) {
                    console.error('从书架加载书籍失败:', error);
                    this.showNotification('书籍加载失败');
                }
            } else {
                this.showNotification('无法加载书籍数据');
            }
        }).catch((error) => {
            if (this.isStaleSessionError(error) || !this.isActiveSession(sessionId)) return;
            console.error('读取书籍数据失败:', error);
            this.showNotification('读取书籍数据失败');
        });
    }

    renderBookshelf() {
        this.bookshelfList.replaceChildren();
        if (this.bookshelf.length === 0) {
            const placeholder = document.createElement('p');
            placeholder.className = 'placeholder-text';
            placeholder.textContent = '书架是空的，点击右下角的导入按钮添加书籍';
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

    ensureBookStores(db) {
        if (!db.objectStoreNames.contains(this.bookStoreName)) {
            db.createObjectStore(this.bookStoreName, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(this.legacyBookStoreName)) {
            db.createObjectStore(this.legacyBookStoreName, { keyPath: 'fileName' });
        }
    }

    saveBookData(bookId, bookData, fileName) {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                try {
                    const tx = db.transaction([this.bookStoreName], 'readwrite');
                    tx.objectStore(this.bookStoreName).put({
                        id: bookId,
                        fileName,
                        data: bookData,
                        savedAt: new Date().toISOString()
                    });
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => reject(tx.error);
                    tx.onabort = () => reject(tx.error);
                } catch (error) {
                    reject(error);
                }
            };
            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                this.ensureBookStores(db);
            };
        });
    }

    loadBookData(bookInfo) {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                const loadLegacyBookData = () => {
                    if (!bookInfo?.fileName || !db.objectStoreNames.contains(this.legacyBookStoreName)) {
                        resolve(null);
                        return;
                    }

                    try {
                        const legacyReq = db
                            .transaction([this.legacyBookStoreName], 'readonly')
                            .objectStore(this.legacyBookStoreName)
                            .get(bookInfo.fileName);
                        legacyReq.onsuccess = () => resolve(legacyReq.result ? legacyReq.result.data : null);
                        legacyReq.onerror = () => reject(legacyReq.error);
                    } catch (error) {
                        reject(error);
                    }
                };

                if (!bookInfo?.id || !db.objectStoreNames.contains(this.bookStoreName)) {
                    loadLegacyBookData();
                    return;
                }

                try {
                    const req = db
                        .transaction([this.bookStoreName], 'readonly')
                        .objectStore(this.bookStoreName)
                        .get(bookInfo.id);
                    req.onsuccess = () => {
                        if (req.result) {
                            resolve(req.result.data);
                        } else {
                            loadLegacyBookData();
                        }
                    };
                    req.onerror = () => reject(req.error);
                } catch (error) {
                    reject(error);
                }
            };
            request.onupgradeneeded = (e) => {
                 const db = e.target.result;
                 this.ensureBookStores(db);
            };
        });
    }
    
    deleteBookData(bookInfo) {
        return new Promise((resolve) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);
            request.onerror = () => resolve();
            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                this.ensureBookStores(db);
            };
            request.onsuccess = () => {
                const db = request.result;
                const deleteTargets = [];
                if (bookInfo?.id && db.objectStoreNames.contains(this.bookStoreName)) {
                    deleteTargets.push({ storeName: this.bookStoreName, key: bookInfo.id });
                }
                if (this.shouldDeleteLegacyBookData(bookInfo) && db.objectStoreNames.contains(this.legacyBookStoreName)) {
                    deleteTargets.push({ storeName: this.legacyBookStoreName, key: bookInfo.fileName });
                }

                if (deleteTargets.length === 0) {
                    resolve();
                    return;
                }

                try {
                    const storeNames = [...new Set(deleteTargets.map(target => target.storeName))];
                    const tx = db.transaction(storeNames, 'readwrite');
                    deleteTargets.forEach(target => {
                        tx.objectStore(target.storeName).delete(target.key);
                    });
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                    tx.onabort = () => resolve();
                } catch (error) {
                    resolve();
                }
            };
        });
    }

    shouldDeleteLegacyBookData(bookInfo) {
        if (!bookInfo?.fileName) return false;
        if (!bookInfo.id) return true;
        return !this.hasLegacyBookshelfEntry(bookInfo.fileName);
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
