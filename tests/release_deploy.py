"""Isolated HTTPS, nested deployment, restore and rollback checks with synthetic data."""
import argparse
import json
import shutil
import ssl
import subprocess
import threading
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright
from flows import KEY, Silent, sample


def run(candidate, rollback, legacy):
    with TemporaryDirectory() as scratch, sync_playwright() as pw:
        root = Path(scratch)
        for label, src in [('candidate', candidate), ('rollback', rollback), ('legacy', legacy)]:
            if src:
                shutil.copytree(src, root / label, ignore=shutil.ignore_patterns('bench-core.js','bench-seed.html'))
        key, cert = root/'tls.key', root/'tls.crt'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1',
                        '-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost',
                        '-keyout',str(key),'-out',str(cert)], check=True, capture_output=True)
        server = ThreadingHTTPServer(('127.0.0.1',0),partial(Silent,directory=root))
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert,key)
        key.unlink()
        cert.unlink()
        server.socket = tls.wrap_socket(server.socket,server_side=True)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        url = f'https://localhost:{server.server_port}/'
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        try:
            with browser.new_context(ignore_https_errors=True) as ctx:
                page = ctx.new_page()
                page.add_init_script("localStorage.setItem('cognitive-model:onboarded','1')")
                data = sample()
                data['materials'][0]['extra'] = {'synthetic':True}
                data['materials'][0]['content'] = '合成原文\r\n第二行'
                errors = []
                asset_failures = []
                page.on('pageerror',lambda error: errors.append(str(error)))
                page.on('response',lambda res: asset_failures.append(res.url) if '/assets/' in res.url and not (res.ok or res.status == 304) else None)
                page.goto(url+'candidate/#/data')
                assert page.evaluate('isSecureContext && typeof navigator.locks?.request === "function"')
                assert page.evaluate('k=>localStorage.getItem(k)',KEY) is None
                page.locator('input[type=file]').set_input_files(dict(
                    name='synthetic.json',mimeType='application/json',buffer=json.dumps(data).encode()))
                page.get_by_role('dialog',name='确认导入').get_by_role('button',name='替换并导入').click()
                page.locator('[role=status]').get_by_text('导入成功。').wait_for()
                current = page.evaluate('k=>localStorage.getItem(k)',KEY)
                assert json.loads(current) == data
                with page.expect_download() as downloaded:
                    page.get_by_role('button',name='导出 JSON',exact=True).click()
                assert json.loads(downloaded.value.path().read_bytes()) == data
                page.goto(url+'candidate/#/materials/m1')
                page.locator('h1').get_by_text('m1',exact=True).wait_for()
                page.reload()
                assert page.evaluate('k=>localStorage.getItem(k)',KEY) == current
                page.goto(url+'candidate/#/')
                browser_history = page.evaluate('''() => {
                  const before = history.state.position;
                  for (let i=0;i<120;i++) {
                    const href = i%2 ? '#/' : '#/people';
                    document.querySelector('.archive-destination[href="' + href + '"]').click();
                  }
                  return {addedPositions:history.state.position-before,browserEntries:history.length};
                }''')
                assert browser_history['addedPositions'] == 120
                page.goto(url+'rollback/#/materials/m1')
                page.locator('h1').get_by_text('m1',exact=True).wait_for()
                assert page.evaluate('k=>localStorage.getItem(k)',KEY) == current
                assert not errors and not asset_failures,(errors,asset_failures)
                result = dict(https=True, nestedAssetPaths=True, hashRefresh=True, locks=True,
                              isolatedRestore=True, rollbackPreservesRaw=True, history=browser_history)
                if legacy:
                    page.goto(url+'legacy/#/')
                    legacy_raw = page.evaluate('k=>localStorage.getItem(k)',KEY)
                    rewritten = legacy_raw != current
                    lost = 'extra' not in json.loads(legacy_raw)['materials'][0]
                    result.update(preP0ReadRewritesMain=rewritten,preP0DropsExtension=lost)
                print(json.dumps(result,ensure_ascii=False))
        finally:
            browser.close()
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--candidate',type=Path,required=True)
    args.add_argument('--rollback',type=Path,required=True)
    args.add_argument('--legacy',type=Path)
    opt = args.parse_args()
    run(opt.candidate,opt.rollback,opt.legacy)
