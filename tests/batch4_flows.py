"""Browser coverage for the V2.2 observation and research workflow."""
import json
import os
import unittest
from pathlib import Path

from playwright.sync_api import expect

from flows import Flows, STAMP, click, download, envelope, raw, sample, upload


def fixture():
    data = envelope(sample())
    library = data['library']
    library['materials'].append({**library['materials'][0], 'id': 'm3', 'title': '备用材料'})
    layer = data['materialObservation']
    for id_, title, formation in [('a', '现场基础观察', 'primary'), ('b', '路径乙', 'derived'),
                                   ('c', '路径丙', 'derived'), ('d', '归纳总览', 'derived'),
                                   ('lost', '无材料的历史观察', 'primary')]:
        person_fields = dict(basisGaps=[dict(gapId='g', basisKind='material', cause='unlinked',
                                           recordedAt=STAMP['createdAt'])]) if id_ == 'lost' else {}
        layer['observations'].append(dict(id=id_, title=title, formation=formation,
                                           description=title + '的上下文', **STAMP, **person_fields))
    layer['observationMaterials'] = [dict(observationId='a', materialId='m1', locator='00:14'),
                                     dict(observationId='a', materialId='m2', locator='第 3 段')]
    layer['observationPeople'] = [dict(observationId='a', personId='p')]
    layer['observationRelations'] = [dict(fromObservationId=f, toObservationId=t, kind='derivedFrom')
                                     for f, t in [('b','a'),('c','a'),('d','b'),('d','c')]]
    library['analyses'] = [dict(id='legacy', subjectPersonId='p', subjectLabel='小林',
        title='历史研究', materialIds=[], traits=[], evidence=[dict(function='Ti', direction='support', strength=3)], **STAMP)]
    return data


class BatchFour(unittest.TestCase):
    setUpClass = classmethod(Flows.setUpClass.__func__)
    setUp = Flows.setUp
    tearDown = Flows.tearDown
    page = Flows.page
    hold_next_lock = Flows.hold_next_lock
    delay_r01_travel = Flows.delay_r01_travel
    prepare_r01_paste = Flows.prepare_r01_paste
    attempt_r01_paste = Flows.attempt_r01_paste

    def test_material_entry_minimum_sources_create_and_attach_observation(self):
        p = self.page(sample(), '/materials/new')
        p.fill('#mat-title', '溪边访谈')
        p.fill('#mat-content', '保留原话，不自动生成观察。')
        click(p, '保存材料')
        expect(p.locator('h1')).to_have_text('溪边访谈')
        material_url = p.url
        click(p, '编辑材料')
        p.get_by_text('来源与形成时间（可选）', exact=True).click()
        for text in ('first', 'second'):
            click(p, '添加来源链接')
            p.get_by_label('链接地址').last.fill('https://example.test/' + text)
        click(p, '保存')
        expect(p.locator('.source-links a')).to_have_count(2)
        p.get_by_role('link', name='＋ 创建基础观察').click()
        expect(p.locator('#observation-title')).to_have_value('')
        expect(p.locator('#observation-description')).to_have_value('')
        expect(p.get_by_text('溪边访谈', exact=True)).to_be_visible()
        p.fill('#observation-title', '访谈发现')
        p.get_by_label('人工原文定位').fill('开头段落')
        p.get_by_text('人物、时间与情境（可选）', exact=True).click()
        click(p, '小林')
        click(p, '保存观察')
        expect(p.locator('h1')).to_have_text('访谈发现')
        created_url = p.url
        p.goto(self.url + '#/materials/m2')
        p.get_by_role('link', name='关联已有基础观察').click()
        p.get_by_label('搜索观察').fill('访谈')
        p.get_by_role('checkbox', name='访谈发现').check()
        p.get_by_label('人工原文定位').fill('字幕 11 秒')
        click(p, '保存关联')
        expect(p).to_have_url(created_url)
        expect(p.locator('.observation-basis')).to_contain_text('字幕 11 秒')
        p.goto(self.url + '#/person/p')
        p.get_by_role('link', name='访谈发现').click()
        expect(p.locator('h1')).to_have_text('访谈发现')
        self.assertTrue(material_url.endswith(json.loads(raw(p))['library']['materials'][-1]['id']))

    def test_list_navigation_mobile_creation_and_diamond_trace(self):
        p = self.page(fixture(), '/observations')
        self.assertEqual(p.get_by_role('navigation', name='工作空间').get_by_role('link', name='材料库').get_attribute('aria-current'), 'location')
        screenshots = os.environ.get('NOEMA_B4_SCREENSHOTS')
        if screenshots:
            p.set_viewport_size(dict(width=1440, height=950))
            p.screenshot(path=Path(screenshots)/'desktop-observation-list.png', full_page=True)
        search = p.get_by_role('searchbox', name='搜索观察标题或描述')
        search.fill('现场')
        sort = p.get_by_label('排序')
        sort.select_option('2')
        p.locator('.catalog-filters summary').first.click()
        p.locator('[data-filter=formation]').get_by_role('button', name='基础观察').click()
        p.get_by_role('link', name='原始材料', exact=True).click()
        material_search = p.get_by_role('searchbox', name='搜索标题、正文、来源、人物或标签')
        material_search.fill('m1')
        p.get_by_role('link', name='观察记录', exact=True).click()
        expect(search).to_have_value('现场')
        expect(sort).to_have_value('2')
        expect(p.locator('.observation-row')).to_have_count(1)
        p.go_back()
        expect(material_search).to_have_value('m1')
        p.go_forward()
        expect(search).to_have_value('现场')
        p.set_viewport_size(dict(width=390, height=844))
        p.get_by_role('link', name='＋ 新建观察').click()
        p.fill('#observation-title', '移动归纳')
        p.get_by_label('形成方式').select_option('derived')
        p.get_by_label('搜索观察').fill('路径')
        p.get_by_role('checkbox', name='路径乙').check()
        p.get_by_label('搜索观察').fill('丙')
        p.get_by_role('checkbox', name='路径丙').check()
        p.get_by_text('选择依据观察', exact=True).click()
        p.get_by_text('选择依据观察', exact=True).click()
        p.get_by_label('观察范围').select_option('selected')
        expect(p.locator('.observation-selected button')).to_have_count(2)
        p.get_by_label('搜索观察').fill('')
        expect(p.locator('.observation-picker-result input:checked')).to_have_count(2)
        click(p, '保存观察')
        expect(p.locator('h1')).to_have_text('移动归纳')
        p.get_by_text('展开底层材料追溯').click()
        expect(p.locator('.observation-trace')).to_contain_text('去重后的底层基础观察 1 条 · 底层材料 2 份')
        self.assertTrue(p.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        if screenshots:
            p.evaluate('window.scrollTo(0,0)')
            p.screenshot(path=Path(screenshots)/'mobile-observation.png', full_page=True)
        p.goto(self.url + '#/observations/%')
        expect(p.get_by_role('link', name='返回观察记录')).to_be_visible()

    def test_review_gap_repair_conversion_and_explicit_unlinks(self):
        p = self.page(fixture(), '/materials/m1/edit')
        p.fill('#mat-content', '更新材料正文')
        click(p, '保存')
        expect(p.get_by_role('button', name='编辑材料', exact=True)).to_be_visible()
        p.goto(self.url + '#/observations/d')
        expect(p.locator('.observation-basis')).to_contain_text('待复核')
        p.goto(self.url + '#/observations/a')
        click(p, '确认复核：m1')
        click(p, '确认复核')
        expect(p.locator('.observation-basis')).not_to_contain_text('此边待复核')
        for id_ in ('m1', 'm2'):
            p.goto(self.url + '#/materials/' + id_)
            click(p, '删除材料')
            click(p, '删除')
            expect(p.locator('h1')).to_have_text('材料库')
            p.goto(self.url + '#/observations/a')
            expect(p.locator('.observation-basis')).to_contain_text('依据不完整' if id_ == 'm1' else '依据缺失')
        p.get_by_role('link', name='修复此缺口').first.click()
        p.get_by_role('checkbox', name='备用材料').check()
        p.get_by_label('人工原文定位').fill('第 5 页')
        click(p, '修复缺口')
        expect(p.locator('.observation-basis')).to_contain_text('第 5 页')
        click(p, '缩小依据范围')
        click(p, '确认缩小范围')
        expect(p.locator('.observation-basis')).to_contain_text('依据齐全')
        p.goto(self.url + '#/observations/b')
        for label, choice in (('primary', '备用材料'), ('derived', '现场基础观察')):
            link = p.get_by_role('link', name='转换形成方式')
            if not link.is_visible():
                p.get_by_text('高级操作', exact=True).click()
            link.click()
            p.get_by_role('checkbox', name=choice).check()
            click(p, '预览转换影响')
            click(p, '确认转换')
            expect(p).to_have_url(self.url + '#/observations/b')
            self.assertEqual(next(o for o in json.loads(raw(p))['materialObservation']['observations'] if o['id']=='b')['formation'], label)
        p.goto(self.url + '#/analysis/legacy/edit')
        p.get_by_text('选择观察', exact=False).click()
        p.get_by_role('checkbox', name='路径乙').check()
        click(p, '保存')
        expect(p).to_have_url(self.url + '#/analysis/legacy')
        p.goto(self.url + '#/observations/b')
        if not p.get_by_role('button', name='删除观察', exact=True).is_visible():
            p.get_by_text('高级操作', exact=True).click()
        click(p, '删除观察')
        dialog = p.get_by_role('dialog')
        yes = dialog.get_by_role('button', name='删除观察')
        expect(yes).to_be_disabled()
        dialog.get_by_role('checkbox', name='允许解除归纳依赖《归纳总览》').check()
        expect(yes).to_be_disabled()
        dialog.get_by_role('checkbox', name='允许解除研究引用《历史研究》').check()
        yes.click()
        expect(p.locator('h1')).to_have_text('观察记录')
        p.goto(self.url + '#/observations/d')
        expect(p.locator('.observation-basis')).to_contain_text('依据不完整')

    def test_manual_hint_and_unlink_require_explicit_actions(self):
        p = self.page(fixture(), '/observations/a')
        p.get_by_text('可能重复及相关观察', exact=True).click()
        p.get_by_role('link', name='标记可能重复').click()
        p.get_by_role('checkbox', name='无材料的历史观察').check()
        p.get_by_label('关系备注').fill('人工提示')
        click(p, '保存关联')
        expect(p.get_by_text('人工提示', exact=True)).to_be_visible()
        click(p, '解除可能重复')
        click(p, '确认')
        expect(p.get_by_text('人工提示', exact=True)).to_have_count(0)
        click(p, '解除依据：m1')
        before = raw(p)
        expect(p.get_by_role('dialog')).to_contain_text('归纳总览')
        click(p, '取消')
        self.assertEqual(raw(p), before)
        click(p, '解除依据：m1')
        click(p, '解除并记录缺口')
        expect(p.locator('.observation-basis')).to_contain_text('依据不完整')
        data = json.loads(raw(p))
        self.assertEqual(data['materialObservation']['observations'][0]['basisGaps'][0]['cause'], 'unlinked')
        self.assertTrue(any(m['id'] == 'm1' for m in data['library']['materials']))

    def test_delayed_delete_preserves_navigation_and_retained_draft(self):
        p = self.page(fixture(), '/observations/new')
        p.fill('#observation-title', '已经暂存的观察')
        p.get_by_role('navigation', name='工作空间').get_by_role('link', name='全局搜索').click()
        click(p, '保留草稿并搜索')
        p.goto(self.url + '#/observations/lost')
        self.hold_next_lock(p)
        p.get_by_text('高级操作', exact=True).click()
        click(p, '删除观察')
        p.get_by_role('dialog', name='确认删除观察').get_by_role('button', name='删除观察').click()
        p.wait_for_function('typeof window.releaseLock === "function"')
        p.goto(self.url + '#/observations/new')
        expect(p.locator('#app')).to_have_attribute('inert', '')
        p.evaluate('window.releaseLock()')
        p.wait_for_function("""() => !JSON.parse(localStorage.getItem('cognitive-model:data:v8'))
            .materialObservation.observations.some(row => row.id === 'lost')""")
        expect(p.locator('#app-notice')).to_contain_text('已删除观察《无材料的历史观察》')
        expect(p).to_have_url(self.url + '#/observations/new')
        expect(p.get_by_role('dialog')).to_have_count(0)
        click(p, '会话草稿（1）')
        p.get_by_role('button', name='恢复 观察 · 已经暂存的观察').click()
        expect(p.locator('#observation-title')).to_have_value('已经暂存的观察')

    def test_observation_editor_freezes_during_r01_history_wait(self):
        p = self.page(fixture(), '/observations')
        before = raw(p)
        self.prepare_r01_paste(p)
        p.get_by_role('link', name='＋ 新建观察').click()
        self.delay_r01_travel(p)
        click(p, '← 返回')
        self.assertTrue(p.evaluate('window.r01FrozenAtRequest'))
        self.attempt_r01_paste(p, p.locator('#observation-description'), '')
        expect(p.locator('h1')).to_have_text('观察记录')
        self.assertEqual(raw(p), before)

    def test_studies_all_paths_history_and_backup(self):
        p = self.page(fixture(), '/analysis/legacy/edit')
        p.fill('#research-title', '无依据历史可编辑')
        click(p, '保存')
        expect(p.locator('h1')).to_have_text('无依据历史可编辑')
        for mode in ('仅材料','仅观察','混合'):
            p.goto(self.url + '#/research/new')
            p.select_option('#res-subject', 'p')
            p.fill('#research-title', mode)
            if mode != '仅观察':
                p.get_by_role('checkbox', name='m1', exact=True).check()
            if mode != '仅材料':
                p.get_by_text('选择观察', exact=False).click()
                if mode == '仅观察':
                    p.get_by_role('checkbox', name='无材料的历史观察').check()
                    pending = raw(p)
                    click(p,'保存研究')
                    expect(p.get_by_text('仅选择依据缺失的观察不能保存。', exact=False)).to_be_visible()
                    self.assertEqual(raw(p),pending)
                p.get_by_role('checkbox', name='现场基础观察').check()
            click(p, '保存研究')
            expect(p.locator('h1')).to_have_text(mode)
            data = json.loads(raw(p))
            study = data['library']['analyses'][-1]
            self.assertEqual(study['evidence'], [])
            self.assertEqual(study['materialIds'], [] if mode == '仅观察' else ['m1'])
            self.assertEqual([edge['observationId'] for edge in data['materialObservation']['researchObservations']
                              if edge['analysisId'] == study['id']],
                             {'仅材料': [], '仅观察': ['lost','a'], '混合': ['a']}[mode])
        p.set_viewport_size(dict(width=1440, height=950))
        screenshots = os.environ.get('NOEMA_B4_SCREENSHOTS')
        if screenshots:
            p.screenshot(path=Path(screenshots)/'desktop-research.png', full_page=True)
        p.goto(self.url + '#/data')
        backup = download(p, '导出备份')
        q = self.page(route='/data')
        upload(q, backup)
        click(q, '替换并导入')
        expect(q.locator('#app-notice')).to_contain_text('导入成功')
        self.assertEqual(raw(q), backup)

    def test_drafts_restore_selection_and_mark_same_id_changes(self):
        p = self.page(fixture(), '/observations/a/edit')
        p.fill('#observation-description', '保留原稿')
        click(p, '浏览依据：m1')
        expect(p.locator('h1')).to_have_text('m1')
        click(p, '← 返回')
        expect(p.locator('#observation-description')).to_have_value('保留原稿')
        p.get_by_role('navigation', name='工作空间').get_by_role('link', name='全局搜索').click()
        click(p, '保留草稿并搜索')
        p.goto(self.url + '#/observations/b/edit')
        p.fill('#observation-description', '另一条草稿')
        p.get_by_role('navigation', name='工作空间').get_by_role('link', name='全局搜索').click()
        click(p, '保留草稿并搜索')
        q = self.page(route='/data', context=p.context)
        candidate = fixture()
        candidate['materialObservation']['observations'][0]['description'] = '另一标签同 ID 替换'
        upload(q, candidate)
        click(q, '替换并导入')
        expect(q.locator('#app-notice')).to_contain_text('导入成功')
        p.locator('.session-drafts').first.click()
        p.get_by_role('button', name='恢复 观察 · 现场基础观察').click()
        expect(p.locator('#observation-description')).to_have_value('保留原稿')
        expect(p.get_by_text('草稿待核对', exact=False)).to_be_visible()
        pending = raw(q)
        click(p, '保存')
        self.assertEqual(raw(q), pending)


if __name__ == '__main__':
    unittest.main(argv=[__file__, 'BatchFour'], verbosity=2)
