"""Batch 2 source editing and screenshots using isolated Chromium contexts."""
import json
import os
import unittest
from pathlib import Path

from playwright.sync_api import expect

from flows import Flows, click, download, envelope, raw, sample, upload


class BatchTwo(unittest.TestCase):
    setUpClass = classmethod(Flows.setUpClass.__func__)
    setUp = Flows.setUp
    tearDown = Flows.tearDown
    page = Flows.page

    def test_minimum_and_source_roundtrip(self):
        p = self.page(sample(), '/materials/new')
        expect(p.locator('#mat-date')).to_have_value('')
        p.fill('#mat-title', '田野记录 · 河岸集市')
        p.fill('#mat-content', '上午在河岸集市进行观察。记录包含摊主的自述和现场笔记。')
        click(p, '保存材料')
        expect(p.locator('h1')).to_have_text('田野记录 · 河岸集市')
        saved = json.loads(raw(p))
        added = saved['library']['materials'][-1]
        self.assertNotIn('date', added)
        self.assertEqual(saved['materialObservation']['materialProvenance'], [])
        click(p, '编辑材料')
        p.get_by_text('来源与形成时间（可选）', exact=True).click()
        p.get_by_label('公开性').select_option('private')
        p.get_by_label('材料形成时间').select_option('approximate')
        p.get_by_label('约略描述').fill('约在春季集市开幕时')
        p.get_by_label('范围起点').fill('2025-03')
        p.get_by_text('更多来源属性', exact=True).click()
        for value in ('采访', '笔记', '直接观察', '当事人自述', '事后记录'):
            p.get_by_label(value, exact=True).check()
        p.get_by_label('记录形式').select_option('original')
        p.get_by_label('来源备注').fill('既有现场观察，也有受访者提供的信息。')
        click(p, '添加信息提供者')
        p.get_by_label('姓名或化名').fill('小河（化名）')
        for label, url in [('现场记录', 'https://example.org/a?ref=notes#one'), ('<b>备份</b>', 'https://example.org/b?q=2')]:
            click(p, '添加来源链接')
            p.get_by_label('链接地址').last.fill(url)
            p.get_by_label('链接名称').last.fill(label)
        p.get_by_role('button', name='上移', exact=True).last.click()
        for target, relation in [('m1', 'translatedFrom'), ('m2', 'excerptedFrom')]:
            click(p, '添加来源关系')
            p.get_by_label('关联材料').last.select_option(target)
            p.get_by_label('关系类型').last.select_option(relation)
        p.get_by_label('关系备注').first.fill('现场笔记的整理稿')
        evidence = os.getenv('NOEMA_B2_SCREENSHOTS')
        if evidence:
            dst = Path(evidence)
            p.set_viewport_size(dict(width=1440, height=1000))
            p.evaluate('window.scrollTo(0, 0)')
            p.screenshot(path=dst/'batch2-desktop-editor.png', full_page=True)
        p.set_viewport_size(dict(width=390, height=844))
        self.assertTrue(p.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        if evidence:
            p.evaluate('window.scrollTo(0, 0)')
            p.screenshot(path=dst/'batch2-mobile-editor.png', full_page=True)
        click(p, '保存')
        expect(p.locator('h1')).to_have_text(added['title'])
        p.reload()
        expect(p.get_by_text('约在春季集市开幕时（自 2025-03 起）')).to_be_visible()
        links = p.locator('.source-facts a')
        expect(links).to_have_text(['<b>备份</b>', '现场记录'])
        expect(links.first).to_have_attribute('rel', 'noopener noreferrer')
        expect(links.first).to_have_attribute('referrerpolicy', 'no-referrer')
        expect(links.first).to_have_attribute('target', '_blank')
        expect(links.last).to_have_attribute('href', 'https://example.org/a?ref=notes#one')
        expect(p.get_by_role('heading', name='上游来源')).to_be_visible()
        p.set_viewport_size(dict(width=390, height=844))
        expect(p.locator('h1')).to_be_visible()
        self.assertTrue(p.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        if evidence:
            p.screenshot(path=Path(evidence)/'batch2-mobile-detail.png', full_page=True)
        p.goto(self.url + '#/materials/m1')
        expect(p.get_by_role('heading', name='下游派生材料')).to_be_visible()
        p.goto(self.url + '#/data')
        backup = download(p, '导出备份')
        other = self.page(route='/data')
        upload(other, backup)
        click(other, '替换并导入')
        expect(other.locator('#app-notice')).to_contain_text('导入成功')
        self.assertEqual(json.loads(raw(other)), json.loads(backup))

    def test_historical_values_time_variants_and_validation(self):
        data = envelope(sample())
        data['library']['materials'][0].update(source='  旧来源\r\n原样  ', extra={'future': None})
        p = self.page(data, '/materials/m1/edit')
        click(p, '保存')
        expect(p.get_by_role('button', name='编辑材料', exact=True)).to_be_visible()
        self.assertEqual(json.loads(raw(p))['library']['materials'][0], data['library']['materials'][0])
        variants = [
            ('unknown', {}, {'kind': 'unknown'}),
            ('calendar', {'日历日期': '2025'}, {'kind': 'calendar', 'value': '2025'}),
            ('calendar', {'日历日期': '2025-03'}, {'kind': 'calendar', 'value': '2025-03'}),
            ('calendar', {'日历日期': '2025-03-08'}, {'kind': 'calendar', 'value': '2025-03-08'}),
            ('range', {'范围起点': '2025', '范围终点': '2026-03'}, {'kind': 'range', 'start': '2025', 'end': '2026-03'}),
            ('range', {'范围起点': '', '范围终点': '2026-03'}, {'kind': 'range', 'end': '2026-03'}),
            ('', {}, None),
        ]
        for kind, fields, result in variants:
            click(p, '编辑材料')
            p.get_by_text('来源与形成时间（可选）', exact=True).click()
            p.get_by_label('材料形成时间').select_option(kind)
            for label, value in fields.items():
                p.get_by_label(label).fill(value)
            click(p, '保存')
            expect(p.get_by_role('button', name='编辑材料', exact=True)).to_be_visible()
            p.reload()
            self.assertEqual(json.loads(raw(p))['materialObservation']['materialProvenance'][0].get('formedAt'), result)
        click(p, '编辑材料')
        p.get_by_text('来源与形成时间（可选）', exact=True).click()
        click(p, '添加来源链接')
        before = raw(p)
        for url in ('javascript:alert(1)', 'https://user@example.org/', 'https://example.org/a\nb'):
            p.get_by_label('链接地址').fill(url)
            click(p, '保存')
            expect(p.get_by_role('alert')).to_contain_text('materialProvenance')
            self.assertEqual(raw(p), before)
        p.get_by_role('button', name='移除来源链接').click()
        click(p, '添加来源关系')
        p.get_by_label('关联材料').select_option('m2')
        p.get_by_label('关系备注').fill('建立关系')
        click(p, '保存')
        click(p, '编辑材料')
        p.get_by_text('来源与形成时间（可选）', exact=True).click()
        p.get_by_label('关系备注').fill('改写关系')
        click(p, '保存')
        expect(p.get_by_text('改写关系')).to_be_visible()
        click(p, '编辑材料')
        p.get_by_text('来源与形成时间（可选）', exact=True).click()
        p.get_by_role('button', name='移除来源关系').click()
        click(p, '保存')
        expect(p.get_by_role('button', name='编辑材料', exact=True)).to_be_visible()
        self.assertEqual(json.loads(raw(p))['materialObservation']['materialRelations'], [])

    def test_source_conflict_and_delete_confirmation(self):
        value = envelope(sample())
        layer = value['materialObservation']
        layer['materialProvenance'] = [{'materialId':'m1', 'notes':'原来源'}]
        layer['materialRelations'] = [{'fromMaterialId':'m1','toMaterialId':'m2','kind':'translatedFrom'}]
        a = self.page(value, '/materials/m1/edit')
        a.get_by_text('来源与形成时间（可选）', exact=True).click()
        a.get_by_text('更多来源属性', exact=True).click()
        a.get_by_label('来源备注').fill('保留我的草稿')
        b = self.page(route='/materials/m1/edit', context=a.context)
        b.get_by_text('来源与形成时间（可选）', exact=True).click()
        b.get_by_text('更多来源属性', exact=True).click()
        b.get_by_label('来源备注').fill('另一标签页已保存')
        click(b, '保存')
        expect(b.get_by_role('button', name='编辑材料', exact=True)).to_be_visible()
        click(a, '保存')
        expect(a.get_by_role('alert')).to_contain_text('写入冲突')
        expect(a.get_by_label('来源备注')).to_have_value('保留我的草稿')
        a.get_by_role('navigation', name='工作空间').get_by_role('link', name='全局搜索').click()
        click(a, '保留草稿并搜索')
        click(a, '关闭搜索')
        expect(a.locator('.editor-note')).to_contain_text('草稿待核对')
        draft = json.loads(download(a, '下载待核对草稿'))
        self.assertEqual(draft['input']['sources']['provenance']['notes'], '保留我的草稿')
        self.assertEqual(draft['originalReferences'][0]['sources']['provenance']['notes'], '原来源')
        click(b,'删除材料')
        expect(b.get_by_role('dialog')).to_contain_text('将解除 1 条来源关系')
        click(b,'删除')
        expect(b).to_have_url(self.url + '#/materials')
        current = json.loads(raw(b))
        self.assertEqual([m['id'] for m in current['library']['materials']], ['m2'])
        self.assertEqual(current['materialObservation']['materialProvenance'], [])
        self.assertEqual(current['materialObservation']['materialRelations'], [])


if __name__ == '__main__':
    unittest.main(argv=[__file__, 'BatchTwo'], verbosity=2)
