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

KEY = 'cognitive-model:data'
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


def raw(p):
    return p.evaluate('k => localStorage.getItem(k)', KEY)


def click(p, text):
    p.get_by_role('button', name=text, exact=True).click()


def upload(p, value):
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

    def page(self, data=None, route='/', context=None, init=None):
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
            p.evaluate('([k,v])=>localStorage.setItem(k,v)', [KEY, data if isinstance(data, str) else json.dumps(data)])
            p.reload()
        return p

    def test_B01_all_entries(self):
        p = self.page(sample(), '/person/p/add-analysis')
        expect(p).to_have_url(self.url + '#/person/p/new-research')
        p.locator('.material-picker input').first.check()
        click(p, '＋ 添加认知功能判断')
        click(p, '保存研究')
        expect(p.locator('h1')).to_have_text('研究详情')
        route = '/analysis/' + json.loads(raw(p))['analyses'][0]['id']
        for start, selector in [('/research', '.rl-card-inner'), ('/person/p', '.research-item-title'),
                                ('/materials/m1', '[title=查看研究]'), ('/person/p/function/Se', '.related-title')]:
            p.goto(self.url + '#' + start)
            p.click(selector)
            expect(p).to_have_url(self.url + '#' + route)
            expect(p.locator('h2')).to_have_text('未命名研究')
        p.reload()
        click(p, '＋ 添加相关材料')
        p.check('.material-picker input')
        click(p, '确认添加')
        click(p, '编辑研究')
        p.fill('.step input[type=text]', '回查原文')
        click(p, '保存')
        expect(p.locator('h2')).to_have_text('回查原文')
        q = self.page(route=route, context=p.context)
        expect(q.locator('.research-material-item')).to_have_count(2)
        q.locator('.research-material-remove').first.click()
        expect(q.locator('.research-material-item')).to_have_count(1)
        click(q, '删除研究')
        q.click('.modal .btn-danger')
        expect(q.locator('.person-name')).to_have_text('小林')
        self.assertEqual(len(json.loads(raw(q))['materials']), 2)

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
        draft = json.loads(download(p, '导出未保存副本'))
        self.assertEqual(draft['people'][0]['name'], '配额测试')
        p.evaluate("localStorage.removeItem('test-fill')")
        click(p, '创建')
        expect(p.locator('.person-name')).to_have_text('配额测试')
        p.reload()
        self.assertEqual(len(json.loads(raw(p))['people']), 1)

    def test_B03_invalid_import_and_cancel(self):
        p = self.page(sample())
        original = raw(p)
        for value in ['{', {'schemaVersion': 6}, {'schemaVersion': 8}]:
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
        p = self.page(original)
        self.assertEqual(raw(p), original)
        click(p, '备份并迁移')
        expect(p.locator('.person-card-title')).to_have_text('旧档案')
        self.assertEqual(download(p, '下载原件'), original)
        self.assertEqual(json.loads(raw(p))['analyses'][0]['materialIds'], ['material_migrated_o1'])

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
        self.assertEqual(json.loads(raw(q))['people'][0]['name'], '甲')
        self.assertEqual(json.loads(download(q, '导出未保存副本'))['people'][0]['name'], '乙')

    def test_B06_roundtrip(self):
        p = self.page(route='/materials/new')
        tags = [str(i) + '长'*41 for i in range(31)]
        for name, value in dict(title='记录', source='访谈', content='  原文\n', tags=','.join(tags)).items():
            p.fill('#mat-' + name, value)
        click(p, '保存材料')
        expect(p.locator('h1')).to_have_text('材料详情')
        p.goto(self.url + '#/')
        q = self.page()
        upload(q, download(p, '导出 JSON'))
        click(q, '替换并导入')
        expect(q.locator('[role=status]')).to_contain_text('导入成功')
        q.reload()
        self.assertEqual(json.loads(raw(q))['materials'], json.loads(raw(p))['materials'])
        self.assertEqual(json.loads(raw(q))['materials'][0]['tags'], tags)


if __name__ == '__main__':
    unittest.main(verbosity=2)
