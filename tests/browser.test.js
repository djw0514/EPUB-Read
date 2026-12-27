// Runs local Chrome/Chromium/Edge against generated fixtures; no npm dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { exerciseReader, verifyReload } = require('./browser-cases');

const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const executable = [
    process.env.BROWSER_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(candidate => candidate && fs.existsSync(candidate));

function captureBrowserErrors() {
    window.testErrors = [];
    window.addEventListener('error', event => window.testErrors.push(event.message));
    window.addEventListener('unhandledrejection', event => window.testErrors.push(String(event.reason)));
    const original = console.error;
    console.error = (...args) => { window.testErrors.push(args.map(String).join(' ')); original.apply(console, args); };
}

async function runHttpChecks(exerciseSource, reloadSource, reportUrl) {
    const report = data => fetch(reportUrl, { method: 'POST', body: JSON.stringify(data) });
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width:390px;height:844px;border:0';
    document.body.append(frame);
    const open = () => new Promise(resolve => {
        frame.onload = resolve;
        frame.src = '/index.html?test=' + Date.now();
    });
    const checkErrors = () => {
        if (frame.contentWindow.testErrors.length) throw new Error(frame.contentWindow.testErrors.join('\n'));
    };
    try {
        await open();
        const expected = await frame.contentWindow.eval('(' + exerciseSource + ')()');
        checkErrors();
        await report({ stage: 'v3 migration, transaction rollback, bad imports, reflow, seeking, search, highlights, notes and immersive mode' });
        await open();
        await frame.contentWindow.eval('(' + reloadSource + ')(' + JSON.stringify(expected) + ')');
        checkErrors();
        await report({ stage: 'reload, reading position, settings, index cache, lazy covers, bookmark and note persistence' });
        for (const width of [320, 375, 390, 768, 1280]) {
            frame.style.width = width + 'px';
            await new Promise(resolve => setTimeout(resolve, 120));
            const buttons = [...frame.contentDocument.querySelectorAll('.toolbar button, .reader-footer button, #progress')];
            if (!buttons.every(button => {
                const box = button.getBoundingClientRect();
                return box.left >= 0 && box.right <= frame.contentWindow.innerWidth && box.width >= 32;
            })) throw new Error('Toolbar overflows at width ' + width);
        }
        checkErrors();
        await report({ stage: 'toolbar and reading controls at 320, 375, 390, 768 and 1280 px' });
        const other = document.createElement('iframe');
        other.style.cssText = 'position:fixed;top:0;left:0;width:390px;height:844px;border:0';
        document.body.append(other);
        await new Promise(resolve => { other.onload = resolve; other.src = '/index.html'; });
        const a = frame.contentWindow.epubReader, b = other.contentWindow.epubReader;
        await b.bookshelfReady;
        const waitFor = async (predicate, description) => {
            for (let i = 0; i < 100; i++) {
                if (predicate()) return;
                await new Promise(resolve => setTimeout(resolve, 30));
            }
            throw new Error(description + ' ' + JSON.stringify([a, b].map(r => r.bookshelf.map(book => book.id))));
        };
        const sample = await a.loadBookData(a.bookshelf[0]);
        const create = (reader, id) => reader.addToBookshelf({
            id, title: id, fileName: id + '.epub', lastRead: new Date().toISOString()
        }, sample);
        await Promise.all([create(a, 'A'), create(b, 'B')]);
        await waitFor(() => a.bookshelf.length === 3 && b.bookshelf.length === 3, 'Concurrent imports must be visible to both readers');
        await b.storage.writeMark({ bookId: 'A', id: 'note', type: 'note', text: 'sample' });
        await a.removeFromBookshelf('A');
        await waitFor(() => b.bookshelf.length === 2, 'Delete must propagate to the other reader');
        const ids = (await b.storage.readShelf()).map(book => book.id);
        if (ids.includes('A') || !ids.includes('B') || !ids.includes(expected.id)) throw new Error('Unrelated bookshelf entries must survive');
        if ((await b.storage.readMarks('A')).length || await a.storage.get('bookFiles', 'A')) throw new Error('Deleting a book left orphan records');
        if (!await a.storage.get('bookFiles', 'B')) throw new Error('Deleting a book affected another reader');
        await b.removeFromBookshelf('B');
        await waitFor(() => a.bookshelf.length === 1, 'Both readers must converge after deletion');
        await report({ stage: 'two concurrent readers, shelf synchronization and deletion cleanup' });

        await b.storage.transaction(['shelf', 'covers'], 'readwrite', tx => {
            for (let i = 0; i < 300; i++) {
                const key = 'sample-' + i;
                tx.objectStore('shelf').put({ key, info: { id: key, title: key, fileName: key, coverStored: true } });
                tx.objectStore('covers').put({ id: key, data: expected.cover });
            }
        });
        const batches = [];
        const readCovers = b.storage.readCovers.bind(b.storage);
        b.storage.readCovers = keys => { batches.push(keys.length); return readCovers(keys); };
        await b.refreshShelf();
        if (batches.length || b.bookshelfList.querySelector('.bookshelf-item')) throw new Error('The hidden shelf loaded covers');
        b.bookshelfBtn.click();
        if (batches.length !== 1 || batches[0] > 16 || b.bookshelfList.childElementCount > 16) throw new Error('Shelf did not limit initial rendering');
        b.bookshelfList.scrollTop = b.bookshelfList.scrollHeight;
        await waitFor(() => b.bookshelfList.childElementCount === 32, 'Scrolling should append another page');
        b.shelfSearch.value = 'sample-299';
        b.shelfSearch.dispatchEvent(new Event('input'));
        if (b.bookshelfList.childElementCount !== 1 || !b.bookshelfList.textContent.includes('sample-299')) throw new Error('Shelf filtering failed');
        checkErrors();
        if (other.contentWindow.testErrors.length) throw new Error(other.contentWindow.testErrors.join('\n'));
        await report({ stage: '300 additional books, hidden shelf without cover reads, lazy batches and filtering', done: true });
    } catch (error) { await report({ error: error.stack || String(error) }); }
}

async function runFileChecks(exerciseSource, reloadSource, reportUrl) {
    const report = data => fetch(reportUrl, { method: 'POST', body: JSON.stringify(data) });
    try {
        const saved = sessionStorage.getItem('browser-test-expected');
        if (!saved) {
            const expected = await eval('(' + exerciseSource + ')()');
            if (window.testErrors.length) throw new Error(window.testErrors.join('\n'));
            sessionStorage.setItem('browser-test-expected', JSON.stringify(expected));
            location.reload();
            return;
        }
        await eval('(' + reloadSource + ')(' + saved + ')');
        if (window.testErrors.length) throw new Error(window.testErrors.join('\n'));
        await report({ stage: 'file:// local scripts, import, migration, covers and reload persistence', done: true });
    } catch (error) { await report({ error: error.stack || String(error) }); }
}

async function run() {
    assert.ok(executable, 'Set BROWSER_PATH to a local Chrome, Chromium or Edge executable');
    let reportHandler, reportUrl;
    const baseHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const instrumented = baseHtml.replace('<head>', '<head><script>(' + captureBrowserErrors.toString() + ')()</script>');
    const sources = [exerciseReader.toString(), verifyReload.toString()];
    const routes = new Set(['styles.css', ...Array.from(baseHtml.matchAll(/<script src="([\w./-]+\.js)"/g), match => match[1])]);
    const server = http.createServer((request, response) => {
        const route = request.url.split('?')[0];
        if (route === '/report') {
            let body = '';
            request.on('data', chunk => { body += chunk; });
            request.on('end', () => {
                response.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
                response.end();
                try { reportHandler?.(JSON.parse(body)); }
                catch (error) { reportHandler?.({ error: String(error) }); }
            });
            return;
        }
        if (route === '/runner') {
            response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            response.end('<!doctype html><body><script>(' + runHttpChecks.toString() + ')(...' + JSON.stringify([...sources, reportUrl]) + ')</script>');
            return;
        }
        if (route === '/index.html') {
            response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            response.end(instrumented);
            return;
        }
        const file = route.slice(1);
        if (!routes.has(file)) { response.writeHead(404); response.end(); return; }
        response.writeHead(200, { 'Content-Type': file.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8' });
        response.end(fs.readFileSync(path.join(root, file)));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    reportUrl = origin + '/report';
    try {
        for (const mode of ['http', 'file']) {
            const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'epub-reader-tests-'));
            let browser, timer;
            let browserLog = '';
            try {
                let url = origin + '/runner';
                if (mode === 'file') {
                    const testPage = path.join(profile, 'offline.html');
                    const base = '<base href="' + pathToFileURL(root + path.sep).href + '">';
                    const bootstrap = '<script>window.addEventListener("DOMContentLoaded",()=>(' + runFileChecks.toString() + ')(...' + JSON.stringify([...sources, reportUrl]) + '));</script>';
                    fs.writeFileSync(testPage, instrumented.replace('<head>', '<head>' + base).replace('</body>', bootstrap + '</body>'));
                    url = pathToFileURL(testPage).href;
                }
                await new Promise((resolve, reject) => {
                    reportHandler = report => {
                        if (report.error) reject(new Error(report.error));
                        else {
                            if (report.stage) console.log('Passed: ' + report.stage);
                            if (report.done) resolve();
                        }
                    };
                    timer = setTimeout(() => reject(new Error(mode + ' browser checks timed out')), 45000);
                    browser = spawn(executable, [
                        '--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-component-update',
                        '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--window-size=1280,900',
                        '--remote-debugging-port=0', '--user-data-dir=' + profile, url
                    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
                    browser.stderr.on('data', chunk => { browserLog = (browserLog + chunk).slice(-3000); });
                    browser.on('error', reject);
                    browser.on('exit', code => reject(new Error('Browser exited before reporting results: ' + code + '\n' + browserLog)));
                });
            } finally {
                clearTimeout(timer);
                reportHandler = null;
                browser?.kill();
                await sleep(500);
                const resolved = path.resolve(profile);
                assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('epub-reader-tests-'));
                fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
            }
        }
        console.log('Browser tests passed');
    } finally { server.close(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
