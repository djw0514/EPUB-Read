/**
 * EPUB 在线阅读器 - 主应用程序
 * 支持文字和图片显示，字体调整，背景主题切换，双页/单页模式，鼠标滚轮翻页，书架功能等
 */

const ReaderStorageClass = typeof module !== 'undefined' && module.exports ? require('./reader-storage') : ReaderStorage;
const ReaderInputClass = typeof module !== 'undefined' && module.exports ? require('./reader-input') : ReaderInput;
const ReaderLocationsClass = typeof module !== 'undefined' && module.exports ? require('./reader-locations') : ReaderLocations;
const ReaderSettingsClass = typeof module !== 'undefined' && module.exports ? require('./reader-settings') : ReaderSettings;

const readerModules = typeof module !== 'undefined' && module.exports
    ? [require('./reader-session'), require('./reader-bookshelf'), require('./reader-navigation')]
    : [ReaderSession, ReaderBookshelf, ReaderNavigation];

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
        this.toc = [];
        this.currentBookInfo = null;
        this.isChangingChapter = false;
        this.resizeTimer = null;
        this.layoutRevision = 0;
        this.shelfRevision = 0;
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

        this.bookshelf = [];
        this.initElements();
        this.panels = [this.tocPanel, this.settingsPanel, this.bookshelfPanel];
        this.tools = new ReaderTools(this);
        this.panels.push(this.tools.panel);
        this.bindEvents();
        this.bindShelfEvents();
        this.bindProgressControl();
        this.applySettings();
        this.applyInitialSettings();
        this.bookshelfReady = this.initializeBookshelf();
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
        this.bookTitle = document.querySelector('.toolbar-left h1');
        this.progressText = document.getElementById('progressText');
        this.shelfSearch = document.getElementById('shelfSearch');
        this.shelfSort = document.getElementById('shelfSort');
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
        this.notification = document.getElementById('notification');
        this.noticeText = document.getElementById('noticeText');
        this.cancelLoad = document.getElementById('cancelLoad');
    }

    /**
     * 绑定事件监听器
     */
    bindEvents() {
        // 文件上传事件
        this.fileInput.addEventListener('change', (e) => this.handleFileSelect(e));
        this.cancelLoad.addEventListener('click', () => this.cancelBookLoad());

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

        document.addEventListener('click', event => {
            if (!event.target.closest('aside, .toolbar, .reader-footer, .selection-tools, #notification')) this.closePanels();
        });

        // 字体大小控制
        this.decreaseFontBtn.addEventListener('click', () => this.adjustFontSize(-2));
        this.increaseFontBtn.addEventListener('click', () => this.adjustFontSize(2));

        // 字体样式选择
        this.fontFamilySelect.addEventListener('change', (e) => {
            this.scheduleLayout();
            this.settings.fontFamily = e.target.value;
            this.applySettingsToAllContent();
            this.saveSettings();
        });

        // 显示模式选择
        this.displayModeSelect.addEventListener('change', (e) => {
            this.settings.displayMode = e.target.value;
            this.settings.spread = this.settings.displayMode === 'double' ? 'auto' : 'none';
            this.changeDisplayMode();
            this.saveSettings();
        });

        // 主题切换
        this.themeBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const theme = btn.dataset.theme;
                this.setTheme(theme);
                this.updateThemeButtons(theme);
                this.applySettingsToAllContent();
            });
        });

        // 自定义颜色
        for (const picker of [this.customBgColor, this.customTextColor]) {
            picker.addEventListener('input', () => {
                this.settings[picker.id] = picker.value;
                this.setTheme('custom', true);
                this.updateThemeButtons('custom');
                this.updateCustomThemePreview();
                this.applySettingsToAllContent();
            });
        }

        // 行距控制
        this.lineHeightSlider.addEventListener('input', (e) => {
            this.scheduleLayout();
            this.settings.lineHeight = parseFloat(e.target.value);
            this.lineHeightDisplay.textContent = this.settings.lineHeight;
            this.applySettingsToAllContent();
            this.deferSettingsSave();
        });

        // 页边距控制
        this.paddingSlider.addEventListener('input', (e) => {
            this.scheduleLayout();
            this.settings.padding = parseInt(e.target.value);
            this.paddingDisplay.textContent = this.settings.padding + 'px';
            this.applySettingsToAllContent();
            this.deferSettingsSave();
        });

        // 亮度控制
        this.brightnessSlider.addEventListener('input', (e) => {
            this.settings.brightness = parseInt(e.target.value);
            this.brightnessDisplay.textContent = this.settings.brightness + '%';
            this.applySettings();
            this.deferSettingsSave();
        });

        // 键盘快捷键
        document.addEventListener('keydown', (e) => this.input.keyboard(e));

        // 鼠标滚轮翻页
        window.addEventListener('wheel', (e) => this.input.wheel(e), { passive: false });
        const flush = () => {
            this.flushReadingProgress();
            if (this.settingsTimer) this.saveSettings();
        };
        window.addEventListener('pagehide', flush);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') flush();
        });

        window.addEventListener('resize', () => this.scheduleLayout({ resize: true }));
    }

    togglePanel(panel) {
        if (this.notification.dataset.kind === 'success') this.notification.hidden = true;
        if (panel.classList.contains('active')) {
            this.closePanel(panel);
            return;
        }
        this.closePanels();
        panel.classList.add('active');
        if (panel === this.bookshelfPanel) this.renderBookshelf();
        if (panel === this.tocPanel) {
            this.tocList.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
        }
    }

    closePanels() {
        this.panels.forEach(panel => this.closePanel(panel));
    }

    adjustFontSize(delta) {
        const newSize = this.settings.fontSize + delta;
        if (newSize >= 12 && newSize <= 32) {
            this.scheduleLayout();
            this.settings.fontSize = newSize;
            this.fontSizeDisplay.textContent = newSize + 'px';
            this.applySettingsToAllContent();
            this.saveSettings();
        }
    }

    setTheme(theme, defer = false) {
        this.settings.theme = theme;
        document.body.classList.remove('theme-light', 'theme-sepia', 'theme-dark', 'theme-green', 'theme-custom');
        document.body.classList.add(`theme-${theme}`);
        if (defer) this.deferSettingsSave();
        else this.saveSettings();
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
        const doc = target?.document || target?.contentDocument;
        if (doc?.head) this.preferences.apply(doc, this.settings);
    }

    closePanel(panel) {
        panel.classList.remove('active');
        if (panel === this.bookshelfPanel) {
            this.bookshelfList.replaceChildren();
            this.shelfResults = [];
        }
    }

    showNotification(message, kind = 'info') {
        this.noticeText.textContent = message;
        this.notification.dataset.kind = kind;
        this.notification.hidden = false;
        this.cancelLoad.hidden = kind !== 'loading';
        clearTimeout(this.noticeTimeout);
        if (kind !== 'loading') {
            this.noticeTimeout = setTimeout(() => { this.notification.hidden = true; }, kind === 'success' ? 1500 : 3200);
        }
    }

    storageFailureMessage(error, fallback) {
        return error?.name === 'DatabaseBlockedError'
            ? '存储升级被其他页面占用，请关闭其他阅读器标签页后重试'
            : fallback;
    }
    deferSettingsSave() {
        clearTimeout(this.settingsTimer);
        this.settingsTimer = setTimeout(() => this.saveSettings(), 250);
    }

    saveSettings() {
        clearTimeout(this.settingsTimer);
        this.settingsTimer = null;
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
        document.body.classList.add('theme-' + this.settings.theme);
        this.updateThemeButtons(this.settings.theme);
        this.updateCustomThemePreview();
    }

}

Object.assign(EpubReader.prototype, ...readerModules);

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => { window.epubReader = new EpubReader(); });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = EpubReader;
}
