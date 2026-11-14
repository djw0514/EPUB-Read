# EPUB 在线阅读器

一个功能丰富的在线 EPUB 电子书阅读器，支持文字和图片显示、字体调整、主题切换、双页模式等功能。网页版阅读链接 https://epub.space.minimaxi.com/

当前根目录版本是原生 JavaScript 静态应用，第三方库和应用模块均随项目提供，可直接离线打开，无需安装前端依赖或构建。

## 功能特性

### 📚 核心功能
- **EPUB 文件支持**：支持标准 EPUB 格式电子书
- **拖拽上传**：支持拖拽文件或点击上传
- **书架管理**：自动保存已导入的电子书，支持快速访问
- **阅读进度**：自动记录阅读位置和 EPUB CFI，下次从书架打开时继续阅读

### 📖 阅读体验
- **翻页方式**：
  - 点击按钮翻页
  - 键盘方向键翻页
  - 鼠标滚轮翻页
  - 在正文中左右滑动翻页（保留点按、文字选择和双指缩放）
- **目录导航**：快速跳转到指定章节
- **页码显示**：实时显示当前页码和总页数
- **进度条**：可视化显示阅读进度

### 🎨 个性化设置
- **字体调整**：
  - 字体大小：12px - 32px
  - 字体样式：默认、宋体、黑体、等宽、微软雅黑、仿宋
- **主题模式**：
  - 亮色模式（白底黑字）
  - 护眼模式（米黄底深棕字）
  - 深色模式（深灰底浅灰字）
  - 绿意模式（浅绿底深绿字）
  - 自定义颜色
- **显示模式**：
  - 单页模式
  - 双页模式
- **其他设置**：
  - 行距调整：1.0 - 3.0
  - 页边距调整：0 - 100px
  - 亮度调整：50% - 150%

## 使用方法

### 1. 打开应用
在浏览器中打开 `index.html` 文件。

### 2. 导入电子书
- **方式一**：点击"选择文件"按钮，选择 EPUB 文件
- **方式二**：直接拖拽 EPUB 文件到上传区域
- **方式三**：点击工具栏的导入按钮

### 3. 阅读电子书
- 使用工具栏按钮或键盘方向键翻页
- 点击目录按钮查看章节列表
- 点击设置按钮调整阅读参数

### 4. 管理书架
- 点击书架按钮查看已导入的电子书
- 点击"阅读"按钮打开电子书并恢复上次阅读位置
- 点击"删除"按钮从书架移除

## 快捷键

| 快捷键 | 功能 |
|--------|------|
| ← | 上一页 |
| → | 下一页 |
| Ctrl/Cmd + + | 增大字体 |
| Ctrl/Cmd + - | 减小字体 |
| 鼠标滚轮 | 翻页 |

## 技术栈

- **前端框架**：原生 JavaScript (ES6+)
- **EPUB 解析**：[Epub.js](https://github.com/futurepress/epub.js/)
- **文件压缩**：JSZip
- **依赖加载**：本地 `libs/epub.js`、`libs/jszip.min.js`，不依赖 CDN 才能启动
- **数据存储**：
  - LocalStorage：设置、轻量书架信息，以及按书籍分别保存的进度和 CFI
  - IndexedDB：电子书文件、封面、阅读位置索引
  - 连续翻页的进度写入会合并，在切书、页面隐藏或离开页面时立即补存
  - 旧书架会自动迁移；封面成功写入 IndexedDB 后才从 LocalStorage 移除

## 浏览器兼容性

- Chrome/Edge 90+
- Firefox 88+
- Safari 14+

## 项目结构

```
epub-reader/
├── index.html          # 主页面
├── app.js             # 阅读会话、书架及界面协调
├── reader-storage.js  # 数据库事务和按书籍保存进度
├── reader-locations.js # 位置索引生成和缓存
├── reader-input.js    # 键盘、滚轮、正文触摸事件
├── reader-settings.js # 设置校验和正文样式
├── styles.css         # 样式文件
├── tests/             # 回归、行为及真实浏览器测试
├── libs/              # 第三方库
│   ├── epub.js        # EPUB 解析库
│   └── jszip.min.js   # ZIP 压缩库
├── README.md          # 项目说明
└── BUGFIX.md          # Bug 修复记录
```

## 最近更新

### 阅读和存储优化 (2026-11-14)
- 单页／双页切换复用阅读实例，避免重复追加位置索引导致进度变化
- 位置索引在后台生成并缓存，重新打开同一本书时复用
- 修复旧书籍迁移期间快速切书造成的状态覆盖
- 正文 iframe 支持键盘、滚轮和横向触摸翻页；设置控件保留自身键盘行为
- 封面存入 IndexedDB，翻页只保存当前书的进度，不再反复序列化整个书架
- 保存失败会提示用户；删除失败保留或恢复书架记录
- 调整窄屏工具栏和书架面板，支持 320px 宽度

### Bug 修复 (2026-07-05)
- 修复本地 `libs/epub.js` 损坏导致离线运行失败的问题
- 页面改为加载本地 JSZip 和 Epub.js，降低 CDN 不可用带来的启动风险
- 保存并恢复 EPUB CFI，书架打开书籍时可回到上次阅读位置
- 统一导入和书架打开的阅读器创建流程，避免旧 iframe 和旧状态残留
- 书架和目录渲染改用 DOM API，避免 EPUB 元数据通过 `innerHTML` 注入页面
- 增强 IndexedDB 错误处理，保存或读取失败时给出提示

## 验证

```powershell
node --check app.js
node tests/regression.test.js
node --test tests/reader.test.js
node tests/browser.test.js
node -e "const fs=require('fs'), vm=require('vm'); const ctx={window:{}, self:{}, console}; ctx.window.window=ctx.window; ctx.window.self=ctx.window; ctx.self=ctx.window; vm.runInNewContext(fs.readFileSync('libs/jszip.min.js','utf8'), ctx.window); vm.runInNewContext(fs.readFileSync('libs/epub.js','utf8'), ctx.window); console.log(typeof ctx.window.JSZip, typeof ctx.window.ePub, ctx.window.ePub && ctx.window.ePub.VERSION);"
```

测试使用 Node.js 20 或更新版本。浏览器测试通过本机 Chrome、Chromium 或 Edge 的无头模式运行，使用独立临时配置，不读取日常浏览数据；如未自动找到浏览器，可设置环境变量 `BROWSER_PATH` 为浏览器可执行文件路径。

浏览器测试会生成两章 EPUB，验证导入、旧数据库迁移、封面保存、进度恢复、位置索引缓存、正文交互、存储失败和 320–1280px 工具栏布局。应用仍支持直接打开 `index.html`；测试中的本地服务器仅用于自动化验证。

## 已知问题

1. 某些复杂排版的 EPUB 文件可能显示不完美
2. 双页模式在小屏幕设备上会自动切换为单页
3. 图片过大时可能需要调整页边距

## 开发计划

- [ ] 添加书签功能
- [ ] 支持文字选择和复制
- [ ] 添加笔记和高亮功能
- [ ] 支持更多电子书格式（PDF、MOBI）
- [ ] 添加云同步功能
- [ ] 支持语音朗读

## 许可证

MIT License

## 贡献

欢迎提交 Issue 和 Pull Request！

## 联系方式

如有问题或建议，请通过 GitHub Issues 联系。
