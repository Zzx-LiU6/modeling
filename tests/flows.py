"""Production regression suite. python3 + playwright + Chromium, synthetic contexts only."""
import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect

V8_KEY = 'cognitive-model:data:v8'
LEGACY_KEY = 'cognitive-model:data'
KEY = LEGACY_KEY  # The R3 release scripts still target v7 builds.
STAMP = dict(createdAt='2025-03-08T08:00:00Z', updatedAt='2025-03-08T08:00:00Z')


def sample():
    return dict(schemaVersion=7, app=STAMP, modelSnapshots=[],
                people=[dict(id='p', name='小林', type='friend', **STAMP)],
                materials=[dict(id=m, date='2025-03-08', title=m, source='访谈', content=' 原文\n',
                                sourceType='manual', tags=[], personIds=['p'], **STAMP) for m in ['m1', 'm2']],
                analyses=[])


def v1():
    return dict(schemaVersion=1, people=[dict(id='p1', name='旧档案', type='idol')],
                observations=[dict(id='o1', personId='p1', content='旧记录', judgmentNote='判断', globalCaveat='待复查',
                                   evidence=[dict(function='Ne', direction='support', strength=3)])])


def envelope(data):
    library = {key: value for key, value in data.items() if key != 'schemaVersion'}
    return dict(schemaVersion=8, library=library, materialObservation={table: [] for table in (
        'materialProvenance', 'materialRelations', 'observations', 'observationMaterials',
        'observationPeople', 'observationRelations', 'researchObservations',
    )})


def library_json(raw_value):
    # Existing view assertions compare the archived v7 fields. Raw-byte and v8
    # shape assertions use the actual serialized envelope separately.
    data = json.loads(raw_value)
    assert data.get('schemaVersion') == 8 and isinstance(data.get('materialObservation'), dict)
    return {'schemaVersion': 7, **data['library']}


def raw(p):
    return p.evaluate('k => localStorage.getItem(k)', V8_KEY)


def click(p, text):
    p.get_by_role('button', name=text, exact=True).click()


def upload(p, value):
    if not p.url.endswith('#/data'):
        p.goto(p.url.split('#')[0] + '#/data')
    expect(p.locator('h1')).to_have_text('数据管理')
    content = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    p.set_input_files('input[type=file]', dict(name='test.json', mimeType='application/json', buffer=content.encode()))


def download(p, name):
    with p.expect_download() as event:
        click(p, name)
    return event.value.path().read_bytes().decode()


class Silent(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Flows(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        subprocess.run(['npm', 'run', 'build', '--', '--outDir', tmp.name], check=True)
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Silent, directory=tmp.name))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        cls.url = f'http://127.0.0.1:{server.server_port}/'
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'))
        cls.addClassCleanup(cls.browser.close)
        expect.set_options(timeout=3000)

    def setUp(self):
        self.errors = []

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def page(self, data=None, route='/', context=None, init=None, legacy=False):
        if context is None:
            context = self.browser.new_context(locale='zh-CN')
            self.addCleanup(context.close)
        p = context.new_page()
        p.on('pageerror', lambda err: self.errors.append(str(err)))
        p.set_default_timeout(3000)
        p.add_init_script("localStorage.setItem('cognitive-model:onboarded','1')")
        if init:
            p.add_init_script(init)
        p.goto(self.url + '#' + route)
        if data is not None:
            if isinstance(data, dict) and data.get('schemaVersion') == 7 and not legacy:
                data = envelope(data)
            slot = LEGACY_KEY if legacy else V8_KEY
            p.evaluate('([k,v])=>localStorage.setItem(k,v)', [slot, data if isinstance(data, str) else json.dumps(data)])
            p.reload()
        return p

    def test_navigation_chain_and_theory(self):
        d = sample()
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
                              materialIds=['m1'], traits=[], evidence=[], **STAMP)]
        p = self.page(d, '/person/p')
        p.click('.research-item-title')
        p.click('.research-material-title')
        expect(p).to_have_url(self.url + '#/materials/m1')
        p.reload()
        click(p, '← 返回')
        expect(p).to_have_url(self.url + '#/analysis/r')
        p.go_back()
        expect(p).to_have_url(self.url + '#/person/p')
        p.go_forward()
        expect(p).to_have_url(self.url + '#/analysis/r')
        click(p, '← 返回')
        p.get_by_role('tab', name='荣格八维').click()
        p.locator('.function-card-inner').first.click()
        click(p, '← 返回')
        expect(p.get_by_role('tab', name='荣格八维')).to_have_attribute('aria-selected', 'true')
        q = self.page(route='/analysis/r', context=p.context)
        click(q, '← 返回')
        expect(q).to_have_url(self.url + '#/research')

    def test_library_history_entries(self):
        d = sample()
        d['materials'] = [dict(d['materials'][0], id=str(i), title='记录'+str(i)) for i in range(50)]
        p = self.page(d, '/materials')
        p.locator('.catalog-toolbar input[type=search]').fill('记录')
        p.locator('.pager-btn').get_by_text('2', exact=True).click()
        item = p.locator('.material-card-inner').nth(8)
        item.scroll_into_view_if_needed()
        y = p.evaluate('scrollY')
        self.assertGreater(y, 0)
        item.click()
        p.get_by_role('navigation').get_by_role('link', name='材料库').click()
        expect(p.locator('.catalog-toolbar input[type=search]')).to_have_value('')
        p.go_back()
        click(p, '← 返回')
        expect(p.locator('.catalog-toolbar input[type=search]')).to_have_value('记录')
        expect(p.locator('.pager-btn.active')).to_have_text('2')
        self.assertLessEqual(abs(p.evaluate('scrollY')-y), 2)

    def test_research_material_detour(self):
        d = sample()
        d['people'].append(dict(d['people'][0], id='p2', name='小周'))
        p = self.page(d, '/materials/m1/add-analysis')
        p.select_option('#res-subject', 'p2')
        p.click('.material-preview summary')
        p.fill('#research-title', '草稿标题')
        p.get_by_placeholder('引用片段', exact=False).fill('摘录')
        p.get_by_placeholder('我的观察', exact=False).fill('笔记')
        click(p, '＋ 添加人物特征')
        p.locator('.trait-row input').first.fill('谨慎')
        if not p.locator('.editor-theory').evaluate('e=>e.open'):
            p.locator('.editor-theory summary').click()
        click(p, '＋ 添加八维证据')
        original = raw(p)
        create = p.get_by_role('button', name='去材料库新建材料 →')
        create.scroll_into_view_if_needed()
        scroll = p.evaluate('scrollY')
        create.click()
        p.fill('#mat-title', '即将放弃的材料')
        click(p, '取消')
        click(p, '放弃修改')
        expect(p.locator('#res-subject')).to_have_value('p2')
        self.assertAlmostEqual(p.evaluate('scrollY'), scroll, delta=2)
        self.assertEqual(raw(p), original)
        create.click()
        for field in ['title', 'source', 'content']:
            p.fill('#mat-'+field, '第三份资料')
        p.evaluate("""() => {window.write = Storage.prototype.setItem;
            Storage.prototype.setItem = () => { throw Error('配额不足') }}""")
        click(p, '保存材料')
        expect(p.locator('[role=alert]')).to_contain_text('配额不足')
        expect(p.locator('#mat-content')).to_have_value('第三份资料')
        self.assertEqual(raw(p), original)
        p.evaluate('() => {Storage.prototype.setItem = window.write}')
        click(p, '保存材料')
        expect(p.locator('#res-subject')).to_have_value('p2')
        expect(p.locator('.material-preview')).to_have_attribute('open', '')
        expect(p.locator('.selected-chip')).to_have_count(2)
        expect(p.locator('.trait-row input').first).to_have_value('谨慎')
        expect(p.get_by_placeholder('引用片段', exact=False)).to_have_value('摘录')
        expect(p.get_by_placeholder('我的观察', exact=False)).to_have_value('笔记')
        stored = library_json(raw(p))
        self.assertEqual(len(stored['materials']), 3)
        self.assertEqual(stored['analyses'], [])
        click(p, '保存研究')
        expect(p.locator('h1')).to_have_text('草稿标题')
        r = library_json(raw(p))['analyses'][0]
        self.assertEqual(r['materialIds'], ['m1', stored['materials'][-1]['id']])
        self.assertEqual((r['title'],r['subjectPersonId'],len(r['evidence'])), ('草稿标题','p2',1))
        p.go_forward()
        expect(p).to_have_url(self.url + '#/materials/' + stored['materials'][-1]['id'])
        expect(p.locator('h1')).to_have_text(stored['materials'][-1]['title'])
        self.assertEqual(len(library_json(raw(p))['materials']), 3)

    def test_editor_exit_history_and_failure(self):
        p = self.page(sample(), '/people')
        click(p, '新建人物')
        p.fill('#person-name', '临时')
        p.fill('#person-name', '')
        click(p, '取消')
        expect(p).to_have_url(self.url + '#/people')
        p.go_forward()
        p.fill('#person-name', '草稿')
        p.evaluate('history.back()')
        click(p, '继续编辑')
        expect(p).to_have_url(self.url + '#/new')
        expect(p.locator('#person-name')).to_have_value('草稿')
        p.evaluate("""() => { window.write=Storage.prototype.setItem;
            Storage.prototype.setItem=()=>{throw Error('模拟失败')} }""")
        p.get_by_role('navigation').get_by_role('link', name='材料库').click()
        click(p, '保存并退出')
        expect(p.locator('[role=alert]')).to_contain_text('模拟失败')
        expect(p.locator('#person-name')).to_have_value('草稿')
        p.evaluate('() => { Storage.prototype.setItem = window.write }')
        p.get_by_role('navigation').get_by_role('link', name='材料库').click()
        click(p, '保存并退出')
        expect(p).to_have_url(self.url + '#/materials')
        self.assertEqual(library_json(raw(p))['people'][-1]['name'], '草稿')
        p.goto(self.url + '#/person/p/edit')
        p.fill('#person-name', '放弃')
        p.evaluate('history.back()')
        click(p, '放弃修改')
        expect(p).to_have_url(self.url + '#/materials')
        self.assertEqual(library_json(raw(p))['people'][0]['name'], '小林')

    def test_editor_fixed_controls(self):
        p = self.page(sample(), '/person/p/new-research')
        for width in [320, 390, 1440]:
            p.set_viewport_size(dict(width=width,height=700))
            note = p.get_by_placeholder('我的观察', exact=False)
            note.evaluate('e=>e.scrollIntoView({block:"center"})')
            self.assertTrue(note.evaluate('e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+10,r.y+r.height/2))}'))
            for txt in ['← 返回','保存研究']:
                control = p.get_by_role('button',name=txt,exact=True)
                self.assertTrue(control.evaluate('e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}'))

    def test_browser_forward_during_material_edit(self):
        p = self.page(sample(), '/materials/m1/edit')
        p.get_by_role('navigation').get_by_role('link', name='研究库').click()
        p.go_back()
        p.fill('#mat-title', '编辑草稿')
        p.evaluate('history.forward()')
        click(p, '继续编辑')
        expect(p).to_have_url(self.url + '#/materials/m1/edit')
        p.set_viewport_size(dict(width=320, height=670))
        expect(p.locator('#mat-title')).to_have_value('编辑草稿')
        q = self.page(route='/new', context=p.context)
        q.fill('#person-name', '其他页提交')
        click(q, '创建')
        expect(q.locator('.person-name')).to_have_text('其他页提交')
        original = raw(p)
        p.evaluate('history.forward()')
        click(p, '保存并退出')
        expect(p.locator('[role=alert]')).to_contain_text('冲突')
        expect(p.locator('#mat-title')).to_have_value('编辑草稿')
        self.assertEqual(raw(p), original)
        self.assertEqual(library_json(download(p, '导出未保存副本'))['materials'][0]['title'], '编辑草稿')
        p.evaluate('history.forward()')
        click(p, '放弃修改')
        expect(p).to_have_url(self.url + '#/research')

    def test_inline_person_exit(self):
        p = self.page(route='/materials/new')
        p.fill('#mat-title', '材料草稿')
        click(p, '＋ 新建人物')
        p.fill('#quick-person-name', '新人物')
        p.locator('.modal').get_by_role('button', name='取消').click()
        click(p, '继续编辑')
        expect(p.locator('#quick-person-name')).to_have_value('新人物')
        p.locator('.modal').get_by_role('button', name='取消').click()
        click(p, '保存并退出')
        expect(p.locator('.person-chip.active')).to_have_text('新人物')
        expect(p.locator('#mat-title')).to_have_value('材料草稿')
        self.assertEqual(library_json(raw(p))['materials'], [])

    def test_r3_people_sort_and_search(self):
        d = sample()
        base = d['people'][0]
        d['people'] = [
            dict(base, id='p', name='Zhou', pinned=True),
            dict(base, id='p2', name='An', mbti='INTJ', createdAt='2024-01-01T12:00:00Z'),
            dict(base, id='p3', name='Bo', createdAt='2026-01-01T12:00:00Z'),
        ]
        for m in d['materials']:
            m['personIds'].append('p2')
        d['analyses'] = [dict(id=str(n), subjectPersonId='p3', subjectLabel='Bo', title='记录',
                              materialIds=['m1'], traits=[], evidence=[], **STAMP) for n in range(2)]
        p = self.page(d, '/people')
        original = raw(p)
        sort = p.get_by_role('combobox', name='排序')
        titles = p.locator('.person-card-title')
        for label, sequence in [
            ('最近研究活动', ['Zhou', 'Bo', 'An']), ('最近创建', ['Zhou', 'Bo', 'An']),
            ('最早创建', ['Zhou', 'An', 'Bo']), ('姓名 A–Z（拼音）', ['Zhou', 'An', 'Bo']),
            ('姓名 Z–A（拼音）', ['Zhou', 'Bo', 'An']), ('关联材料数 · 从多到少', ['Zhou', 'An', 'Bo']),
            ('研究数量 · 从多到少', ['Zhou', 'Bo', 'An']),
        ]:
            sort.select_option(label=label)
            expect(titles).to_have_text(sequence)
        p.get_by_role('searchbox', name='搜索人物', exact=True).fill('intj')
        expect(titles).to_have_text('An')
        click(p, '清空筛选')
        p.locator('.person-card-main').first.click()
        click(p, '← 返回')
        expect(sort.locator('option:checked')).to_have_text('研究数量 · 从多到少')
        self.assertEqual(raw(p), original)
        p.locator('.person-card-main').filter(has_text='Bo').click()
        p.locator('.record-actions summary').click()
        click(p, '置顶')
        expect(p.get_by_role('button', name='取消置顶')).to_have_attribute('aria-pressed', 'true')
        click(p, '← 返回')
        expect(titles).to_have_text(['Bo', 'Zhou', 'An'])

    def test_r3_material_filters_with_many_options(self):
        d = sample()
        d['people'].append(dict(d['people'][0], id='p2', name='周予安'))
        m = d['materials'][0]
        d['materials'] = [
            dict(m, id='a', title='双人双标签', tags=['复盘', '访谈', '唯一稀有'], personIds=['p', 'p2']),
            dict(m, id='b', title='只有一人', tags=['复盘', '访谈']),
            dict(m, id='c', title='只有一标签', tags=['复盘'], personIds=['p', 'p2']),
        ] + [dict(m, id='bulk'+str(i), title='归档'+str(i), tags=['批量标签'+str(i)] +
                  (['复盘', '访谈'] if i < 10 else [])) for i in range(160)]
        p = self.page(d, '/materials')
        original = raw(p)
        p.locator('.catalog-filters > summary').click()
        people = p.locator('[data-filter=people]')
        people.get_by_role('button', name='小林', exact=True).click()
        people.get_by_role('button', name='周予安', exact=True).click()
        expect(p.locator('.material-card-title')).to_have_text(['双人双标签', '只有一标签'])
        tags = p.locator('[data-filter=tags]')
        expect(tags.locator('.filter-chip')).to_have_count(2)
        expect(tags.locator('.filter-chip').first).to_have_text('复盘 · 13')
        tags.get_by_role('button', name='复盘 · 13').click()
        tags.get_by_role('button', name='访谈 · 12').click()
        expect(p.locator('.material-card-title')).to_have_text('双人双标签')
        tags.get_by_role('button', name='查看更多标签').click()
        expect(tags.locator('.filter-chip')).to_have_count(8)
        for n in [16, 24, 32]:
            tags.get_by_role('button', name='显示更多', exact=True).click()
            expect(tags.locator('.filter-chip')).to_have_count(n)
        tags.get_by_role('button', name='下一组选项').click()
        expect(tags.locator('.filter-chip')).to_have_count(8)
        tags.get_by_role('searchbox', name='搜索标签', exact=True).fill('唯一稀有')
        tags.get_by_role('button', name='唯一稀有 · 1').click()
        expect(p.locator('.catalog-selected button')).to_have_count(5)
        p.locator('.catalog-filters > summary').click()
        expect(p.locator('.catalog-selected button')).to_have_count(5)
        p.get_by_role('combobox', name='排序').select_option(label='最近更新')
        p.get_by_role('searchbox', name='搜索标题、正文、来源、人物或标签').fill('周予安')
        p.locator('.material-card-inner').click()
        click(p, '← 返回')
        expect(p.locator('.catalog-selected button')).to_have_count(5)
        expect(p.locator('.catalog-toolbar input')).to_have_value('周予安')
        expect(p.locator('.catalog-toolbar option:checked')).to_have_text('最近更新')
        self.assertEqual(raw(p), original)

    def test_r3_research_filters_same_evidence_and_stale_subject(self):
        d = sample()
        base = dict(subjectPersonId='p', subjectLabel='小林', materialIds=['m1'], traits=[], **STAMP)
        d['analyses'] = [
            dict(base, id='cross', title='交叉证据', evidence=[
                dict(function='Ti', direction='against', strength=3),
                dict(function='Ne', direction='support', strength=4)]),
            dict(base, id='match', evidence=[dict(function='Ti', direction='support', strength=4, reasoning='检索理由')]),
        ]
        p = self.page(d, '/research')
        original = raw(p)
        p.locator('.catalog-filters > summary').click()
        p.locator('[data-filter=person] button').click()
        expect(p.get_by_role('button', name='清空筛选')).to_be_visible()
        p.locator('[data-filter=function]').get_by_role('button', name='Ti ·', exact=False).click()
        p.locator('[data-filter=direction]').get_by_role('button', name='支持', exact=True).click()
        expect(p.locator('.rl-card-title')).to_have_text('未命名研究')
        for query in ('检索理由', '未命名研究'):
            p.locator('.catalog-toolbar input').fill(query)
            expect(p.locator('.rl-card-title')).to_have_text('未命名研究')
        p.locator('.rl-card-inner').click()
        expect(p).to_have_url(self.url + '#/analysis/match')
        self.assertEqual(raw(p), original)
        p.locator('.rn-subject-link').click()
        p.locator('.record-actions summary').click()
        click(p, '删除人物')
        p.locator('.modal .btn-danger').click()
        expect(p).to_have_url(self.url + '#/people')
        p.evaluate('history.go(-3)')
        expect(p).to_have_url(self.url + '#/research')
        expect(p.locator('.catalog-selected button')).to_have_count(2)
        expect(p.locator('.rl-card-title')).to_have_text('未命名研究')
        expect(p.locator('[data-filter=person] button')).to_have_text('未绑定人物')

    def test_r3_detail_views_five_widths(self):
        d = sample()
        d['people'][0].update(name='林知遥'+'A'*120, description='资料说明'+'B'*145)
        original_text = ' 首行\n\n  第二行\r\n' + 'LongBody'*150 + '\n结尾'
        d['materials'][0].update(title='工作日志'+'P'*120, source='月度交流',
                                 content=original_text, tags=['标签'+'T'*150])
        base = dict(subjectPersonId='p', subjectLabel=d['people'][0]['name'], materialIds=['m1','m2'],
                    traits=[dict(name='可追溯判断', description='内容'+'N'*140)], **STAMP)
        d['analyses'] = [
            dict(base, id='support', title='来源研究'+'R'*140, excerpt='记录片段', interpretation='分析\n解释',
                 evidence=[dict(function='Ti', direction='support', strength=4, reasoning='支持理由'+'S'*140)]),
            dict(base, id='against', evidence=[dict(function='Ti', direction='against', strength=4, reasoning='反向理由')]),
        ]
        p = self.page(d, '/person/p')
        original = raw(p)
        for width in [320,390,820,1024,1440]:
            p.set_viewport_size(dict(width=width,height=820))
            for route in ['people','materials','research','person/p','materials/m1','analysis/support','person/p/function/Ti']:
                with self.subTest(width=width,route=route):
                    p.goto(self.url+'#/'+route)
                    self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'), width)
                    if route == 'materials':
                        p.locator('.catalog-filters > summary').click()
                        self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'), width)
            p.goto(self.url+'#/materials/m1')
            click(p, '专注阅读')
            expect(p.locator('.reading-aside')).to_be_hidden()
            self.assertEqual(p.locator('.material-original pre').text_content(), original_text)
            self.assertEqual(p.locator('.material-original pre').evaluate('e=>getComputedStyle(e).whiteSpace'), 'pre-wrap')
            self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'), width)
            click(p, '退出专注')
            expect(p.locator('.reading-aside')).to_be_visible()
        p.goto(self.url+'#/person/p/function/Ti')
        expect(p.get_by_role('region', name='支持证据')).to_contain_text('支持理由')
        expect(p.get_by_role('region', name='反向证据')).to_contain_text('反向理由')
        p.locator('.calculation-details summary').click()
        expect(p.locator('.function-breakdown div').filter(has_text='净权重').locator('dd')).to_have_text('0')
        click(p, '未命名研究')
        p.goto(self.url+'#/person/p')
        p.locator('.trait-entry-source a').first.click()
        expect(p).to_have_url(self.url+'#/analysis/support')
        expect(p.get_by_text('尚不支持定位至具体原文片段', exact=False)).to_be_visible()
        self.assertEqual(raw(p), original)

    def test_r3_calendar_and_timestamp_sorting(self):
        d = sample()
        d['materials'][0].update(date='2026-04-04', createdAt='2024-01-01T10:00:00Z', updatedAt='2026-05-01T10:00:00Z')
        d['materials'][1].update(date='2026-04-03', createdAt='2025-01-01T10:00:00Z', updatedAt='2025-05-01T10:00:00Z')
        d['analyses'] = [
            dict(id='r1', title='旧记录新修订', subjectPersonId='p', subjectLabel='小林',
                 materialIds=['m1'], traits=[], evidence=[], createdAt='2024-02-01T10:00:00Z',
                 updatedAt='2026-05-01T10:00:00Z'),
            dict(id='r2', title='新记录', subjectPersonId='p', subjectLabel='小林',
                 materialIds=['m2'], traits=[], evidence=[], createdAt='2025-01-01T10:00:00Z',
                 updatedAt='2025-05-01T10:00:00Z'),
        ]
        p = self.page(d,'/materials')
        original = raw(p)
        sort = p.get_by_role('combobox', name='排序')
        expect(p.locator('.material-card-title')).to_have_text(['m1','m2'])
        sort.select_option(label='创建时间 · 最新优先')
        expect(p.locator('.material-card-title')).to_have_text(['m2','m1'])
        expect(p.locator('.material-card-meta').first).to_contain_text('创建 · 2025-01-01')
        p.locator('.catalog-filters > summary').click()
        p.get_by_label('发生日期从').fill('2026-04-04')
        expect(p.locator('.material-card-title')).to_have_text('m1')
        p.goto(self.url+'#/research')
        expect(p.locator('.rl-card-title')).to_have_text(['旧记录新修订','新记录'])
        p.get_by_role('combobox',name='排序').select_option(label='创建时间 · 最新优先')
        expect(p.locator('.rl-card-title')).to_have_text(['新记录','旧记录新修订'])
        expect(p.locator('.rl-card-footer').first).to_contain_text('创建 · 2025-01-01')
        self.assertEqual(raw(p), original)

    def test_r4_material_tag_frequency_and_people(self):
        d = sample()
        d['people'].append(dict(d['people'][0], id='p2', name='周予安'))
        d['materials'][0]['tags'] = ['低频逗号,旧值', '复盘']
        d['materials'][1]['tags'] = ['复盘']
        p = self.page(d, '/materials/new')
        expect(p.get_by_role('button', name='复盘 · 2', exact=True)).to_be_visible()
        p.fill('#mat-title', '独立材料')
        p.fill('#mat-content', '首行\n\n  次行')
        p.fill('#mat-source', '访谈')
        p.fill('#mat-tags', '低频')
        click(p, '低频逗号,旧值 · 1')
        p.fill('#mat-tags', '新标签甲，新标签乙')
        click(p, '保存材料')
        expect(p.locator('.material-title')).to_have_text('独立材料')
        saved = library_json(raw(p))['materials'][-1]
        self.assertEqual(saved['personIds'], [])
        self.assertEqual(saved['tags'], ['低频逗号,旧值', '新标签甲', '新标签乙'])
        click(p, '编辑材料')
        p.get_by_label('搜索人物').fill('周')
        click(p, '周予安')
        p.get_by_label('搜索人物').fill('林')
        click(p, '小林')
        p.get_by_label('搜索人物').fill('无匹配')
        expect(p.locator('.person-chips .active')).to_have_count(2)
        click(p, '保存')
        expect(p.locator('.material-title')).to_have_text('独立材料')
        self.assertEqual(library_json(raw(p))['materials'][-1]['personIds'], ['p2', 'p'])

    def test_r4_picker_scopes_pages_and_draft(self):
        d = sample()
        d['people'].append(dict(d['people'][0], id='q', name='周予安'))
        d['materials'] += [
            dict(d['materials'][0], id=f'bulk{i}', title=f'记录{i:02}', content=f'背景正文{i:02}',
                 tags=[f'索引{i:02}'], source='归档' if i < 30 else '另一来源', personIds=['q'])
            for i in range(45)
        ]
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
                              materialIds=['bulk40','m1'], traits=[], evidence=[], **STAMP)]
        p = self.page(d, '/analysis/r/edit')
        original = raw(p)
        expect(p.locator('.material-picker input')).to_have_count(20)
        p.select_option('#picker-source', label='归档')
        click(p,'下一页')
        expect(p.locator('.material-picker input')).to_have_count(10)
        chosen = p.locator('.material-picker input').first
        newest = chosen.get_attribute('value')
        chosen.check()
        p.select_option('#picker-scope','subject')
        p.select_option('#picker-source','')
        expect(p.locator('.material-picker input')).to_have_count(2)
        expect(p.locator('.selected-chip')).to_have_count(3)
        p.select_option('#picker-scope','selected')
        expect(p.locator('.material-picker input')).to_have_count(3)
        index = int(newest[4:])
        for search in (f'背景正文{index:02}',f'索引{index:02}'):
            p.fill('#picker-search', search)
            expect(p.locator('.material-picker input')).to_have_count(1)
            expect(p.locator('.material-picker input')).to_be_checked()
        click(p,'完成选材')
        self.assertEqual(raw(p), original)
        p.locator('.research-picker-details > summary').click()
        expect(p.locator('#picker-search')).to_have_value(f'索引{index:02}')
        click(p,'取消选择 m1')
        click(p,'保存')
        expect(p.locator('h1')).to_have_text('未命名研究')
        self.assertEqual(library_json(raw(p))['analyses'][0]['materialIds'], ['bulk40',newest])

    def test_r4_existing_research_material_detour(self):
        d = sample()
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林', materialIds=['m1'], **STAMP,
                              traits=[dict(name='核对', description='复查')], evidence=[
                                  dict(function='Ti', direction='support', strength=3, reasoning='原有理由')])]
        p = self.page(d, '/analysis/r/edit')
        original = raw(p)
        p.fill('#research-interpretation','待续笔记')
        p.fill('#evidence-reason-0','草稿理由')
        p.locator('.editor-theory summary').click()
        click(p,'去材料库新建材料 →')
        click(p,'取消')
        expect(p.locator('#research-interpretation')).to_have_value('待续笔记')
        self.assertEqual(raw(p), original)
        click(p,'去材料库新建材料 →')
        p.fill('#mat-title','中途归档')
        p.fill('#mat-source','手记')
        p.fill('#mat-content','长材料\n第二行')
        p.evaluate("""() => {window.originalWrite = Storage.prototype.setItem;
          Storage.prototype.setItem = () => { throw new DOMException('模拟写入失败','QuotaExceededError'); };}""")
        click(p,'保存材料')
        expect(p.locator('[role=alert]')).to_contain_text('模拟写入失败')
        expect(p.locator('#mat-content')).to_have_value('长材料\n第二行')
        self.assertEqual(raw(p), original)
        p.evaluate('() => { Storage.prototype.setItem = window.originalWrite; }')
        click(p,'保存材料')
        expect(p).to_have_url(self.url+'#/analysis/r/edit')
        expect(p.locator('#research-interpretation')).to_have_value('待续笔记')
        expect(p.locator('.editor-theory')).not_to_have_attribute('open','')
        p.locator('.editor-theory summary').click()
        expect(p.locator('#evidence-reason-0')).to_have_value('草稿理由')
        expect(p.locator('.selected-chip')).to_have_count(2)
        data = library_json(raw(p))
        self.assertEqual(data['analyses'], d['analyses'])
        click(p,'保存')
        expect(p.locator('h1')).to_have_text('未命名研究')
        self.assertEqual(library_json(raw(p))['analyses'][0]['materialIds'], ['m1',data['materials'][-1]['id']])

    def test_r4_research_repeat_rows_and_duplicate_guard(self):
        p = self.page(sample(), '/person/p/new-research')
        click(p,'保存研究')
        expect(p.locator('#picker-search')).to_have_attribute('aria-invalid','true')
        self.assertEqual(library_json(raw(p))['analyses'], [])
        p.locator('.material-picker input').first.check()
        for i in range(3):
            click(p,'＋ 添加人物特征')
            p.fill(f'#trait-name-{i}', f'判断{i}')
            p.fill(f'#trait-description-{i}', f'描述{i}')
        click(p,'移除特征 3')
        p.locator('.editor-theory summary').click()
        for _ in range(3):
            click(p,'＋ 添加八维证据')
        click(p,'移除证据 3')
        a = p.locator('#evidence-function-0')
        b = p.locator('#evidence-function-1')
        f = a.input_value()
        self.assertEqual(b.locator(f'option[value={f}]').count(),0)
        a.select_option('Ti')
        self.assertEqual(b.locator('option[value=Ti]').count(),0)
        p.select_option('#evidence-direction-1','against')
        p.select_option('#evidence-strength-1','5')
        p.fill('#evidence-reason-1','出现反向证据')
        click(p,'保存研究')
        expect(p.locator('h1')).to_have_text('未命名研究')
        saved = library_json(raw(p))['analyses'][0]
        self.assertEqual([t['name'] for t in saved['traits']], ['判断0','判断1'])
        self.assertEqual(len(saved['evidence']), 2)
        self.assertEqual(saved['evidence'][1]['reasoning'], '出现反向证据')
        click(p,'编辑研究')
        expect(p.locator('#trait-description-1')).to_have_value('描述1')
        expect(p.locator('#evidence-strength-1')).to_have_value('5')

    def test_r4_legacy_review_with_missing_links_and_duplicate_evidence(self):
        d = sample()
        d['people'] = []
        d['materials'] = []
        duplicate = [dict(function='Ti',direction='support',strength=4,reasoning='旧证据甲', legacy=True),
                     dict(function='Ti',direction='against',strength=2,reasoning='旧证据乙')]
        d['analyses'] = [dict(id='r', subjectPersonId=None, subjectLabel='旧人物', materialIds=[], title='历史研究',
                              traits=[dict(name='判断甲', description='保留', extra='旧字段')],
                              evidence=duplicate, **STAMP)]
        p = self.page(d, '/analysis/r/edit')
        expect(p.get_by_text('旧人物（原人物已删除）')).to_be_visible()
        expect(p.get_by_text('此研究目前没有关联材料', exact=False)).to_be_visible()
        expect(p.get_by_text('历史重复证据', exact=False)).to_be_visible()
        expect(p.locator('#evidence-function-1')).to_have_value('Ti')
        p.fill('#research-interpretation','历史笔记更新')
        click(p,'保存')
        expect(p.locator('h1')).to_have_text('历史研究')
        result = library_json(raw(p))['analyses'][0]
        self.assertEqual(result['evidence'], duplicate)
        self.assertEqual(result['traits'], d['analyses'][0]['traits'])
        self.assertEqual((result['subjectPersonId'],result['subjectLabel'],result['materialIds']), (None,'旧人物',[]))
        p.goto(self.url+'#/materials/new')
        for field in ['title','source','content']:
            p.fill('#mat-'+field,'无人物材料')
        click(p,'保存材料')
        expect(p.locator('h1')).to_have_text('无人物材料')
        click(p,'＋ 新建研究')
        click(p,'保存研究')
        expect(p.locator('#res-subject')).to_have_attribute('aria-invalid','true')
        self.assertEqual(len(library_json(raw(p))['analyses']),1)

    def test_r4_calendar_date_in_shanghai_and_los_angeles(self):
        for tz in ['Asia/Shanghai','America/Los_Angeles']:
            with self.subTest(timezone=tz):
                ctx = self.browser.new_context(timezone_id=tz)
                self.addCleanup(ctx.close)
                p = self.page(sample(),'/person/p',context=ctx)
                p.get_by_role('tab',name='关联材料').click()
                expect(p.locator('#person-materials .material-card-inner').first).to_contain_text('2025年3月8日')
                p.goto(self.url+'#/materials/m1/edit')
                expect(p.locator('#mat-date')).to_have_value('2025-03-08')
                before = raw(p)
                p.fill('#mat-date','')
                click(p,'保存')
                expect(p.locator('#mat-date')).to_have_attribute('aria-invalid','true')
                expect(p.get_by_text('请填写发生日期。')).to_be_visible()
                self.assertEqual(raw(p),before)
                p.fill('#mat-date','2025-03-09')
                click(p,'保存')
                expect(p.locator('time')).to_have_text('2025年3月9日')
                expect(p.locator('time')).to_have_attribute('datetime', '2025-03-09')
                self.assertEqual(library_json(raw(p))['materials'][0]['date'],'2025-03-09')

    def test_r4_editor_widths_and_mobile_accessibility(self):
        d = sample()
        d['people'][0]['name'] = '长名称'+'P'*110
        d['materials'][0]['title'] = '长材料标题'+'M'*140
        d['materials'][0]['tags'] = ['长标签'+'T'*155, '逗号,标签', '逗号,标签']
        d['analyses'] = [dict(id='r',subjectPersonId='p',subjectLabel=d['people'][0]['name'],
                              materialIds=['m1'],traits=[dict(name='判断')],evidence=[],**STAMP)]
        p = self.page(d, '/materials/m1/edit')
        original = raw(p)
        for width in [320,390,820,1024,1440]:
            p.set_viewport_size(dict(width=width,height=760))
            for route, label in [
                ('materials/m1/edit','新增标签'),('analysis/r/edit','观察、思考及疑问'),('person/p/edit','简短描述'),
                ('analysis/r/add-materials','搜索材料'),
            ]:
                with self.subTest(width=width,route=route):
                    p.goto(self.url+'#/'+route)
                    field = p.get_by_label(label,exact=True)
                    field.evaluate('e=>e.scrollIntoView({block:"center"})')
                    self.assertTrue(field.evaluate('e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+8,r.y+r.height/2))}'))
                    self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'),width)
                    self.assertTrue(p.locator('.form-actions button[type=submit]').evaluate(
                        'e=>{const r=e.getBoundingClientRect();return e===document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)}'))
        self.assertEqual(raw(p),original)

    def test_r5_data_roundtrip_and_stats(self):
        d = sample()
        d['materials'][0].update(tags=['逗,号','保留','保留'], content='原文\r\n下一行', extra={'kept':True})
        d['analyses'] = [dict(id='legacy', subjectPersonId=None, subjectLabel='旧人物', materialIds=['m1'], traits=[],
                             evidence=[dict(function='Ti', direction='support', strength=3),
                                       dict(function='Ti', direction='against', strength=2)], **STAMP)]
        p = self.page(d,'/data')
        original = raw(p)
        p.reload()
        expect(p.locator('.data-overview dd, .data-metadata dd')).to_have_text(['1','2','1','v8','0','0'])
        exported = download(p,'导出备份')
        self.assertEqual(exported, original)
        self.assertEqual(json.loads(exported), envelope(d))
        q = self.page(sample(), '/data')
        previous = raw(q)
        upload(q,exported)
        expect(q.locator('.modal-message')).to_contain_text('将整库替换')
        click(q,'取消')
        self.assertEqual(raw(q),previous)
        upload(q,exported)
        click(q,'替换并导入')
        expect(q.locator('#app-notice')).to_contain_text('导入成功')
        expect(q.locator('.data-overview dd, .data-metadata dd')).to_have_text(['1','2','1','v8','1','0'])
        q.locator('.recovery-options > summary').click()
        q.locator('.recovery-options .archive-panel summary').click()
        self.assertEqual(download(q,'下载原件'),previous)
        self.assertEqual(library_json(raw(q)),d)
        self.assertEqual(raw(p),original)

    def test_r5_data_unavailable(self):
        for value in ('{', '{"schemaVersion":9}'):
            p = self.page(value, '/data')
            expect(p.locator('h1')).to_have_text('本地资料保护模式')
            expect(p.locator('.archive-nav')).to_have_count(0)
            self.assertEqual(download(p,'下载原件'),value)
        q = self.page(route='/data', init="""Storage.prototype.getItem = () => { throw Error('拒绝读取') }""")
        expect(q.locator('h1')).to_have_text('本地资料保护模式')
        expect(q.locator('main')).to_contain_text('拒绝读取')
        expect(q.locator('.archive-nav')).to_have_count(0)

    def test_r5_search_matches_committed_content(self):
        d = sample()
        d['people'][0].update(name='林知遥',description='CaseTest人物')
        d['materials'][0].update(content='会议正文：核对版本 Alpha',tags=['关键标签'])
        d['analyses'] = [dict(id='detached', subjectPersonId=None, subjectLabel='先前研究对象', materialIds=[],
                             excerpt='原文摘录', interpretation='分析笔记 Beta', traits=[],
                             evidence=[dict(function='Ti', direction='support', strength=3, reasoning='推断理由')], **STAMP)]
        p = self.page(d,'/search')
        before = raw(p)
        query = p.get_by_role('searchbox', name='跨库搜索')
        expect(query).to_be_focused()
        expect(p.locator('main')).to_contain_text('输入关键词')
        for keyword, group, title in [('林知遥','人物','林知遥'),('casetest','人物','林知遥'),
                                      ('alpha','材料','m1'),('关键标签','材料','m1'),
                                      ('beta','研究','未命名研究'),('推断理由','研究','未命名研究'),
                                      ('先前研究对象','研究','未命名研究')]:
            query.fill(keyword)
            expect(p.get_by_role('region',name=group+'结果').get_by_role('link',name=title)).to_be_visible()
            expect(p.locator('.search-results mark').first).to_have_text(keyword,ignore_case=True)
        p.get_by_role('link',name='未命名研究',exact=True).click()
        expect(p).to_have_url(self.url+'#/analysis/detached')
        click(p,'← 返回')
        expect(query).to_have_value('先前研究对象')
        click(p,'清空关键词')
        expect(query).to_be_focused()
        query.fill('不存在[.*]')
        expect(p.locator('main')).to_contain_text('没有匹配结果')
        self.assertEqual(raw(p),before)

    def test_r5_search_history_large_results_and_draft(self):
        d = sample()
        m = d['materials'][0]
        d['materials'] = [dict(m,id='row'+str(i),title='匹配材料'+str(i)) for i in range(45)]
        p = self.page(d,'/materials/row0/edit')
        before = raw(p)
        p.fill('#mat-title','尚未提交的私有文本')
        p.get_by_role('navigation',name='工作空间').get_by_role('link',name='全局搜索').click()
        expect(p.get_by_role('dialog')).to_contain_text('有未保存的修改')
        click(p,'继续编辑')
        expect(p.locator('#mat-title')).to_have_value('尚未提交的私有文本')
        p.get_by_role('navigation',name='工作空间').get_by_role('link',name='全局搜索').click()
        click(p,'保留草稿并搜索')
        query = p.get_by_role('searchbox',name='跨库搜索')
        query.fill('尚未提交的私有文本')
        expect(p.locator('main')).to_contain_text('没有匹配结果')
        query.fill('匹配材料')
        p.get_by_role('combobox',name='结果类型').select_option('材料')
        group = p.get_by_role('region',name='材料结果')
        expect(group.get_by_role('link')).to_have_count(8)
        expect(group.locator('h2')).to_have_text('材料 · 45 条')
        click(p,'查看更多')
        result = group.get_by_role('link').last
        result.scroll_into_view_if_needed()
        scroll = p.evaluate('scrollY')
        title = result.inner_text()
        result.click()
        expect(p.locator('h1')).to_have_text(title)
        click(p,'← 返回')
        expect(query).to_have_value('匹配材料')
        expect(group).to_contain_text('第 2 / 6 页')
        self.assertAlmostEqual(p.evaluate('scrollY'),scroll,delta=2)
        click(p,'关闭搜索')
        expect(p.locator('#mat-title')).to_have_value('尚未提交的私有文本')
        self.assertEqual(raw(p),before)

    def test_r5_search_suspended_draft_rejects_stale_save(self):
        p = self.page(sample(), '/materials/m1/edit')
        p.fill('#mat-title','原编辑草稿')
        p.get_by_role('navigation',name='工作空间').get_by_role('link',name='全局搜索').click()
        click(p,'保留草稿并搜索')
        p.goto(self.url+'#/materials/m1/edit')
        p.fill('#mat-title','同页更新后的资料')
        click(p,'保存')
        expect(p.locator('.material-title')).to_have_text('同页更新后的资料')
        committed = raw(p)
        p.go_back()
        click(p,'关闭搜索')
        expect(p.locator('#mat-title')).to_have_value('原编辑草稿')
        click(p,'保存')
        expect(p.locator('[role=alert]')).to_contain_text('资料库在搜索期间已变更')
        expect(p.locator('#mat-title')).to_have_value('原编辑草稿')
        self.assertEqual(raw(p),committed)

    def test_r5_layout_and_search_protection(self):
        p = self.page(sample(), '/more')
        before = raw(p)
        for width in (320,390,820,1024,1440):
            p.set_viewport_size(dict(width=width,height=820))
            nav = p.get_by_role('navigation', name='工作空间')
            if width <= 640:
                nav.get_by_role('link',name='更多').click()
                expect(p.locator('main').get_by_role('link',name='使用指南')).to_be_visible()
                p.locator('main').get_by_role('link',name='数据管理').click()
                p.locator('.mobile-search').click()
            else:
                nav.get_by_role('link',name='数据管理').click()
                nav.get_by_role('link',name='全局搜索').click()
            expect(p.locator('h1')).to_have_text('全局搜索')
            p.get_by_role('searchbox',name='跨库搜索').fill('访谈')
            self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'),width)
            click(p,'关闭搜索')
            expect(p.locator('h1')).to_have_text('数据管理')
            self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'),width)
        self.assertEqual(raw(p),before)
        q = self.page('{"schemaVersion":9}', '/search')
        expect(q.locator('h1')).to_have_text('本地资料保护模式')
        expect(q.locator('input[type=search]')).to_have_count(0)

    def test_r6_titles_sources_and_record_actions(self):
        d = sample()
        d['people'][0]['description'] = '完整描述' * 40
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
                              materialIds=['m1'], traits=[], evidence=[], **STAMP)]
        p = self.page(d)
        nav = p.get_by_role('navigation', name='工作空间')
        for label in ('人物档案', '材料库', '研究库'):
            nav.get_by_role('link', name=label, exact=True).click()
            expect(p.locator('.btn-back')).to_have_count(0)
        p.go_back()
        expect(p.locator('h1')).to_have_text('材料库')
        expect(p.locator('.btn-back')).to_have_count(0)
        p.go_forward()
        p.reload()
        expect(p.locator('.btn-back')).to_have_count(0)
        p.locator('.rl-card-inner').click()
        expect(p.locator('h1')).to_have_text('未命名研究')
        expect(p.locator('.research-subject')).to_contain_text('小林')
        click(p, 'm1')
        expect(p.locator('h1')).to_have_text('m1')
        citation = p.locator('.material-analyses')
        expect(citation).to_contain_text('小林')
        expect(citation.get_by_role('button', name='编辑')).to_have_count(0)
        citation.get_by_role('button', name='未命名研究').click()
        click(p, '小林')
        expect(p.locator('h1')).to_have_text('小林')
        expect(p.get_by_role('button', name='新建研究')).to_have_count(1)
        p.locator('.record-actions summary').click()
        expect(p.get_by_role('button', name='删除人物')).to_be_visible()
        click(p, '← 返回')
        expect(p.locator('h1')).to_have_text('未命名研究')
        click(p, '← 返回')
        expect(p.locator('h1')).to_have_text('m1')
        self.assertEqual(library_json(raw(p)), d)
        p.goto(self.url+'#/')
        p.locator('.archive-stats a').first.click()
        expect(p.locator('h1')).to_have_text('人物档案')
        click(p, '← 返回')
        expect(p.locator('h1')).to_have_text('研究工作台')
        direct = self.page(d, '/person/p')
        click(direct, '← 返回')
        expect(direct).to_have_url(self.url+'#/people')
        expect(direct.locator('.btn-back')).to_have_count(0)

    def test_r6_mobile_low_frequency_and_single_page(self):
        d = sample()
        d['materials'][0]['tags'] = ['稀有甲']
        d['materials'][1]['tags'] = ['稀有乙']
        context = self.browser.new_context(viewport=dict(width=320, height=670))
        self.addCleanup(context.close)
        p = self.page(d, '/materials', context=context)
        before = raw(p)
        expect(p.locator('.library-pager')).to_have_count(0)
        p.locator('.catalog-filters > summary').click()
        tags = p.locator('[data-filter=tags]')
        expect(tags).not_to_have_attribute('open', '')
        tags.locator('summary').press('Enter')
        expect(tags).to_contain_text('暂无高频标签')
        expect(tags.locator('.filter-chip')).to_have_count(0)
        tags.get_by_role('button', name='查看更多标签').click()
        expect(tags.locator('.filter-chip')).to_have_count(2)
        tags.get_by_role('searchbox').fill('稀有乙')
        tags.get_by_role('button', name='稀有乙 · 1').click()
        p.locator('.catalog-filters > summary').click()
        expect(p.get_by_role('button', name='移除标签：稀有乙 · 1')).to_be_visible()
        expect(p.locator('.library-summary')).to_have_text('共 1 份材料')
        p.goto(self.url+'#/person/p/new-research')
        expect(p.locator('.picker-pages')).to_contain_text('共 2 份')
        expect(p.get_by_role('button', name='上一页')).to_have_count(0)
        self.assertEqual(p.locator('input[type=checkbox]').first.evaluate('e=>getComputedStyle(e).accentColor'), 'rgb(49, 91, 73)')
        self.assertEqual(raw(p), before)

    def test_r6_mobile_scroll_resize_and_long_reason(self):
        d = sample()
        d['materials'].extend(dict(d['materials'][0], id=f'a{i}', title=f'测试项{i}') for i in range(24))
        p = self.page(d, '/person/p/new-research')
        reason = '逐条核对后记录判断依据。'*35 + '\n\n' + '第二段保留原始换行。'*25
        p.set_viewport_size(dict(width=390, height=690))
        p.locator('.material-picker input').first.check()
        p.locator('.editor-theory summary').click()
        click(p,'＋ 添加八维证据')
        p.fill('#evidence-reason-0',reason)
        expect(p.get_by_role('navigation', name='工作空间')).to_be_hidden()
        self.assertEqual(p.locator('.material-picker').evaluate('e=>getComputedStyle(e).overflowY'), 'visible')
        p.evaluate('window.scrollTo(0, document.body.scrollHeight)')
        target = p.locator('#evidence-reason-0')
        target.focus()
        self.assertTrue(target.evaluate('e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+5,r.y+8))}'))
        for width, height in ((820,390), (390,690)):
            p.set_viewport_size(dict(width=width,height=height))
            expect(target).to_have_value(reason)
        p.locator('.mobile-search').click()
        click(p,'保留草稿并搜索')
        click(p,'关闭搜索')
        expect(target).to_have_value(reason)
        expect(p.locator('.material-picker input').first).to_be_checked()
        click(p, '保存研究')
        expect(p.locator('h1')).to_have_text('未命名研究')
        self.assertEqual(library_json(raw(p))['analyses'][0]['evidence'][0]['reasoning'],reason)

    def test_r6_dialog_keyboard_and_accessibility_tree(self):
        p = self.page(sample(), '/materials/new')
        open_person = p.get_by_role('button', name='＋ 新建人物')
        open_person.focus()
        p.keyboard.press('Enter')
        quick = p.get_by_role('dialog', name='新建人物')
        expect(quick.get_by_label('名称（必填）')).to_be_focused()
        self.assertIn('textbox "名称（必填）"', quick.aria_snapshot())
        p.keyboard.press('Shift+Tab')
        expect(quick.get_by_role('button', name='创建并选中')).to_be_focused()
        p.keyboard.press('Tab')
        expect(quick.get_by_label('名称（必填）')).to_be_focused()
        p.keyboard.type('Test')
        p.keyboard.press('Escape')
        exit_dialog = p.get_by_role('dialog', name='有未保存的修改')
        expect(exit_dialog.get_by_role('button', name='继续编辑')).to_be_focused()
        p.keyboard.press('Escape')
        expect(quick.get_by_label('名称（必填）')).to_be_focused()
        p.keyboard.press('Escape')
        exit_dialog.get_by_role('button', name='放弃修改').click()
        expect(open_person).to_be_focused()
        p.goto(self.url+'#/person/p')
        p.locator('.record-actions summary').press('Enter')
        delete = p.get_by_role('button', name='删除人物')
        delete.press('Enter')
        confirm = p.get_by_role('dialog', name='删除人物')
        expect(confirm.get_by_role('button', name='取消')).to_be_focused()
        cdp = p.context.new_cdp_session(p)
        tree = cdp.send('Accessibility.getFullAXTree')['nodes']
        exposed = [(node.get('role', {}).get('value'), node.get('name', {}).get('value'))
                   for node in tree if not node['ignored']]
        self.assertIn(('dialog', '删除人物'), exposed)
        self.assertNotIn(('navigation', '工作空间'), exposed)
        cdp.detach()
        p.keyboard.press('Escape')
        expect(delete).to_be_focused()
        p.goto(self.url+'#/data')
        p.get_by_role('button', name='导入备份').focus()
        upload(p, sample())
        confirm = p.get_by_role('dialog', name='确认导入')
        expect(confirm.get_by_role('button', name='取消')).to_be_focused()
        p.keyboard.press('Shift+Tab')
        expect(confirm.get_by_role('button', name='替换并导入')).to_be_focused()
        p.keyboard.press('Escape')
        expect(p.get_by_role('button', name='导入备份')).to_be_focused()
        self.assertEqual(library_json(raw(p)), sample())

    def test_r6_onboarding_focus_and_reduced_motion(self):
        p = self.browser.new_page(reduced_motion='reduce')
        self.addCleanup(p.close)
        p.goto(self.url)
        welcome = p.get_by_role('dialog', name='Noema')
        example = welcome.get_by_role('button', name='看一个例子')
        expect(example).to_be_focused()
        p.keyboard.press('Enter')
        tutorial = p.get_by_role('dialog', name='资料归档示例')
        expect(tutorial.get_by_role('button', name='下一步')).to_be_focused()
        p.keyboard.press('Enter')
        expect(tutorial.get_by_role('button', name='下一步')).to_be_focused()
        p.keyboard.press('Escape')
        expect(tutorial).to_have_count(0)
        expect(p.locator('h1')).to_be_focused()
        link = p.get_by_role('link', name='人物档案', exact=True)
        link.focus()
        self.assertEqual(link.evaluate('e=>getComputedStyle(e).outlineStyle'), 'solid')
        self.assertEqual(link.evaluate('e=>getComputedStyle(e).transitionDuration'), '0s')
        self.assertIsNone(raw(p))

    def test_r6_verification_message_and_original_identity(self):
        d = sample()
        p = self.page(d, '/materials/m1/edit')
        before = raw(p)
        p.fill('#mat-title','候选标识')
        p.evaluate("""(key) => {
            const read = Storage.prototype.getItem, write = Storage.prototype.setItem;
            let wrote = false, fail = true;
            Storage.prototype.setItem = function(k,v) { write.call(this,k,v); if(k===key) wrote=true; };
            Storage.prototype.getItem = function(k) {
                if(k===key && wrote && fail) { fail=false; throw Error('回读失败'); }
                return read.call(this,k);
            };
        }""", V8_KEY)
        click(p, '保存')
        expect(p.locator('[role=alert]')).to_contain_text('主库可能已变化')
        expect(p.locator('[role=alert]')).not_to_contain_text('未提交')
        expect(p.get_by_role('button', name='重新读取主库')).to_be_visible()
        self.assertNotEqual(raw(p), before)
        self.assertEqual(library_json(download(p,'导出待核对候选副本'))['materials'][0]['title'], '候选标识')
        expect(p.locator('#mat-title')).to_have_value('候选标识')
        key = 'cognitive-model:original:2025-03-08T08:00:00.000Z'
        q = self.page(d, '/data')
        q.evaluate('([k,v])=>localStorage.setItem(k,v)', [key, before])
        q.reload()
        expect(q.locator('.data-metadata')).to_contain_text('可读本地原件')
        expect(q.get_by_text('共享浏览器存储配额', exact=False)).to_have_count(1)
        q.locator('.recovery-options > summary').click()
        q.locator('.backup-row').locator('..').locator('summary').click()
        time = q.locator('.backup-row time')
        expect(time).to_have_attribute('datetime', key.split('original:')[1])
        expect(time).to_have_text('2025年3月8日 08:00:00（UTC）')
        with q.expect_download() as downloaded:
            click(q, '下载原件')
        self.assertEqual(downloaded.value.suggested_filename, 'original-' + key.split('original:')[1].replace(':','_') + '.json')
        self.assertEqual(downloaded.value.path().read_bytes().decode(), before)

    def test_r6_all_breakpoints_and_read_only_database(self):
        d = sample()
        d['materials'][0].update(title='档案'+'M'*170, tags=['标签'+'T'*150]*20, content='原文\n'+'长'*600)
        d['people'][0].update(name='测试人物'+'N'*140, description='长描述'+'A'*140)
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel=d['people'][0]['name'],
                              materialIds=['m1'], traits=[dict(name='判断',description='长'*100)],
                              evidence=[dict(function='Ti', direction='support',strength=3,reasoning='长'*200)], **STAMP)]
        p = self.page(d)
        before = raw(p)
        routes = ('', 'people', 'materials', 'research', 'person/p', 'materials/m1', 'analysis/r',
                  'person/p/function/Ti', 'person/p/edit', 'materials/m1/edit', 'analysis/r/edit',
                  'analysis/r/add-materials', 'data', 'search', 'more', 'how-it-works')
        for width in (320,390,640,641,768,820,900,901,1024,1150,1151,1440):
            p.set_viewport_size(dict(width=width, height=760))
            for route in routes:
                with self.subTest(width=width,route=route):
                    p.goto(self.url+'#/'+route)
                    expect(p.locator('.app-title')).to_be_visible()
                    self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'), width)
                    if route == 'data':
                        upload(p, d)
                        dialog = p.get_by_role('dialog', name='确认导入')
                        expect(dialog).to_be_visible()
                        self.assertTrue(dialog.evaluate('e=>e.clientWidth>=e.scrollWidth-1'))
                        dialog.get_by_role('button', name='取消').click()
                    if route.endswith('/edit') or route.endswith('/add-materials'):
                        expect(p.locator('.btn-back')).to_be_visible()
                        self.assertEqual(p.locator('.archive-nav').is_visible(), width>640)
                        p.evaluate('scrollTo(0,document.documentElement.scrollHeight)')
                        save = p.locator('form button[type=submit]')
                        self.assertTrue(save.evaluate('e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}'))
        self.assertEqual(raw(p), before)

    def test_r6_text_contrast(self):
        d = sample()
        d['materials'][0]['tags'] = ['辅助文字']
        p = self.page(d, '/materials')
        for selector in ('.app-title', '.material-card-title', '.material-card-meta', '.person-chip-mini', '.tag-chip'):
            contrast = p.locator(selector).first.evaluate("""node => {
                const channels = color => color.match(/[\\d.]+/g).map(Number);
                const light = color => channels(color).slice(0,3)
                    .map(channel => channel / 255)
                    .reduce((sum, c, i) => sum + [.2126,.7152,.0722][i] *
                        (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4), 0);
                let background = 'rgb(255,255,255)';
                for (let parent = node; parent; parent = parent.parentElement) {
                    const color = getComputedStyle(parent).backgroundColor;
                    if ((channels(color)[3] ?? 1) === 1) { background = color; break; }
                }
                const a = light(getComputedStyle(node).color), b = light(background);
                return (Math.max(a,b)+.05) / (Math.min(a,b)+.05);
            }""")
            self.assertGreaterEqual(contrast, 4.5, selector)

    def test_r7_audit_invalid_v7_and_malformed_routes(self):
        data = sample()
        data['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
                                 materialIds=['m1'], traits=[], evidence=[], **STAMP)]
        p = self.page(data, '/data')
        original = raw(p)
        variants = [
            (lambda d: d['analyses'][0].update(materialIds=['m1','m1','m2','m2']), '重复'),
            (lambda d: d['analyses'][0].update(subjectLabel='另一个人'), '名称不一致'),
            (lambda d: d['materials'][0].update(date='2025-02-31'), '日期无效'),
        ]
        for mutate, error in variants:
            candidate = library_json(original)
            mutate(candidate)
            upload(p, candidate)
            expect(p.locator('[role=alert]')).to_contain_text(error)
            expect(p.get_by_role('dialog')).to_have_count(0)
            self.assertEqual(raw(p), original)
        for route, metadata, texts in [
            ('people', '.person-card-meta', ['朋友','材料 2 份','研究 1 条']),
            ('research', '.rl-card-meta', ['研究谁 · 小林','1 份材料']),
        ]:
            p.goto(self.url+'#/'+route)
            row = p.locator(metadata).first
            expect(row.locator(f':scope > span:nth-child(-n+{len(texts)})')).to_have_text(texts)
            self.assertEqual(row.evaluate('e=>getComputedStyle(e).display'), 'flex')
        for route in ['materials/%', 'person/%/edit', 'person/p/function/%', 'analysis/%/edit']:
            p.goto(self.url+'#/'+route)
            expect(p.get_by_role('heading', name='研究工作台')).to_be_visible()
            self.assertEqual(raw(p), original)

    def test_r7_visual_changes_and_calendar_birthday(self):
        for timezone in ['Asia/Shanghai','America/Los_Angeles']:
            with self.subTest(timezone=timezone), self.browser.new_context(
                timezone_id=timezone, viewport={'width': 390, 'height': 820}, has_touch=True
            ) as context:
                data = sample()
                data['people'][0]['birthday'] = '1996-03-08'
                p = self.page(data, context=context)
                actions = p.locator('.workspace-header-actions')
                add = actions.get_by_role('button', name='＋ 新建材料')
                search = actions.get_by_role('link', name='全局搜索')
                self.assertEqual(add.bounding_box()['y'], search.bounding_box()['y'])
                p.set_viewport_size(dict(width=320,height=820))
                self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'), 320)
                p.goto(self.url+'#/how-it-works')
                expect(p.get_by_role('heading', name='使用指南')).to_be_visible()
                expect(p.get_by_role('heading', name='可选的理论视角')).to_be_visible()
                expect(p.get_by_text('Jungian cognitive functions')).to_be_visible()
                p.goto(self.url+'#/person/p/edit')
                field = p.get_by_label('生日', exact=True)
                expect(field).to_have_value('1996-03-08')
                expect(field).to_have_accessible_description('1996年3月8日')
                field.fill('1997-11-02')
                expect(field).to_have_accessible_description('1997年11月2日')
                click(p,'保存')
                expect(p.locator('.basic-value').filter(has_text='1997年11月2日')).to_be_visible()
                self.assertEqual(library_json(raw(p))['people'][0]['birthday'],'1997-11-02')

    def test_r7_deletions_keep_remaining_links_consistent(self):
        data = sample()
        data['people'].append(dict(data['people'][0], id='p2', name='保留对象'))
        data['materials'][0]['personIds'] = ['p', 'p2']
        data['analyses'] = [
            dict(id='r1', title='需保留的历史研究', subjectPersonId='p', subjectLabel='小林',
                 materialIds=['m1','m2'], traits=[], evidence=[], **STAMP),
            dict(id='r2', title='待删除研究', subjectPersonId='p2', subjectLabel='保留对象',
                 materialIds=['m2'], traits=[], evidence=[], **STAMP),
        ]
        p = self.page(data, '/person/p')
        p.locator('.record-actions summary').click()
        click(p,'删除人物')
        click(p,'删除')
        expect(p).to_have_url(self.url+'#/people')
        p.goto(self.url+'#/materials/m1')
        click(p,'删除材料')
        click(p,'删除')
        expect(p).to_have_url(self.url+'#/materials')
        p.goto(self.url+'#/analysis/r2')
        click(p,'删除研究')
        click(p,'删除')
        expect(p).to_have_url(self.url+'#/person/p2')
        saved = library_json(raw(p))
        self.assertEqual([x['id'] for x in saved['people']], ['p2'])
        self.assertEqual([(x['id'], x['personIds']) for x in saved['materials']], [('m2',[])])
        self.assertEqual([(x['id'],x['subjectPersonId'],x['subjectLabel'],x['materialIds'])
                          for x in saved['analyses']], [('r1',None,'小林',['m2'])])
        p.reload()
        expect(p.locator('h1')).to_have_text('保留对象')

    def test_f01_replaced_library_blocks_both_suspension_paths(self):
        for mutation in ('same-id-person', 'same-id-body', 'deleted-person', 'deleted-material'):
            with self.subTest(mutation=mutation):
                original = sample()
                p = self.page(original, '/materials/m1/add-analysis')
                p.fill('#research-title', '针对小林的研究')
                p.fill('#research-interpretation', '原编辑输入')
                p.locator('.material-preview summary').click()
                click(p,'去材料库新建材料 →')
                if mutation == 'same-id-person':
                    p.fill('#mat-title','尚未提交的材料')
                    p.get_by_role('navigation',name='工作空间').get_by_role('link',name='全局搜索').click()
                    click(p,'保留草稿并搜索')
                replacement = sample()
                if mutation == 'same-id-person':
                    replacement['people'][0]['name'] = '乙（同 ID）'
                elif mutation == 'same-id-body':
                    replacement['materials'][0]['content'] = '同 ID 的另一份原文'
                elif mutation == 'deleted-person':
                    replacement['people'] = []
                    for material in replacement['materials']:
                        material['personIds'] = []
                else:
                    replacement['materials'].pop(0)
                p.get_by_role('navigation',name='工作空间').get_by_role('link',name='数据管理').click()
                upload(p,replacement)
                click(p,'替换并导入')
                expect(p.locator('#app-notice')).to_contain_text('导入成功')
                committed = raw(p)
                self.assertEqual(library_json(committed), replacement)
                p.go_back()
                if mutation == 'same-id-person':
                    click(p,'关闭搜索')
                    expect(p.locator('#mat-title')).to_have_value('尚未提交的材料')
                    expect(p.get_by_text('草稿待核对',exact=False)).to_be_visible()
                    self.assertEqual(json.loads(download(p,'下载待核对草稿'))['input']['title'],'尚未提交的材料')
                    click(p,'取消')
                    click(p,'放弃修改')
                else:
                    p.go_back()
                expect(p.locator('#research-title')).to_have_value('针对小林的研究')
                expect(p.locator('#research-interpretation')).to_have_value('原编辑输入')
                expect(p.locator('#res-subject option:checked')).to_have_text('小林')
                self.assertEqual(p.locator('.material-preview pre').text_content(), original['materials'][0]['content'])
                expect(p.locator('.selected-chip')).to_have_text('m1×')
                click(p,'保存研究')
                expect(p.locator('[role=alert]')).to_contain_text('整库替换')
                draft = json.loads(download(p,'下载待核对草稿'))
                self.assertEqual((draft['input']['subjectPersonId'], draft['input']['materialIds']), ('p',['m1']))
                references = {(ref['table'],ref['id']):ref['record'] for ref in draft['originalReferences']}
                self.assertEqual(references[('people','p')], original['people'][0])
                self.assertEqual(references[('materials','m1')], original['materials'][0])
                self.assertEqual(raw(p), committed)
                q = self.page(route='/research', context=p.context)
                q.reload()
                self.assertEqual(library_json(raw(q)), replacement)
                expect(q.locator('.rl-card-inner')).to_have_count(0)

    def test_f01_owned_nested_additions_survive_search_and_no_early_research(self):
        p = self.page(sample(), '/materials/m1/add-analysis')
        p.fill('#research-title','保留原研究')
        p.fill('#research-interpretation','研究草稿')
        click(p,'去材料库新建材料 →')
        for field in ('title','content','source'):
            p.fill('#mat-'+field,'中途归档')
        p.get_by_role('navigation',name='工作空间').get_by_role('link',name='全局搜索').click()
        click(p,'保留草稿并搜索')
        click(p,'关闭搜索')
        expect(p.locator('#mat-title')).to_have_value('中途归档')
        click(p,'＋ 新建人物')
        p.fill('#quick-person-name','本次新增的人物')
        click(p,'创建并选中')
        expect(p.locator('.person-chip.active')).to_have_text('本次新增的人物')
        click(p,'保存材料')
        expect(p.locator('#research-title')).to_have_value('保留原研究')
        expect(p.locator('#research-interpretation')).to_have_value('研究草稿')
        committed = library_json(raw(p))
        added = committed['materials'][-1]
        self.assertEqual(committed['analyses'], [])
        self.assertEqual(added['personIds'], [committed['people'][-1]['id']])
        expect(p.locator('.selected-chip')).to_have_count(2)
        click(p,'保存研究')
        expect(p.locator('h1')).to_have_text('保留原研究')
        p.reload()
        saved = library_json(raw(p))['analyses'][0]
        self.assertEqual((saved['subjectPersonId'],saved['subjectLabel'],saved['materialIds']), ('p','小林',['m1',added['id']]))

    def test_f01_changed_material_without_replacement_blocks_original_draft(self):
        p = self.page(sample(), '/materials/m1/add-analysis')
        p.fill('#research-title','引用旧原文的研究')
        position = p.evaluate('history.state.position')
        click(p,'去材料库新建材料 →')
        p.get_by_role('navigation',name='工作空间').get_by_role('link',name='材料库').click()
        p.get_by_role('button',name='m1',exact=False).first.click()
        click(p,'编辑材料')
        p.fill('#mat-content','同 ID 改写后的原文')
        click(p,'保存')
        expect(p.locator('.material-original pre')).to_have_text('同 ID 改写后的原文')
        committed = raw(p)
        p.evaluate('position => history.go(position - history.state.position)',position)
        expect(p.locator('#research-title')).to_have_value('引用旧原文的研究')
        expect(p.get_by_text('原记录或关联对象已变化或删除。',exact=False)).to_be_visible()
        click(p,'保存研究')
        draft = json.loads(download(p,'下载待核对草稿'))
        self.assertEqual(next(ref['record']['content'] for ref in draft['originalReferences'] if ref['table']=='materials'),
                         sample()['materials'][0]['content'])
        self.assertEqual(raw(p), committed)
        self.assertEqual(library_json(committed)['analyses'],[])

    def test_f02_partial_edits_keep_complete_v7_objects_through_restore(self):
        data = sample()
        data['people'][0].update(name='  合成\r人\n甲\r\n末尾  ', gender='',
                                 description='  描述\r\n混合\r段\n落  ' * 60, mbti=' 合成\r\n资料 ')
        data['materials'][0].update(source='  来源\r甲\n乙\r\n丙  ', content='  原文\r\n混合\r行\n末尾  ',
                                   tags=['相同','含,逗号','相同',' 保留 '], extra={'original': '\r\n'})
        data['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel=data['people'][0]['name'],
            title='  历史\r\n研究 ' + '题'*220, excerpt='  原话\r\n其二\r其三\n末尾  ', interpretation='',
            materialIds=['m1'], traits=[dict(name=' 判断\r\n名称 ',description='',extra=['\r',''])],
            evidence=[dict(function='Ti',direction='support',strength=3,reasoning='  原理由\r\n混合\r理由\n末尾  ',
                           extension={'exact':'\r\n'}),dict(function='Ti',direction='against',strength=2,reasoning=''),
                      dict(function='Ne',direction='against',strength=2)], **STAMP)]
        data['modelSnapshots'] = [{'synthetic': True, 'note': '\r\n'}]
        data['extension'] = {'kept': ''}
        p = self.page(data, '/materials/m1/edit')

        def without_times(obj):
            result = json.loads(json.dumps(obj))
            result['app'].pop('updatedAt')
            for table in ('people','materials','analyses'):
                for row in result[table]:
                    row.pop('updatedAt')
            return result

        def verify():
            p.reload()
            self.assertEqual(without_times(library_json(raw(p))), without_times(data))

        expect(p.get_by_text('控件显示与原值不同。未修改时仍保留原值。').first).to_be_visible()
        p.fill('#mat-title','仅修改材料标题')
        click(p,'保存')
        expect(p.locator('h1')).to_have_text('仅修改材料标题')
        data['materials'][0]['title']='仅修改材料标题'
        verify()
        p.goto(self.url+'#/person/p/edit')
        p.fill('#person-birthday','1995-01-02')
        click(p,'保存')
        expect(p.locator('.basic-value').filter(has_text='1995年1月2日')).to_be_visible()
        data['people'][0]['birthday']='1995-01-02'
        verify()
        p.goto(self.url+'#/person/p/edit')
        p.select_option('#person-type','public')
        click(p,'保存')
        expect(p).to_have_url(self.url+'#/person/p')
        data['people'][0]['type']='public'
        verify()
        p.goto(self.url+'#/analysis/r/edit')
        p.fill('#research-interpretation','仅修改观察')
        click(p,'保存')
        expect(p.locator('.research-body')).to_have_text('仅修改观察')
        data['analyses'][0]['interpretation']='仅修改观察'
        verify()
        p.goto(self.url+'#/analysis/r/edit')
        p.select_option('#evidence-strength-0','5')
        click(p,'保存')
        expect(p.locator('#app-notice')).to_contain_text('已保存')
        data['analyses'][0]['evidence'][0]['strength']=5
        verify()
        p.goto(self.url+'#/analysis/r/edit')
        p.fill('#evidence-reason-1','仅补充理由')
        click(p,'保存')
        expect(p.locator('.related-reasoning').filter(has_text='仅补充理由')).to_be_visible()
        data['analyses'][0]['evidence'][1]['reasoning']='仅补充理由'
        verify()
        p.goto(self.url+'#/person/p/edit')
        p.fill('#person-name','  明确改名  ')
        p.fill('#person-mbti','')
        click(p,'保存')
        expect(p.locator('h1')).to_have_text('明确改名')
        data['people'][0]['name']='明确改名'
        del data['people'][0]['mbti']
        data['analyses'][0]['subjectLabel']='明确改名'
        verify()
        p.goto(self.url+'#/data')
        exported = download(p,'导出备份')
        self.assertEqual(without_times(library_json(exported)),without_times(data))
        q = self.page(route='/data')
        upload(q,exported)
        click(q,'替换并导入')
        expect(q.locator('#app-notice')).to_contain_text('导入成功')
        q.reload()
        self.assertEqual(library_json(raw(q)),library_json(exported))

    def test_f03_formal_exports_read_persisted_bytes_and_preserve_draft(self):
        d = sample()
        d['materials'][0].update(content='合成\r\n原文\r', tags=['逗,号','重复','重复'], extension={'exact': ' 保留 '})
        d['analyses'] = [
            dict(id='r1', title='保留研究', subjectPersonId='p',subjectLabel='小林',
                 materialIds=['m1'], traits=[], evidence=[], **STAMP),
            dict(id='r2', title='删除研究', subjectPersonId='p',subjectLabel='小林',
                 materialIds=['m2'], traits=[], evidence=[], **STAMP),
        ]
        d['modelSnapshots'] = [{'synthetic': True, 'extension': 7}]
        a = self.page(d,'/materials/m1/edit')
        a.fill('#mat-title','标签页 A 未提交草稿')
        nav = a.get_by_role('navigation',name='工作空间')
        nav.get_by_role('link',name='全局搜索').click()
        click(a,'保留草稿并搜索')
        nav.get_by_role('link',name='数据管理').click()
        b = self.page(route='/new',context=a.context)
        b.fill('#person-name','标签页 B 已保存')
        click(b,'创建')
        expect(b.locator('h1')).to_have_text('标签页 B 已保存')

        def check_download():
            expected = raw(b)
            with a.expect_download() as downloaded:
                click(a,'导出备份')
            self.assertIn('-current-',downloaded.value.suggested_filename)
            self.assertEqual(downloaded.value.path().read_bytes().decode(),expected)
            expect(a.get_by_text('本页快照已过期',exact=False)).to_be_visible()
            return expected

        check_download()
        b.goto(self.url+'#/materials/m1/edit')
        b.fill('#mat-title','来自 B 的材料修订')
        click(b,'保存')
        expect(b.locator('h1')).to_have_text('来自 B 的材料修订')
        b.goto(self.url+'#/analysis/r2')
        click(b,'删除研究')
        click(b,'删除')
        expect(b).to_have_url(self.url+'#/person/p')
        current = check_download()
        result = library_json(current)
        self.assertEqual([r['id'] for r in result['analyses']],['r1'])
        self.assertEqual(result['analyses'][0]['materialIds'],['m1'])
        self.assertEqual(result['materials'][0]['content'],d['materials'][0]['content'])
        result['modelSnapshots'].append({'replacement':True})
        upload(b,result)
        click(b,'替换并导入')
        expect(b.locator('#app-notice')).to_contain_text('导入成功')
        exported = check_download()
        a.locator('.recovery-options > summary').click()
        with a.expect_download() as old:
            click(a,'当前标签页副本')
        self.assertIn('-tab-snapshot-',old.value.suggested_filename)
        self.assertEqual(library_json(old.value.path().read_bytes()),d)
        expect(a.locator('.data-overview dd')).to_have_text(['1','2','2'])
        click(a,'← 返回')
        click(a,'关闭搜索')
        expect(a.locator('#mat-title')).to_have_value('标签页 A 未提交草稿')
        expect(a.get_by_text('草稿待核对',exact=False)).to_be_visible()
        self.assertEqual(raw(a),exported)

        isolated = self.page(route='/data')
        upload(isolated,exported)
        click(isolated,'替换并导入')
        expect(isolated.locator('#app-notice')).to_contain_text('导入成功')
        isolated.reload()
        self.assertEqual(library_json(raw(isolated)),result)

    def test_f03_unverified_or_unreadable_storage_and_read_only_export(self):
        for state in ('bad-json','future','read-error','no-locks'):
            with self.subTest(state=state):
                options = {'init': "Object.defineProperty(navigator,'locks',{value:undefined})"} if state=='no-locks' else {}
                p = self.page(sample(),'/data',**options)
                original = raw(p)
                if state=='no-locks':
                    self.assertEqual(download(p,'导出备份'),original)
                    continue
                replacement = '{' if state=='bad-json' else '{"schemaVersion":9}'
                if state=='read-error':
                    p.evaluate("(key) => {const read=Storage.prototype.getItem; Storage.prototype.getItem=function(k){if(k===key) throw Error('拒绝读取'); return read.call(this,k);}}",V8_KEY)
                else:
                    p.evaluate('([k,v])=>localStorage.setItem(k,v)',[V8_KEY,replacement])
                downloads = []
                p.on('download',lambda event: downloads.append(event))
                click(p,'导出备份')
                expect(p.get_by_text('无法生成当前正式备份',exact=False)).to_be_visible()
                self.assertEqual(downloads,[])
                if state=='read-error':
                    expect(p.get_by_role('button',name='下载未验证的主库原始数据')).to_have_count(0)
                else:
                    self.assertEqual(download(p,'下载未验证的主库原始数据'),replacement)
                p.locator('.recovery-options > summary').click()
                self.assertEqual(download(p,'当前标签页副本'),original)

    def test_f03_uncertain_notice_and_candidate_survive_conflict_and_export(self):
        for failure in ('throw','mismatch'):
            with self.subTest(failure=failure):
                p = self.page(sample(), '/materials/m1/edit')
                p.fill('#mat-title','实际已写入的候选')
                p.evaluate("""([key,mode]) => {
                    const read=Storage.prototype.getItem, write=Storage.prototype.setItem;
                    let wrote=false, once=true;
                    Storage.prototype.setItem=function(k,v){write.call(this,k,v); if(k===key) wrote=true;};
                    Storage.prototype.getItem=function(k){
                        if(k===key && wrote && once){once=false; if(mode==='throw') throw Error('回读失败'); return '{}';}
                        return read.call(this,k);
                    };
                }""", [V8_KEY,failure])
                click(p,'保存')
                alert = p.locator('[role=alert]')
                expect(alert).to_contain_text('无法确认写入结果')
                committed = raw(p)
                p.fill('#mat-title','再次尝试但冲突')
                click(p,'保存')
                expect(alert).to_contain_text('写入冲突')
                expect(alert).to_contain_text('无法确认写入结果')
                for label, kind, value in [
                    ('导出待核对候选副本','candidate-unverified','实际已写入的候选'),
                    ('导出未保存副本','candidate-unsubmitted','再次尝试但冲突'),
                ]:
                    with p.expect_download() as item:
                        click(p,label)
                    self.assertIn(kind,item.value.suggested_filename)
                    self.assertEqual(library_json(item.value.path().read_bytes())['materials'][0]['title'],value)
                click(p,'重新读取主库')
                self.assertEqual(download(p,'下载已验证的持久化主库'),committed)
                expect(p.locator('#mat-title')).to_have_value('再次尝试但冲突')
                expect(alert).to_contain_text('无法确认写入结果')
                p.get_by_role('navigation',name='工作空间').get_by_role('link',name='全局搜索').click()
                click(p,'保留草稿并搜索')
                p.get_by_role('navigation',name='工作空间').get_by_role('link',name='数据管理').click()
                self.assertEqual(download(p,'导出备份'),committed)
                expect(alert).to_contain_text('无法确认写入结果')
                click(p,'确认已核对')
                expect(alert).not_to_contain_text('无法确认写入结果')
                self.assertEqual(raw(p),committed)

    def test_f04_unconfirmed_operations_expire_on_navigation_and_escape(self):
        data = sample()
        data['analyses'] = [dict(id='r',title='合成研究',subjectPersonId='p',subjectLabel='小林',
                                 materialIds=['m1','m2'],traits=[],evidence=[],**STAMP)]
        for action in ('back','forward','primary','hash','escape','import'):
            with self.subTest(action=action):
                p = self.page(data,'/materials/m1')
                before = raw(p)
                if action=='back':
                    p.goto(self.url+'#/materials/m2')
                    click(p,'删除材料')
                    expect(p.locator('.modal-message')).to_contain_text('m2')
                elif action=='forward':
                    p.goto(self.url+'#/analysis/r')
                    p.go_back()
                    click(p,'删除材料')
                elif action=='primary':
                    p.goto(self.url+'#/person/p')
                    p.locator('.record-actions summary').click()
                    click(p,'删除人物')
                    expect(p.locator('.modal-message')).to_contain_text('小林')
                elif action=='hash':
                    p.goto(self.url+'#/analysis/r')
                    p.locator('.research-material-remove').first.click()
                    expect(p.locator('.modal-message')).to_contain_text('合成研究')
                elif action=='escape':
                    p.goto(self.url+'#/analysis/r')
                    click(p,'删除研究')
                    expect(p.locator('.modal-message')).to_contain_text('合成研究')
                else:
                    p.goto(self.url+'#/data')
                    upload(p,sample())
                    expect(p.get_by_role('dialog',name='确认导入')).to_be_visible()
                p.evaluate("window.oldConfirm = document.querySelector('dialog[open] .modal-actions button:last-child')")
                if action in ('back','import'):
                    p.go_back()
                    expected = '/materials/m1'
                elif action=='forward':
                    p.go_forward()
                    expected = '/analysis/r'
                elif action=='primary':
                    p.locator('.archive-nav a[href="#/materials"]').evaluate('e=>e.click()')
                    expected = '/materials'
                elif action=='hash':
                    p.evaluate("location.hash='#/materials/m1'; window.oldConfirm.click()")
                    expected = '/materials/m1'
                else:
                    p.keyboard.press('Escape')
                    expected = '/analysis/r'
                expect(p).to_have_url(self.url+'#'+expected)
                expect(p.locator('dialog[open]')).to_have_count(0)
                p.evaluate('window.oldConfirm.click()')
                self.assertEqual(raw(p),before)

    def test_f04_stale_target_and_authorized_delayed_delete(self):
        d = sample()
        d['analyses'] = [dict(id='r',title='合成研究',subjectPersonId='p',subjectLabel='小林',
                              materialIds=['m1','m2'],traits=[],evidence=[],**STAMP)]
        p = self.page(d,'/materials/m1')
        p.goto(self.url+'#/materials/m2')
        click(p,'删除材料')
        q = self.page(route='/materials/m2/edit',context=p.context)
        q.fill('#mat-title','其他标签页已修改')
        click(q,'保存')
        expect(q.locator('h1')).to_have_text('其他标签页已修改')
        before = raw(q)
        click(p,'删除')
        expect(p.locator('[role=alert]')).to_contain_text('操作冲突')
        self.assertEqual(raw(p),before)
        expect(p).to_have_url(self.url+'#/materials/m2')
        p.reload()
        click(p,'删除材料')
        q.goto(self.url+'#/materials/m2')
        click(q,'删除材料')
        click(q,'删除')
        expect(q).to_have_url(self.url+'#/materials')
        deleted = raw(q)
        click(p,'删除')
        expect(p.locator('[role=alert]')).to_contain_text('操作冲突')
        self.assertEqual(raw(p),deleted)

        a = self.page(d,'/materials/m1')
        a.goto(self.url+'#/materials/m2')
        self.hold_next_lock(a)
        click(a,'删除材料')
        click(a,'删除')
        a.wait_for_function('typeof window.releaseLock === "function"')
        a.go_back()
        expect(a.locator('h1')).to_have_text('m1')
        a.evaluate('() => {window.releaseLock()}')
        expect(a.locator('#app-notice')).to_contain_text('已删除材料《m2》')
        expect(a).to_have_url(self.url+'#/materials/m1')
        result = library_json(raw(a))
        self.assertEqual([m['id'] for m in result['materials']],['m1'])
        self.assertEqual(result['analyses'][0]['materialIds'],['m1'])
        self.assertEqual(result['people'],d['people'])
        expect(a.locator('dialog[open]')).to_have_count(0)

    def test_f04_import_reading_is_bound_to_view_and_latest_request(self):
        for mode in ('leave-view','latest-request'):
            with self.subTest(mode=mode):
                p = self.page(sample(),'/data')
                before = raw(p)
                p.evaluate("""() => {
                  const read = File.prototype.arrayBuffer;
                  File.prototype.arrayBuffer = function() {
                    if (this.name==='a.json') return new Promise(resolve => {
                      window.releaseFile = async () => resolve(await read.call(this));
                    });
                    return read.call(this);
                  };
                }""")
                file = p.locator('input[type=file]')
                file.set_input_files(dict(name='a.json',mimeType='application/json',buffer=b'{'))
                p.wait_for_function('typeof window.releaseFile === "function"')
                if mode=='leave-view':
                    p.get_by_role('navigation',name='工作空间').get_by_role('link',name='人物档案').click()
                else:
                    data = sample()
                    data['people'][0]['name']='文件 B'
                    file.set_input_files(dict(name='b.json',mimeType='application/json',buffer=json.dumps(data).encode()))
                    expect(p.locator('.modal-message')).to_contain_text('b.json')
                p.evaluate('async () => {await window.releaseFile()}')
                expect(p.locator('[role=alert]')).not_to_contain_text('导入失败')
                self.assertEqual(raw(p),before)
                if mode=='latest-request':
                    expect(p.locator('.modal-message')).to_contain_text('b.json')
                    click(p,'替换并导入')
                    expect(p.locator('#app-notice')).to_contain_text('导入成功')
                    self.assertEqual(library_json(raw(p)),data)
                else:
                    expect(p.locator('dialog[open]')).to_have_count(0)

    def hold_next_lock(self, page):
        page.evaluate("""() => {
            const request = navigator.locks.request.bind(navigator.locks);
            window.lockCalls = 0;
            navigator.locks.request = (...args) => {
              if (++window.lockCalls !== 1) return request(...args);
              return new Promise(resolve => { window.releaseLock = () => resolve(request(...args)); });
            };
        }""")

    def test_f12_inline_person_submission_freezes_fields_and_restores_failure(self):
        for outcome in ('success','failure','conflict'):
            with self.subTest(outcome=outcome):
                p = self.page(sample(),'/materials/new')
                outer = '整个材料原文\r\n第二行'
                p.fill('#mat-title','尚未提交的材料')
                p.fill('#mat-source','合成资料')
                p.fill('#mat-content',outer)
                click(p,'＋ 新建人物')
                p.fill('#quick-person-name','先提交的合成人物')
                self.hold_next_lock(p)
                click(p,'创建并选中')
                p.wait_for_function('typeof window.releaseLock === "function"')
                for selector in ('#quick-person-name','#quick-person-type'):
                    expect(p.locator(selector)).to_be_disabled()
                expect(p.get_by_text('正在保存人物，请稍候。')).to_be_visible()
                dialog = p.get_by_role('dialog', name='新建人物')
                expect(dialog.get_by_role('button',name='取消')).to_be_disabled()
                expect(dialog.get_by_role('button',name='创建并选中')).to_be_disabled()
                p.keyboard.type('等待期间的输入')
                p.keyboard.press('Enter')
                p.keyboard.press('Escape')
                dialog.get_by_role('button',name='创建并选中').dispatch_event('dblclick')
                dialog.get_by_role('button',name='创建并选中').dispatch_event('click')
                p.locator('#quick-person-name').dispatch_event('keydown',{'key':'Enter'})
                expect(dialog).to_be_visible()
                expect(p.locator('#quick-person-name')).to_have_value('先提交的合成人物')
                self.assertEqual(p.evaluate('window.lockCalls'),1)
                if outcome=='failure':
                    p.evaluate("() => {window.previousWrite=Storage.prototype.setItem; Storage.prototype.setItem=()=>{throw Error('合成写入失败')};}")
                if outcome=='conflict':
                    q = self.page(route='/new', context=p.context)
                    q.fill('#person-name','其他标签页先保存')
                    click(q,'创建')
                    expect(q.locator('h1')).to_have_text('其他标签页先保存')
                before = raw(p)
                p.evaluate('() => {window.releaseLock()}')
                if outcome!='success':
                    expect(p.locator('[role=alert]')).to_contain_text('冲突' if outcome=='conflict' else '合成写入失败')
                    expect(p.locator('#quick-person-name')).to_be_enabled()
                    expect(p.locator('#quick-person-name')).to_be_focused()
                    expect(p.locator('#quick-person-name')).to_have_value('先提交的合成人物')
                    self.assertEqual(raw(p),before)
                    if outcome=='conflict':
                        p.keyboard.press('Escape')
                        click(p,'放弃修改')
                        expect(p.locator('#mat-title')).to_have_value('尚未提交的材料')
                        expect(p.locator('#mat-content')).to_have_value('整个材料原文\n第二行')
                        expect(p.locator('.person-chip.active')).to_have_count(0)
                        continue
                    p.evaluate('() => {Storage.prototype.setItem=window.previousWrite}')
                    click(p,'创建并选中')
                expect(dialog).to_have_count(0)
                expect(p.locator('.person-chip.active')).to_have_text('先提交的合成人物')
                expect(p.locator('#mat-content')).to_have_value('整个材料原文\n第二行')
                expect(p.locator('#mat-title')).to_have_value('尚未提交的材料')
                saved = library_json(raw(p))
                person = next(x for x in saved['people'] if x['name']=='先提交的合成人物')
                self.assertEqual(len(saved['people']),2)
                self.assertEqual(len(saved['materials']),2)
                click(p,'保存材料')
                expect(p.locator('h1')).to_have_text('尚未提交的材料')
                material = library_json(raw(p))['materials'][-1]
                self.assertEqual((material['personIds'],material['content']),([person['id']],'整个材料原文\n第二行'))

    def suspend_for_search(self, p):
        p.get_by_role('link', name='全局搜索', exact=True).filter(visible=True).first.click()
        click(p, '保留草稿并搜索')
        expect(p).to_have_url(self.url + '#/search')

    def visit_many(self, p, a, b, count):
        p.evaluate("""([a,b,count]) => {
            const link = document.createElement('a');
            document.body.append(link);
            for (let i=0; i<count; i++) {
                link.href = '#'+(i%2 ? a : b);
                link.click();
            }
            link.remove();
        }""", [a,b,count])

    def draft_dialog(self, p, count):
        click(p, f'会话草稿（{count}）')
        prompt = p.get_by_role('dialog', name='会话草稿')
        expect(prompt).to_be_visible()
        return prompt

    def test_f05_retained_drafts_survive_branch_and_remain_independent(self):
        p = self.page(sample(), '/people')
        original = raw(p)
        unload = "() => { const event = new Event('beforeunload', {cancelable:true}); window.dispatchEvent(event); return event.defaultPrevented; }"
        click(p, '新建人物')
        p.fill('#person-name', '合成人物草稿')
        self.assertTrue(p.evaluate(unload))
        self.suspend_for_search(p)
        p.evaluate('history.go(-2)')
        expect(p).to_have_url(self.url+'#/people')
        p.evaluate('history.go(2)')
        expect(p).to_have_url(self.url+'#/search')
        click(p, '关闭搜索')
        expect(p.locator('#person-name')).to_have_value('合成人物草稿')
        self.suspend_for_search(p)
        p.evaluate('history.go(-2)')
        expect(p).to_have_url(self.url+'#/people')
        p.locator('.archive-nav a[href="#/materials"]').click()
        expect(p.locator('h1')).to_have_text('材料库')
        self.assertTrue(p.evaluate(unload))
        self.assertEqual(raw(p), original)

        p.evaluate("location.hash = '/new'")
        p.fill('#person-name', '另一份合成人物草稿')
        self.suspend_for_search(p)
        p.evaluate("location.hash = '/materials/new'")
        p.fill('#mat-title', '合成材料草稿')
        p.fill('#mat-content', '合成材料原文\n保留换行')
        self.suspend_for_search(p)
        p.evaluate("location.hash = '/materials/m1/add-analysis'")
        p.fill('#research-title', '合成研究草稿')
        p.fill('#research-interpretation', '原始合成研究输入')
        self.suspend_for_search(p)
        self.visit_many(p, '/research', '/materials', 80)
        expect(p).to_have_url(self.url+'#/research')
        self.assertEqual(raw(p), original)
        self.assertEqual(p.evaluate('sessionStorage.length'), 0)

        prompt = self.draft_dialog(p, 4)
        expect(prompt.get_by_role('listitem')).to_have_count(4)
        expect(prompt.get_by_role('button', name='恢复 人物 · 合成人物草稿', exact=True)).to_be_focused()
        p.keyboard.press('Escape')
        expect(prompt).to_have_count(0)
        expect(p.get_by_role('button', name='会话草稿（4）')).to_be_focused()
        prompt = self.draft_dialog(p, 4)
        prompt.get_by_role('button', name='恢复 材料 · 合成材料草稿').click()
        expect(p.locator('#mat-content')).to_have_value('合成材料原文\n保留换行')
        prompt = self.draft_dialog(p, 3)
        prompt.get_by_role('button', name='恢复 研究 · 合成研究草稿').click()
        click(p, '保留当前草稿并切换')
        expect(p.locator('#research-interpretation')).to_have_value('原始合成研究输入')
        expect(p.locator('#res-subject')).to_have_value('p')
        expect(p.locator('.selected-chip')).to_have_text('m1×')

        prompt = self.draft_dialog(p, 3)
        prompt.get_by_role('button', name='恢复 人物 · 合成人物草稿', exact=True).click()
        click(p, '放弃修改')
        expect(p.locator('#person-name')).to_have_value('合成人物草稿')
        click(p, '创建')
        expect(p.locator('h1')).to_have_text('合成人物草稿')
        current = raw(p)
        db = library_json(current)
        self.assertEqual([person['name'] for person in db['people']], ['小林', '合成人物草稿'])
        self.assertEqual((db['materials'],db['analyses']), (sample()['materials'], []))
        prompt = self.draft_dialog(p, 2)
        expect(prompt.get_by_text('待核对',exact=True)).to_have_count(2)
        prompt.get_by_role('button', name='放弃 人物 · 另一份合成人物草稿').click()
        click(p, '保留')
        expect(prompt.get_by_role('listitem')).to_have_count(2)
        prompt.get_by_role('button', name='放弃 人物 · 另一份合成人物草稿').click()
        click(p, '确认放弃')
        prompt.get_by_role('button', name='放弃 材料 · 合成材料草稿').click()
        click(p, '确认放弃')
        expect(prompt).to_have_count(0)
        self.assertFalse(p.evaluate(unload))
        self.assertEqual(raw(p), current)
        p.reload()
        expect(p.locator('h1')).to_have_text('合成人物草稿')
        self.assertEqual(raw(p), current)

    def test_f05_detached_research_after_replace_is_reviewable_and_downloadable(self):
        initial = sample()
        p = self.page(initial, '/materials/m1/add-analysis')
        p.fill('#research-title', '研究甲的原始草稿')
        p.fill('#research-interpretation','原输入保持不变')
        click(p, '去材料库新建材料 →')
        p.fill('#mat-title', '独立材料草稿')
        self.suspend_for_search(p)
        self.visit_many(p, '/research', '/materials', 80)
        self.assertEqual(library_json(raw(p)), initial)
        replacement = sample()
        replacement['people'][0]['name'] = '乙，同 ID'
        replacement['materials'][0]['content'] = '乙的原文'
        upload(p, replacement)
        click(p, '替换并导入')
        expect(p.locator('#app-notice')).to_contain_text('导入成功')
        committed = raw(p)
        prompt = self.draft_dialog(p, 2)
        expect(prompt.get_by_text('待核对',exact=True)).to_have_count(2)
        with p.expect_download() as downloaded:
            prompt.get_by_role('button',name='下载 研究 · 研究甲的原始草稿').click()
        saved = json.loads(downloaded.value.path().read_bytes())
        self.assertEqual(saved['input']['materialIds'], ['m1'])
        self.assertEqual(saved['input']['subjectPersonId'], 'p')
        self.assertEqual(saved['originalReferences'][0]['record'], initial['people'][0])
        self.assertEqual(saved['originalReferences'][1]['record'], initial['materials'][0])
        prompt.get_by_role('button',name='恢复 研究 · 研究甲的原始草稿').click()
        expect(p.locator('#research-interpretation')).to_have_value('原输入保持不变')
        expect(p.locator('#res-subject option:checked')).to_have_text('小林')
        self.assertEqual(p.locator('.material-preview pre').text_content(), initial['materials'][0]['content'])
        click(p, '保存研究')
        expect(p.locator('[role=alert]')).to_contain_text('整库替换')
        self.assertEqual(json.loads(download(p,'下载待核对草稿')), saved)
        self.assertEqual(raw(p), committed)
        q = self.page(route='/research', context=p.context)
        expect(q.locator('h1')).to_have_text('研究库')
        self.assertEqual(library_json(raw(q)), replacement)

    def test_f06_browser_eviction_uses_fallback_and_preserves_later_guard(self):
        for first, a, b in [('/new','/people','/new'),('/materials/m1','/materials','/materials/m1')]:
            with self.subTest(first=first):
                p = self.page(sample(), first)
                committed = raw(p)
                self.visit_many(p, a, b, 80)
                self.assertLess(p.evaluate('history.length'), 80)
                p.evaluate('history.go(1-history.length)')
                p.wait_for_function('navigation.currentEntry.index === 0 && history.state.position > 0')
                expect(p).to_have_url(self.url+'#'+b)
                p.set_viewport_size(dict(width=320,height=670))
                button = p.get_by_role('button',name='← 返回')
                self.assertTrue(button.evaluate(
                    'e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}'))
                button.evaluate('e=>{e.click();e.click()}')
                expect(p).to_have_url(self.url+'#'+a)
                p.locator('.archive-nav a[href="#/people"]').click()
                expect(p.locator('h1')).to_have_text('人物档案')
                click(p,'新建人物')
                p.fill('#person-name','历史边界后的输入')
                p.evaluate('history.back()')
                click(p,'继续编辑')
                expect(p).to_have_url(self.url+'#/new')
                expect(p.locator('#person-name')).to_have_value('历史边界后的输入')
                p.evaluate('history.back()')
                click(p,'放弃修改')
                expect(p).to_have_url(self.url+'#/people')
                p.evaluate('history.forward()')
                expect(p.locator('#person-name')).to_have_value('')
                p.reload()
                click(p,'← 返回')
                expect(p.locator('h1')).to_have_text('人物档案')
                self.assertEqual(raw(p),committed)

    def test_f06_missing_and_late_popstate_cannot_reuse_authorization(self):
        p = self.page(sample(), '/people')
        original = raw(p)
        click(p,'新建人物')
        p.evaluate("""() => {
            const go = history.go.bind(history);
            history.go = delta => { window.releaseLate = () => go(delta); };
            window.popCount = 0;
            addEventListener('popstate', () => ++window.popCount);
            window.restoreGo = () => { history.go = go; };
        }""")
        click(p,'← 返回')
        expect(p.locator('h1')).to_have_text('人物档案')
        fallback = p.evaluate('history.state.id')
        p.evaluate('() => {window.restoreGo();window.releaseLate()}')
        p.wait_for_function('window.popCount >= 2')
        expect(p).to_have_url(self.url+'#/people')
        self.assertEqual(p.evaluate('history.state.id'),fallback)
        p.locator('.archive-nav a[href="#/materials"]').click()
        expect(p.locator('h1')).to_have_text('材料库')
        p.evaluate("location.hash='/new'")
        p.fill('#person-name', '不会被迟到事件带离')
        p.evaluate("""() => {
            const go = history.go.bind(history);
            history.go = delta => { history.go = go; go(delta - 1); };
        }""")
        click(p,'← 返回')
        click(p,'放弃修改')
        click(p,'继续编辑')
        expect(p.locator('#person-name')).to_have_value('不会被迟到事件带离')
        p.evaluate('history.go(-2)')
        click(p,'放弃修改')
        expect(p).to_have_url(self.url+'#/people')
        p.evaluate("location.hash='/new'")
        p.fill('#person-name','失配后继续保护')
        p.evaluate('history.back()')
        click(p,'继续编辑')
        expect(p).to_have_url(self.url+'#/new')
        expect(p.locator('#person-name')).to_have_value('失配后继续保护')
        p.locator('.archive-nav a[href="#/materials"]').click()
        expect(p.get_by_text('有未保存的修改')).to_be_visible()
        p.evaluate("""() => {
            window.firstDialog = document.querySelector('.exit-dialog');
            const go = history.go.bind(history);
            history.go = () => { history.go = go; };
            history.back();
        }""")
        p.wait_for_function("!window.firstDialog.isConnected && document.querySelector('.exit-dialog')?.open")
        click(p,'继续编辑')
        expect(p).to_have_url(self.url+'#/new')
        expect(p.locator('#person-name')).to_have_value('失配后继续保护')
        self.assertEqual(raw(p),original)

    def test_f06_busy_editor_and_deleted_source(self):
        p = self.page(sample(), '/person/missing')
        p.evaluate("location.hash='/materials/m1'")
        expect(p.locator('h1')).to_have_text('m1')
        click(p,'← 返回')
        expect(p.locator('h1')).to_have_text('人物档案')
        original = raw(p)
        click(p,'新建人物')
        p.fill('#person-name','进行中的人物提交')
        self.hold_next_lock(p)
        click(p,'创建')
        p.wait_for_function('typeof window.releaseLock === "function"')
        p.evaluate("""() => {
            window.popCount = 0;
            addEventListener('popstate', () => ++window.popCount);
            history.back();
        }""")
        p.wait_for_function('window.popCount >= 2')
        expect(p).to_have_url(self.url+'#/new')
        expect(p.locator('#person-name')).to_have_value('进行中的人物提交')
        expect(p.get_by_text('有未保存的修改')).to_have_count(0)
        self.assertEqual(raw(p),original)
        p.evaluate('window.releaseLock()')
        expect(p.locator('h1')).to_have_text('进行中的人物提交')
        committed = library_json(raw(p))
        self.assertEqual(len(committed['people']), 2)
        self.assertEqual(committed['people'][1]['name'], '进行中的人物提交')
        self.assertEqual((committed['materials'],committed['analyses']), (sample()['materials'], []))

    def test_f06_watchdog_without_navigation_api(self):
        p = self.page(sample(), '/new', init="Object.defineProperty(window,'navigation',{value:undefined});")
        committed = raw(p)
        self.visit_many(p, '/people', '/new', 80)
        p.evaluate("""() => {
            addEventListener('popstate', () => { window.reachedBrowserBoundary = true; }, {once:true});
            history.go(1-history.length);
        }""")
        p.wait_for_function('window.reachedBrowserBoundary === true && history.state.position > 0')
        expect(p).to_have_url(self.url+'#/new')
        click(p,'← 返回')
        expect(p.locator('h1')).to_have_text('人物档案')
        p.locator('.archive-nav a[href="#/materials"]').click()
        expect(p.locator('h1')).to_have_text('材料库')
        p.evaluate("location.hash='/new'")
        p.fill('#person-name','兼容路径下的草稿')
        p.evaluate('history.back()')
        click(p,'继续编辑')
        expect(p.locator('#person-name')).to_have_value('兼容路径下的草稿')
        self.assertEqual(raw(p),committed)

    def delay_r01_travel(self, p, wrong_target=False):
        p.evaluate("""(wrongTarget) => {
            const go = history.go.bind(history);
            history.go = delta => {
                history.go = go;
                window.r01FrozenAtRequest = document.querySelector('.archive-edit-mode').inert;
                window.r01Release = () => go(delta - Number(wrongTarget));
            };
        }""", wrong_target)

    def prepare_r01_paste(self, p):
        p.context.grant_permissions(['clipboard-read', 'clipboard-write'])
        p.evaluate("navigator.clipboard.writeText('合成的等待期输入')")

    def attempt_r01_paste(self, p, field, value):
        expect(p.get_by_text('正在切换页面，请稍候。编辑暂时暂停。', exact=True)).to_be_visible(timeout=500)
        pos = field.evaluate("""e => {
            e.scrollIntoView({block:'center'});
            const r = e.getBoundingClientRect();
            return [r.x + r.width / 2, r.y + r.height / 2];
        }""")
        p.mouse.click(*pos)
        p.keyboard.press('Control+v')
        expect(field).to_have_value(value, timeout=300)

    def test_v21_evidence_distribution_layout_modes_and_updates(self):
        d = sample()
        rows = [dict(function='Se', direction='support', strength=4)] * 12 + [
            dict(function='Se', direction='against', strength=5),
            dict(function='Si', direction='against', strength=2),
            dict(function='Ne', direction='support', strength=1),
        ]
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
                              materialIds=['m1'], traits=[], evidence=rows, **STAMP)]
        p = self.page(d, '/person/p')
        p.get_by_role('tab', name='荣格八维').click()
        original = raw(p)
        cards = p.locator('.function-card-inner')
        expect(cards.locator('.fn-name')).to_have_text([
            'Se · 外倾感觉','Si · 内倾感觉','Ne · 外倾直觉','Ni · 内倾直觉',
            'Te · 外倾思考','Ti · 内倾思考','Fe · 外倾情感','Fi · 内倾情感'])
        expect(cards.first).to_contain_text('支持与反证并存')
        expect(cards.first).to_contain_text('支持 12 条 · 反证 1 条')
        plot = p.get_by_role('region', name='整体证据分布')
        expect(plot.get_by_role('img')).to_have_count(8)
        expect(plot.get_by_role('img', name='Se 外倾感觉，反证 1，支持 12（条）')).to_be_visible()
        expect(plot.get_by_role('img', name='Si 内倾感觉，反证 1，支持 0（条）')).to_be_visible()
        expect(plot.get_by_role('img', name='Ne 外倾直觉，反证 0，支持 1（条）')).to_be_visible()
        expect(plot.get_by_role('img', name='Fi 内倾情感，反证 0，支持 0（条）')).to_be_visible()
        for width, columns in [(1200,2),(820,2),(390,1),(320,1)]:
            p.set_viewport_size(dict(width=width,height=820))
            self.assertEqual(p.locator('.function-list').evaluate('e=>getComputedStyle(e).gridTemplateColumns.split(" ").length'),columns)
            self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'),width)
        weight = plot.get_by_role('button',name='加权证据')
        weight.press('Enter')
        expect(weight).to_have_attribute('aria-pressed','true')
        se=plot.get_by_role('img',name='Se 外倾感觉，反证 5，支持 48（强度和）')
        expect(plot.locator('[aria-live]')).to_contain_text('反证 48 ← 0 → 支持 48')
        self.assertAlmostEqual(se.locator('.against .evidence-bar').evaluate("e=>parseFloat(e.style.width)"),
                               100*5/48, places=4)
        self.assertEqual(se.locator('.support .evidence-bar').evaluate("e=>e.style.width"),'100%')
        self.assertEqual(raw(p),original)
        cards.first.click()
        expect(p).to_have_url(self.url+'#/person/p/function/Se')
        p.goto(self.url+'#/analysis/r/edit')
        p.select_option('#evidence-strength-0','5')
        click(p,'保存')
        p.goto(self.url+'#/person/p')
        p.get_by_role('tab', name='荣格八维').click()
        expect(cards.first).to_contain_text('支持 12 条 · 反证 1 条')
        weight.click()
        expect(plot.get_by_role('img',name='Se 外倾感觉，反证 5，支持 49（强度和）')).to_be_visible()
        p.goto(self.url+'#/analysis/r')
        click(p,'删除研究')
        click(p,'删除')
        expect(p).to_have_url(self.url+'#/person/p')
        p.get_by_role('tab',name='荣格八维').click()
        expect(plot.locator('[aria-live]')).to_have_text('暂无证据，两侧均为 0。')
        self.assertEqual(plot.locator('.evidence-bar').evaluate_all("els=>els.map(e=>e.style.width)"),['0%']*16)
        weight.click()
        self.assertEqual(plot.locator('.evidence-bar').evaluate_all("els=>els.map(e=>e.style.width)"),['0%']*16)
        expect(cards.first).to_contain_text('支持 0 条 · 反证 0 条')

    def test_v21_reason_field_grows_and_survives_redraw_and_draft(self):
        d = sample()
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
                              materialIds=['m1'], traits=[], evidence=[
                                  dict(function='Se',direction='support',strength=3,reasoning='已有理由')], **STAMP)]
        p = self.page(d,'/analysis/r/edit')
        field = p.locator('#evidence-reason-0')
        expect(field).to_have_attribute('rows','2')
        expect(field).to_have_value('已有理由')
        self.assertEqual(field.evaluate('e=>getComputedStyle(e).resize'),'vertical')
        initial = field.evaluate('e=>e.offsetHeight')
        long_reason = '\n'.join('可反复编辑的理由 '+str(i) for i in range(25))
        field.fill(long_reason)
        self.assertGreater(field.evaluate('e=>e.offsetHeight'), initial)
        self.assertTrue(field.evaluate('e=>e.scrollHeight > e.clientHeight'))
        p.select_option('#evidence-function-0','Ni')
        expect(field).to_have_value(long_reason)
        self.assertGreater(field.evaluate('e=>e.offsetHeight'), initial)
        self.suspend_for_search(p)
        click(p,'关闭搜索')
        expect(field).to_have_value(long_reason)
        click(p,'保存')
        expect(p).to_have_url(self.url+'#/analysis/r')
        self.assertEqual(library_json(raw(p))['analyses'][0]['evidence'][0]['reasoning'],long_reason)

    def test_noema_new_material_and_open_research_from_core_entries(self):
        d = sample()
        d['people'].append(dict(d['people'][0], id='p2', name='合成乙'))
        p = self.page(d,'/person/p')
        click(p,'添加材料')
        expect(p.locator('.person-chip.active')).to_have_text('小林')
        p.get_by_role('button',name='合成乙',exact=True).click()
        for key,value in dict(title='人物入口材料',source='合成来源',content='合成正文').items():
            p.fill('#mat-'+key,value)
        click(p,'保存材料')
        expect(p.locator('h1')).to_have_text('人物入口材料')
        saved = library_json(raw(p))['materials'][-1]
        self.assertEqual(saved['personIds'],['p','p2'])
        click(p,'＋ 新建研究')
        expect(p.locator('#res-subject')).to_have_value('')
        expect(p.locator('#res-subject optgroup').first).to_have_attribute('label','材料相关人物')
        expect(p.locator('.selected-chip')).to_contain_text('人物入口材料')
        click(p,'保存研究')
        expect(p.locator('#res-subject')).to_have_attribute('aria-invalid','true')
        click(p,'取消')
        p.goto(self.url+'#/materials/m1')
        click(p,'＋ 新建研究')
        expect(p.locator('#res-subject')).to_have_value('p')
        expect(p.locator('.selected-chip')).to_contain_text('m1')
        click(p,'取消')
        p.goto(self.url+'#/research')
        click(p,'＋ 新建研究')
        expect(p.locator('#res-subject')).to_have_value('')
        p.select_option('#res-subject','p')
        expect(p.locator('#picker-scope')).to_have_value('subject')
        p.locator('.picker-result').first.locator('summary').click()
        expect(p.locator('.picker-result pre').first).to_be_visible()
        p.locator('.material-picker input[value=m1]').check()
        click(p,'完成选材')
        expect(p.locator('.selected-chip')).to_be_visible()
        click(p,'保存研究')
        expect(p.locator('h1')).to_have_text('未命名研究')
        study=library_json(raw(p))['analyses'][-1]
        self.assertEqual((study['subjectPersonId'],study['materialIds'],study['evidence']),('p',['m1'],[]))
        self.assertEqual(library_json(raw(p))['materials'][-1],saved)

    def test_noema_model_and_function_entry_use_research_editor(self):
        p = self.page(sample(), '/person/p')
        before=raw(p)
        p.get_by_role('tab',name='荣格八维').click()
        p.get_by_role('link',name='＋ 添加八维证据').click()
        expect(p.get_by_role('button',name='＋ 添加八维证据')).to_be_focused()
        self.assertEqual(raw(p),before)
        click(p,'取消')
        p.goto(self.url+'#/person/p/function/Ti')
        p.get_by_role('link',name='＋ 添加 Ti 证据').click()
        expect(p.get_by_text('小林',exact=True)).to_be_visible()
        click(p,'＋ 添加八维证据')
        expect(p.locator('#evidence-function-0')).to_have_value('Ti')
        p.locator('.material-picker input[value=m1]').check()
        click(p,'保存研究')
        expect(p.locator('h1')).to_have_text('未命名研究')
        result=library_json(raw(p))['analyses'][0]
        self.assertEqual((result['subjectPersonId'],result['materialIds'],result['evidence'][0]['function']),('p',['m1'],'Ti'))

    def test_noema_tag_entry_composition_paste_and_historical_values(self):
        d=sample()
        d['materials'][0]['tags']=['旧,标签','重复','重复']
        p=self.page(d,'/materials/m1/edit')
        field=p.locator('#mat-tags')
        field.fill('输入法')
        field.evaluate("""e => {
            e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
            e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
        }""")
        expect(field).to_have_value('输入法')
        field.evaluate("e => e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))")
        field.press('Enter')
        expect(field).to_have_value('')
        field.fill('普通一,普通二')
        click(p,'添加标签')
        p.context.grant_permissions(['clipboard-read','clipboard-write'])
        p.evaluate("navigator.clipboard.writeText('粘贴一，粘贴二')")
        field.focus()
        field.press('Control+v')
        expect(p.get_by_role('button',name='移除标签 粘贴二')).to_be_visible()
        field.fill('新,原样')
        click(p,'原样添加为单个标签')
        field.fill('保存一，保存二')
        click(p,'保存')
        expect(p.locator('h1')).to_have_text('m1')
        self.assertEqual(library_json(raw(p))['materials'][0]['tags'],
            ['旧,标签','重复','重复','输入法','普通一','普通二','粘贴一','粘贴二','新,原样','保存一','保存二'])

    def test_noema_toast_and_advanced_recovery_are_separate(self):
        p = self.page(sample(),'/materials/m1/edit')
        p.clock.install()
        p.fill('#mat-title','保存提示测试')
        click(p,'保存')
        expect(p.locator('#app-notice .success-toast')).to_have_text('已保存。×')
        p.clock.fast_forward(3100)
        expect(p.locator('#app-notice')).to_be_empty()
        p.goto(self.url+'#/materials/m1/edit')
        p.fill('#mat-title','失败提示测试')
        p.evaluate("() => { Storage.prototype.setItem = () => { throw new Error('合成写入错误'); }; }")
        click(p,'保存')
        p.clock.fast_forward(3100)
        expect(p.locator('[role=alert]')).to_contain_text('合成写入错误')
        expect(p.get_by_role('button',name='导出未保存副本')).to_be_visible()
        click(p,'取消')
        click(p,'放弃修改')
        p.goto(self.url+'#/data')
        expect(p).to_have_title('Noema')
        expect(p.get_by_role('link',name='Noema 首页')).to_be_visible()
        expect(p.get_by_role('button',name='导出备份')).to_be_visible()
        expect(p.get_by_role('button',name='当前标签页副本')).not_to_be_visible()
        p.locator('.recovery-options > summary').click()
        expect(p.get_by_role('button',name='当前标签页副本')).to_be_visible()
        expect(p.get_by_role('button',name='导出未保存副本')).to_be_visible()

    def test_r01_real_history_boundary_blocks_name_paste_without_navigation_api(self):
        p = self.page(sample(), '/new', init="Object.defineProperty(window,'navigation',{value:undefined});")
        original = raw(p)
        self.prepare_r01_paste(p)
        self.visit_many(p, '/new', '/people', 61)
        self.assertLess(p.evaluate('history.length'), 61)
        p.evaluate('history.go(1-history.length)')
        p.wait_for_function('history.state.position > 0 && history.state.position < 40')
        expect(p).to_have_url(self.url+'#/new')
        click(p, '← 返回')
        self.attempt_r01_paste(p, p.locator('#person-name'), '')
        expect(p.locator('h1')).to_have_text('人物档案')
        expect(p.locator('.session-drafts')).not_to_be_visible()
        click(p, '新建人物')
        p.fill('#person-name','超时后仍可继续编辑')
        expect(p.locator('#person-name')).to_have_value('超时后仍可继续编辑')
        self.assertEqual(raw(p), original)

    def test_r01_missing_event_blocks_material_paste_and_late_event(self):
        p = self.page(sample(), '/materials')
        original = raw(p)
        self.prepare_r01_paste(p)
        p.goto(self.url+'#/materials/new')
        self.delay_r01_travel(p)
        click(p, '← 返回')
        self.assertTrue(p.evaluate('window.r01FrozenAtRequest'))
        self.attempt_r01_paste(p, p.locator('#mat-content'), '')
        expect(p.locator('h1')).to_have_text('材料库')
        p.evaluate("""() => {
            window.r01Pops = 0;
            addEventListener('popstate', () => ++window.r01Pops);
            window.r01Release();
        }""")
        p.wait_for_function('window.r01Pops >= 2')
        expect(p).to_have_url(self.url+'#/materials')
        expect(p.get_by_text('正在切换页面，请稍候。编辑暂时暂停。', exact=True)).to_have_count(0)
        expect(p.locator('.session-drafts')).not_to_be_visible()
        p.goto(self.url+'#/materials/new')
        body = p.locator('#mat-content')
        expect(body).to_have_value('')
        body.fill('迟到事件后仍可继续编辑')
        expect(body).to_have_value('迟到事件后仍可继续编辑')
        self.assertEqual(raw(p), original)
        click(p, '← 返回')
        click(p, '放弃修改')
        expect(p).to_have_url(self.url+'#/materials')
        p.goto(self.url+'#/materials/new')
        p.evaluate("""() => {
            const go = history.go.bind(history);
            history.go = () => {
                history.go = go;
                window.r01FrozenAtRequest = document.querySelector('.archive-edit-mode').inert;
                throw new Error('injected history.go failure');
            };
        }""")
        click(p, '← 返回')
        expect(p).to_have_url(self.url+'#/materials')
        self.assertTrue(p.evaluate('window.r01FrozenAtRequest'))
        expect(p.get_by_text('正在切换页面，请稍候。编辑暂时暂停。', exact=True)).to_have_count(0)
        p.goto(self.url+'#/materials/new')
        body.fill('history.go 异常后仍可继续编辑')
        expect(body).to_have_value('history.go 异常后仍可继续编辑')
        self.assertEqual(raw(p), original)

    def test_r01_matching_event_blocks_research_note_edit_during_wait(self):
        p = self.page(sample(), '/person/p')
        original = raw(p)
        self.prepare_r01_paste(p)
        p.goto(self.url+'#/person/p/new-research')
        self.delay_r01_travel(p)
        click(p, '← 返回')
        self.assertTrue(p.evaluate('window.r01FrozenAtRequest'))
        self.attempt_r01_paste(p, p.locator('#research-interpretation'), '')
        p.evaluate('window.r01Release()')
        expect(p).to_have_url(self.url+'#/person/p')
        expect(p.locator('h1')).to_have_text('小林')
        expect(p.locator('.session-drafts')).not_to_be_visible()
        expect(p.locator('#app [inert].archive-edit-mode')).to_have_count(0)
        self.assertEqual(raw(p), original)

    def test_r01_preserved_draft_stays_intact_during_history_replay(self):
        p = self.page(sample(), '/people')
        original = raw(p)
        self.prepare_r01_paste(p)
        click(p,'新建人物')
        p.locator('.archive-nav a[href="#/search"]').click()
        p.go_back()
        p.fill('#person-name','已明确保留的姓名')
        p.evaluate('history.forward()')
        expect(p.get_by_role('button', name='保留草稿并搜索')).to_be_visible()
        self.delay_r01_travel(p)
        click(p,'保留草稿并搜索')
        self.assertTrue(p.evaluate('window.r01FrozenAtRequest'))
        self.attempt_r01_paste(p, p.locator('#person-name'), '已明确保留的姓名')
        p.evaluate('window.r01Release()')
        expect(p).to_have_url(self.url+'#/search')
        expect(p.locator('.session-drafts')).to_have_text('会话草稿（1）')
        click(p,'关闭搜索')
        expect(p.locator('#person-name')).to_have_value('已明确保留的姓名')
        expect(p.locator('.session-drafts')).not_to_be_visible()
        p.evaluate('history.forward()')
        expect(p.get_by_role('button', name='保留草稿并搜索')).to_be_visible()
        self.delay_r01_travel(p)
        click(p,'保留草稿并搜索')
        p.locator('#person-name').evaluate("e => { e.value += '与排队输入'; }")
        p.evaluate('window.r01Release()')
        expect(p.get_by_text('等待期间的编辑内容已保留。请核对后再次导航。')).to_be_visible()
        expect(p.locator('#person-name')).to_have_value('已明确保留的姓名与排队输入')
        expect(p.locator('.session-drafts')).not_to_be_visible()
        self.suspend_for_search(p)
        expect(p.locator('.session-drafts')).to_have_text('会话草稿（1）')
        click(p,'关闭搜索')
        expect(p.locator('#person-name')).to_have_value('已明确保留的姓名与排队输入')
        self.assertEqual(raw(p), original)

    def test_r01_discard_does_not_authorize_mismatched_target(self):
        p = self.page(sample(), '/people')
        original = raw(p)
        self.prepare_r01_paste(p)
        p.locator('.archive-nav a[href="#/materials"]').click()
        p.goto(self.url+'#/new')
        field = p.locator('#person-name')
        field.fill('仅授权对原目标放弃')
        self.delay_r01_travel(p, wrong_target=True)
        click(p,'← 返回')
        click(p,'放弃修改')
        self.attempt_r01_paste(p, field, '仅授权对原目标放弃')
        p.evaluate('window.r01Release()')
        click(p,'继续编辑')
        expect(p).to_have_url(self.url+'#/new')
        expect(field).to_have_value('仅授权对原目标放弃')
        field.fill('失配后继续编辑')
        expect(p.locator('.session-drafts')).not_to_be_visible()
        click(p,'← 返回')
        click(p,'放弃修改')
        expect(p).to_have_url(self.url+'#/materials')
        self.assertEqual(raw(p), original)

    def test_r01_queued_input_invalidates_timeout_and_arrival_authorization(self):
        for arrived in (False, True):
            with self.subTest(arrived=arrived):
                p = self.page(sample(), '/people')
                original = raw(p)
                click(p,'新建人物')
                field = p.locator('#person-name')
                field.focus()
                self.delay_r01_travel(p)
                p.get_by_role('button',name='← 返回').evaluate('button => button.click()')
                self.assertTrue(p.evaluate('window.r01FrozenAtRequest'))
                # Simulate an update already queued before the editor became inert.
                field.evaluate("""e => {
                    e.value = '已接受的排队更新';
                    e.dispatchEvent(new Event('input',{bubbles:true}));
                }""")
                if arrived:
                    p.evaluate('window.r01Release()')
                expect(p.get_by_text('等待期间的编辑内容已保留。请核对后再次导航。',exact=True)).to_be_visible()
                expect(p).to_have_url(self.url+'#/new')
                expect(field).to_have_value('已接受的排队更新')
                expect(field).to_be_focused()
                self.assertEqual(raw(p), original)
                self.suspend_for_search(p)
                expect(p.locator('.session-drafts')).to_have_text('会话草稿（1）')
                click(p,'关闭搜索')
                expect(field).to_have_value('已接受的排队更新')
                expect(p.locator('.session-drafts')).not_to_be_visible()
                click(p,'← 返回')
                click(p,'放弃修改')
                expect(p).to_have_url(self.url+'#/people')
                self.assertEqual(raw(p), original)

    def test_f08_mobile_threshold_restores_people_and_keeps_other_filters(self):
        d = sample()
        d['people'] += [dict(d['people'][0], id=f'p{i}', name=f'合成人物{i}') for i in range(1,9)]
        d['materials'][0]['personIds'] += ['p8']
        d['materials'][1]['source'] = '另一个来源'
        context = self.browser.new_context(viewport=dict(width=390, height=800))
        self.addCleanup(context.close)
        p = self.page(d, '/materials', context=context)
        original = raw(p)
        groups = p.locator('.catalog-filters')
        groups.locator(':scope > summary').click()
        people = p.locator('[data-filter=people]')
        sources = p.locator('[data-filter=source]')
        sources.locator('summary').click()
        click(p, '访谈')
        people.locator('summary').click()
        people.get_by_role('searchbox').fill('合成人物8')
        click(p, '合成人物8')
        expect(p.locator('.library-summary')).to_have_text('共 1 份材料')
        self.assertEqual(raw(p), original)
        p.locator('.material-card-inner').click()
        p.get_by_role('link', name='合成人物8', exact=True).click()
        p.locator('.record-actions summary').click()
        click(p, '删除人物')
        click(p, '删除')
        expect(p.locator('h1')).to_have_text('人物档案')
        committed = raw(p)
        p.evaluate('history.go(-3)')
        expect(p.locator('h1')).to_have_text('材料库')
        expect(people.get_by_role('searchbox')).to_have_count(0)
        expect(people.locator('.filter-chip')).to_have_count(8)
        expect(p.locator('.catalog-selected button')).to_have_text(['访谈 ×'])
        expect(p.locator('.library-summary')).to_have_text('共 1 份材料')
        people.locator('summary').click()
        expect(people.locator('.filter-chip').first).not_to_be_visible()
        people.locator('summary').click()
        click(p, '小林')
        expect(p.locator('.catalog-selected button')).to_have_count(2)
        click(p, '清空筛选')
        expect(p.locator('.library-summary')).to_have_text('共 2 份材料')
        self.assertEqual(raw(p), committed)

    def test_f08_source_offset_and_tag_frequency_after_material_deletion(self):
        d = sample()
        d['materials'] = [dict(d['materials'][0], id=f'm{i:02}', title=f'材料{i:02}',
            source=f'来源{i:02}', tags=['高频'] + (['频次变化'] if i in (0,32) else []) +
            (['被删标签'] if i == 32 else [])) for i in range(33)]
        p = self.page(d, '/materials')
        p.locator('.catalog-filters > summary').click()
        sources = p.locator('[data-filter=source]')
        tags = p.locator('[data-filter=tags]')
        for _ in range(3):
            sources.get_by_role('button', name='显示更多').click()
        sources.get_by_role('button', name='下一组选项').click()
        expect(sources.locator('.filter-chip')).to_have_text(['来源32'])
        click(p, '来源32')
        tags.get_by_role('button', name='频次变化 · 2').click()
        tags.get_by_role('searchbox').fill('被删标签')
        tags.get_by_role('button', name='被删标签 · 1').click()
        expect(p.locator('.library-summary')).to_have_text('共 1 份材料')
        p.locator('.material-card-inner').click()
        click(p, '删除材料')
        click(p, '删除')
        expect(p.locator('h1')).to_have_text('材料库')
        committed = raw(p)
        p.evaluate('history.go(-2)')
        expect(p.locator('.catalog-selected button')).to_have_text(['频次变化 · 1 ×'])
        expect(sources.get_by_role('searchbox')).to_have_value('')
        expect(sources.get_by_role('button', name='上一组选项')).to_have_count(0)
        expect(sources.locator('.filter-chip')).to_have_count(8)
        expect(sources.locator('.filter-chip').first).to_have_text('来源00')
        expect(tags.get_by_role('searchbox')).to_have_value('')
        expect(tags.locator('.filter-chip')).to_have_text(['高频 · 32'])
        expect(p.locator('.library-summary')).to_have_text('共 1 份材料')
        tags.get_by_role('searchbox').fill('频次变化')
        expect(tags.locator('.filter-chip')).to_have_text(['频次变化 · 1'])
        click(p, '清空筛选')
        expect(tags.get_by_role('searchbox')).to_have_value('')
        expect(tags.locator('.filter-chip')).to_have_text(['高频 · 32'])
        expect(p.locator('.catalog-selected button')).to_have_count(0)
        expect(p.locator('.library-summary')).to_have_text('共 32 份材料')
        self.assertEqual(raw(p), committed)

    def test_f08_empty_source_group_and_query_only_reset(self):
        d = sample()
        d['materials'] = [dict(d['materials'][0], tags=['唯一标签'])]
        p = self.page(d, '/materials')
        original = raw(p)
        p.locator('.catalog-filters > summary').click()
        tags = p.locator('[data-filter=tags]')
        tags.get_by_role('searchbox').fill('不匹配')
        expect(tags).to_contain_text('没有匹配选项')
        expect(p.locator('.library-summary')).to_have_text('共 1 份材料')
        click(p, '清空筛选')
        expect(tags.get_by_role('searchbox')).to_have_value('')
        self.assertEqual(raw(p), original)
        click(p, '访谈')
        p.locator('.material-card-inner').click()
        click(p, '删除材料')
        click(p, '删除')
        expect(p.locator('h1')).to_have_text('材料库')
        committed = raw(p)
        p.evaluate('history.go(-2)')
        sources = p.locator('[data-filter=source]')
        expect(sources.get_by_role('searchbox')).to_have_count(0)
        expect(sources).to_contain_text('没有匹配选项')
        expect(p.locator('.catalog-selected button')).to_have_count(0)
        expect(p.locator('.library-summary')).to_have_text('共 0 份材料')
        self.assertEqual(raw(p), committed)

    def test_f11_legacy_evidence_can_revert_and_round_trip_within_cap(self):
        d = sample()
        evidence = [
            dict(function='Ti',direction='support',strength=2,reasoning=' 原因甲\r\n下一行 ',extra={'legacy':1}),
            dict(function='Ti',direction='against',strength=3,reasoning='',extra=['旧字段']),
            dict(function='Ti',direction='support',strength=4,legacy=True),
        ]
        d['analyses'] = [dict(id='r', subjectPersonId='p',subjectLabel='小林',
            materialIds=['m1'], traits=[], evidence=evidence, title='历史重复证据', **STAMP)]
        p = self.page(d, '/person/p/function/Ti')
        expected_stats = ['2 条', '1 条', '6', '3', '3', '16']
        breakdown = p.locator('.function-breakdown dd')
        expect(breakdown).to_have_text(expected_stats)
        p.goto(self.url+'#/analysis/r/edit')
        original = raw(p)
        p.select_option('#evidence-function-0','Ne')
        p.select_option('#evidence-function-1','Fi')
        p.select_option('#evidence-function-0','Ti')
        p.select_option('#evidence-function-1','Ti')
        click(p,'＋ 添加八维证据')
        expect(p.locator('#evidence-function-3 option[value=Ti]')).to_have_count(0)
        click(p,'移除证据 4')
        click(p,'移除证据 3')
        click(p,'＋ 添加八维证据')
        p.select_option('#evidence-function-2','Ti')
        click(p,'移除证据 3')
        # Cancel this temporary removal and verify the original persisted rows reload intact.
        self.assertEqual(raw(p),original)
        click(p,'取消')
        click(p,'放弃修改')
        p.goto(self.url+'#/analysis/r/edit')
        p.select_option('#evidence-function-0','Ne')
        p.select_option('#evidence-function-0','Ti')
        p.fill('#research-interpretation','只更新研究笔记')
        click(p,'保存')
        expect(p.locator('h1')).to_have_text('历史重复证据')
        self.assertEqual(library_json(raw(p))['analyses'][0]['evidence'],evidence)
        p.goto(self.url+'#/person/p/function/Ti')
        expect(breakdown).to_have_text(expected_stats)

        p.goto(self.url+'#/analysis/r/edit')
        p.select_option('#evidence-strength-1','5')
        p.fill('#evidence-reason-1','新理由')
        click(p,'保存')
        expect(p.locator('h1')).to_have_text('历史重复证据')
        p.reload()
        updated = [evidence[0],dict(evidence[1],strength=5,reasoning='新理由'),evidence[2]]
        self.assertEqual(library_json(raw(p))['analyses'][0]['evidence'],updated)
        p.goto(self.url+'#/data')
        backup = download(p,'导出备份')
        other = self.page(route='/data')
        upload(other,backup)
        click(other,'替换并导入')
        expect(other.locator('#app-notice')).to_contain_text('导入成功')
        self.assertEqual(library_json(raw(other)),library_json(backup))
        self.assertEqual(library_json(raw(other))['analyses'][0]['evidence'],updated)

    def test_f11_removed_capacity_can_be_reused_when_all_functions_are_present(self):
        d = sample()
        functions = ['Ti','Ti','Ti','Te','Fi','Fe','Ni','Ne','Si','Se']
        d['analyses'] = [dict(id='r', subjectPersonId='p',subjectLabel='小林',
            materialIds=['m1'], traits=[], evidence=[dict(function=fn,direction='support',strength=3)
            for fn in functions], **STAMP)]
        p = self.page(d, '/analysis/r/edit')
        original = raw(p)
        add = p.get_by_role('button', name='＋ 添加八维证据')
        expect(add).to_be_disabled()
        click(p,'移除证据 3')
        add.click()
        expect(p.locator('#evidence-function-9')).to_have_value('Ti')
        expect(add).to_be_disabled()
        self.assertEqual(raw(p), original)

    def test_workspace_layout(self):
        d = sample()
        d['materials'][0]['title'] = 'A' * 120
        d['materials'][0]['tags'] = ['B' * 80]
        d['materials'][1]['createdAt'] = '2025-03-09T08:00:00Z'
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
                              materialIds=['m1'], traits=[], evidence=[], **STAMP)]
        p = self.page(d)
        original = raw(p)
        nav = p.get_by_role('navigation', name='工作空间')
        for width in [320, 390, 820, 1024, 1440]:
            p.set_viewport_size(dict(width=width, height=800))
            for title, route in [('研究工作台', '/'), ('人物档案', '/people'),
                                 ('材料库', '/materials'), ('研究库', '/research'), ('使用指南', '/how-it-works')]:
                with self.subTest(width=width, route=route):
                    if title == '使用指南' and width <= 640:
                        nav.get_by_role('link', name='更多', exact=True).click()
                        p.locator('main').get_by_role('link', name=title, exact=True).click()
                    else:
                        nav.get_by_role('link', name=title, exact=True).click()
                    expect(p).to_have_url(self.url + '#' + route)
                    expect(nav.locator('[aria-current]').filter(visible=True)).to_have_attribute(
                        'aria-label', '更多' if title == '使用指南' and width <= 640 else title)
                    self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'), width)
                    if route == '/':
                        expect(p.locator('.archive-stats strong')).to_have_text(['1', '2', '1'])
                        expect(p.locator('.activity-list a').first).to_have_text('m2')
                        expect(p.locator('.activity-list a').last).to_have_text('未命名研究')
                        box = nav.bounding_box()
                        if width <= 640:
                            self.assertAlmostEqual(box['y'] + box['height'], 800, delta=1)
                        else:
                            self.assertEqual(round(box['width']), {820: 76, 1024: 215, 1440: 244}[width])
                    if route == '/people':
                        p.get_by_role('searchbox').fill('不存在')
                        expect(p.get_by_text('没有匹配的人物。')).to_be_visible()
                        p.get_by_role('searchbox').fill('')
                        expect(p.locator('.person-card-title')).to_have_text('小林')
            self.assertEqual(raw(p), original)

    def test_workspace_empty_and_protected(self):
        p = self.page()
        expect(p.locator('.archive-stats strong')).to_have_text(['0', '0', '0'])
        click(p, '＋ 新建材料')
        expect(p).to_have_url(self.url + '#/materials/new')
        self.assertIsNone(raw(p))
        q = self.page('{"schemaVersion":9}', '/people')
        expect(q.locator('h1')).to_have_text('本地资料保护模式')
        expect(q.locator('.archive-nav')).to_have_count(0)
        self.assertEqual(raw(q), '{"schemaVersion":9}')

    def test_B01_all_entries(self):
        p = self.page(sample(), '/person/p/add-analysis')
        expect(p).to_have_url(self.url + '#/person/p/new-research')
        p.locator('.material-picker input').first.check()
        if not p.locator('.editor-theory').evaluate('e=>e.open'):
            p.locator('.editor-theory summary').click()
        click(p, '＋ 添加八维证据')
        click(p, '保存研究')
        expect(p.locator('h1')).to_have_text('未命名研究')
        route = '/analysis/' + library_json(raw(p))['analyses'][0]['id']
        for start, selector in [('/research', '.rl-card-inner'), ('/person/p', '.research-item-title'),
                                ('/materials/m1', '[title=查看研究]'), ('/person/p/function/Se', '.related-title')]:
            p.goto(self.url + '#' + start)
            p.click(selector)
            expect(p).to_have_url(self.url + '#' + route)
            expect(p.locator('h1')).to_have_text('未命名研究')
        p.reload()
        click(p, '＋ 添加相关材料')
        p.check('.material-picker input')
        click(p, '确认添加')
        click(p, '编辑研究')
        p.fill('#research-title', '回查原文')
        click(p, '保存')
        expect(p.locator('.research-detail-title')).to_have_text('回查原文')
        q = self.page(route=route, context=p.context)
        expect(q.locator('.research-material-item')).to_have_count(2)
        q.locator('.research-material-remove').first.click()
        click(q, '解除引用')
        expect(q.locator('.research-material-item')).to_have_count(1)
        click(q, '删除研究')
        q.click('.modal .btn-danger')
        expect(q.locator('.person-name')).to_have_text('小林')
        self.assertEqual(len(library_json(raw(q))['materials']), 2)

    def test_B02_quota_retry(self):
        p = self.page(route='/new')
        p.fill('#person-name', '配额测试')
        p.evaluate("""()=>{let n=0;for(let i=8388608;i>=16;i/=2){
            try{localStorage.setItem('test-fill','q'.repeat(n+i));n+=i}
            catch(e){if(e.name!=='QuotaExceededError')throw e}
        }}""")
        click(p, '创建')
        expect(p.locator('[role=alert]')).to_contain_text('失败')
        expect(p.locator('#person-name')).to_have_value('配额测试')
        self.assertIsNone(raw(p))
        draft = library_json(download(p, '导出未保存副本'))
        self.assertEqual(draft['people'][0]['name'], '配额测试')
        p.evaluate("localStorage.removeItem('test-fill')")
        click(p, '创建')
        expect(p.locator('.person-name')).to_have_text('配额测试')
        p.reload()
        self.assertEqual(len(library_json(raw(p))['people']), 1)

    def test_B03_invalid_import_and_cancel(self):
        p = self.page(sample())
        original = raw(p)
        for value in ['{', {'schemaVersion': 6}, {'schemaVersion': 9},
                      json.dumps(sample()).replace('"modelSnapshots": []', '"modelSnapshots": [1e999]')]:
            upload(p, value)
            expect(p.locator('[role=alert]')).to_contain_text('导入失败')
            expect(p.locator('.modal')).to_have_count(0)
            self.assertEqual(raw(p), original)
        upload(p, v1())
        expect(p.locator('.modal-message')).to_contain_text('材料')
        click(p, '取消')
        self.assertEqual(raw(p), original)

    def test_B04_startup(self):
        original = json.dumps(v1(), indent=2)
        p = self.page(original, legacy=True)
        self.assertIsNone(raw(p))
        self.assertEqual(p.evaluate("key => localStorage.getItem(key)", LEGACY_KEY), original)
        click(p, '备份并迁移')
        expect(p.locator('.person-card-title')).to_have_text('旧档案')
        p.goto(self.url + '#/data')
        p.locator('.recovery-options > summary').click()
        p.locator('.recovery-options .archive-panel summary').click()
        self.assertEqual(download(p, '下载原件'), original)
        self.assertEqual(library_json(raw(p))['analyses'][0]['materialIds'], ['material_migrated_o1'])

    def test_B05_interleaved(self):
        p = self.page(route='/new')
        q = self.page(route='/new', context=p.context)
        p.fill('#person-name', '甲')
        q.fill('#person-name', '乙')
        click(p, '创建')
        expect(p.locator('.person-name')).to_have_text('甲')
        click(q, '创建')
        expect(q.locator('[role=alert]')).to_contain_text('冲突')
        expect(q.locator('#person-name')).to_have_value('乙')
        self.assertEqual(library_json(raw(q))['people'][0]['name'], '甲')
        self.assertEqual(library_json(download(q, '导出未保存副本'))['people'][0]['name'], '乙')

    def test_B06_roundtrip(self):
        p = self.page(route='/materials/new')
        tags = [str(i) + '长'*41 for i in range(31)]
        for name, value in dict(title='记录', source='访谈', content='  原文\n', tags=','.join(tags)).items():
            p.fill('#mat-' + name, value)
        click(p, '保存材料')
        expect(p.locator('h1')).to_have_text('记录')
        p.goto(self.url + '#/')
        q = self.page()
        p.goto(self.url + '#/data')
        upload(q, download(p, '导出备份'))
        click(q, '替换并导入')
        expect(q.locator('#app-notice')).to_contain_text('导入成功')
        q.reload()
        self.assertEqual(library_json(raw(q))['materials'], library_json(raw(p))['materials'])
        self.assertEqual(library_json(raw(q))['materials'][0]['tags'], tags)

    def test_B02_inline_and_failed_research(self):
        p = self.page(route='/materials/new')
        for k, value in dict(title='尚未保存', source='访谈', content='草稿原文').items():
            p.fill('#mat-' + k, value)
        click(p, '＋ 新建人物')
        p.fill('#quick-person-name', '甲')
        click(p, '创建并选中')
        expect(p.locator('.person-chip.active')).to_have_text('甲')
        expect(p.locator('#mat-content')).to_have_value('草稿原文')
        click(p, '保存材料')
        click(p, '＋ 新建研究')
        p.locator('textarea').last.fill('观察草稿')
        original = raw(p)
        p.evaluate("""() => {
            window.write = Storage.prototype.setItem;
            Storage.prototype.setItem = () => {throw new Error('模拟写入失败')};
        }""")
        click(p, '保存研究')
        expect(p.locator('[role=alert]')).to_contain_text('模拟写入失败')
        self.assertEqual(raw(p), original)
        expect(p.locator('textarea').last).to_have_value('观察草稿')
        backup = download(p, '导出未保存副本')
        q = self.page()
        upload(q, backup)
        click(q, '替换并导入')
        expect(q.locator('#app-notice')).to_contain_text('导入成功')
        self.assertEqual(library_json(raw(q))['analyses'][0]['interpretation'], '观察草稿')
        p.evaluate('() => { Storage.prototype.setItem = window.write; }')
        click(p, '保存研究')
        expect(p.locator('.research-body')).to_have_text('观察草稿')
        self.assertEqual(len(library_json(raw(p))['analyses']), 1)

    def test_B02_inline_failure_and_messages(self):
        p = self.page(route='/materials/new')
        p.fill('#mat-content', '材料未提交')
        click(p, '＋ 新建人物')
        p.fill('#quick-person-name', '人物未保存')
        p.evaluate("""() => {
          window.write = Storage.prototype.setItem;
          Storage.prototype.setItem = () => {throw new Error('拒绝写入')};
        }""")
        click(p, '创建并选中')
        expect(p.locator('.modal .form-error')).to_contain_text('提交未确认')
        expect(p.locator('#quick-person-name')).to_have_value('人物未保存')
        expect(p.locator('#mat-content')).to_have_value('材料未提交')
        self.assertIsNone(raw(p))
        candidate = library_json(download(p, '导出未保存副本'))
        self.assertEqual(candidate['people'][0]['name'], '人物未保存')
        p.evaluate('() => { Storage.prototype.setItem = window.write; }')
        click(p, '创建并选中')
        expect(p.locator('#app-notice')).to_contain_text('材料尚未保存')
        expect(p.locator('#mat-content')).to_have_value('材料未提交')
        p.fill('#mat-title', '临时标题')
        p.fill('#mat-source', '临时来源')
        click(p, '保存材料')
        expect(p.locator('h1')).to_have_text('临时标题')
        expect(p.locator('#app-notice')).to_contain_text('已保存')
        p.goto(self.url + '#/research')
        expect(p.locator('#app-notice')).to_contain_text('已保存')

    def test_B02_reference_failure_and_retry(self):
        d = sample()
        d['analyses'] = [dict(id='r', subjectPersonId='p', subjectLabel='小林',
                              materialIds=['m1'], traits=[], evidence=[], **STAMP)]
        p = self.page(d, '/analysis/r/add-materials')
        original = raw(p)
        p.check('.material-picker input')
        p.evaluate("""() => {
          window.write = Storage.prototype.setItem;
          Storage.prototype.setItem = () => {};
        }""")
        click(p, '确认添加')
        expect(p.locator('[role=alert]')).to_contain_text('无法确认')
        expect(p.locator('.material-picker input')).to_be_checked()
        self.assertEqual(raw(p), original)
        p.evaluate('() => { Storage.prototype.setItem = window.write; }')
        click(p, '确认添加')
        expect(p.locator('.research-material-item')).to_have_count(2)
        self.assertEqual(library_json(raw(p))['analyses'][0]['materialIds'], ['m1', 'm2'])

    def test_B03_startup_guards_and_export(self):
        for value in ['{', '{"schemaVersion":9}', '{"schemaVersion":6}', '{"schemaVersion":7}']:
            p = self.page(value, '/new')
            expect(p.locator('h1')).to_have_text('本地资料保护模式')
            expect(p.locator('#person-name')).to_have_count(0)
            self.assertEqual(download(p, '下载原件'), value)
            self.assertEqual(raw(p), value)
            p.close()

    def test_B03_backup_no_space_and_failed_import(self):
        failure = """() => {
          window.write = Storage.prototype.setItem;
          Storage.prototype.setItem = function(k,v) {
            if(k.startsWith('cognitive-model:original:')) throw new DOMException('备份空间不足','QuotaExceededError');
            window.write.call(this,k,v);
          };
        }"""
        p = self.page(v1(), legacy=True)
        original = p.evaluate("key => localStorage.getItem(key)", LEGACY_KEY)
        p.evaluate(failure)
        click(p, '备份并迁移')
        expect(p.locator('[role=alert]')).to_contain_text('备份空间不足')
        self.assertIsNone(raw(p))
        self.assertEqual(p.evaluate('key => localStorage.getItem(key)', LEGACY_KEY), original)
        expect(p.locator('h1')).to_have_text('待迁移的本地资料')
        p.evaluate('() => { Storage.prototype.setItem = window.write; }')
        click(p, '备份并迁移')
        expect(p.locator('.person-card-title')).to_have_text('旧档案')

        q = self.page(sample())
        original = raw(q)
        q.evaluate(failure)
        upload(q, v1())
        click(q, '替换并导入')
        expect(q.locator('[role=alert]')).to_contain_text('备份空间不足')
        expect(q.locator('#app-notice')).to_be_empty()
        self.assertEqual(raw(q), original)
        expect(q.locator('h1')).to_have_text('数据管理')
        q.evaluate("""() => {
          Storage.prototype.setItem = function(k,v) {
            if(k==='cognitive-model:data:v8') throw new Error('备份后写入失败');
            window.write.call(this,k,v);
          };
        }""")
        upload(q, v1())
        click(q, '替换并导入')
        expect(q.locator('[role=alert]')).to_contain_text('备份后写入失败')
        self.assertEqual(raw(q), original)
        q.evaluate('() => { Storage.prototype.setItem = window.write; }')
        upload(q, v1())
        click(q, '替换并导入')
        expect(q.locator('#app-notice')).to_contain_text('导入成功')
        q.locator('.recovery-options > summary').click()
        q.locator('.recovery-options .archive-panel summary').click()
        self.assertEqual(download(q, '下载原件'), original)
        restored = self.page()
        upload(restored, download(q, '导出备份'))
        click(restored, '替换并导入')
        expect(restored.locator('#app-notice')).to_contain_text('导入成功')
        expect(restored.locator('h1')).to_have_text('数据管理')
        self.assertEqual(library_json(raw(restored))['analyses'][0]['materialIds'], ['material_migrated_o1'])

    def test_B04_detached_requires_consent(self):
        d = sample()
        d['materials'][0]['id'] = 'material_migrated_1'
        d['analyses'] = [dict(id='analysis_migrated_1', subjectPersonId='p', subjectLabel='小林',
                              materialIds=[], traits=[], evidence=[], **STAMP)]
        p = self.page(d, '/analysis/analysis_migrated_1')
        original = raw(p)
        p.click('summary')
        click(p, '关联这份材料')
        click(p, '取消')
        self.assertEqual(raw(p), original)
        click(p, '关联这份材料')
        click(p, '确认关联')
        expect(p.locator('.research-material-item')).to_have_count(1)
        self.assertEqual(library_json(raw(p))['analyses'][0]['materialIds'], ['material_migrated_1'])

    def test_B05_stale_edit_and_delete(self):
        p = self.page(sample(), '/person/p/edit')
        q = self.page(route='/person/p/edit', context=p.context)
        r = self.page(route='/person/p', context=p.context)
        p.fill('#person-name', '先提交')
        q.fill('#person-name', '待核对')
        click(p, '保存')
        expect(p.locator('.person-name')).to_have_text('先提交')
        current = raw(p)
        click(q, '保存')
        expect(q.locator('[role=alert]')).to_contain_text('冲突')
        expect(q.locator('#person-name')).to_have_value('待核对')
        self.assertEqual(raw(q), current)
        r.locator('.record-actions summary').click()
        click(r, '删除人物')
        click(r, '删除')
        expect(r.locator('[role=alert]')).to_contain_text('冲突')
        expect(r.locator('.person-name')).to_have_text('小林')
        self.assertEqual(raw(r), current)

    def test_B05_simultaneous(self):
        # Schedule both submissions before either finishes. Both tabs use real Web Locks.
        p = self.page(route='/new')
        q = self.page(route='/new', context=p.context)
        p.fill('#person-name', '甲')
        q.fill('#person-name', '乙')
        when = p.evaluate('Date.now()+350')
        for tab in (p, q):
            tab.evaluate("""t => { setTimeout(()=>document.querySelector('form').requestSubmit(), t-Date.now()) }""", when)
        for tab in (p, q):
            tab.wait_for_selector('.person-name, .banner-error')
        winner, loser = (p, q) if p.locator('.person-name').count() else (q, p)
        expect(loser.locator('[role=alert]')).to_contain_text('冲突')
        people = library_json(raw(p))['people']
        self.assertEqual(len(people), 1)
        expect(winner.locator('.person-name')).to_have_text(people[0]['name'])
        self.assertNotEqual(loser.input_value('#person-name'), people[0]['name'])

    def test_B05_exclusion_and_fallback(self):
        p = self.page(sample(), '/new')
        original = raw(p)
        q = self.page(context=p.context)
        q.evaluate("""() => new Promise(acquired => {
          navigator.locks.request('cognitive-model:data', () => new Promise(done => {
            window.release = done; acquired();
          }));
        })""")
        p.fill('#person-name', '等待中')
        click(p, '创建')
        expect(p.locator('[role=alert]')).to_contain_text('冲突')
        self.assertEqual(raw(p), original)
        q.evaluate('window.release()')
        click(p, '创建')
        expect(p.locator('.person-name')).to_have_text('等待中')
        r = self.page(sample(), '/new', init="Object.defineProperty(navigator,'locks',{value:undefined})")
        original = raw(r)
        r.fill('#person-name', '不可覆盖')
        click(r, '创建')
        expect(r.locator('[role=alert]')).to_contain_text('Web Locks')
        self.assertEqual(raw(r), original)

    def test_B05_other_tab_changes_during_import_preview(self):
        p = self.page(sample())
        q = self.page(route='/new', context=p.context)
        upload(p, v1())
        expect(p.locator('.modal-message')).to_contain_text('移除 2')
        q.fill('#person-name', '新增人物')
        click(q, '创建')
        expect(q.locator('.person-name')).to_have_text('新增人物')
        current = raw(q)
        click(p, '替换并导入')
        expect(p.locator('[role=alert]')).to_contain_text('冲突')
        self.assertEqual(raw(p), current)
        candidate = library_json(download(p, '导出未保存副本'))
        self.assertEqual(candidate['people'][0]['name'], '旧档案')
        self.assertEqual(p.evaluate("Object.keys(localStorage).filter(k=>k.includes(':original:'))"), [])

    def test_B06_old_tags_edited(self):
        d = sample()
        tags = ['旧标签' * 21, '含,逗号', '保留', '保留'] + [str(i) for i in range(35)]
        d['materials'][0].update(tags=tags, source='', content='保留\r\n原文', extra='保留扩展字段')
        d['modelSnapshots'] = [{'unknown': True}]
        p = self.page(d, '/materials/m1/edit')
        p.fill('#mat-title', '更新后的标题')
        p.fill('#mat-tags', '新标签')
        click(p, '保存')
        expect(p.locator('.material-title')).to_have_text('更新后的标题')
        p.goto(self.url + '#/')
        q = self.page()
        p.goto(self.url + '#/data')
        upload(q, download(p, '导出备份'))
        click(q, '替换并导入')
        expect(q.locator('#app-notice')).to_contain_text('导入成功')
        data = library_json(raw(q))
        self.assertEqual(data['materials'][0]['tags'], tags + ['新标签'])
        self.assertEqual(data['materials'][0]['content'], d['materials'][0]['content'])
        self.assertEqual(data['materials'][0]['extra'], '保留扩展字段')
        self.assertEqual(data['modelSnapshots'], d['modelSnapshots'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
