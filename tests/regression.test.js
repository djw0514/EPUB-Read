const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const stylesCss = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const testIconsHtml = fs.readFileSync(path.join(root, 'test-icons.html'), 'utf8');
const EpubReader = require(path.join(root, 'app.js'));

function createReader() {
    const reader = Object.create(EpubReader.prototype);
    reader.bookStoreName = 'bookFiles';
    reader.legacyBookStoreName = 'books';
    reader.maxCoverDataUrlLength = 64;
    return reader;
}

async function withGlobal(name, value, fn) {
    const hadValue = Object.prototype.hasOwnProperty.call(global, name);
    const previousValue = global[name];
    global[name] = value;

    try {
        return await fn();
    } finally {
        if (hadValue) {
            global[name] = previousValue;
        } else {
            delete global[name];
        }
    }
}

async function collectDeleteTargets(reader, bookInfo) {
    const deletes = [];
    const storeNames = [reader.bookStoreName, reader.legacyBookStoreName];
    const indexedDB = {
        open() {
            const request = {};
            setImmediate(() => {
                request.result = {
                    objectStoreNames: {
                        contains(storeName) {
                            return storeNames.includes(storeName);
                        }
                    },
                    transaction(transactionStoreNames, mode) {
                        assert.strictEqual(mode, 'readwrite');
                        const tx = {
                            error: null,
                            objectStore(storeName) {
                                assert(transactionStoreNames.includes(storeName));
                                return {
                                    delete(key) {
                                        deletes.push({ storeName, key });
                                    }
                                };
                            }
                        };
                        setImmediate(() => tx.oncomplete && tx.oncomplete());
                        return tx;
                    }
                };
                request.onsuccess && request.onsuccess();
            });
            return request;
        }
    };

    await withGlobal('indexedDB', indexedDB, () => reader.deleteBookData(bookInfo));
    return deletes;
}

async function run() {
    const reader = createReader();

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

    await withGlobal('localStorage', { getItem: () => JSON.stringify({ bad: true }) }, async () => {
        assert.deepStrictEqual(
            reader.loadBookshelf(),
            [],
            'loadBookshelf must discard non-array localStorage values'
        );
    });

    await withGlobal('localStorage', {
        getItem: () => JSON.stringify([
            { fileName: 'valid.epub', progress: 150, lastRead: 'invalid-date' },
            { bad: true },
            null
        ])
    }, async () => {
        const shelf = reader.loadBookshelf();
        assert.strictEqual(shelf.length, 1, 'loadBookshelf must discard entries without an id or fileName');
        assert.strictEqual(shelf[0].progress, 100, 'loadBookshelf must clamp stored progress values');
        assert.strictEqual(shelf[0].lastRead, '1970-01-01T00:00:00.000Z', 'loadBookshelf must normalize invalid dates');
    });

    const updateReader = createReader();
    updateReader.bookshelf = [{ fileName: 'same.epub', title: 'legacy' }];
    updateReader.saveBookshelf = () => {
        throw new Error('new id records must not update legacy same-name records');
    };
    updateReader.updateBookshelfBook({ id: 'sha256:new', fileName: 'same.epub', title: 'new' });
    assert.deepStrictEqual(
        updateReader.bookshelf,
        [{ fileName: 'same.epub', title: 'legacy' }],
        'updateBookshelfBook must not merge a new id record into a legacy same-name record'
    );

    const progressReader = createReader();
    progressReader.bookshelf = [{ fileName: 'same.epub', progress: 10, cfi: 'old-cfi' }];
    progressReader.saveBookshelf = () => {
        throw new Error('new id progress must not update legacy same-name records');
    };
    progressReader.updateBookshelfProgress({ id: 'sha256:new', fileName: 'same.epub' }, 80, 'new-cfi');
    assert.deepStrictEqual(
        progressReader.bookshelf,
        [{ fileName: 'same.epub', progress: 10, cfi: 'old-cfi' }],
        'updateBookshelfProgress must not update a legacy same-name record for a new id book'
    );

    const deleteReader = createReader();
    deleteReader.bookshelf = [{ fileName: 'same.epub', title: 'legacy' }];
    assert.deepStrictEqual(
        await collectDeleteTargets(deleteReader, { id: 'sha256:new', fileName: 'same.epub' }),
        [{ storeName: 'bookFiles', key: 'sha256:new' }],
        'deleteBookData must preserve legacy same-name data while a legacy bookshelf entry remains'
    );

    const legacyDeleteReader = createReader();
    legacyDeleteReader.bookshelf = [];
    assert.deepStrictEqual(
        await collectDeleteTargets(legacyDeleteReader, { fileName: 'same.epub' }),
        [{ storeName: 'books', key: 'same.epub' }],
        'deleteBookData must still delete legacy-only book data'
    );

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
