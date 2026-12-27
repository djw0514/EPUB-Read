/** Per-book bookmarks, text annotations and distraction-free reading controls. */
class ReaderTools {
    constructor(reader) {
        this.reader = reader;
        const byId = id => document.getElementById(id);
        this.panel = byId('toolsPanel');
        this.tabs = [...this.panel.querySelectorAll('[data-tool]')];
        this.search = new ReaderSearch(reader, this.panel);
        this.bookmark = byId('bookmarkBtn');
        this.pageBookmark = byId('pageBookmark');
        this.bookmarkList = byId('bookmarkList');
        this.noteList = byId('noteList');
        this.pageNote = byId('pageNote');
        this.form = byId('noteForm');
        this.text = byId('noteText');
        this.quote = byId('noteQuote');
        this.selectionTools = byId('selectionTools');
        this.exitFocus = byId('exitFocus');
        this.marks = [];
        this.highlights = new Set();
        this.revision = 0;
        this.tabs.forEach(tab => tab.addEventListener('click', () => this.open(tab.dataset.tool)));
        byId('searchBtn').addEventListener('click', () => this.toggle('search'));
        byId('notesBtn').addEventListener('click', () => this.toggle(this.draft ? 'notes' : 'bookmarks'));
        byId('closeTools').addEventListener('click', () => reader.closePanel(this.panel));
        this.bookmark.addEventListener('click', () => this.toggleBookmark());
        this.pageBookmark.addEventListener('click', () => this.toggleBookmark());
        this.pageNote.addEventListener('click', () => this.editNote(this.newMark('note')));
        byId('cancelNote').addEventListener('click', () => this.finishEditing());
        this.form.addEventListener('submit', async event => {
            event.preventDefault();
            const draft = this.draft;
            if (!draft) return;
            const text = this.text.value.trim();
            if (!text && !draft.quote) { this.text.focus(); return; }
            if (await this.save({ ...draft, text }) && this.draft === draft) this.finishEditing();
        });
        byId('annotateText').addEventListener('click', () => this.editNote(this.selection));
        byId('highlightText').addEventListener('click', async () => {
            const selection = this.selection;
            if (selection && await this.save(selection)) this.clearSelection();
        });
        byId('dismissSelection').addEventListener('click', () => this.clearSelection());
        byId('focusBtn').addEventListener('click', () => this.setFocusMode(true));
        this.exitFocus.addEventListener('click', () => this.setFocusMode(false));
        document.addEventListener('fullscreenchange', () => {
            if (!document.fullscreenElement) this.setFocusMode(false);
        });
    }

    toggle(name) {
        if (this.active === name && this.panel.classList.contains('active')) {
            this.reader.closePanel(this.panel);
        } else this.open(name);
    }

    open(name) {
        if (!this.reader.book) return;
        this.active = name;
        if (!this.panel.classList.contains('active')) this.reader.togglePanel(this.panel);
        for (const tab of this.tabs) {
            const chosen = tab.dataset.tool === name;
            tab.setAttribute('aria-pressed', String(chosen));
            document.getElementById(tab.dataset.tool + 'View').hidden = !chosen;
        }
        if (name === 'search') this.search.input.focus();
    }

    attach(info, rendition) {
        this.bookId = this.reader.getBookStorageKey(info);
        rendition.on('selected', (cfi, contents) => {
            if (this.reader.rendition !== rendition) return;
            const quote = contents.window.getSelection()?.toString().trim();
            if (!quote) return;
            const existing = this.marks.find(mark => mark.quote && mark.cfi === cfi);
            this.selection = existing || { ...this.newMark('note'), cfi, quote };
            this.selectionTools.hidden = false;
        });
        this.reloadMarks();
    }

    detach() {
        this.bookId = null;
        this.revision++;
        this.marks = [];
        this.highlights.clear();
        this.clearSelection();
        this.finishEditing();
        this.search.reset();
        this.search.input.value = '';
        this.reader.closePanel(this.panel);
        this.renderMarks();
    }

    clearSelection() {
        this.selection = null;
        this.selectionTools.hidden = true;
    }

    async reloadMarks() {
        if (!this.bookId) return;
        const revision = ++this.revision;
        try {
            const marks = await this.reader.storage.readMarks(this.bookId);
            if (revision !== this.revision) return;
            this.marks = marks.sort((a, b) => b.created - a.created);
            this.syncHighlights();
            this.renderMarks();
        } catch (error) {
            if (revision === this.revision) console.warn('读取书签与笔记失败:', error);
        }
    }

    syncHighlights() {
        const annotations = this.reader.rendition.annotations;
        const next = new Set(this.marks.filter(mark => mark.quote).map(mark => mark.cfi));
        for (const cfi of this.highlights) {
            if (!next.has(cfi)) annotations.remove(cfi, 'highlight');
        }
        for (const cfi of next) {
            if (this.highlights.has(cfi)) continue;
            try {
                annotations.highlight(cfi, {}, () => {
                    const note = this.marks.find(mark => mark.cfi === cfi && mark.quote);
                    if (note) this.editNote(note);
                }, 'reader-highlight', { fill: '#f5b934', 'fill-opacity': '0.38', 'mix-blend-mode': 'normal' });
            } catch (error) { console.warn('高亮定位失败:', error); }
        }
        this.highlights = next;
    }

    newMark(type) {
        const cfi = this.reader.currentLocation?.start?.cfi;
        const id = type === 'bookmark' ? 'bookmark:' + cfi
            : (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2));
        return {
            id, bookId: this.bookId, type, cfi, created: Date.now(),
            chapter: this.reader.chapterName(),
            progress: Math.round(this.reader.currentBookInfo?.progress || 0)
        };
    }

    currentBookmark() {
        const { currentLocation: location, rendition } = this.reader;
        if (!location?.start?.cfi || !rendition) return null;
        const compare = (a, b) => rendition.epubcfi.compare(a, b);
        return this.marks.find(mark => mark.type === 'bookmark' && (
            mark.cfi === location.start.cfi || (location.end?.cfi &&
            compare(location.start.cfi, mark.cfi) <= 0 && compare(mark.cfi, location.end.cfi) < 0)
        ));
    }

    onLocation() {
        this.clearSelection();
        const active = !!this.currentBookmark();
        const title = active ? '移除当前页书签' : '添加当前页书签';
        this.bookmark.title = title + ' (Ctrl+D)';
        this.bookmark.setAttribute('aria-pressed', String(active));
        this.bookmark.setAttribute('aria-label', title);
        this.pageBookmark.textContent = title;
    }

    async toggleBookmark() {
        const saved = this.currentBookmark();
        if (await this.save(saved || this.newMark('bookmark'), !!saved)) {
            this.reader.showNotification(saved ? '已移除书签' : '已添加书签');
        }
    }

    async save(mark, remove = false) {
        if (!mark.cfi || !mark.bookId || mark.bookId !== this.bookId) return false;
        try {
            await this.reader.storage.writeMark(mark, remove);
            this.reader.notifyChange('marks', mark.bookId);
            if (mark.bookId !== this.bookId) return false;
            await this.reloadMarks();
            return mark.bookId === this.bookId;
        } catch (error) {
            if (mark.bookId === this.bookId) this.reader.showNotification('操作失败，请确认本书已保存到书架并检查存储空间');
            return false;
        }
    }

    editNote(mark) {
        if (!mark?.cfi) return;
        if (this.draft && this.draft.id !== mark.id && this.text.value !== (this.draft.text || '')) {
            if (!confirm('放弃尚未保存的笔记？')) return;
        }
        this.clearSelection();
        this.open('notes');
        this.draft = mark;
        this.pageNote.hidden = true;
        this.form.hidden = false;
        this.quote.textContent = mark.quote || '';
        this.quote.hidden = !mark.quote;
        this.text.value = mark.text || '';
        this.text.required = !mark.quote;
        this.form.parentElement.scrollTop = 0;
        this.text.focus();
    }

    finishEditing() {
        this.draft = null;
        this.form.hidden = true;
        this.pageNote.hidden = false;
        this.text.value = '';
        this.quote.textContent = '';
    }

    renderMarks() {
        this.onLocation();
        this.bookmarkList.replaceChildren();
        this.noteList.replaceChildren();
        for (const mark of this.marks) {
            const isNote = mark.type === 'note';
            const item = document.createElement('article');
            item.className = 'mark-item';
            const jump = document.createElement('button');
            jump.className = 'result-link';
            const title = document.createElement('small');
            title.textContent = mark.chapter + ' · ' + mark.progress + '%';
            jump.append(title);
            if (mark.quote) {
                const quote = document.createElement('blockquote');
                quote.textContent = mark.quote;
                jump.append(quote);
            }
            if (mark.text) jump.append(mark.text);
            jump.addEventListener('click', () => {
                this.reader.goTo(mark.cfi);
                this.reader.closePanel(this.panel);
            });
            item.append(jump);
            const actions = document.createElement('div');
            actions.className = 'note-actions';
            const when = document.createElement('time');
            when.textContent = new Date(mark.created).toLocaleDateString();
            actions.append(when);
            if (isNote) {
                const edit = document.createElement('button');
                edit.className = 'quiet-action';
                edit.textContent = '编辑';
                edit.addEventListener('click', () => this.editNote(mark));
                actions.append(edit);
            }
            const remove = document.createElement('button');
            remove.className = 'quiet-action';
            remove.textContent = '删除';
            remove.addEventListener('click', async () => {
                if (isNote && !confirm('删除这条笔记及其高亮？')) return;
                if (await this.save(mark, true) && this.draft?.id === mark.id) this.finishEditing();
            });
            actions.append(remove);
            item.append(actions);
            (isNote ? this.noteList : this.bookmarkList).append(item);
        }
        if (!this.bookmarkList.childElementCount) this.hint(this.bookmarkList, '点击底部的书签图标，保存当前阅读位置。');
        if (!this.noteList.childElementCount) this.hint(this.noteList, '选中正文可添加高亮和摘录，也可以直接为当前页写笔记。');
    }

    hint(container, text) {
        const hint = document.createElement('p');
        hint.className = 'tool-hint';
        hint.textContent = text;
        container.append(hint);
    }

    setFocusMode(active) {
        if (document.body.classList.contains('immersive') === active) return;
        this.reader.closePanels();
        this.reader.scheduleLayout({ resize: true });
        document.body.classList.toggle('immersive', active);
        this.exitFocus.hidden = !active;
        if (active && document.fullscreenEnabled && !document.fullscreenElement) {
            // Embedded pages and some mobile browsers only support the CSS layout.
            document.documentElement.requestFullscreen().catch(() => {});
        } else if (!active && document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        }
    }
}
