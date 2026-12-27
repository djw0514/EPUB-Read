/** Search independent chapter documents so a search never unloads a displayed or indexing section. */
class ReaderSearch {
    constructor(reader, panel) {
        this.reader = reader;
        this.panel = panel;
        this.input = document.getElementById('searchQuery');
        this.results = document.getElementById('searchResults');
        this.status = document.getElementById('searchStatus');
        this.more = document.getElementById('moreMatches');
        document.getElementById('searchForm').addEventListener('submit', event => {
            event.preventDefault();
            this.start();
        });
        this.more.addEventListener('click', () => this.nextBatch());
        this.input.addEventListener('input', () => this.reset());
    }

    reset() {
        this.job?.iterator.return();
        this.job = null;
        this.clearUnderline();
        this.results.replaceChildren();
        this.status.textContent = '';
        this.more.hidden = true;
    }

    clearUnderline() {
        if (!this.underlined) return;
        this.reader.rendition?.annotations.remove(this.underlined, 'underline');
        this.underlined = null;
    }

    start() {
        const query = this.input.value.trim();
        this.reset();
        if (!query || !this.reader.book) return;
        const job = { book: this.reader.book, query, skipped: 0, count: 0 };
        job.iterator = this.search(job);
        this.job = job;
        return this.nextBatch();
    }

    async *search(job) {
        const sections = job.book.spine.spineItems;
        const pattern = new RegExp(job.query.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'giu');
        const titles = new Map();
        for (const item of this.reader.tocList.querySelectorAll('.toc-item')) {
            const href = item.dataset.href.split('#')[0];
            if (!titles.has(href)) titles.set(href, item.textContent);
        }
        for (const section of sections) {
            if (this.job !== job) return;
            this.status.textContent = '正在搜索第 ' + (section.index + 1) + ' / ' + sections.length + ' 节';
            try {
                const doc = await job.book.load(section.url);
                if (this.job !== job) return;
                const body = doc.querySelector('body');
                if (!body) continue;
                const title = titles.get(section.href) || doc.querySelector('title')?.textContent || section.href;
                for (const result of ReaderSearch.findText(body, pattern)) {
                    if (this.job !== job) return;
                    const cfi = section.cfiFromRange(result.range);
                    yield { cfi, title, before: result.before, match: result.match, after: result.after };
                }
            } catch (error) {
                if (this.job !== job) return;
                job.skipped++;
                console.warn('无法搜索章节:', section.href, error);
            }
            await new Promise(resolve => setTimeout(resolve, 0));
        }
    }

    // Join inline elements, but never match across two paragraphs. Keep the original
    // text offsets to build a range, even when the phrase spans several text nodes.
    static *findText(body, pattern) {
        const doc = body.ownerDocument;
        const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        const blocks = 'p,li,h1,h2,h3,h4,h5,h6,div,td,th,blockquote,pre,figcaption,section,article';
        let block, nodes = [], text = '';
        function* matches() {
            let start = 0;
            for (const hit of text.matchAll(pattern)) {
                const left = hit.index, right = left + hit[0].length;
                while (nodes[start].end <= left) start++;
                let end = start;
                while (nodes[end].end < right) end++;
                const range = doc.createRange();
                range.setStart(nodes[start].node, left - nodes[start].offset);
                range.setEnd(nodes[end].node, right - nodes[end].offset);
                yield { range, before: text.slice(Math.max(0, left - 32), left), match: hit[0], after: text.slice(right, right + 48) };
            }
        }
        let node;
        while ((node = walker.nextNode())) {
            if (!node.length || node.parentElement.closest('script,style,noscript,[hidden]')) continue;
            const parent = node.parentElement.closest(blocks);
            if (block !== parent && nodes.length) {
                yield* matches();
                nodes = [];
                text = '';
            }
            block = parent;
            nodes.push({ node, offset: text.length, end: text.length + node.length });
            text += node.data;
        }
        if (nodes.length) yield* matches();
    }

    async nextBatch() {
        const job = this.job;
        if (!job || job.busy) return;
        job.busy = true;
        this.more.hidden = true;
        try {
            for (let i = 0; i < 60; i++) {
                const { value, done } = await job.iterator.next();
                if (this.job !== job) return;
                if (done) { job.done = true; break; }
                this.addResult(value, job);
                job.count++;
            }
            this.more.hidden = !!job.done;
            this.status.textContent = (job.count ? '已找到 ' + job.count + ' 处' : '未找到匹配的文字')
                + (job.skipped ? '，跳过 ' + job.skipped + ' 个无法读取的章节' : '');
        } catch (error) {
            if (this.job === job) this.status.textContent = '搜索未完成，请重新搜索';
        } finally { job.busy = false; }
    }

    addResult(result, job) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'result-link';
        const title = document.createElement('small');
        title.textContent = result.title;
        const match = document.createElement('mark');
        match.textContent = result.match;
        button.append(title, result.before, match, result.after);
        button.addEventListener('click', async () => {
            this.reader.closePanel(this.panel);
            if (!await this.reader.goTo(result.cfi) || this.job !== job) return;
            this.clearUnderline();
            this.reader.rendition.annotations.underline(result.cfi, {}, null, 'search-hit', {
                stroke: '#ec952b', 'stroke-width': '3'
            });
            this.underlined = result.cfi;
        });
        this.results.append(button);
    }
}
