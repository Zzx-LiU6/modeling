"""Profile a production build on localhost using generated v7 data only."""
import argparse
import contextlib
import json
import math
import platform
import shutil
import statistics
import subprocess
import threading
from functools import partial
from pathlib import Path
from time import perf_counter
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright

from flows import KEY, STAMP, Silent

SCALES = {'small': (10, 50, 30), 'medium': (50, 300, 200),
          'large': (100, 1000, 500), 'stress': (300, 3000, 1500)}
ORIGINAL = 'cognitive-model:original:'
CN = '合成记录用于复核研究资料检索、界面换行和关联关系，内容由确定性脚本生成。'


def fixture(plan):
    p, m, a = plan
    people = [dict(id=f'p{i}', name=f'合成档案{i:04}', type='friend',
                   birthday='1996-03-08', description='复核说明' + CN, **STAMP) for i in range(p)]
    materials = [
        dict(id=f'm{i}', title=f'合成材料{i:04}' + ('X' * 170 if i % 23 == 0 else ''),
             content=(CN * (25 if i % 7 == 0 else 4)) + '\r\n末尾核对',
             date=f'2025-03-{i%28+1:02}', source=f'合成来源{i%max(1,m//4):04}',
             personIds=[f'p{i%p}', f'p{(i+1)%p}'], sourceType='manual',
             tags=['共用标签', f'归组{i%17}', f'稀有{i}', '含,逗号', '重复', '重复'],
             extra={'sourceOrdinal': i}, **STAMP) for i in range(m)
    ]
    analyses = [
        dict(id=f'r{i}', subjectPersonId=None if i % 23 == 22 else f'p{i%p}',
             subjectLabel='已删除合成人物' if i % 23 == 22 else people[i%p]['name'],
             materialIds=[] if i % 19 == 18 else [f'm{i%m}', f'm{(i+1)%m}'],
             excerpt='合成摘录', interpretation='合成解释' + CN,
             traits=[{'name': '判断甲', 'description': '合成说明'}, {'name': '判断乙'}],
             evidence=[dict(function=fn, direction=direction, strength=3, reasoning='合成判断依据')
                       for fn, direction in [('Ti','support'), ('Ne','support'), ('Ti','against')]],
             **({} if i % 11 == 10 else {'title': f'合成研究{i:04}'}), **STAMP)
        for i in range(a)
    ]
    return dict(schemaVersion=7, app=STAMP, people=people, materials=materials, analyses=analyses,
                modelSnapshots=[{'synthetic': True, 'revision': 1}])


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'))


@contextlib.contextmanager
def serve(directory):
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Silent, directory=directory))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f'http://127.0.0.1:{server.server_port}/'
    finally:
        server.shutdown()
        server.server_close()


def enable_probe(dist, source, esbuild):
    # This optional companion bundle calls the same production functions in Chromium.
    # It is written only beside the disposable build used for the benchmark.
    names = [('loadData','storage'), ('computePersonModel','calculations'), ('exportAppData','importExport'),
             ('parseLibraryJSON','validation'), ('validateAppData','importExport')]
    imports = '\n'.join(f'export {{ {name} }} from {json.dumps(str(source / "src/core" / (module + ".ts")))};'
                        for name, module in names)
    imports += f'\nexport {{ preview }} from {json.dumps(str(source / "src/components/dataSafety.ts"))};'
    imports += f'\nexport {{ store }} from {json.dumps(str(source / "src/store.ts"))};'
    subprocess.run([esbuild, '--loader=ts', '--bundle', '--format=esm', '--minify',
                    f'--outfile={dist / "bench-core.js"}'], input=imports, text=True, check=True)


def quota(page):
    return page.evaluate("""() => {
      const probe = 'r3:temporary-quota-probe';
      let low = 0, high = 8 * 1024 * 1024, error = '';
      while (low + 1 < high) {
        const size = (low + high) >>> 1;
        try { localStorage.setItem(probe, '界'.repeat(size)); low = size; }
        catch (e) { error = e.name; high = size; }
        finally { localStorage.removeItem(probe); }
      }
      return {acceptedCodeUnits: low, nextCodeUnits: high, error};
    }""")


SYNC = """([target, action, value, count]) => {
  const started = performance.now();
  const control = document.querySelector(target);
  if (!control) throw Error(target);
  if (action === 'click') control.click();
  else {
    control.value = value;
    control.dispatchEvent(new Event(action, {bubbles:true}));
  }
  const dom = performance.now();
  document.body.getBoundingClientRect();
  const layout = performance.now();
  return {domMs: dom - started, layoutMs: layout - dom, rows: document.querySelectorAll(count).length};
}"""


def span(page, button, expected):
    return page.evaluate("""([label, expected]) => new Promise((resolve, reject) => {
        const button = [...document.querySelectorAll('button')].find(e=>e.innerText.trim()===label);
        if (!button) { reject(Error(label)); return; }
        const start = performance.now();
        const receive = new MutationObserver(() => {
          if (!document.querySelector('.data-messages > [role=status]').textContent.includes(expected)) return;
          observerDone();
        });
        function observerDone() {
          receive.disconnect(); clearTimeout(timer);
          resolve(performance.now()-start);
        }
        const timer = setTimeout(() => {
          receive.disconnect();
          reject(Error('保存未确认: ' + document.querySelector('.data-messages').innerText));
        }, 8000);
        receive.observe(document.querySelector('.data-messages'), {childList:true, subtree:true});
        button.click();
    })""", [button, expected])


def round_trip(browser, url, data, serialized, with_quota):
    samples = {}
    with browser.new_context(locale='zh-CN') as context:
        page = context.new_page()
        page.set_default_timeout(12000)
        page_errors = []
        page.on('pageerror', lambda error: page_errors.append(str(error)))
        page.goto(url + 'bench-seed.html')
        capacity = quota(page) if with_quota else None
        fit = page.evaluate("""([key, value]) => {
          try {
            localStorage.setItem('cognitive-model:onboarded','1');
            localStorage.setItem(key,value);
            return localStorage.getItem(key) === value ? true : 'readback';
          } catch (e) { return e.name; }
        }""", [KEY, serialized])
        if fit is not True:
            return dict(fit=fit, capacity=capacity)
        if capacity is not None:
            capacity['remainingWithMain'] = quota(page)
        page.add_init_script("""window.r3long = [];
            if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
              new PerformanceObserver(e => r3long.push(...e.getEntries().map(x=>x.duration)))
                  .observe({type:'longtask',buffered:true});
            }""")
        start = perf_counter()
        page.goto(url)
        assert page.locator('h1').inner_text() == '研究工作台'
        samples['cold_start'] = dict(driverMs=(perf_counter()-start)*1000,
            **page.evaluate("""() => ({browserMs: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd,
              rows: document.querySelectorAll('.archive-stats a,.person-card-main,.activity-list li').length})"""))
        session = context.new_cdp_session(page)
        session.send('Performance.enable')

        def heap():
            return next(m['value'] for m in session.send('Performance.getMetrics')['metrics'] if m['name']=='JSHeapUsedSize')

        heap_start = heap()
        for key, route, selector in [
            ('people','people','.person-card-main'), ('materials','materials','.material-card-inner'),
            ('research','research','.rl-card-inner'), ('home','/','.archive-stats a,.person-card-main,.activity-list li'),
            ('person','person/p0','.research-item'), ('function','person/p0/function/Ti','.related-title'),
            ('editor','analysis/r0/edit','.material-picker-row'),
        ]:
            target = '#/' if route == '/' else '#/' + route
            if key in ('person', 'function', 'editor'):
                # Use the app's delegated anchor handler for detail routes.
                page.evaluate("""href => {
                    const a=document.createElement('a'); a.id='r3-link'; a.href=href; document.querySelector('main').append(a);
                }""", target)
                link = '#r3-link'
            else:
                link = f'.archive-nav a[href="{target}"]:not(.archive-brand)'
            t = perf_counter()
            samples[key] = page.evaluate(SYNC, [link,'click',None,selector])
            samples[key]['driverMs'] = (perf_counter()-t)*1000
            assert page.url.endswith(target), (key,page.url)
            if key == 'materials':
                for name, query, action, value in [
                    ('keyword','.catalog-toolbar input','input','合成'),
                    ('filter','.filter-group[data-filter=tags] .filter-chip','click',None),
                    ('sort','.catalog-toolbar select','change','1'),
                    ('page','.library-pager button[aria-label="下一页"]','click',None),
                ]:
                    t = perf_counter()
                    samples[name] = page.evaluate(SYNC,[query,action,value,'.material-card-inner'])
                    samples[name]['driverMs'] = (perf_counter()-t)*1000
            if key == 'person':
                page.get_by_role('tab', name='关联材料').click()
                samples[key]['relatedRows'] = page.locator('#person-materials .material-card-inner').count()
            if key == 'editor':
                if page.locator('#picker-search').is_visible():
                    samples['picker_search'] = page.evaluate(SYNC,['#picker-search','input','末尾核对','.material-picker-row'])
        page.goto(url + '#/search')
        searchbox = 'input[aria-label="跨库搜索"]'
        for name, query in [('global_hit','合成'), ('global_miss','不存在的测量词')]:
            t = perf_counter()
            samples[name] = page.evaluate(SYNC,[searchbox,'input',query,'.search-hit-list li'])
            samples[name]['driverMs'] = (perf_counter()-t)*1000
        page.evaluate(SYNC,[searchbox,'input','合成','.search-hit-list li'])
        for name, selector, action, value in [
            ('global_page','.search-group[aria-label="材料结果"] .picker-pages button:last-child','click',None),
            ('global_type','select[aria-label="结果类型"]','change','材料')]:
            t = perf_counter()
            samples[name] = page.evaluate(SYNC,[selector,action,value,'.search-hit-list li'])
            samples[name]['driverMs'] = (perf_counter()-t)*1000
        assert page.evaluate('key=>localStorage.getItem(key)', KEY) == serialized
        heap_end = heap()
        samples.update(page.evaluate("""async () => {
          const core = await import('/bench-core.js');
          const start = performance.now(), loaded = core.loadData(), end = performance.now();
          if (loaded.kind !== 'ready') throw Error(loaded.kind);
          const histories = loaded.data.analyses.filter(a=>a.subjectPersonId==='p0');
          const scoring = performance.now();
          for (let i=0;i<60;i++) core.computePersonModel('p0',histories);
          const scoreEnd = performance.now();
          const encoded = core.exportAppData(loaded.data);
          const exported = performance.now();
          const parsed = core.parseLibraryJSON(encoded), decoded = performance.now();
          const checked = core.validateAppData(parsed), valid = performance.now();
          core.preview(loaded.data,checked.data);
          const compared = performance.now();
          core.store.getMaterialsForPerson('p0');
          const queried = performance.now();
          return {validate:{browserMs:end-start}, score:{browserMs:(scoreEnd-scoring)/60},
            serialize_export:{browserMs:exported-scoreEnd, bytes:new TextEncoder().encode(encoded).length},
            parse_export:{browserMs:decoded-exported}, validate_import:{browserMs:valid-decoded},
            preview_diff:{browserMs:compared-valid}, person_query:{browserMs:queried-compared}};
        }"""))
        page.goto(url+'#/new')
        page.locator('#person-name').fill('合成新增')
        for action,label,field in [('create','创建',None),('edit','保存','合成修改'),('delete','删除',None)]:
            if action == 'edit':
                page.get_by_role('button',name='编辑人物',exact=True).click()
                page.locator('#person-name').fill(field)
            if action == 'delete':
                page.locator('.record-actions summary').click()
                page.get_by_role('button',name='删除人物',exact=True).click()
            t = perf_counter()
            samples[action] = dict(browserMs=span(page,label,'已保存'),driverMs=(perf_counter()-t)*1000)
        page.goto(url+'#/data')
        current = json.loads(page.evaluate('k=>localStorage.getItem(k)',KEY))
        t = perf_counter()
        with page.expect_download() as downloaded:
            page.get_by_role('button',name='导出 JSON',exact=True).click()
        payload = downloaded.value.path().read_bytes()
        samples['download'] = dict(driverMs=(perf_counter()-t)*1000, bytes=len(payload))
        assert json.loads(payload) == current
        page.evaluate('''() => document.querySelector('input[type=file]').addEventListener('change', () => {
          const start = performance.now();
          const observer = new MutationObserver(() => {
            if (!document.querySelector('dialog[open]')) return;
            window.r3Preview = performance.now() - start;
            observer.disconnect();
          });
          observer.observe(document.body,{childList:true});
        }, {capture:true,once:true})''')
        t = perf_counter()
        page.locator('input[type=file]').set_input_files(dict(name='synthetic.json',mimeType='application/json',buffer=payload))
        page.get_by_role('dialog',name='确认导入').wait_for()
        samples['preview'] = dict(driverMs=(perf_counter()-t)*1000,
                                  browserMs=page.evaluate('r3Preview'))
        t = perf_counter()
        samples['restore'] = dict(browserMs=span(page,'替换并导入','导入成功'),driverMs=(perf_counter()-t)*1000)
        assert json.loads(page.evaluate('k=>localStorage.getItem(k)',KEY)) == current
        assert page.evaluate('(prefix) => Object.keys(localStorage).filter(k=>k.startsWith(prefix)).length',ORIGINAL) == 1
        safety = None
        if with_quota and len(data['materials']) == 3000:
            page.goto(url+'#/person/p0/edit')
            page.locator('#person-name').fill('合成压力二次替换')
            span(page,'保存','已保存')
            before = page.evaluate('k=>localStorage.getItem(k)',KEY)
            page.goto(url+'#/data')
            page.locator('input[type=file]').set_input_files(dict(name='synthetic.json',mimeType='application/json',buffer=payload))
            page.get_by_role('dialog',name='确认导入').get_by_role('button',name='替换并导入').click()
            alert = page.locator('.data-messages [role=alert]')
            alert.get_by_text('保存失败，未替换原库。',exact=False).wait_for()
            safety = dict(error=alert.inner_text(), intact=page.evaluate('k=>localStorage.getItem(k)',KEY)==before,
                          originals=page.evaluate('(prefix) => Object.keys(localStorage).filter(k=>k.startsWith(prefix)).length',ORIGINAL))
            assert safety['intact'] and safety['originals']==1, safety
        assert not page_errors, page_errors
        return dict(fit=True, samples=samples, capacity=capacity, heapAfterStart=heap_start,
                    heapAfterQueries=heap_end, longTasks=page.evaluate('r3long'), repeatedRestore=safety)


def summarize(rounds):
    samples = {}
    for run in rounds:
        for name, metrics in run.get('samples', {}).items():
            for kind, value in metrics.items():
                samples.setdefault(name, {}).setdefault(kind, []).append(value)
    return {name:{kind:dict(median=statistics.median(values),p95=sorted(values)[math.ceil(.95*len(values))-1],
                            min=min(values), max=max(values), n=len(values))
                  for kind, values in metrics.items()} for name,metrics in samples.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, required=True, help='Disposable build directory')
    parser.add_argument('--source', type=Path, default=Path.cwd())
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--rounds', type=int, default=6)
    parser.add_argument('--chromium', default=shutil.which('chromium'))
    args = parser.parse_args()
    args.dist.resolve().joinpath('bench-seed.html').write_text('<title>Isolated synthetic seed</title>')
    enable_probe(args.dist.resolve(), args.source.resolve(), str(Path('node_modules/.bin/esbuild').resolve()))
    with sync_playwright() as pw, serve(args.dist.resolve()) as url:
        browser = pw.chromium.launch(executable_path=args.chromium)
        output = dict(browser=browser.version, platform=platform.platform(), rounds=args.rounds, scales={})
        for name, plan in SCALES.items():
            data = fixture(plan)
            serialized = encode(data)
            runs = [round_trip(browser,url,data,serialized,i==0) for i in range(args.rounds)]
            output['scales'][name] = dict(counts=plan, bytes=len(serialized.encode()), codeUnits=len(serialized),
                                          runs=runs, summary=summarize(runs))
            args.output.write_text(json.dumps(output,indent=2))
            print(name, len(serialized.encode()), [r['fit'] for r in runs], flush=True)
        browser.close()


if __name__ == '__main__':
    main()
