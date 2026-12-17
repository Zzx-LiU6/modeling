import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

// Load the project's TS with its own build tool. No compiled test tree or browser profile.
const server = await createServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
after(() => server.close());
const { parseHash } = await server.ssrLoadModule('/src/router.ts');
const { validateAppData, exportAppData } = await server.ssrLoadModule('/src/core/importExport.ts');
const storage = await server.ssrLoadModule('/src/core/storage.ts');

const { Store } = await server.ssrLoadModule('/src/store.ts');

const stamp = { createdAt: '2025-01-02T00:00:00Z', updatedAt: '2025-01-02T00:00:00Z' };
const person = { id: 'p', name: '甲', type: 'friend', ...stamp };
const material = { id: 'm', date: '2025-01-02', title: '访谈', content: ' 原句\n', source: '笔记',
  tags: [], personIds: ['p'], sourceType: 'manual', ...stamp };
const evidence = [{ function: 'Ne', direction: 'against', strength: 4 }];
const analysis = { id: 'r', subjectPersonId: 'p', subjectLabel: '甲', materialIds: ['m'], traits: [], evidence, ...stamp };
function fixture(version = 7) {
  const base = { schemaVersion: version, people: [person] };
  if (version === 1) return { ...base, people: [{ id: 'p', name: '甲', type: 'idol' }],
    observations: [{ id: 'o1', personId: 'p', content: ' 原句\n', judgmentNote: '判断', globalCaveat: '待复查', evidence }] };
  // Independent fixtures, including fields absent before tags/people/traits were introduced.
  const d = structuredClone({ ...base, app: stamp, materials: [material], analyses: [analysis], modelSnapshots: [] });
  if (version < 6) delete d.materials[0].personIds;
  if (version < 5) delete d.materials[0].tags;
  if (version < 4) delete d.analyses[0].traits;
  if (version === 2) d.analyses[0] = { id: 'r', subjectPersonId: 'p', materialId: 'm', evidence, ...stamp };
  return d;
}

test('B01 research routes, encoded ID and malformed escape', () => {
  for (const [path, name] of [['', 'researchDetail'], ['/edit', 'editResearch'], ['/add-materials', 'addMaterialsToResearch']]) {
    assert.deepEqual(parseHash('#/analysis/a%2Fb' + path + '?from=test'), { name, analysisId: 'a/b' });
  }
  assert.equal(parseHash('#/person/p/add-analysis').name, 'newResearch');
  assert.equal(parseHash('#/materials/%').name, 'notFound');
});

for (let version = 1; version <= 7; version++) {
  test('B04 v' + version + ' preserves edges, original text and evidence', () => {
    const input = fixture(version);
    const before = structuredClone(input);
    const { data, errors } = validateAppData(input);
    assert.deepEqual(errors, []);
    assert.deepEqual(input, before);
    assert.deepEqual([data.schemaVersion, data.people.length, data.materials.length, data.analyses.length], [7, 1, 1, 1]);
    const mid = version === 1 ? 'material_migrated_o1' : 'm';
    assert.equal(data.materials[0].id, mid);
    assert.equal(data.materials[0].content, ' 原句\n');
    assert.deepEqual(data.materials[0].personIds, version === 1 || version >= 6 ? ['p'] : []);
    assert.deepEqual(data.analyses[0].materialIds, [mid]);
    assert.equal(data.analyses[0].subjectPersonId, 'p');
    assert.deepEqual(JSON.parse(JSON.stringify(data.analyses[0].evidence)), evidence);
    if (version === 1) {
      assert.equal(data.people[0].type, 'public');
      assert.equal(data.analyses[0].interpretation, '判断\n保留意见：待复查');
    }
    const restored = validateAppData(JSON.parse(exportAppData(data))).data;
    for (const table of ['people', 'materials', 'analyses']) assert.deepEqual(restored[table], data[table]);
  });
}

test('B04 transitional v2 array survives, historical empty links stay empty', () => {
  const d = fixture(2);
  d.analyses = [analysis];
  assert.deepEqual(validateAppData(d).data.analyses[0].materialIds, ['m']);
  const detached = fixture();
  detached.analyses[0].materialIds = [];
  assert.deepEqual(validateAppData(detached).data.analyses[0].materialIds, []);
});

test('B03 rejects incomplete versions and invalid entities without filtering them out', () => {
  for (const bad of [
    { schemaVersion: 6 }, fixture(8), { ...fixture(1), observations: [{ id: 'o', personId: 'missing', content: 'abc' }] },
    { ...fixture(4), people: [null] }, { ...fixture(3), materials: [{}] }, { ...fixture(6), people: [person, person] },
    { ...fixture(5), analyses: [{ ...analysis, evidence: [{ ...evidence[0], strength: 6 }] }] },
    { ...fixture(), materials: [{ ...material, personIds: ['missing'] }] },
    { ...fixture(), analyses: [{ ...analysis, materialIds: ['m', 'm'] }] },
    { ...fixture(), analyses: [{ ...analysis, subjectLabel: '错人' }] },
    { ...fixture(), materials: [{ ...material, date: '2025-02-30' }] },
    { ...fixture(), app: [] }, { ...fixture(), modelSnapshots: {} },
  ]) assert.ok(validateAppData(bad).errors.length, JSON.stringify(bad));
});

test('B06 independent ID/tag rules, no loss of extension fields or snapshots', () => {
  const longId = 'p'.repeat(75);
  const d = fixture();
  d.people[0].id = d.materials[0].personIds[0] = d.analyses[0].subjectPersonId = longId;
  d.materials[0].tags = Array.from({ length: 31 }, (_, i) => i + '长'.repeat(41));
  d.modelSnapshots.push({ sample: true });
  d.extra = { future: '保留' };
  d.analyses[0].evidence[0].extra = 1;
  assert.deepEqual(validateAppData(d).data, d);
});

const key = 'cognitive-model:data';
let entries;
beforeEach(() => {
  entries = new Map();
  globalThis.localStorage = {
    getItem: k => entries.get(k) ?? null,
    setItem: (k, v) => entries.set(k, v),
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    locks: { request: async (name, options, run) => run({ name }) }
  } });
});

test('B03 opening v7 is byte stable and older versions require confirmation', () => {
  assert.equal(storage.loadData().kind, 'empty');
  for (const [value, kind] of [[fixture(), 'ready'], [fixture(1), 'migration'], [fixture(8), 'future'],
    [null, 'damaged'], [{ schemaVersion: 6 }, 'damaged']]) {
    const raw = JSON.stringify(value, null, 2);
    entries.set(key, raw);
    assert.equal(storage.loadData().kind, kind);
    assert.equal(entries.get(key), raw);
  }
});

test('B02 failure must not commit candidate to memory', async () => {
  const store = new Store();
  localStorage.setItem = () => { throw new Error('quota'); };
  await store.addPerson({ name: '未保存', type: 'other' });
  assert.equal(store.getPeople().length, 0);
  assert.equal(entries.has(key), false);
});

test('B05 stale writer is rejected even with a free lock', async () => {
  entries.set(key, 'new snapshot');
  const r = await storage.saveData(fixture(), null);
  assert.equal(r.ok, false);
  assert.equal(entries.get(key), 'new snapshot');
});

test('B02 all write paths roll back on I/O failure, including deletions and replacement', async () => {
  const original = JSON.stringify(fixture());
  entries.set(key, original);
  const s = new Store();
  const base = s.getData();
  const writes = [
    () => s.addPerson(person), () => s.updatePerson('p', { ...person, name: '改名' }),
    () => s.togglePersonPin('p'), () => s.deletePerson('p'),
    () => s.addMaterial(material), () => s.updateMaterial('m', { ...material, content: '修订' }),
    () => s.deleteMaterial('m'), () => s.addAnalysis(analysis),
    () => s.updateAnalysis('r', { ...analysis, title: '改题' }),
    () => s.addMaterialsToAnalysis('r', ['m']), () => s.removeMaterialFromAnalysis('r', 'm'),
    () => s.deleteAnalysis('r'), () => s.replaceAll(fixture(), base),
  ];
  let notified = 0;
  let failed = 0;
  s.subscribe(() => notified++);
  s.onMessage = (kind, message, draft) => {
    assert.equal(kind, 'error');
    assert.match(message, /write failed/);
    assert.ok(draft);
    failed++;
  };
  localStorage.setItem = () => { throw new Error('write failed'); };
  for (const write of writes) {
    assert.ok(!await write());
    assert.equal(s.getData(), base);
    assert.equal(JSON.stringify(base), original);
    assert.equal(entries.get(key), original);
  }
  assert.equal(notified, 0);
  assert.equal(failed, writes.length);
});

test('B03 damaged, future, unreadable and pending startup cannot be used as empty libraries', async () => {
  for (const value of ['', 'null', '{', JSON.stringify(fixture(8)), JSON.stringify(fixture(1))]) {
    entries.set(key, value);
    const s = new Store();
    assert.ok(!await s.addPerson(person));
    assert.equal(await s.replaceAll(fixture(), s.getData()), false);
    assert.equal(entries.get(key), value);
  }
  localStorage.getItem = () => { throw new Error('denied'); };
  const s = new Store();
  assert.equal(s.startup.kind, 'unavailable');
  assert.ok(!await s.addPerson(person));
});

test('B03 migration protects raw original first, including failure between writes', async () => {
  const original = JSON.stringify(fixture(1), null, 2);
  entries.set(key, original);
  const s = new Store();
  const calls = [];
  localStorage.setItem = (k, v) => {
    calls.push(k);
    if (k === key) throw new Error('quota');
    entries.set(k, v);
  };
  assert.equal(await s.confirmMigration(), false);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].startsWith(storage.BACKUP_PREFIX));
  assert.equal(calls[1], key);
  assert.equal(entries.get(calls[0]), original);
  assert.equal(entries.get(key), original);
  assert.equal(s.startup.kind, 'migration');
});

test('B03 duplicate ID, unsupported legacy fields or conflicting links abort migration', () => {
  for (const v of [1, 2, 3, 4, 5, 6, 7]) {
    const d = fixture(v);
    const table = v === 1 ? d.observations : d.materials;
    table.push({ ...table[0] });
    assert.ok(validateAppData(d).errors.length);
  }
  const v1 = fixture(1);
  v1.observations[0].extra = '未识别的原文';
  assert.ok(validateAppData(v1).errors.length);
  const v2 = fixture(2);
  v2.analyses[0].materialIds = [];
  assert.ok(validateAppData(v2).errors.length);
});

test('B05 same-page duplicate submission, outdated import preview and stuck lock', async () => {
  entries.set(key, JSON.stringify(fixture()));
  const s = new Store();
  const base = s.getData();
  let release;
  navigator.locks.request = (name, options, run) => new Promise(resolve => {
    release = () => resolve(run({ name }));
  });
  const pending = s.updatePerson('p', { ...person, name: '改名' });
  assert.equal(await s.deletePerson('p'), false);
  assert.equal(s.getData(), base);
  assert.equal(s.getPerson('p').name, '甲');
  release();
  assert.equal(await pending, true);
  assert.equal(await s.replaceAll(fixture(), base), false);
  assert.equal(s.getAnalysis('r').subjectLabel, '改名');
  navigator.locks.request = async (_, options, run) => run(null);
  assert.equal(await s.deleteAnalysis('r'), false);
  assert.equal(s.getAnalysis('r').id, 'r');
});

test('B06 invalid candidate never saved, shared materials and nullable subjects survive a round trip', async () => {
  entries.set(key, JSON.stringify(fixture()));
  const s = new Store();
  assert.ok(!await s.addMaterial({ ...material, personIds: ['ghost'] }));
  assert.equal(s.getMaterials().length, 1);
  const other = await s.addPerson({ name: '乙', type: 'peer' });
  await s.updateMaterial('m', { ...material, personIds: ['p', other.id] });
  await s.addAnalysis({ ...analysis, subjectPersonId: other.id });
  assert.equal(s.searchMaterials('原句', { personIds: ['p', other.id] }).length, 1);
  assert.equal(s.getAnalysesForMaterial('m').length, 2);
  await s.deletePerson('p');
  assert.deepEqual(s.getMaterial('m').personIds, [other.id]);
  assert.equal(s.getAnalysis('r').subjectPersonId, null);
  assert.equal(s.getAnalysis('r').subjectLabel, '甲');
  await s.deleteMaterial('m');
  assert.deepEqual(s.getAnalysis('r').materialIds, []);
  assert.deepEqual(validateAppData(JSON.parse(exportAppData(s.getData()))).data, s.getData());
});

test('B02 a silent no-op or an unreadable write cannot trigger success', async () => {
  for (const unreadable of [false, true]) {
    const s = new Store();
    let message;
    s.onMessage = (kind, text, candidate) => { message = { kind, text, candidate }; };
    localStorage.setItem = (k, v) => {
      if (unreadable) {
        entries.set(k, v);
        localStorage.getItem = () => { throw new Error('blocked'); };
      }
    };
    assert.ok(!await s.addPerson(person));
    assert.equal(s.getPeople().length, 0);
    assert.equal(message.kind, 'error');
    assert.match(message.text, /无法确认/);
    assert.equal(message.candidate.people[0].name, person.name);
    assert.equal(entries.has(key), unreadable);
  }
});

test('B06 preview counts nested content changes and ignores key order', async () => {
  const { preview } = await server.ssrLoadModule('/src/components/dataSafety.ts');
  const before = fixture();
  const after = fixture();
  after.analyses[0].evidence[0] = { strength: 4, direction: 'against', function: 'Ne' };
  assert.match(preview(before, after), /研究：新增 0，变化 0，移除 0/);
  after.analyses[0].evidence[0].strength = 5;
  assert.match(preview(before, after), /研究：新增 0，变化 1，移除 0/);
});

test('B03 numeric overflow in unknown fields must not silently become null', () => {
  const raw = JSON.stringify(fixture()).replace('"modelSnapshots":[]', '"modelSnapshots":[1e999]');
  entries.set(key, raw);
  assert.equal(storage.loadData().kind, 'damaged');
  assert.equal(entries.get(key), raw);
});

test('B11 keeps already detached studies editable without allowing invalid references', async () => {
  const d = fixture();
  d.analyses[0].subjectPersonId = null;
  d.analyses[0].materialIds = [];
  entries.set(key, JSON.stringify(d));
  const s = new Store();
  const previous = s.getAnalysis('r');
  assert.ok(await s.updateAnalysis('r', { ...previous, interpretation: '补充观察' }));
  assert.equal(s.getAnalysis('r').subjectLabel, previous.subjectLabel);
  assert.deepEqual(s.getAnalysis('r').evidence, previous.evidence);
  assert.deepEqual(s.getAnalysis('r').materialIds, []);
  const committed = entries.get(key);
  assert.ok(!await s.updateAnalysis('r', { ...previous, materialIds: ['missing'] }));
  await assert.rejects(() => s.updateAnalysis('r', { ...previous, subjectPersonId: 'missing' }));
  await assert.rejects(() => s.addAnalysis({ ...previous, subjectPersonId: 'p' }));
  assert.equal(entries.get(key), committed);
});

test('R3 reads and exports legacy evidence multiplicity, but rejects newly duplicated function rows', async () => {
  const { computeFunctionModel } = await server.ssrLoadModule('/src/core/calculations.ts');
  const d = fixture();
  const study = d.analyses[0];
  const fn = study.evidence[0].function;
  study.evidence.push({ function: fn, direction: 'against', strength: 2, original: '旧记录扩展' });
  assert.deepEqual(validateAppData(d).data, d);
  entries.set(key, exportAppData(d));
  const s = new Store();
  assert.ok(await s.updateAnalysis(study.id, { ...study, interpretation: '新笔记' }));
  assert.deepEqual(s.getAnalysis(study.id).evidence, study.evidence);
  assert.deepEqual(computeFunctionModel(fn, [s.getAnalysis(study.id)]), computeFunctionModel(fn, [study]));
  const added = [...study.evidence, { ...study.evidence[0] }];
  const committed = entries.get(key);
  await assert.rejects(() => s.addAnalysis(study), /最多/);
  await assert.rejects(() => s.updateAnalysis(study.id, { ...study, evidence: added }), /最多/);
  assert.equal(entries.get(key), committed);
});

test('R3 release preview distinguishes ordered JSON arrays and added nested values', async () => {
  const { preview } = await server.ssrLoadModule('/src/components/dataSafety.ts');
  const before = fixture();
  const after = fixture();
  before.materials[0].extra = { list: [0, false, null], optional: undefined };
  after.materials[0].extra = { list: [0, false, null] };
  assert.match(preview(before, after), /材料：新增 0，变化 0，移除 0/);
  after.materials[0].extra.list.reverse();
  assert.match(preview(before, after), /材料：新增 0，变化 1，移除 0/);
  after.materials[0].extra.list.reverse();
  after.materials[0].extra.nested = null;
  assert.match(preview(before, after), /材料：新增 0，变化 1，移除 0/);
});

test('R3 release person material query preserves shared links and date order', () => {
  const data = fixture();
  data.people.push({ ...person, id: 'other', name: '合成对象' });
  data.materials.push(
    { ...material, id: 'recent', date: '2025-03-08', personIds: ['p', 'other'] },
    { ...material, id: 'independent', date: '2026-03-08', personIds: ['other'] },
    { ...material, id: 'same-day', date: '2025-01-02' },
  );
  entries.set(key, JSON.stringify(data));
  const store = new Store();
  assert.deepEqual(store.getMaterialsForPerson('p').map(m => m.id), ['recent', 'm', 'same-day']);
  assert.deepEqual(store.getMaterialsForPerson('other').map(m => m.id), ['independent', 'recent']);
});

test('F02 partial updates preserve historical text and propagate only an explicit rename', async () => {
  const d = fixture();
  d.people[0] = { ...d.people[0], name: ' 人\r\n名 ', description: ' 描述\n第二段\r ', gender: '' };
  d.materials[0] = { ...d.materials[0], source: ' 原\r\n来源 ', tags: ['逗,号', '重复', '重复'] };
  d.analyses[0] = { ...d.analyses[0], subjectLabel: d.people[0].name, title: ' 旧\r标题 ', excerpt: '' };
  entries.set(key, JSON.stringify(d));
  const s = new Store();
  assert.ok(await s.updatePerson('p', { birthday: '2000-01-02' }));
  assert.ok(await s.updateMaterial('m', { title: '新标题' }));
  assert.ok(await s.updateAnalysis('r', { interpretation: '新笔记' }));
  const committed = JSON.parse(entries.get(key));
  assert.deepEqual({ ...committed.people[0], updatedAt: stamp.updatedAt }, { ...d.people[0], birthday: '2000-01-02' });
  assert.deepEqual({ ...committed.materials[0], updatedAt: stamp.updatedAt }, { ...d.materials[0], title: '新标题' });
  assert.deepEqual({ ...committed.analyses[0], updatedAt: stamp.updatedAt }, { ...d.analyses[0], interpretation: '新笔记' });
  assert.ok(await s.updatePerson('p', { name: ' 明确改名 ', gender: undefined }));
  const renamed = JSON.parse(entries.get(key));
  assert.equal(renamed.analyses[0].subjectLabel, '明确改名');
  assert.ok(!Object.hasOwn(renamed.people[0], 'gender'));
  assert.ok(!Object.hasOwn(renamed.people[0], 'mbti'));
});

test('F01 editor receipts identify only the confirmed addition in the same generation', async () => {
  entries.set(key, JSON.stringify(fixture()));
  const s = new Store();
  const before = s.editorVersion();
  const person = await s.addPerson({ name: '合成新增人物', type: 'friend' }, true);
  assert.ok(person);
  assert.equal(s.verifiedAddition(before, 'people', person.id)?.data, s.getData());
  assert.equal(s.verifiedAddition(before, 'materials', person.id), undefined);
  assert.equal(s.verifiedAddition(before, 'people', 'p'), undefined);
  const added = s.editorVersion();
  assert.ok(await s.replaceAll(structuredClone(s.getData()), s.getData()));
  assert.equal(s.editorVersion().generation, added.generation + 1);
  assert.equal(s.verifiedAddition(before, 'people', person.id), undefined);
});

test('F03 reads verified persisted bytes without changing the existing editor baseline', () => {
  const d = fixture();
  const original = JSON.stringify(d);
  entries.set(key, original);
  const s = new Store();
  const opened = s.editorVersion();
  const latest = structuredClone(d);
  latest.people[0].name = '其他标签页';
  latest.analyses[0].subjectLabel = '其他标签页';
  const raw = JSON.stringify(latest, null, 2);
  entries.set(key, raw);
  const { snapshot, stale } = s.readPersistedSnapshot();
  assert.equal(stale, true);
  assert.equal(snapshot.kind, 'ready');
  assert.equal(snapshot.raw, raw);
  assert.deepEqual(snapshot.data, latest);
  assert.ok(s.editorVersionMatches(opened));
  assert.equal(s.committedRaw(), original);
  entries.set(key, '{"schemaVersion":8}');
  const future = s.readPersistedSnapshot();
  assert.equal(future.snapshot.kind, 'future');
  assert.equal(future.snapshot.raw, '{"schemaVersion":8}');
  assert.ok(s.editorVersionMatches(opened));
});
