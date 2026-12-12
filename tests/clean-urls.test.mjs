import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const script = read('assets/clean-url.js');
const origin = 'https://shinojomoto.com';

function visit(href) {
    const location = new URL(href);
    const state = { scroll: 42 };
    const replacements = [];
    const history = {
        state,
        replaceState(saved, _, url) {
            assert.equal(saved, state);
            replacements.push(url.href);
        }
    };
    vm.runInNewContext(script, { location, history, URL });
    return replacements;
}

test('old bookmarks keep the photo, guide filters and fragments', () => {
    for (const [before, after] of [
        ['/index.html#site-links', '/#site-links'],
        ['/climbing.html?photo=fitz_roy.jpg', '/climbing?photo=fitz_roy.jpg'],
        ['/ltpo.html#card%2Babc', '/ltpo#card%2Babc'],
        ['/vanlife-power-planner/index.html#plan=abc+/=', '/vanlife-power-planner/#plan=abc+/='],
        ['/where2climb/destination.html?id=smith-rock&q=a%20b', '/where2climb/destination?id=smith-rock&q=a%20b'],
    ]) {
        assert.deepEqual(visit(origin + before), [origin + after]);
        assert.deepEqual(visit(origin + after), []);
    }
    assert.deepEqual(visit('file:///tmp/index.html'), []);
});

test('navigation and published metadata point to clean URLs', () => {
    const pages = ['index.html', 'climbing.html', 'ltpo.html', 'ltpo/manage/index.html',
        'vanlife-power-planner/index.html', 'where2climb/index.html', 'where2climb/destination.html',
        'map.html', 'photomap.html'];
    for (const path of pages) {
        const html = read(path);
        assert.match(html, /src="\/assets\/clean-url\.js"/, path);
        for (const [, target] of html.matchAll(/(?:href|property="og:url" content)="([^"]+)"/g)) {
            if (target.startsWith('#')) continue;
            const url = new URL(target, origin + '/' + path);
            if (url.origin === origin) assert.ok(!url.pathname.endsWith('.html'), path + ': ' + target);
        }
    }
    for (const path of ['sitemap.xml', 'llms.txt', 'combined-map.html', 'about.html', 'projects.html']) {
        assert.doesNotMatch(read(path), /\.html\b/, path);
    }
});
