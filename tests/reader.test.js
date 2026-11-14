const { test } = require('node:test');
const assert = require('node:assert/strict');
const EpubReader = require('../app');
const ReaderInput = require('../reader-input');
const ReaderLocations = require('../reader-locations');
const ReaderStorage = require('../reader-storage');
const ReaderSettings = require('../reader-settings');

function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

function reader() {
    const value = Object.create(EpubReader.prototype);
    Object.assign(value, {
        bookshelf: [], bookSessionId: 0, pendingProgress: new Map(), progressTimer: null,
        storage: new ReaderStorage(), notifications: [],
        showNotification(message) { this.notifications.push(message); },
        renderBookshelf() {}, closePanel() {}
    });
    return value;
}

async function withStorage(fn) {
    const previous = global.localStorage;
    const values = new Map();
    const writes = [];
    global.localStorage = {
        getItem: key => values.get(key) ?? null,
        setItem(key, value) { writes.push({ key, value }); values.set(key, value); },
        removeItem: key => values.delete(key)
    };
    try { await fn({ values, writes }); } finally {
        if (previous === undefined) delete global.localStorage;
        else global.localStorage = previous;
    }
}

async function silenceExpectedErrors(fn) {
    const previous = { error: console.error, warn: console.warn };
    console.error = console.warn = () => {};
    try { await fn(); } finally { Object.assign(console, previous); }
}

test('concurrent location requests generate once and reopened books reuse the cache', async () => {
    const records = new Map();
    const gate = deferred();
    let generations = 0;
    const cache = new ReaderLocations({ get: async (_, id) => records.get(id), put: async (_, record) => records.set(record.id, record) });
    const items = ['epubcfi(/6/2!/4/2:0)', 'epubcfi(/6/4!/4/2:0)'];
    const book = { locations: { length: () => 0, generate: async () => { generations++; await gate.promise; }, save: () => JSON.stringify(items) } };
    const first = cache.prepare(book, 'book', () => true);
    const second = cache.prepare(book, 'book', () => true);
    assert.equal(first, second);
    gate.resolve();
    await first;
    let loaded;
    const reopened = { locations: { load: value => { loaded = value; }, generate() { throw new Error('cache should be reused'); } } };
    await cache.prepare(reopened, 'book', () => true);
    assert.deepEqual(loaded, items);
    assert.equal(generations, 1);
});

test('switching books during legacy migration cannot overwrite the current book', async () => {
    const r = reader();
    const started = deferred(), save = deferred();
    r.bookshelf = [{ fileName: 'old.epub' }, { id: 'new', fileName: 'new.epub' }];
    r.loadBookData = async () => new ArrayBuffer(1);
    r.createBookId = async () => 'old-id';
    r.storage.saveBook = () => { started.resolve(); return save.promise; };
    r.saveBookshelf = () => assert.fail('stale migration must not update metadata');
    r.openBookData = () => assert.fail('stale migration must not recreate the rendition');
    const pending = r.openBookFromBookshelf('old.epub');
    await started.promise;
    r.startBookSession();
    r.currentBookInfo = { id: 'new', fileName: 'new.epub' };
    save.resolve();
    await pending;
    assert.equal(r.currentBookInfo.id, 'new');
    assert.equal(r.bookshelf[0].id, undefined);
});

test('failed stale migration does not display an error or replace the new book', async () => {
    const r = reader();
    const started = deferred(), save = deferred();
    r.bookshelf = [{ fileName: 'old.epub' }];
    r.loadBookData = async () => new ArrayBuffer(1);
    r.createBookId = async () => 'old-id';
    r.storage.saveBook = () => { started.resolve(); return save.promise; };
    r.openBookData = () => assert.fail('stale migration must stop');
    const pending = r.openBookFromBookshelf('old.epub');
    await started.promise;
    r.startBookSession();
    save.reject(new Error('transaction aborted'));
    await pending;
    assert.equal(r.notifications.length, 1, 'only the initial loading notice should be shown');
});

test('rapid page updates write one small per-book record, and reload restores it', async () => withStorage(async ({ writes }) => {
    const r = reader();
    r.bookshelf = [{ id: 'book', fileName: 'book.epub', cover: 'data:image/png;base64,' + 'a'.repeat(100000), coverStored: true }];
    r.saveBookshelf();
    writes.length = 0;
    r.currentBookInfo = { ...r.bookshelf[0] };
    r.rendition = {};
    r.book = { locations: { length: () => 2, percentageFromCfi: () => 0.5 } };
    r.progressBar = { style: {} };
    for (let i = 0; i < 5; i++) {
        r.currentLocation = { start: { cfi: 'cfi-' + i } };
        r.updateProgress();
        r.saveReadingProgress();
    }
    assert.equal(writes.length, 0);
    r.flushReadingProgress();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].key, 'epub-progress:book');
    assert.ok(writes[0].value.length < 200);
    const restored = reader().loadBookshelf();
    assert.equal(restored[0].cfi, 'cfi-4');
    assert.equal(restored[0].progress, 50);
    assert.equal(restored[0].cover, undefined);
}));

test('quota failure rejects an import and leaves the previous shelf intact', async () => withStorage(async () => {
    const r = reader();
    r.bookshelf = [{ id: 'existing', fileName: 'existing.epub' }];
    r.storage.saveBook = async () => {};
    global.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    await assert.rejects(r.addToBookshelf({ id: 'new', fileName: 'new.epub' }, new ArrayBuffer(1)), /QuotaExceededError/);
    assert.deepEqual(r.bookshelf.map(book => book.id), ['existing']);
}));

test('an opened book whose persistence fails reports that it was not saved', async () => silenceExpectedErrors(async () => {
    const r = reader();
    r.createBookId = async () => 'new';
    r.openBookData = async () => {};
    r.saveBookInfoWithMetadata = async () => { throw new Error('QuotaExceededError'); };
    await r.loadEpub({ name: 'new.epub', arrayBuffer: async () => new ArrayBuffer(1) });
    assert.ok(r.notifications.some(message => message.includes('未能保存到书架')));
    assert.ok(r.notifications.every(message => !message.includes('成功')));
}));

test('failed progress writes notify once, remain pending, and can be retried', async () => silenceExpectedErrors(async () => {
    const r = reader();
    r.storage.saveProgress = () => { throw new Error('QuotaExceededError'); };
    r.scheduleReadingProgress({ id: 'book', cfi: 'cfi', progress: 20 });
    r.flushReadingProgress();
    r.flushReadingProgress();
    assert.equal(r.notifications.length, 1);
    assert.equal(r.pendingProgress.size, 1);
    r.storage.saveProgress = () => {};
    r.flushReadingProgress();
    assert.equal(r.pendingProgress.size, 0);
}));

test('a metadata save failure must not delete the book file', async () => silenceExpectedErrors(async () => {
    const r = reader();
    r.bookshelf = [{ id: 'book', fileName: 'book.epub' }];
    r.saveBookshelf = () => { throw new Error('storage unavailable'); };
    r.deleteBookData = () => assert.fail('file must remain recoverable');
    await r.removeFromBookshelf('book');
    assert.equal(r.bookshelf.length, 1);
    assert.match(r.notifications[0], /失败/);
}));

test('failed IndexedDB deletion restores the bookshelf entry', async () => silenceExpectedErrors(async () => withStorage(async () => {
    const r = reader();
    r.bookshelf = [{ id: 'book', fileName: 'book.epub' }];
    r.deleteBookData = async () => { throw new Error('transaction aborted'); };
    await r.removeFromBookshelf('book');
    assert.equal(r.loadBookshelf()[0].id, 'book');
    assert.match(r.notifications[0], /失败/);
})));

test('cover migration retains old data on failure and strips it only after success', async () => silenceExpectedErrors(async () => withStorage(async () => {
    const r = reader();
    const cover = 'data:image/png;base64,abc';
    r.bookshelf = [{ fileName: 'legacy.epub', cover }];
    r.saveBookshelf();
    r.storage.put = async () => { throw new Error('transaction failed'); };
    await r.restoreBookshelfAssets();
    assert.equal(r.loadBookshelf()[0].cover, cover);
    r.storage.put = async () => {};
    await r.restoreBookshelfAssets();
    assert.equal(r.loadBookshelf()[0].cover, undefined);
    assert.equal(r.loadBookshelf()[0].coverStored, true);
})));

test('keyboard handlers preserve controls, editable text, composition and selection shortcuts', () => {
    let turns = 0;
    const input = new ReaderInput({ rendition: {}, nextPage: () => turns++ });
    const makeEvent = extra => ({ key: 'ArrowRight', preventDefault() {}, target: { closest: () => null }, ...extra });
    input.keyboard(makeEvent({ target: { closest: () => ({}) } }));
    input.keyboard(makeEvent({ isComposing: true }));
    input.keyboard(makeEvent({ shiftKey: true }));
    input.keyboard(makeEvent({ defaultPrevented: true }));
    assert.equal(turns, 0);
    input.keyboard(makeEvent());
    assert.equal(turns, 1);
});

test('trackpad wheel bursts turn only one page and preserve zoom', () => {
    let turns = 0;
    const input = new ReaderInput({ rendition: {}, nextPage: () => turns++ });
    for (let i = 0; i < 30; i++) input.wheel({ deltaY: 10, deltaX: 0, preventDefault() {} }, true);
    assert.equal(turns, 1);
    input.lastTurnTime = -Infinity;
    input.wheel({ deltaY: 100, ctrlKey: true, preventDefault() { assert.fail('zoom must stay native'); } }, true);
    assert.equal(turns, 1);
});

test('page navigation ignores overlapping turns and releases its lock', async () => {
    const r = reader();
    const turn = deferred();
    let calls = 0;
    r.rendition = { next() { calls++; return turn.promise; } };
    const first = r.nextPage();
    await r.nextPage();
    assert.equal(calls, 1);
    turn.resolve();
    await first;
    assert.equal(r.isTurningPage, false);
});

test('stored settings are validated before producing a stylesheet', async () => withStorage(async ({ values }) => {
    values.set('epub-reader-settings', JSON.stringify({ fontSize: 100, lineHeight: -1, theme: 'bad', customBgColor: 'red; }' }));
    const settings = new ReaderSettings().load();
    assert.equal(settings.fontSize, 32);
    assert.equal(settings.lineHeight, 1);
    assert.equal(settings.theme, 'light');
    assert.equal(settings.customBgColor, '#ffffff');
}));

test('a blocked database upgrade rejects and tells the reader how to recover', async () => {
    const previous = global.indexedDB;
    let request;
    global.indexedDB = { open() { request = {}; return request; } };
    try {
        const storage = new ReaderStorage();
        const opening = storage.open();
        request.onblocked();
        await assert.rejects(opening, error => {
            assert.equal(error.name, 'DatabaseBlockedError');
            assert.match(reader().storageFailureMessage(error, 'failed'), /关闭其他阅读器标签页/);
            return true;
        });
        let closed = false;
        request.result = { close() { closed = true; } };
        request.onsuccess();
        assert.equal(closed, true, 'a late successful open must not leak a connection');
    } finally {
        if (previous === undefined) delete global.indexedDB;
        else global.indexedDB = previous;
    }
});
