/** Browser storage, kept separate from the reader's rendering lifecycle. */
class ReaderStorage {
    constructor() {
        this.dbName = 'EpubReaderDB';
        this.dbVersion = 4;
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
                    ['bookFiles', 'id'], ['books', 'fileName'], ['covers', 'id'], ['locations', 'id']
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

    put(store, value) {
        return this.transaction([store], 'readwrite', tx => { tx.objectStore(store).put(value); });
    }

    saveBook(id, data, fileName, cover) {
        return this.transaction(['bookFiles', 'covers'], 'readwrite', tx => {
            tx.objectStore('bookFiles').put({ id, data, fileName, savedAt: new Date().toISOString() });
            if (cover) tx.objectStore('covers').put({ id, data: cover });
        });
    }

    async loadBook(info) {
        if (info.id) {
            const record = await this.get('bookFiles', info.id);
            if (record) return record.data;
        }
        const legacy = info.fileName && await this.get('books', info.fileName);
        return legacy ? legacy.data : null;
    }

    deleteBook(info, deleteLegacy) {
        return this.transaction(['bookFiles', 'books', 'covers', 'locations'], 'readwrite', tx => {
            if (info.id) tx.objectStore('bookFiles').delete(info.id);
            if (deleteLegacy && info.fileName) tx.objectStore('books').delete(info.fileName);
            const key = info.id || info.fileName;
            tx.objectStore('covers').delete(key);
            tx.objectStore('locations').delete(key);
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
