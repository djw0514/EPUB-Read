/** Generate each book's CFI index once; reuse it across layouts and reopenings. */
class ReaderLocations {
    constructor(storage) {
        this.storage = storage;
        this.pending = new WeakMap();
        const epubVersion = typeof ePub !== 'undefined' ? ePub.VERSION : 'test';
        this.cacheVersion = 'epub-' + epubVersion + ':characters-1000:v1';
    }

    prepare(book, id, isActive) {
        if (this.pending.has(book)) return this.pending.get(book);
        const promise = this.generate(book, id, isActive);
        this.pending.set(book, promise);
        return promise;
    }

    async generate(book, id, isActive) {
        let cached;
        try { cached = await this.storage.get('locations', id); }
        catch (error) { console.warn('读取位置缓存失败，将重新生成:', error); }
        if (!isActive()) return;
        if (cached?.version === this.cacheVersion && Array.isArray(cached.items) &&
            (cached.items.length || cached.textless === true) &&
            cached.items.every(cfi => typeof cfi === 'string' && cfi.startsWith('epubcfi(')) &&
            new Set(cached.items).size === cached.items.length) {
            book.locations.load(cached.items);
            return;
        }
        let generated;
        if (!book.locations.length()) {
            // The bundled engine waits 100 ms per chapter. Keep a short yield between chapters.
            if (book.locations.pause === 100) book.locations.pause = 12;
            generated = await book.locations.generate(1000);
        }
        if (!isActive()) return;
        const items = Array.isArray(generated) ? generated : JSON.parse(book.locations.save());
        try { await this.storage.saveLocations({ id, version: this.cacheVersion, items, textless: items.length === 0 }); }
        catch (error) { console.warn('保存位置缓存失败:', error); }
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = ReaderLocations;
