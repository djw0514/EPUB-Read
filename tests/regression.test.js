const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const stylesCss = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const testIconsHtml = fs.readFileSync(path.join(root, 'test-icons.html'), 'utf8');
const EpubReader = require(path.join(root, 'app.js'));

async function run() {
    const reader = Object.create(EpubReader.prototype);
    reader.maxCoverDataUrlLength = 64;

    const dataUrl = 'data:image/png;base64,abc123';
    assert.strictEqual(
        await reader.getPersistentCoverDataUrl({ coverUrl: async () => dataUrl }),
        dataUrl,
        'coverUrl() data image should be persisted as-is'
    );
    assert.strictEqual(
        reader.limitCoverDataUrl('data:text/plain;base64,abc123'),
        null,
        'non-image data URLs must not be accepted as covers'
    );
    assert.strictEqual(
        reader.limitCoverDataUrl('data:image/png;base64,' + 'a'.repeat(128)),
        null,
        'oversized cover data URLs must be rejected'
    );
    assert.strictEqual(
        reader.isSafeImageSource('javascript:alert(1)'),
        false,
        'unsafe image protocols must stay blocked'
    );

    assert(appJs.includes('book.coverUrl'), 'metadata save path should use book.coverUrl()');
    assert(!appJs.includes('book.loaded.cover'), 'metadata save path must not persist internal cover hrefs');

    assert(stylesCss.includes('.theme-dark .bookshelf-panel'), 'dark theme must style bookshelf panel');
    assert(stylesCss.includes('.theme-dark .bookshelf-item'), 'dark theme must style bookshelf items');
    assert(stylesCss.includes('.theme-dark .book-title'), 'dark theme must style bookshelf titles');
    assert(stylesCss.includes('.theme-dark .read-btn'), 'dark theme must style bookshelf action buttons');

    assert(appJs.includes('deleteTargets.push({ storeName: this.bookStoreName'), 'deleteBookData must delete new store records');
    assert(appJs.includes('deleteTargets.push({ storeName: this.legacyBookStoreName'), 'deleteBookData must delete legacy store records');

    assert(!/https?:\/\//i.test(testIconsHtml), 'test-icons.html should not depend on external URLs');
    assert(testIconsHtml.includes('class="svg-icon"'), 'test-icons.html should use inline SVG icons');
}

run()
    .then(() => {
        console.log('Regression tests passed');
    })
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
