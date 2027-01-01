"""Measure a populated production build in an isolated Chromium context."""
import json
import unittest

from playwright.sync_api import expect
from batch4_flows import BatchFour, fixture
from flows import V8_KEY


class ArchivePerformance(unittest.TestCase):
    setUpClass = classmethod(BatchFour.setUpClass.__func__)
    setUp = BatchFour.setUp
    tearDown = BatchFour.tearDown
    page = BatchFour.page

    def test_archive_render_search_picker_serialization_and_storage(self):
        for size in (300, 1500):
            data = fixture()
            library, layer = data['library'], data['materialObservation']
            primary = layer['observations'][0]
            material = library['materials'][0]
            for n in range(size):
                key = f'{n:04}'
                library['materials'].append({**material, 'id': 'perf-m-' + key,
                    'title': '材料样本 ' + key, 'content': '合成正文 · ' * 18})
                layer['observations'].append({**primary, 'id': 'perf-o-' + key,
                    'title': '观察样本 ' + key, 'description': '仅用于性能测量 ' + key})
                layer['observationMaterials'].append(dict(observationId='perf-o-' + key, materialId='perf-m-' + key))
            p = self.page(data, '/observations')
            result = p.evaluate("""key => {
                const raw = localStorage.getItem(key);
                const restored = JSON.parse(raw);
                const parseStarted = performance.now();
                JSON.parse(raw);
                const parseMs = performance.now() - parseStarted;
                const stringifyStarted = performance.now();
                JSON.stringify(restored);
                const stringifyMs = performance.now() - stringifyStarted;
                // Probe additional same-origin capacity with a separate disposable key.
                let low = 0, high = 8 * 1024 * 1024;
                const probe = 'noema-performance-disposable';
                try {
                    while (low + 1 < high) {
                        const mid = Math.floor((low + high) / 2);
                        try { localStorage.setItem(probe, 'x'.repeat(mid)); low = mid; }
                        catch (err) { if (err.name !== 'QuotaExceededError') throw err; high = mid; }
                    }
                } finally { localStorage.removeItem(probe); }
                return { rawCodeUnits: raw.length, utf8Bytes: new TextEncoder().encode(raw).length, parseMs, stringifyMs,
                  remainingAsciiUnits: low, rejectedAt: high, firstPaintedRows: document.querySelectorAll('.observation-row').length,
                  domContentLoadedMs: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd,
                  preserved: localStorage.getItem(key) === raw };
            }""", V8_KEY)
            self.assertTrue(result['preserved'])
            self.assertEqual(result['firstPaintedRows'],20)
            result['listSearchMs'] = p.get_by_role('searchbox', name='搜索观察标题或描述').evaluate(
                """input => { const t = performance.now(); input.value = '观察样本 0299';
                    input.dispatchEvent(new Event('input', {bubbles: true})); return performance.now()-t }""")
            expect(p.locator('.observation-row')).to_have_count(1)
            p.goto(self.url + '#/research/new')
            result['pickerOpenMs'] = p.get_by_text('选择观察',exact=False).evaluate(
                """summary => { const t = performance.now(); summary.parentElement.open = true;
                    const details = summary.parentElement;
                    return new Promise(resolve => details.addEventListener('toggle', () => requestAnimationFrame(() => resolve(performance.now()-t)), {once:true})); }""")
            result['observationPickerSearchMs'] = p.get_by_label('搜索观察').evaluate(
                """input => { const t = performance.now(); input.value = '观察样本 0299';
                    input.dispatchEvent(new Event('input', {bubbles:true})); return performance.now()-t }""")
            expect(p.locator('.observation-picker-result')).to_have_count(1)
            result['materialPickerSearchMs'] = p.get_by_label('搜索材料').evaluate(
                """input => { const t = performance.now(); input.value = '材料样本 0299';
                    input.dispatchEvent(new Event('input', {bubbles:true})); return performance.now()-t }""")
            material_picker = p.locator('.material-picker-wrap').filter(has=p.get_by_label('搜索材料', exact=True))
            expect(material_picker.locator('.material-picker-row')).to_have_count(1)
            p.goto(self.url + '#/materials/m1/edit')
            p.get_by_text('来源与形成时间（可选）', exact=True).click()
            p.get_by_role('button', name='添加来源关系', exact=True).click()
            relation_search = p.get_by_label('搜索关联材料')
            result['sourceRelationSearchMs'] = relation_search.evaluate(
                """input => { const t = performance.now(); input.value = '材料样本 0299';
                    input.dispatchEvent(new Event('input', {bubbles:true})); return performance.now()-t }""")
            p.get_by_label('关联材料', exact=True).select_option('perf-m-0299')
            relation_search.fill('材料样本 0000')
            expect(p.get_by_label('关联材料', exact=True)).to_have_value('perf-m-0299')
            print('B4_PERF ' +json.dumps({'chromium': self.browser.version, 'viewport':p.viewport_size,
                  'observations':len(layer['observations']), 'materials':len(library['materials']),
                  'basisEdges':len(layer['observationMaterials']), **result}), flush=True)


if __name__ == '__main__':
    unittest.main(argv=[__file__, 'ArchivePerformance'], verbosity=2)
