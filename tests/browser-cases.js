// These functions execute inside the real browser, with the application's local libraries.
async function exerciseReader() {
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const waitFor = async predicate => {
        for (let i = 0; i < 100; i++) {
            if (predicate()) return;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error('Reader did not reach the expected state');
    };
    const zip = new JSZip();
    const coverBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
    const cover = 'data:image/png;base64,' + coverBase64;
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    zip.file('OEBPS/content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">test-book</dc:identifier><dc:title>Browser test book</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>');
    zip.file('OEBPS/cover.png', coverBase64, { base64: true });
    zip.file('OEBPS/nav.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Chapter 1</a></li><li><a href="c2.xhtml">Chapter 2</a></li></ol></nav></body></html>');
    for (let chapter = 1; chapter <= 2; chapter++) {
        zip.file('OEBPS/c' + chapter + '.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter ' + chapter + '</title></head><body><h1>Chapter ' + chapter + '</h1>' + ('<p>' + 'Sample text for pagination. '.repeat(10) + '</p>').repeat(30) + '</body></html>');
    }
    const data = await zip.generateAsync({ type: 'arraybuffer' });
    const r = window.epubReader;

    // Simulate a real installation from database version 3.
    await new Promise((resolve, reject) => {
        const request = indexedDB.open('EpubReaderDB', 3);
        request.onupgradeneeded = () => {
            request.result.createObjectStore('bookFiles', { keyPath: 'id' });
            request.result.createObjectStore('books', { keyPath: 'fileName' });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction('books', 'readwrite');
            tx.objectStore('books').put({ fileName: 'legacy.epub', data });
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
        };
    });
    localStorage.setItem('epub-bookshelf', JSON.stringify([{ fileName: 'legacy.epub', title: 'Legacy book', cover }]));
    r.bookshelf = r.loadBookshelf();
    await r.restoreBookshelfAssets();
    check(!JSON.parse(localStorage.getItem('epub-bookshelf'))[0].cover, 'Legacy cover should leave localStorage after migration');
    check((await r.storage.get('covers', 'legacy.epub')).data === cover, 'Legacy cover must be preserved in IndexedDB');
    await r.openBookFromBookshelf('legacy.epub');
    await r.locationsReady;
    await waitFor(() => r.currentLocation);
    const id = r.currentBookInfo.id;
    check(id?.startsWith('sha256:'), 'Legacy file should be upgraded to a content ID');
    check((await r.storage.get('bookFiles', id)).data.byteLength === data.byteLength, 'File bytes must survive migration');

    // Reimporting identical bytes should keep a single entry and persist the actual cover.
    await r.loadEpub(new File([data], 'imported.epub', { type: 'application/epub+zip' }));
    await r.locationsReady;
    await waitFor(() => r.currentLocation);
    check(r.bookshelf.length === 1, 'Reimport must not duplicate the book');
    check((await r.storage.get('covers', id)).data === cover, 'Import should persist the cover');
    check(!JSON.parse(localStorage.getItem('epub-bookshelf'))[0].cover, 'New covers must not be serialized into the shelf');

    const index = JSON.parse(r.book.locations.save());
    const sample = index[Math.floor(index.length / 2)];
    const percentage = r.book.locations.percentageFromCfi(sample);
    const rendition = r.rendition;
    for (const mode of ['double', 'single', 'double', 'single']) {
        r.settings.displayMode = mode;
        r.settings.spread = mode === 'double' ? 'auto' : 'none';
        await r.changeDisplayMode();
    }
    check(r.rendition === rendition, 'Changing layouts must reuse the rendition');
    check(r.book.locations.length() === index.length, 'Changing layouts must not duplicate the index');
    check(r.book.locations.percentageFromCfi(sample) === percentage, 'Changing layouts must not alter CFI percentages');

    let turns = 0;
    const originalNext = r.nextPage;
    r.nextPage = () => { turns++; };
    const doc = r.epubViewer.querySelector('iframe').contentDocument;
    const frameWindow = doc.defaultView;
    doc.body.dispatchEvent(new frameWindow.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    check(turns === 1, 'Keyboard events in the EPUB must turn pages');
    doc.body.dispatchEvent(new frameWindow.WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
    check(turns === 2, 'Wheel events in the EPUB must turn pages');
    for (const control of [r.lineHeightSlider, r.fontFamilySelect, r.brightnessSlider]) {
        const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
        control.dispatchEvent(event);
        check(!event.defaultPrevented, 'Control arrow keys must retain native behavior');
    }
    check(turns === 2, 'Using settings controls must not turn pages');
    const touch = (x, y) => new frameWindow.Touch({ identifier: 1, target: doc.body, clientX: x, clientY: y });
    doc.body.dispatchEvent(new frameWindow.TouchEvent('touchstart', { touches: [touch(250, 200)], bubbles: true, cancelable: true }));
    doc.body.dispatchEvent(new frameWindow.TouchEvent('touchend', { touches: [], changedTouches: [touch(100, 205)], bubbles: true, cancelable: true }));
    check(turns === 3, 'A horizontal touch swipe must turn pages');
    doc.body.dispatchEvent(new frameWindow.TouchEvent('touchstart', { touches: [touch(250, 200)], bubbles: true }));
    doc.body.dispatchEvent(new frameWindow.TouchEvent('touchend', { touches: [], changedTouches: [touch(245, 400)], bubbles: true, cancelable: true }));
    doc.body.dispatchEvent(new frameWindow.TouchEvent('touchstart', { touches: [touch(250, 200), touch(100, 200)], bubbles: true }));
    doc.body.dispatchEvent(new frameWindow.TouchEvent('touchend', { touches: [], changedTouches: [touch(100, 200)], bubbles: true, cancelable: true }));
    check(turns === 3, 'Vertical and multi-touch gestures must not turn pages');
    r.nextPage = originalNext;

    await r.rendition.display(sample);
    await waitFor(() => r.currentLocation.start.index === 1);
    r.flushReadingProgress();
    const cfi = r.currentLocation.start.cfi;
    const writes = [];
    const originalSet = Storage.prototype.setItem;
    try {
        Storage.prototype.setItem = function (key, value) { writes.push({ key, size: value.length }); return originalSet.call(this, key, value); };
        for (let i = 0; i < 5; i++) r.rendition.emit('relocated', r.currentLocation);
        window.dispatchEvent(new Event('pagehide'));
    } finally { Storage.prototype.setItem = originalSet; }
    check(writes.length === 1 && writes[0].key === 'epub-progress:' + id, 'Repeated relocation should write one per-book record on pagehide');
    check(writes[0].size < 500, 'Progress writes must exclude covers and other books');

    let rejected = false;
    try {
        await r.storage.transaction(['bookFiles'], 'readwrite', tx => {
            tx.objectStore('bookFiles').put({ id: 'aborted', data });
            tx.abort();
        });
    } catch { rejected = true; }
    check(rejected && !(await r.storage.get('bookFiles', 'aborted')), 'An aborted transaction must reject without committing');

    try {
        Storage.prototype.setItem = function (key, value) {
            if (key === 'epub-bookshelf') throw new DOMException('Full', 'QuotaExceededError');
            return originalSet.call(this, key, value);
        };
        let failed = false;
        try { await r.addToBookshelf({ id: 'quota', fileName: 'quota.epub' }, data); } catch { failed = true; }
        check(failed && r.bookshelf.length === 1, 'A metadata quota failure must reject without adding a false shelf entry');
    } finally { Storage.prototype.setItem = originalSet; }

    r.setTheme('dark');
    r.applySettingsToAllContent();
    r.renderBookshelf();
    check(getComputedStyle(r.bookshelfPanel).backgroundColor !== 'rgb(248, 249, 250)', 'Dark theme should style the bookshelf');
    check(getComputedStyle(r.bookshelfList.querySelector('.book-title')).color !== 'rgb(51, 51, 51)', 'Dark theme should style titles');
    return { id, cfi, locations: index.length, percentage, cover };
}

async function verifyReload(expected) {
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const r = window.epubReader;
    await r.bookshelfReady;
    check(r.bookshelf.length === 1 && r.bookshelf[0].cfi === expected.cfi, 'Reload must restore the last saved CFI');
    check(r.bookshelf[0].cover === expected.cover, 'Reload must restore the persisted cover');
    // Fail if any fresh book tries to generate locations instead of loading the cached index.
    const originalOpen = r.openBookData;
    r.openBookData = function (...args) {
        const pending = originalOpen.apply(this, args);
        this.book.locations.generate = () => { throw new Error('Cached index was not reused'); };
        return pending;
    };
    await r.openBookFromBookshelf(expected.id);
    await r.locationsReady;
    for (let i = 0; i < 100 && !r.currentLocation; i++) await new Promise(resolve => setTimeout(resolve, 50));
    check(r.currentLocation?.start.cfi === expected.cfi, 'Reopening must display the saved reading position');
    check(r.book.locations.length() === expected.locations, 'Reopening must restore the cached index');
    check(r.settings.theme === 'dark', 'Settings must persist across a reload');
    return true;
}

module.exports = { exerciseReader, verifyReload };
