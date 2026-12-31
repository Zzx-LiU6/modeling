"""Browser integration for the existing material UI and observation transactions."""
import json
import unittest

from playwright.sync_api import expect

from flows import Flows, STAMP, click, download, envelope, raw, sample, upload


def observation_fixture():
    data = envelope(sample())
    data['library']['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
        title='受影响的研究', materialIds=['m1'], traits=[],
        evidence=[dict(function='Ti', direction='support', strength=3)], **STAMP)]
    layer = data['materialObservation']
    layer['observations'] = [
        dict(id='base', title='现场基础记录', formation='primary', description='保留观察描述', **STAMP),
        dict(id='derived', title='汇总观察', formation='derived', **STAMP),
    ]
    layer['observationMaterials'] = [
        dict(observationId='base', materialId='m1', locator='00:14'),
        dict(observationId='base', materialId='m2', locator='第 3 段'),
    ]
    layer['observationRelations'] = [
        dict(fromObservationId='derived', toObservationId='base', kind='derivedFrom'),
    ]
    layer['researchObservations'] = [dict(analysisId='r', observationId='derived')]
    layer['materialProvenance'] = [dict(materialId='m1', notes='来源说明')]
    layer['materialRelations'] = [dict(fromMaterialId='m2', toMaterialId='m1', kind='translatedFrom')]
    return data


class BatchThree(unittest.TestCase):
    setUpClass = classmethod(Flows.setUpClass.__func__)
    setUp = Flows.setUp
    tearDown = Flows.tearDown
    page = Flows.page

    def test_existing_material_edit_delete_and_isolated_v8_restore(self):
        data = observation_fixture()
        p = self.page(data, '/materials/m1/edit')
        p.fill('#mat-content', '更新后的正文')
        click(p, '保存')
        expect(p.get_by_role('button', name='编辑材料', exact=True)).to_be_visible()
        edited = json.loads(raw(p))
        self.assertEqual(edited['materialObservation']['observationMaterials'][0],
                         dict(observationId='base', materialId='m1', locator='00:14', needsReview=True))
        self.assertEqual(edited['materialObservation']['observations'], data['materialObservation']['observations'])

        before = raw(p)
        click(p, '删除材料')
        dialog = p.get_by_role('dialog', name='删除材料')
        for label in ('基础观察《现场基础记录》', '综合观察《汇总观察》', '依据不完整',
                      '受影响的研究会保留：《受影响的研究》', '将解除 1 条来源关系'):
            expect(dialog).to_contain_text(label)
        self.assertEqual(raw(p), before)
        click(p, '取消')
        self.assertEqual(raw(p), before)
        click(p, '删除材料')
        click(p, '删除')
        expect(p.locator('h1')).to_have_text('材料库')
        after = json.loads(raw(p))
        layer = after['materialObservation']
        self.assertEqual(layer['observations'][0]['basisGaps'][0]['cause'], 'targetDeleted')
        self.assertNotIn('basisGaps', layer['observations'][1])
        self.assertEqual(layer['observationMaterials'],
                         [dict(observationId='base', materialId='m2', locator='第 3 段', needsReview=True)])
        self.assertEqual(layer['materialRelations'], [])
        self.assertEqual(layer['materialProvenance'], [])
        self.assertEqual(after['library']['analyses'][0]['materialIds'], [])
        self.assertEqual(after['library']['analyses'][0]['evidence'], data['library']['analyses'][0]['evidence'])

        p.goto(self.url + '#/materials/m2')
        click(p, '删除材料')
        expect(p.get_by_role('dialog')).to_contain_text('依据缺失')
        click(p, '删除')
        expect(p.locator('h1')).to_have_text('材料库')
        p.goto(self.url + '#/data')
        backup = download(p, '导出备份')
        other = self.page(route='/data')
        upload(other, backup)
        click(other, '替换并导入')
        expect(other.locator('#app-notice')).to_contain_text('导入成功')
        self.assertEqual(raw(other), backup)
        restored = json.loads(raw(other))
        self.assertEqual(len(restored['materialObservation']['observations'][0]['basisGaps']), 2)
        self.assertTrue(restored['materialObservation']['observationRelations'][0]['needsReview'])

    def test_material_impact_confirmation_expires_after_another_tab_changes_basis(self):
        a = self.page(observation_fixture(), '/materials/m1')
        b = self.page(route='/materials/m1/edit', context=a.context)
        click(a, '删除材料')
        expect(a.get_by_role('dialog')).to_contain_text('综合观察《汇总观察》')
        b.fill('#mat-content', '另一标签页修改原文')
        click(b, '保存')
        expect(b.get_by_role('button', name='编辑材料', exact=True)).to_be_visible()
        current = raw(b)
        click(a, '删除')
        expect(a.get_by_role('alert')).to_contain_text('操作冲突')
        self.assertEqual(raw(a), current)
        self.assertEqual(len(json.loads(current)['library']['materials']), 2)
        self.assertNotIn('basisGaps', json.loads(current)['materialObservation']['observations'][0])


if __name__ == '__main__':
    unittest.main(argv=[__file__, 'BatchThree'], verbosity=2)
