// These functions execute inside the real browser, with the application's local libraries.
async function exerciseReader() {
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const waitFor = async (predicate, message) => {
        for (let i = 0; i < 100; i++) {
            if (predicate()) return;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(message || 'Reader did not reach the expected state');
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
        const lead = chapter === 1 ? '<p>翻阅<em>春天</em>的故事 [1]</p>' : '';
        zip.file('OEBPS/c' + chapter + '.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter ' + chapter + '</title></head><body><h1>Chapter ' + chapter + '</h1>' + lead + ('<p>' + 'Sample text for pagination. '.repeat(10) + '</p>').repeat(30) + '</body></html>');
    }
    const data = await zip.generateAsync({ type: 'arraybuffer' });
    const r = window.epubReader;

    // Seed an isolated v3 database before the reader touches it.
    await r.bookshelfReady;
    const freshStorage = r.storage;
    r.storage = new ReaderStorage();
    r.storage.dbName = 'ReaderUpgradeTest';
    r.locations = new ReaderLocations(r.storage);
    await new Promise((resolve, reject) => {
        const request = indexedDB.open(r.storage.dbName, 3);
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
    await r.initializeBookshelf();
    check(!localStorage.getItem('epub-bookshelf'), 'Old shelf should leave localStorage after migration');
    check((await r.storage.get('covers', 'legacy.epub')).data === cover, 'Legacy cover must be preserved in IndexedDB');
    const cancelled = new AbortController();
    cancelled.abort();
    let aborted = false;
    try {
        await r.storage.saveBook({ id: 'never-written', fileName: 'legacy.epub', cover }, data, 'legacy.epub', cancelled.signal);
    } catch { aborted = true; }
    check(aborted && (await r.storage.get('books', 'legacy.epub')) && !(await r.storage.get('bookFiles', 'never-written')),
        'A cancelled migration must leave the original book available');
    await r.openBookFromBookshelf('legacy.epub');
    await r.locationsReady;
    await waitFor(() => r.currentLocation);
    const id = r.currentBookInfo.id;
    check(id?.startsWith('sha256:'), 'Legacy file should be upgraded to a content ID');
    check((await r.storage.get('bookFiles', id)).data.byteLength === data.byteLength, 'File bytes must survive migration');

    check((await r.storage.get('covers', id)).data === cover, 'Migrated cover must use the new ID');
    check(!(await r.storage.get('books', 'legacy.epub')), 'Remove the old bytes after a successful migration');
    check(!(await r.storage.get('covers', 'legacy.epub')), 'Remove the old cover after a successful migration');
    check((await r.storage.readShelf()).length === 1, 'Migration commits a single entry');
    await r.loadEpub(new File([data], 'renamed.epub'));
    await r.locationsReady;
    check((await r.storage.readShelf()).length === 1, 'Reimport must not duplicate the book after migration');
    const images = await JSZip.loadAsync(data);
    for (const chapter of ['c1', 'c2']) {
        images.file('OEBPS/' + chapter + '.xhtml',
            '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Image</title></head><body><img src="cover.png" alt=""/></body></html>');
    }
    await r.loadEpub(new File([await images.generateAsync({ type: 'arraybuffer' })], 'images.epub'));
    await r.locationsReady;
    await waitFor(() => r.currentLocation?.atStart);
    check(!r.book.locations.length() && !r.progressBar.disabled, 'A textless picture book must support seeking');
    r.progressBar.value = 100;
    r.progressBar.dispatchEvent(new Event('change'));
    await waitFor(() => r.currentLocation?.atEnd, 'Picture book must support seeking by spine item');
    check(r.currentBookInfo.progress === 100, 'Picture book must reach 100%');
    const imageId = r.currentBookInfo.id;
    await r.openBookFromBookshelf(imageId);
    await r.locationsReady;
    await waitFor(() => r.currentLocation?.atEnd, 'The final image must survive reopening');
    check((await r.storage.get('locations', imageId)).textless && !r.progressBar.disabled, 'Empty location indexes should be reusable');
    r.flushReadingProgress();
    (await r.storage.open()).close();
    r.storage = freshStorage;
    r.locations = new ReaderLocations(r.storage);
    await r.refreshShelf();

    // Reimporting identical bytes should keep a single entry and persist the actual cover.
    await r.loadEpub(new File([data], 'imported.epub', { type: 'application/epub+zip' }));
    await r.locationsReady;
    await waitFor(() => r.currentLocation);
    check(r.bookshelf.length === 1, 'Reimport must not duplicate the book');
    check((await r.storage.get('covers', id)).data === cover, 'Import should persist the cover');
    check(!(await r.storage.readShelf())[0].cover, 'New covers must not be serialized into the shelf');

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
    let cfi = r.currentLocation.start.cfi;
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

    const transaction = r.storage.transaction;
    try {
        r.storage.transaction = function(stores, mode, work) {
            return transaction.call(this, stores, mode, tx => {
                work(tx);
                tx.abort();
            });
        };
        let failed = false;
        try { await r.addToBookshelf({ id: 'quota', fileName: 'quota.epub', cover }, data); } catch { failed = true; }
        check(failed && r.bookshelf.length === 1, 'A failed import must keep the shelf intact');
    } finally { r.storage.transaction = transaction; }
    for (const name of ['bookFiles', 'covers', 'shelf']) {
        check(!(await r.storage.get(name, 'quota')), 'A failed import must not leave records in ' + name);
    }
    await r.storage.saveLocations({ id: 'quota', items: ['stale'] });
    check(!(await r.storage.get('locations', 'quota')), 'Late indexing must not leave orphan data');

    r.setTheme('dark');
    r.applySettingsToAllContent();
    r.togglePanel(r.bookshelfPanel);
    check(getComputedStyle(r.bookshelfPanel).backgroundColor !== 'rgb(248, 249, 250)', 'Dark theme should style the bookshelf');
    check(getComputedStyle(r.bookshelfList.querySelector('.book-title')).color !== 'rgb(51, 51, 51)', 'Dark theme should style titles');
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const byId = id => document.getElementById(id);
    r.settingsBtn.click();
    await pause(350);
    r.settingsPanel.scrollTop = r.settingsPanel.scrollHeight;
    const rect = r.brightnessSlider.getBoundingClientRect();
    check(rect.bottom < innerHeight && document.elementFromPoint(rect.x + 5, rect.y + 3) === r.brightnessSlider,
        'Brightness must be reachable by scrolling the settings panel');
    r.settingsBtn.click();

    // A bad archive must settle promptly without clearing the current book.
    const previousFrame = r.epubViewer.querySelector('iframe');
    await Promise.race([
        r.loadEpub(new File(['Not a zip archive'], 'broken.epub')),
        pause(3000).then(() => { throw new Error('Malformed EPUB import hung'); })
    ]);
    check(r.rendition === rendition && previousFrame.isConnected, 'A failed import must preserve the old book');
    check(byId('notification').textContent.includes('失败'), 'Import failure should be visible');
    const pending = r.loadEpub(new File([data], 'cancelled.epub'));
    check(!byId('cancelLoad').hidden, 'The loading notice must offer cancellation');
    byId('cancelLoad').click();
    await pending;
    check(r.rendition === rendition && previousFrame.isConnected, 'Cancellation must leave the existing book open');

    await r.goTo(index[4]);
    await waitFor(() => r.currentLocation?.start.index === 0);
    await pause(150);
    const oldAnchor = r.currentLocation.start.cfi;
    r.increaseFontBtn.click();
    r.increaseFontBtn.click();
    await waitFor(() => !r.layoutTarget);
    await pause(200);
    const visible = rendition.currentLocation();
    const compare = (a, b) => rendition.epubcfi.compare(a, b);
    check(compare(visible.start.cfi, oldAnchor) <= 0 && compare(oldAnchor, visible.end.cfi) <= 0,
        'Changing font size must keep the previously visible text in view');
    check(r.currentLocation.start.cfi === visible.start.cfi &&
        r.pageInfo.textContent === visible.start.displayed.page + ' / ' + visible.start.displayed.total,
        'The displayed page count must match the reflowed document');
    r.paddingSlider.value = '25';
    r.paddingSlider.dispatchEvent(new Event('input'));
    await waitFor(() => !r.layoutTarget);
    await pause(150);
    const body = rendition.getContents()[0].document.body;
    check(getComputedStyle(body).padding === '25px', 'Margins must apply to all four sides of the book');

    const seek = percent => {
        check(!r.progressBar.disabled, 'Progress slider must be enabled after indexing');
        r.progressBar.value = percent;
        r.progressBar.dispatchEvent(new Event('input'));
        r.progressBar.dispatchEvent(new Event('change'));
    };
    seek(100);
    await waitFor(() => r.currentLocation.atEnd, 'Seeking to 100% must reach the final page');
    check(r.currentBookInfo.progress === 100 && r.nextBtn.disabled, 'End state must disable next and show 100%');
    seek(0);
    await waitFor(() => r.currentLocation.atStart, 'Seeking to zero must reach the first page');
    check(r.prevBtn.disabled && r.currentBookInfo.progress === 0, 'First-page controls must reflect start state');

    byId('searchBtn').click();
    const search = r.tools.search;
    search.input.value = '翻阅春天的故事 [1]';
    await search.start();
    check(search.results.childElementCount === 1, 'Search must match literal phrases across inline elements: ' + search.status.textContent);
    search.input.value = 'CHAPTER 2';
    await search.start();
    check(search.results.childElementCount === 1, 'Search should find body text in a different chapter');
    search.results.querySelector('button').click();
    await waitFor(() => r.currentLocation.start.index === 1 && search.underlined, 'Search hit must jump and underline');
    check(r.tocList.querySelector('[aria-current]')?.textContent === 'Chapter 2', 'TOC should mark the current chapter');
    search.reset();
    byId('bookmarkBtn').click();
    await waitFor(() => r.tools.currentBookmark(), 'Bookmark must be saved');
    check(byId('bookmarkBtn').getAttribute('aria-pressed') === 'true', 'Bookmark must be reflected in the toolbar');

    const contents = rendition.getContents()[0];
    const range = contents.document.createRange();
    const textNode = contents.document.querySelector('p').firstChild;
    range.setStart(textNode, 0);
    range.setEnd(textNode, 11);
    const selection = contents.window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    await waitFor(() => !byId('selectionTools').hidden, 'Selecting iframe text must offer annotation actions');
    byId('annotateText').click();
    byId('noteText').value = '阅读笔记 <b>plain text</b>';
    byId('noteForm').requestSubmit();
    await waitFor(() => r.tools.highlights.size === 1 && !r.tools.draft, 'Saving a selection must create a highlight');
    check(!byId('noteList').querySelector('b'), 'Note content must remain plain text');
    byId('noteList').querySelector('.quiet-action').click();
    byId('noteText').value = '修改后的笔记';
    byId('noteForm').requestSubmit();
    await waitFor(() => !r.tools.draft && byId('noteList').textContent.includes('修改后的笔记'), 'Editing a note must persist changes');
    selection.removeAllRanges();
    r.closePanels();
    byId('focusBtn').click();
    check(getComputedStyle(document.querySelector('.toolbar')).display === 'none', 'Focus mode should hide the header');
    byId('exitFocus').click();
    await waitFor(() => !r.layoutTarget);
    await pause(200);
    check(!document.body.classList.contains('immersive'), 'Focus mode must have an accessible exit');
    cfi = r.currentLocation.start.cfi;
    r.flushReadingProgress();
    return { id, cfi, locations: index.length, percentage, cover };
}

async function verifyReload(expected) {
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const r = window.epubReader;
    await r.bookshelfReady;
    check(r.bookshelf.length === 1 && r.bookshelf[0].cfi === expected.cfi, 'Reload must restore saved metadata and CFI');
    check(!r.bookshelf[0].cover && r.bookshelf[0].coverStored, 'Reload only needs lightweight metadata');
    check(!r.bookshelfList.querySelector('.bookshelf-item'), 'The hidden shelf must be lazy');
    r.bookshelfBtn.click();
    for (let i = 0; i < 100 && !r.bookshelfList.querySelector('img'); i++) await new Promise(resolve=>setTimeout(resolve,20));
    check(r.bookshelfList.querySelector('img')?.src === expected.cover, 'Opening the panel must load the cover');
    const prepare = r.locations.prepare.bind(r.locations);
    r.locations.prepare = (book, ...args) => {
        book.locations.generate = () => { throw new Error('Cached index was not reused'); };
        return prepare(book, ...args);
    };
    await r.openBookFromBookshelf(expected.id);
    await r.locationsReady;
    for (let i = 0; i < 100 && !r.currentLocation; i++) await new Promise(resolve => setTimeout(resolve, 50));
    check(r.currentLocation?.start.cfi === expected.cfi, 'Reopening must display the saved reading position');
    check(r.book.locations.length() === expected.locations, 'Reopening must restore the cached index');
    check(r.settings.theme === 'dark', 'Settings must persist across a reload');
    await r.tools.reloadMarks();
    check(r.tools.currentBookmark() && r.tools.highlights.size === 1, 'The saved bookmark and highlight must be restored');
    check(r.tools.noteList.textContent.includes('修改后的笔记'), 'Edited notes must survive a reload');
    check(r.tools.marks.length === 2, 'Editing must not duplicate the note');
    await r.tools.toggleBookmark();
    check(!r.tools.currentBookmark() && r.tools.marks.length === 1, 'Bookmark removal should retain notes');
    await r.tools.save(r.tools.marks[0], true);
    check(!r.tools.highlights.size && !(await r.storage.readMarks(expected.id)).length, 'Deleting a note must remove its highlight');
    return true;
}

module.exports = { exerciseReader, verifyReload };
