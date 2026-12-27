/** Browser storage, kept separate from the reader's rendering lifecycle. */
class ReaderStorage {
    constructor() {
        this.dbName = 'EpubReaderDB';
        this.dbVersion = 5;
        this.connection = null;
    }

    open() {
        if (this.connection) return this.connection;
        this.connection = new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);
            let blocked = false;
            request.onupgradeneeded = () => {
                const db = request.result;
                for (const [name, keyPath] of [
                    ['bookFiles', 'id'], ['books', 'fileName'], ['covers', 'id'], ['locations', 'id'],
                    ['shelf', 'key'], ['state', 'key'], ['marks', ['bookId', 'id']]
                ]) {
                    if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
                }
            };
            request.onblocked = () => {
                blocked = true;
                const error = new Error('请关闭其他阅读器标签页后重试');
                error.name = 'DatabaseBlockedError';
                reject(error);
            };
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                if (blocked) { db.close(); return; }
                db.onversionchange = () => { db.close(); this.connection = null; };
                db.onclose = () => { this.connection = null; };
                resolve(db);
            };
        }).catch(error => { this.connection = null; throw error; });
        return this.connection;
    }

    async transaction(stores, mode, work) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(stores, mode);
            let result;
            tx.oncomplete = () => resolve(typeof result === 'function' ? result() : result);
            tx.onerror = () => reject(tx.error || new Error('数据库操作失败'));
            tx.onabort = () => reject(tx.error || new Error('数据库操作已取消'));
            try { result = work(tx); } catch (error) { tx.abort(); reject(error); }
        });
    }

    get(store, key) {
        return this.transaction([store], 'readonly', tx => {
            const request = tx.objectStore(store).get(key);
            return () => request.result;
        });
    }

    // Read the migration flag and copy the entire old shelf in the same transaction.
    // Other tabs cannot repeat the import after a book has been deleted.
    migrateShelf(legacy) {
        return this.transaction(['shelf', 'state', 'covers'], 'readwrite', tx => {
            const state = tx.objectStore('state');
            const request = state.get('legacyShelf');
            request.onsuccess = () => {
                if (request.result) return;
                for (const book of legacy) {
                    const key = book.id || book.fileName;
                    const { cover, ...info } = book;
                    if (cover) {
                        tx.objectStore('covers').put({ id: key, data: cover });
                        info.coverStored = true;
                    }
                    tx.objectStore('shelf').put({ key, info });
                }
                state.put({ key: 'legacyShelf' });
            };
        });
    }

    readShelf() {
        return this.transaction(['shelf'], 'readonly', tx => {
            const request = tx.objectStore('shelf').getAll();
            return () => request.result.map(record => record.info);
        });
    }

    readCovers(keys) {
        return this.transaction(['covers'], 'readonly', tx => {
            const covers = tx.objectStore('covers');
            const requests = keys.map(key => covers.get(key));
            return () => requests.map(request => request.result);
        });
    }

    // Book bytes, cover and visible entry either all commit or all roll back.
    saveBook(book, data, legacyKey = null, signal) {
        const { cover, ...info } = book;
        const { id, fileName } = info;
        if (cover) info.coverStored = true;
        const stores = ['bookFiles', 'covers', 'shelf'];
        if (legacyKey) stores.push('books', 'locations', 'marks');
        return this.transaction(stores, 'readwrite', tx => {
            const shelf = tx.objectStore('shelf');
            const save = () => {
                tx.objectStore('bookFiles').put({ id, data, fileName, savedAt: new Date().toISOString() });
                if (cover) tx.objectStore('covers').put({ id, data: cover });
                shelf.put({ key: id, info });
            };
            if (!legacyKey) return save();
            // A cancelled legacy open must leave the filename-keyed record usable.
            if (signal?.aborted) { tx.abort(); return; }
            if (signal) {
                const cancel = () => {
                    try { tx.abort(); } catch { /* The commit already completed. */ }
                };
                const cleanup = () => signal.removeEventListener('abort', cancel);
                signal.addEventListener('abort', cancel, { once: true });
                tx.addEventListener('complete', cleanup, { once: true });
                tx.addEventListener('abort', cleanup, { once: true });
            }
            const previous = shelf.get(legacyKey);
            previous.onsuccess = () => {
                // A concurrent delete or migration must never resurrect the legacy entry.
                if (!previous.result) { tx.abort(); return; }
                const existing = shelf.get(id);
                existing.onsuccess = () => {
                    if (!existing.result) save();
                    else {
                        const files = tx.objectStore('bookFiles');
                        const stored = files.getKey(id);
                        stored.onsuccess = () => {
                            if (stored.result === undefined) files.put({ id, data, fileName, savedAt: new Date().toISOString() });
                        };
                    }
                    shelf.delete(legacyKey);
                    tx.objectStore('books').delete(legacyKey);
                    tx.objectStore('covers').delete(legacyKey);
                    tx.objectStore('locations').delete(legacyKey);
                    const marks = tx.objectStore('marks');
                    const old = marks.getAll(this.markRange(legacyKey));
                    old.onsuccess = () => {
                        marks.delete(this.markRange(legacyKey));
                        for (const mark of old.result) marks.put({ ...mark, bookId: id });
                    };
                };
            };
        });
    }

    async loadBook(info) {
        const record = info.id ? await this.get('bookFiles', info.id) : await this.get('books', info.fileName);
        return record?.data || null;
    }

    deleteBook(info, deleteLegacy) {
        const stores = ['bookFiles', 'books', 'covers', 'locations', 'shelf', 'marks'];
        return this.transaction(stores, 'readwrite', tx => {
            const key = info.id || info.fileName;
            if (info.id) tx.objectStore('bookFiles').delete(info.id);
            if (deleteLegacy && !info.id) tx.objectStore('books').delete(info.fileName);
            if (deleteLegacy && info.id && info.fileName) {
                const legacy = tx.objectStore('shelf').getKey(info.fileName);
                legacy.onsuccess = () => {
                    if (legacy.result === undefined) {
                        tx.objectStore('books').delete(info.fileName);
                        tx.objectStore('covers').delete(info.fileName);
                        tx.objectStore('locations').delete(info.fileName);
                    }
                };
            }
            tx.objectStore('covers').delete(key);
            tx.objectStore('locations').delete(key);
            tx.objectStore('shelf').delete(key);
            tx.objectStore('marks').delete(this.markRange(key));
        });
    }

    // Indexing may finish after an import failed or the book was removed.
    saveLocations(record) {
        return this.transaction(['shelf', 'locations'], 'readwrite', tx => {
            const request = tx.objectStore('shelf').getKey(record.id);
            request.onsuccess = () => {
                if (request.result !== undefined) tx.objectStore('locations').put(record);
            };
        });
    }

    markRange(bookId) {
        return IDBKeyRange.bound([bookId], [bookId, []]);
    }

    readMarks(bookId) {
        return this.transaction(['marks'], 'readonly', tx => {
            const request = tx.objectStore('marks').getAll(this.markRange(bookId));
            return () => request.result;
        });
    }

    writeMark(mark, remove = false) {
        return this.transaction(['shelf', 'marks'], 'readwrite', tx => {
            const request = tx.objectStore('shelf').getKey(mark.bookId);
            request.onsuccess = () => {
                if (request.result === undefined) { tx.abort(); return; }
                const marks = tx.objectStore('marks');
                if (remove) marks.delete([mark.bookId, mark.id]);
                else marks.put(mark);
            };
        });
    }

    progressKey(key) { return 'epub-progress:' + key; }

    loadProgress(key) {
        try { return JSON.parse(localStorage.getItem(this.progressKey(key)) || 'null'); }
        catch { return null; }
    }

    saveProgress(key, progress) {
        localStorage.setItem(this.progressKey(key), JSON.stringify(progress));
    }

    removeProgress(key) { localStorage.removeItem(this.progressKey(key)); }
}

if (typeof module !== 'undefined' && module.exports) module.exports = ReaderStorage;
