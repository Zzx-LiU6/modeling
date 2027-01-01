"""Release-candidate fixes against isolated synthetic browser archives."""
import json
import unittest
from urllib.parse import quote

from playwright.sync_api import expect

from batch4_flows import fixture
from flows import Flows, click, download, raw, upload


class ReleaseCandidate(unittest.TestCase):
    setUpClass = classmethod(Flows.setUpClass.__func__)
    setUp = Flows.setUp
    tearDown = Flows.tearDown
    page = Flows.page
    hold_next_lock = Flows.hold_next_lock

    def test_rc01_and_rc05_source_states_and_observation_only_copy(self):
        data = fixture()
        original = data['library']['analyses'][0]
        data['library']['analyses'] = [
            dict(original, id=key, title=title, evidence=[], materialIds=materials)
            for key, title, materials in [('material', '仅材料研究', ['m1']), ('obs', '仅观察研究', []),
                                          ('mixed', '混合研究', ['m1']), ('none', '无来源研究', [])]
        ]
        data['materialObservation']['researchObservations'] = [
            dict(analysisId='obs', observationId='lost'), dict(analysisId='mixed', observationId='a')]
        p = self.page(data, '/research')
        before = raw(p)
        p.locator('.catalog-filters summary').first.click()
        for label, title in [('仅引用材料', '仅材料研究'), ('仅引用观察', '仅观察研究'),
                             ('混合引用', '混合研究'), ('无关联来源', '无来源研究')]:
            button = p.locator('[data-filter=sources]').get_by_role('button', name=label, exact=True)
            button.click()
            expect(p.locator('.rl-card-title')).to_have_text([title])
            button.click()
        p.goto(self.url + '#/analysis/obs')
        expect(p.get_by_role('heading', name='引用观察')).to_be_visible()
        expect(p.locator('.research-detail-hint')).to_contain_text('已保存观察引用，尚未记录认知功能证据')
        expect(p.locator('.research-detail-hint')).not_to_contain_text('材料')
        expect(p.get_by_text('依据缺失', exact=True)).to_be_visible()
        self.assertEqual(raw(p), before)

    def test_rc02_identical_research_labels_require_distinct_id_authorizations(self):
        data = fixture()
        for key in ('study-a', 'study-b'):
            data['library']['analyses'].append(dict(data['library']['analyses'][0], id=key, title='同名研究'))
            data['materialObservation']['researchObservations'].append(dict(analysisId=key, observationId='lost'))
        p = self.page(data, '/observations/lost')
        p.set_viewport_size(dict(width=390, height=844))
        p.get_by_text('高级操作', exact=True).press('Enter')
        opener = p.get_by_role('button', name='删除观察')
        opener.press('Enter')
        dialog = p.get_by_role('dialog', name='确认删除观察')
        before = raw(p)
        first = dialog.get_by_role('checkbox', name='记录 ID study-a', exact=False)
        second = dialog.get_by_role('checkbox', name='记录 ID study-b', exact=False)
        expect(dialog).to_contain_text('小林')
        first.press('Space')
        expect(first).to_be_checked()
        expect(second).not_to_be_checked()
        expect(dialog.get_by_role('button', name='删除观察')).to_be_disabled()
        self.assertEqual(raw(p), before)
        p.keyboard.press('Escape')
        expect(opener).to_be_focused()
        opener.press('Enter')
        expect(first).not_to_be_checked()
        first.check()
        second.check()
        dialog.get_by_role('button', name='删除观察').click()
        expect(p).to_have_url(self.url + '#/observations')
        stored = json.loads(raw(p))
        self.assertEqual(stored['materialObservation']['researchObservations'], [])
        self.assertEqual(stored['library']['analyses'], data['library']['analyses'])

    def test_rc03_person_delete_review_preview_expires_and_matches_commit(self):
        data = fixture()
        data['materialObservation']['researchObservations'] = [dict(analysisId='legacy', observationId='d')]
        p = self.page(data, '/person/p')
        def open_confirmation():
            p.locator('.record-actions summary').click()
            click(p, '删除人物')
            return p.get_by_role('dialog', name='删除人物')
        dialog = open_confirmation()
        for message in ('解除 1 条观察人物关联', '现场基础观察', '3 条下游综合观察', '1 条引用这些下游观察的研究', '材料、观察及研究均保留'):
            expect(dialog).to_contain_text(message)
        other = self.page(route='/observations/a/edit', context=p.context)
        other.locator('#observation-title').fill('依赖已变化')
        click(other, '保存')
        expect(other.locator('h1')).to_have_text('依赖已变化')
        before = raw(other)
        dialog.get_by_role('button', name='删除', exact=True).click()
        expect(p.get_by_role('alert')).to_contain_text('操作冲突')
        self.assertEqual(raw(p), before)
        p.reload()
        dialog = open_confirmation()
        expect(dialog).to_contain_text('依赖已变化')
        dialog.get_by_role('button', name='删除', exact=True).click()
        expect(p).to_have_url(self.url + '#/people')
        saved = json.loads(raw(p))
        layer = saved['materialObservation']
        self.assertEqual(layer['observationPeople'], [])
        self.assertEqual(len(layer['observations']), 5)
        self.assertEqual(len(saved['library']['materials']), 3)
        self.assertIsNone(saved['library']['analyses'][0]['subjectPersonId'])
        self.assertEqual(layer['researchObservations'], data['materialObservation']['researchObservations'])
        p.goto(self.url + '#/analysis/legacy')
        expect(p.get_by_text('待复核', exact=True)).to_be_visible()

    def test_rc04_invalid_import_preserves_main_and_legacy_gap_round_trips(self):
        data = fixture()
        gap = data['materialObservation']['observations'][-1]['basisGaps'][0]
        valid_id = '缺口😀 /?#%&='
        gap['gapId'] = valid_id
        p = self.page(fixture(), '/data')
        before = raw(p)
        gap['gapId'] = '\ud800'
        upload(p, json.dumps(data))
        expect(p.get_by_role('alert')).to_contain_text('gapId 包含无效 Unicode 字符')
        expect(p.get_by_role('dialog')).to_have_count(0)
        self.assertEqual(raw(p), before)
        gap['gapId'] = valid_id
        upload(p, data)
        click(p, '替换并导入')
        expect(p.locator('#app-notice')).to_contain_text('导入成功')
        backup = download(p, '导出备份')
        self.assertEqual(json.loads(backup), json.loads(raw(p)))
        other = self.page(route='/data')
        upload(other, backup)
        click(other, '替换并导入')
        expect(other.locator('#app-notice')).to_contain_text('导入成功')
        self.assertEqual(json.loads(raw(other)), json.loads(backup))
        other.goto(self.url + '#/observations/lost')
        expect(other.locator('h1')).to_have_text('无材料的历史观察')
        repair = other.get_by_role('link', name='修复此缺口')
        expect(repair).to_have_attribute('href', '#/observations/lost/edit?repair=' + quote(valid_id, safe=''))
        repair.click()
        expect(other.locator('h1')).to_have_text('修复依据缺口')


    def test_rc06_material_write_is_visible_only_after_commit(self):
        p = self.page(fixture(), '/materials/m1/edit')
        p.get_by_text('来源与形成时间（可选）', exact=True).click()
        click(p, '添加来源关系')
        p.get_by_label('关联材料', exact=True).select_option('m2')
        p.get_by_label('关系备注').fill('等提交后再读取')
        before = raw(p)
        self.hold_next_lock(p)
        click(p, '保存')
        p.wait_for_function('typeof window.releaseLock === "function"')
        self.assertEqual(raw(p), before)
        p.evaluate('window.releaseLock()')
        expect(p.get_by_role('button', name='编辑材料', exact=True)).to_be_visible()
        saved = json.loads(raw(p))
        self.assertEqual(saved['materialObservation']['materialRelations'][0]['note'], '等提交后再读取')


if __name__ == '__main__':
    unittest.main(argv=[__file__, 'ReleaseCandidate'], verbosity=2)
