"""Batch 1 browser cases using the production-build regression harness."""
import json
import unittest

from playwright.sync_api import expect

from flows import Flows, V8_KEY, LEGACY_KEY, STAMP, click, download, envelope, raw, sample, upload


class BatchOne(unittest.TestCase):
    setUpClass = classmethod(Flows.setUpClass.__func__)
    setUp = Flows.setUp
    tearDown = Flows.tearDown
    page = Flows.page

    def test_v7_migration_cancel_competing_tabs_and_legacy_clear(self):
        old = sample()
        old['library'] = {'observations': [{'extra': None}]}
        old['materialObservation'] = {'observations': [{'extra': ''}]}
        old['materials'][0]['content'] = '第一行\r\n第二行\r第三行\n'
        original = ' \n' + json.dumps(old, ensure_ascii=False, indent=2) + '\n'
        a = self.page(original, '/data', legacy=True)
        expect(a.locator('h1')).to_have_text('待迁移的本地资料')
        self.assertEqual(download(a, '下载原件'), original)
        click(a, '暂不迁移')
        self.assertIsNone(raw(a))
        self.assertEqual(a.evaluate('k => localStorage.getItem(k)', LEGACY_KEY), original)
        self.assertEqual(a.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('cognitive-model:original:'))"), [])
        click(a, '重新读取')
        b = self.page(route='/data', context=a.context)
        expect(a.locator('h1')).to_have_text('待迁移的本地资料')
        expect(b.locator('h1')).to_have_text('待迁移的本地资料')
        click(a, '备份并迁移')
        expect(a.locator('h1')).to_have_text('数据管理')
        click(b, '备份并迁移')
        expect(b.locator('[role=alert]')).to_contain_text('写入冲突')
        committed = raw(a)
        self.assertEqual(json.loads(committed), envelope(old))
        self.assertEqual(a.evaluate('k => localStorage.getItem(k)', LEGACY_KEY), original)
        originals = a.evaluate("""() => Object.keys(localStorage).filter(k=>k.startsWith('cognitive-model:original:'))
            .map(k=>localStorage.getItem(k))""")
        self.assertEqual(originals, [original])
        # These are the old Store's write and reset operations against the old key.
        b.evaluate('k => { localStorage.setItem(k, "{}"); localStorage.removeItem(k); localStorage.setItem(k, "{}"); }',
                   LEGACY_KEY)
        a.reload()
        expect(a.locator('h1')).to_have_text('数据管理')
        self.assertEqual(download(a, '导出备份'), committed)

    def test_populated_v8_import_preview_backup_and_no_fallback(self):
        data = envelope(sample())
        data['materialObservation']['observations'].append(dict(
            id='o', title='合成观察', formation='primary', **STAMP,
        ))
        data['materialObservation']['observationMaterials'].append(dict(
            observationId='o', materialId='m1', locator='第二段', needsReview=True,
        ))
        missing_date = data['library']['materials'][0]
        del missing_date['date']
        a = self.page(route='/data')
        upload(a, data)
        expect(a.locator('.modal-message')).to_contain_text('观察材料关联：新增 1')
        expect(a.locator('.modal-message')).to_contain_text('待复核关联 1')
        click(a, '替换并导入')
        original = download(a, '导出备份')
        self.assertEqual(json.loads(original), data)
        restored = self.page(route='/data')
        upload(restored, original)
        click(restored, '替换并导入')
        self.assertEqual(download(restored, '导出备份'), original)
        restored.goto(self.url + '#/materials/m1/edit')
        expect(restored.locator('#mat-date')).to_have_value('')
        restored.locator('#mat-title').fill('保留缺省日期')
        click(restored, '保存')
        expect(restored.locator('h1')).to_have_text('保留缺省日期')
        self.assertNotIn('date', json.loads(raw(restored))['library']['materials'][0])
        a.evaluate('([k,v])=>localStorage.setItem(k,v)', [LEGACY_KEY, json.dumps(sample())])
        for damaged in ('', '{"schemaVersion":9}'):
            a.evaluate('([k,v])=>localStorage.setItem(k,v)', [V8_KEY, damaged])
            a.reload()
            expect(a.locator('h1')).to_have_text('本地资料保护模式')
            expect(a.get_by_role('button', name='备份并迁移')).to_have_count(0)
            self.assertEqual(download(a, '下载原件'), damaged)
            self.assertEqual(raw(a), damaged)


if __name__ == '__main__':
    unittest.main(argv=[__file__, 'BatchOne'], verbosity=2)
