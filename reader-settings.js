/** Reading preferences and the stylesheet injected into EPUB documents. */
class ReaderSettings {
    constructor() {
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
    }

    load() {
        this.loadSettings();
        this.normalizeSettings();
        return this.settings;
    }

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

    save(settings) {
        localStorage.setItem('epub-reader-settings', JSON.stringify(settings));
    }

    apply(doc, settings) {
        const fontSize = settings.fontSize + 'px';

        // 改进字体设置，确保中文显示正常
        let fontFamily;
        if (settings.fontFamily === 'default') {
            // 默认使用系统字体栈，优先中文字体
            fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", "微软雅黑", "PingFang SC", "Hiragino Sans GB", "Heiti SC", "WenQuanYi Micro Hei", sans-serif';
        } else {
            fontFamily = settings.fontFamily;
        }

        let bgColor, textColor;
        switch (settings.theme) {
            case 'light': bgColor = '#ffffff'; textColor = '#333333'; break;
            case 'sepia': bgColor = '#f4ecd8'; textColor = '#5c4b37'; break;
            case 'dark': bgColor = '#2d2d2d'; textColor = '#e0e0e0'; break;
            case 'green': bgColor = '#e8f5e9'; textColor = '#2e7d32'; break;
            case 'custom': bgColor = settings.customBgColor; textColor = settings.customTextColor; break;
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
                line-height: ${settings.lineHeight} !important;
                color: ${textColor} !important;
                background-color: ${bgColor} !important;
                margin: 0 !important;
                padding: ${settings.padding}px !important;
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

}

if (typeof module !== 'undefined' && module.exports) module.exports = ReaderSettings;
