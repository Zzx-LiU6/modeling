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

function envelope({ schemaVersion, ...library } = fixture()) {
  return { schemaVersion: 8, library, materialObservation: {
    materialProvenance: [], materialRelations: [], observations: [], observationMaterials: [],
    observationPeople: [], observationRelations: [], researchObservations: [],
  } };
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
    assert.deepEqual([data.schemaVersion, data.library.people.length, data.library.materials.length, data.library.analyses.length], [8, 1, 1, 1]);
    const mid = version === 1 ? 'material_migrated_o1' : 'm';
    assert.equal(data.library.materials[0].id, mid);
    assert.equal(data.library.materials[0].content, ' 原句\n');
    assert.deepEqual(data.library.materials[0].personIds, version === 1 || version >= 6 ? ['p'] : []);
    assert.deepEqual(data.library.analyses[0].materialIds, [mid]);
    assert.equal(data.library.analyses[0].subjectPersonId, 'p');
    assert.deepEqual(JSON.parse(JSON.stringify(data.library.analyses[0].evidence)), evidence);
    if (version === 1) {
      assert.equal(data.library.people[0].type, 'public');
      assert.equal(data.library.analyses[0].interpretation, '判断\n保留意见：待复查');
    }
    const restored = validateAppData(JSON.parse(exportAppData(data))).data;
    assert.deepEqual(restored, data);
  });
}

test('B04 transitional v2 array survives, historical empty links stay empty', () => {
  const d = fixture(2);
  d.analyses = [analysis];
  assert.deepEqual(validateAppData(d).data.library.analyses[0].materialIds, ['m']);
  const detached = fixture();
  detached.analyses[0].materialIds = [];
  assert.deepEqual(validateAppData(detached).data.library.analyses[0].materialIds, []);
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
  assert.deepEqual(validateAppData(d).data, envelope(d));
});

const key = 'cognitive-model:data:v8';
const legacyKey = 'cognitive-model:data';
let entries;
beforeEach(() => {
  entries = new Map();
  globalThis.localStorage = {
    getItem: k => entries.get(k) ?? null,
    setItem: (k, v) => { entries.set(k, v); localStorage[k] = v; },
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    locks: { request: async (name, options, run) => run({ name }) }
  } });
});

test('B03 opening v8 is byte stable and legacy versions require confirmation', () => {
  assert.equal(storage.loadData().kind, 'empty');
  for (const [slot, value, kind] of [
    [key, envelope(), 'ready'], [legacyKey, fixture(), 'migration'], [legacyKey, fixture(1), 'migration'],
    [key, fixture(9), 'future'], [key, null, 'damaged'], [legacyKey, { schemaVersion: 6 }, 'damaged'],
  ]) {
    entries.clear();
    const raw = JSON.stringify(value, null, 2);
    entries.set(slot, raw);
    assert.equal(storage.loadData().kind, kind);
    assert.equal(entries.get(slot), raw);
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
  const r = await storage.saveData(envelope(), { kind: "empty", raw: null });
  assert.equal(r.ok, false);
  assert.equal(entries.get(key), 'new snapshot');
});

test('B02 all write paths roll back on I/O failure, including deletions and replacement', async () => {
  const original = JSON.stringify(envelope());
  entries.set(key, original);
  const s = new Store();
  const base = s.editorVersion().data;
  const writes = [
    () => s.addPerson(person), () => s.updatePerson('p', { ...person, name: '改名' }),
    () => s.togglePersonPin('p'), () => s.deletePerson('p'),
    () => s.addMaterial(material), () => s.updateMaterial('m', { ...material, content: '修订' }),
    () => s.deleteMaterial('m'), () => s.addAnalysis(analysis),
    () => s.updateAnalysis('r', { ...analysis, title: '改题' }),
    () => s.addMaterialsToAnalysis('r', ['m']), () => s.removeMaterialFromAnalysis('r', 'm'),
    () => s.deleteAnalysis('r'), () => s.replaceAll(envelope(), base),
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
    assert.equal(s.editorVersion().data, base);
    assert.equal(JSON.stringify(base), original);
    assert.equal(entries.get(key), original);
  }
  assert.equal(notified, 0);
  assert.equal(failed, writes.length);
});

test('B03 damaged, future, unreadable and pending startup cannot be used as empty libraries', async () => {
  for (const value of ['', 'null', '{', JSON.stringify(fixture(9)), JSON.stringify(fixture(1))]) {
    entries.set(key, value);
    const s = new Store();
    assert.ok(!await s.addPerson(person));
    assert.equal(await s.replaceAll(envelope(), s.editorVersion().data), false);
    assert.equal(entries.get(key), value);
  }
  localStorage.getItem = () => { throw new Error('denied'); };
  const s = new Store();
  assert.equal(s.startup.kind, 'unavailable');
  assert.ok(!await s.addPerson(person));
});

test('B03 migration protects raw original first, including failure between writes', async () => {
  const original = JSON.stringify(fixture(1), null, 2);
  entries.set(legacyKey, original);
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
  assert.equal(entries.get(legacyKey), original);
  assert.equal(entries.get(key), undefined);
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
  entries.set(key, JSON.stringify(envelope()));
  const s = new Store();
  const base = s.editorVersion().data;
  let release;
  navigator.locks.request = (name, options, run) => new Promise(resolve => {
    release = () => resolve(run({ name }));
  });
  const pending = s.updatePerson('p', { ...person, name: '改名' });
  assert.equal(await s.deletePerson('p'), false);
  assert.equal(s.editorVersion().data, base);
  assert.equal(s.getPerson('p').name, '甲');
  release();
  assert.equal(await pending, true);
  assert.equal(await s.replaceAll(envelope(), base), false);
  assert.equal(s.getAnalysis('r').subjectLabel, '改名');
  navigator.locks.request = async (_, options, run) => run(null);
  assert.equal(await s.deleteAnalysis('r'), false);
  assert.equal(s.getAnalysis('r').id, 'r');
});

test('B06 invalid candidate never saved, shared materials and nullable subjects survive a round trip', async () => {
  entries.set(key, JSON.stringify(envelope()));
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
  assert.deepEqual(validateAppData(JSON.parse(exportAppData(s.editorVersion().data))).data, s.editorVersion().data);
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
    assert.equal(message.candidate.library.people[0].name, person.name);
    assert.equal(entries.has(key), unreadable);
  }
});

test('B06 preview counts nested content changes and ignores key order', async () => {
  const { preview } = await server.ssrLoadModule('/src/components/dataSafety.ts');
  const before = fixture();
  const after = fixture();
  after.analyses[0].evidence[0] = { strength: 4, direction: 'against', function: 'Ne' };
  assert.match(preview(envelope(before), envelope(after)), /研究：新增 0，变化 0，移除 0/);
  after.analyses[0].evidence[0].strength = 5;
  assert.match(preview(envelope(before), envelope(after)), /研究：新增 0，变化 1，移除 0/);
});

test('B03 numeric overflow in unknown fields must not silently become null', () => {
  const raw = JSON.stringify(envelope()).replace('"modelSnapshots":[]', '"modelSnapshots":[1e999]');
  entries.set(key, raw);
  assert.equal(storage.loadData().kind, 'damaged');
  assert.equal(entries.get(key), raw);
});

test('B11 keeps already detached studies editable without allowing invalid references', async () => {
  const d = fixture();
  d.analyses[0].subjectPersonId = null;
  d.analyses[0].materialIds = [];
  entries.set(key, JSON.stringify(envelope(d)));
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
  assert.deepEqual(validateAppData(d).data, envelope(d));
  entries.set(key, exportAppData(envelope(d)));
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
  assert.match(preview(envelope(before), envelope(after)), /材料：新增 0，变化 0，移除 0/);
  after.materials[0].extra.list.reverse();
  assert.match(preview(envelope(before), envelope(after)), /材料：新增 0，变化 1，移除 0/);
  after.materials[0].extra.list.reverse();
  after.materials[0].extra.nested = null;
  assert.match(preview(envelope(before), envelope(after)), /材料：新增 0，变化 1，移除 0/);
});

test('R3 release person material query preserves shared links and date order', () => {
  const data = fixture();
  data.people.push({ ...person, id: 'other', name: '合成对象' });
  data.materials.push(
    { ...material, id: 'recent', date: '2025-03-08', personIds: ['p', 'other'] },
    { ...material, id: 'independent', date: '2026-03-08', personIds: ['other'] },
    { ...material, id: 'same-day', date: '2025-01-02' },
  );
  entries.set(key, JSON.stringify(envelope(data)));
  const store = new Store();
  assert.deepEqual(store.getMaterialsForPerson('p').map(m => m.id), ['recent', 'm', 'same-day']);
  assert.deepEqual(store.getMaterialsForPerson('other').map(m => m.id), ['independent', 'recent']);
});

test('F02 partial updates preserve historical text and propagate only an explicit rename', async () => {
  const d = fixture();
  d.people[0] = { ...d.people[0], name: ' 人\r\n名 ', description: ' 描述\n第二段\r ', gender: '' };
  d.materials[0] = { ...d.materials[0], source: ' 原\r\n来源 ', tags: ['逗,号', '重复', '重复'] };
  d.analyses[0] = { ...d.analyses[0], subjectLabel: d.people[0].name, title: ' 旧\r标题 ', excerpt: '' };
  entries.set(key, JSON.stringify(envelope(d)));
  const s = new Store();
  assert.ok(await s.updatePerson('p', { birthday: '2000-01-02' }));
  assert.ok(await s.updateMaterial('m', { title: '新标题' }));
  assert.ok(await s.updateAnalysis('r', { interpretation: '新笔记' }));
  const committed = JSON.parse(entries.get(key)).library;
  assert.deepEqual({ ...committed.people[0], updatedAt: stamp.updatedAt }, { ...d.people[0], birthday: '2000-01-02' });
  assert.deepEqual({ ...committed.materials[0], updatedAt: stamp.updatedAt }, { ...d.materials[0], title: '新标题' });
  assert.deepEqual({ ...committed.analyses[0], updatedAt: stamp.updatedAt }, { ...d.analyses[0], interpretation: '新笔记' });
  assert.ok(await s.updatePerson('p', { name: ' 明确改名 ', gender: undefined }));
  const renamed = JSON.parse(entries.get(key)).library;
  assert.equal(renamed.analyses[0].subjectLabel, '明确改名');
  assert.ok(!Object.hasOwn(renamed.people[0], 'gender'));
  assert.ok(!Object.hasOwn(renamed.people[0], 'mbti'));
});

test('F01 editor receipts identify only the confirmed addition in the same generation', async () => {
  entries.set(key, JSON.stringify(envelope()));
  const s = new Store();
  const before = s.editorVersion();
  const person = await s.addPerson({ name: '合成新增人物', type: 'friend' }, true);
  assert.ok(person);
  assert.equal(s.verifiedAddition(before, 'people', person.id)?.data, s.editorVersion().data);
  assert.equal(s.verifiedAddition(before, 'materials', person.id), undefined);
  assert.equal(s.verifiedAddition(before, 'people', 'p'), undefined);
  const added = s.editorVersion();
  assert.ok(await s.replaceAll(structuredClone(s.editorVersion().data), s.editorVersion().data));
  assert.equal(s.editorVersion().generation, added.generation + 1);
  assert.equal(s.verifiedAddition(before, 'people', person.id), undefined);
});

test('F03 reads verified persisted bytes without changing the existing editor baseline', () => {
  const d = fixture();
  const original = JSON.stringify(envelope(d));
  entries.set(key, original);
  const s = new Store();
  const opened = s.editorVersion();
  const latest = structuredClone(d);
  latest.people[0].name = '其他标签页';
  latest.analyses[0].subjectLabel = '其他标签页';
  const raw = JSON.stringify(envelope(latest), null, 2);
  entries.set(key, raw);
  const { snapshot, stale } = s.readPersistedSnapshot();
  assert.equal(stale, true);
  assert.equal(snapshot.kind, 'ready');
  assert.equal(snapshot.raw, raw);
  assert.deepEqual(snapshot.data, envelope(latest));
  assert.ok(s.editorVersionMatches(opened));
  assert.equal(s.committedRaw(), original);
  entries.set(key, '{"schemaVersion":9}');
  const future = s.readPersistedSnapshot();
  assert.equal(future.snapshot.kind, 'future');
  assert.equal(future.snapshot.raw, '{"schemaVersion":9}');
  assert.ok(s.editorVersionMatches(opened));
});

test('Batch 1 migrates a colliding v7 library without changing data, original bytes or computed models', async () => {
  const { computePersonModel } = await server.ssrLoadModule('/src/core/calculations.ts');
  const source = fixture();
  source.library = { materialObservation: "历史根字段", missingVersusEmpty: null };
  source.materialObservation = { observations: [{ opaque: true }] };
  source.materials[0].materialObservation = { formedAt: null, providers: [] };
  source.materials[0].content = ' 第一行\r\n第二行\r第三行\n ';
  source.analyses[0].excerpt = '';
  source.analyses[0].evidence.push({ ...evidence[0], detail: null });
  source.modelSnapshots = [{ legacy: [null, '', { observations: [] }] }];
  const raw = ' \n' + JSON.stringify(source, null, 2) + '\n';
  localStorage.setItem(legacyKey, raw);
  const oldModels = source.people.map(p => {
    const { computedAt, ...model } = computePersonModel(p.id, source.analyses);
    return model;
  });
  const a = new Store();
  const b = new Store();
  assert.equal(a.startup.kind, 'migration');
  assert.equal(b.startup.kind, 'migration');
  const results = await Promise.all([a.confirmMigration(), b.confirmMigration()]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(entries.get(legacyKey), raw);
  assert.deepEqual(storage.backupKeys().map(key => entries.get(key)), [raw]);
  const saved = JSON.parse(entries.get(key));
  assert.deepEqual(saved, envelope(source));
  const live = new Store();
  assert.deepEqual(live.getData().people.map(p => {
    const { computedAt, ...model } = computePersonModel(p.id, live.getAnalysesForPerson(p.id));
    return model;
  }), oldModels);
  assert.equal(Object.hasOwn(saved.library.analyses[0], 'interpretation'), false);
  assert.equal(saved.library.analyses[0].excerpt, '');
});

test('Batch 1 rejects stale migrations and ignores old-key writes and cleanup after activation', async () => {
  const old = JSON.stringify(fixture());
  localStorage.setItem(legacyKey, old);
  const stale = new Store();
  localStorage.setItem(legacyKey, old + ' ');
  assert.equal(await stale.confirmMigration(), false);
  assert.equal(entries.has(key), false);
  assert.deepEqual(storage.backupKeys(), []);
  const current = new Store();
  assert.equal(await current.confirmMigration(), true);
  const authoritative = entries.get(key);
  localStorage.setItem(legacyKey, JSON.stringify(fixture(1)));
  assert.equal(storage.loadData().raw, authoritative);
  entries.delete(legacyKey);
  assert.equal(storage.loadData().raw, authoritative);
  assert.ok(current.editorStorageMatches());
  entries.set(legacyKey, old);
  for (const [invalid, expected] of [['', 'damaged'], ['{"schemaVersion":9}', 'future']]) {
    entries.set(key, invalid);
    assert.equal(storage.loadData().kind, expected);
    assert.equal(await new Store().confirmMigration(), false);
    assert.equal(entries.get(key), invalid);
    assert.equal(entries.get(legacyKey), old);
  }
});

test('Batch 1 migration blocks on backup failure and recovers from uncertain readback', async () => {
  const original = JSON.stringify(fixture());
  localStorage.setItem(legacyKey, original);
  const s = new Store();
  const write = localStorage.setItem;
  const read = localStorage.getItem;
  localStorage.setItem = (k, v) => {
    if (k.startsWith(storage.BACKUP_PREFIX)) throw new Error('backup quota');
    write(k, v);
  };
  assert.equal(await s.confirmMigration(), false);
  assert.equal(entries.has(key), false);
  let uncertain;
  s.onMessage = (kind, message, candidate, pending) => { uncertain = { kind, candidate, pending }; };
  localStorage.setItem = (k, v) => {
    write(k, v);
    if (k === key) localStorage.getItem = requested => {
      localStorage.getItem = read;
      throw new Error('unreadable');
    };
  };
  assert.equal(await s.confirmMigration(), false);
  assert.equal(uncertain.kind, 'error');
  assert.equal(uncertain.pending, true);
  assert.deepEqual(uncertain.candidate, envelope());
  assert.equal(s.startup.kind, 'migration');
  const snapshot = s.readPersistedSnapshot().snapshot;
  assert.equal(snapshot.kind, 'ready');
  assert.equal(snapshot.raw, entries.get(key));
  assert.equal(entries.get(legacyKey), original);
  assert.equal(await s.confirmMigration(), false);
  assert.deepEqual(storage.backupKeys().map(key => entries.get(key)), [original]);
});

function graphFixture() {
  const data = envelope();
  data.library.materials.push({ ...material, id: 'm2' });
  delete data.library.materials[1].date;
  const layer = data.materialObservation;
  layer.materialProvenance.push({ materialId: 'm', carriers: ['interview', 'video'], origins: ['selfReport', 'thirdPartyAccount'],
    providers: ['某甲'], formedAt: { kind: 'approximate', label: '春天', range: { start: '2024-03', end: '2024-05' } },
    links: [{ url: 'https://example.test/1', label: '原稿' }, { url: 'http://example.test/2' }] });
  layer.materialRelations.push({ fromMaterialId: 'm2', toMaterialId: 'm', kind: 'translatedFrom' });
  layer.observations.push(
    { id: 'o', title: '基础', formation: 'primary', occurredOrApplicable: { kind: 'calendar', value: '2024-02-29' }, ...stamp },
    { id: 'd', title: '综合', formation: 'derived', occurredOrApplicable: { kind: 'range', start: '2023' }, ...stamp },
    { id: 'lost', title: '保留', formation: 'derived', occurredOrApplicable: { kind: 'unknown' }, ...stamp,
      basisGaps: [{ gapId: 'g1', cause: 'targetDeleted', basisKind: 'observation', recordedAt: stamp.createdAt }] },
  );
  layer.observationMaterials.push({ observationId: 'o', materialId: 'm', locator: '第三段', needsReview: true });
  layer.observationPeople.push({ observationId: 'o', personId: 'p' });
  layer.observationRelations.push(
    { fromObservationId: 'd', toObservationId: 'o', kind: 'derivedFrom' },
    { fromObservationId: 'o', toObservationId: 'd', kind: 'related' },
    { fromObservationId: 'd', toObservationId: 'lost', kind: 'possiblyDuplicate' },
  );
  layer.researchObservations.push({ analysisId: 'r', observationId: 'd' });
  return data;
}

test('Batch 1 populated v8 graph survives validation, import, persisted backup and isolated restoration', async () => {
  const { preview } = await server.ssrLoadModule('/src/components/dataSafety.ts');
  const data = graphFixture();
  data.extra = { library: { historical: true } };
  data.materialObservation.observationMaterials[0].future = { note: '' };
  assert.deepEqual(validateAppData(data).errors, []);
  const s = new Store();
  const summary = preview(s.editorVersion().data, data);
  for (const label of ['材料来源关系', '观察材料关联', '观察人物关联', '观察关系', '研究观察引用']) {
    assert.match(summary, new RegExp(label + '：新增 [1-9]'));
  }
  assert.match(summary, /导入：依据缺口 1，待复核关联 1/);
  assert.equal(await s.replaceAll(data, s.editorVersion().data), true);
  const exported = s.readPersistedSnapshot().snapshot.raw;
  assert.equal(exported, entries.get(key));
  entries.clear();
  const target = new Store();
  assert.equal(await target.replaceAll(validateAppData(JSON.parse(exported)).data, target.editorVersion().data), true);
  assert.deepEqual(JSON.parse(entries.get(key)), data);
  // A legacy delete must not leave new dangling edges while graph mutations are pending.
  assert.equal(await target.deleteMaterial('m'), false);
  assert.equal(await target.deletePerson('p'), false);
  assert.equal(await target.deleteAnalysis('r'), false);
  assert.equal(entries.get(key), exported);
});

test('Batch 1 validates v8 references, graphs, dates, links, classifications and explicit basis gaps', () => {
  for (const [edit, error] of [
    [layer => layer.materialProvenance.push(layer.materialProvenance[0]), /重复/],
    [layer => { layer.materialProvenance[0].origins = ['fabricated']; }, /枚举/],
    [layer => { layer.materialProvenance[0].formedAt = { kind: 'range', start: '2025', end: '2024-12' }; }, /倒置/],
    [layer => { layer.materialProvenance[0].formedAt = { kind: 'calendar', value: '2025-02-29' }; }, /日期无效/],
    [layer => { layer.materialProvenance[0].links[0].url = 'javascript:example'; }, /HTTP/],
    [layer => { layer.materialProvenance[0].links[0].url = 'https://@example.test'; }, /凭证/],
    [layer => layer.materialRelations.push({ fromMaterialId: 'm', toMaterialId: 'm2', kind: 'excerptedFrom' }), /循环/],
    [layer => { layer.observations[0].id = 'new'; }, /路由冲突/],
    [layer => { layer.observations[0].contentType = 'score'; }, /枚举/],
    [layer => { layer.observations[0].createdAt = '2025-02-31T00:00:00Z'; }, /时间戳/],
    [layer => { layer.observations[2].basisGaps[0].basisKind = 'material'; }, /形成方式/],
    [layer => { delete layer.observations[2].basisGaps; }, /依据缺口/],
    [layer => { layer.observationMaterials[0].materialId = 'absent'; }, /引用不存在/],
    [layer => { layer.observationMaterials[0].observationId = 'd'; }, /基础观察/],
    [layer => layer.observationPeople.push(layer.observationPeople[0]), /重复/],
    [layer => layer.observationRelations.push({ fromObservationId: 'd', toObservationId: 'd', kind: 'related' }), /自引用/],
    [layer => layer.observationRelations.push({ fromObservationId: 'd', toObservationId: 'o', kind: 'related' }), /重复/],
    [layer => layer.observationRelations.push({ fromObservationId: 'd', toObservationId: 'lost', kind: 'derivedFrom' },
      { fromObservationId: 'lost', toObservationId: 'd', kind: 'derivedFrom' }), /循环/],
    [layer => { layer.researchObservations[0].analysisId = 'absent'; }, /引用不存在/],
  ]) {
    const data = graphFixture();
    edit(data.materialObservation);
    assert.match(validateAppData(data).errors[0] ?? '', error);
  }
});

test('Batch 2 adds multiple upstream materials and deletes only incident source data and research edges atomically', async () => {
  const d = envelope();
  d.library.materials.push({ ...material, id: 'm2' });
  entries.set(key, JSON.stringify(d));
  const s = new Store();
  const sources = {
    provenance: { origins: ['selfReport', 'thirdPartyAccount'], formedAt: { kind: 'range', end: '2025-03' } },
    relations: [{ fromMaterialId: '', toMaterialId: 'm', kind: 'translatedFrom' },
      { fromMaterialId: '', toMaterialId: 'm2', kind: 'excerptedFrom' }],
  };
  const added = await s.addMaterial({ title: '材料', content: '正文' }, sources, '');
  assert.ok(added);
  assert.equal(added.date, undefined);
  const related = s.editorVersion().data.materialObservation;
  assert.equal(related.materialProvenance[0].materialId, added.id);
  assert.deepEqual(related.materialRelations.map(row => row.fromMaterialId), [added.id, added.id]);
  assert.ok(await s.addMaterialsToAnalysis('r', [added.id]));
  const before = entries.get(key);
  const write = localStorage.setItem;
  localStorage.setItem = () => { throw Error('quota'); };
  assert.equal(await s.deleteMaterial(added.id), false);
  assert.equal(entries.get(key), before);
  localStorage.setItem = write;
  assert.equal(await s.deleteMaterial(added.id), true);
  assert.deepEqual(s.getData().materials.map(row => row.id), ['m', 'm2']);
  assert.deepEqual(s.getAnalysis('r').materialIds, ['m']);
  assert.deepEqual(s.editorVersion().data.materialObservation.materialRelations, []);
  assert.deepEqual(s.editorVersion().data.materialObservation.materialProvenance, []);
});

test('Batch 2 rejects cross-type cycles, reverse duplicates and unsafe links without writing', async () => {
  const d = envelope();
  d.library.materials.push({ ...material, id: 'm2' });
  entries.set(key, JSON.stringify(d));
  const s = new Store();
  const before = entries.get(key);
  for (const relations of [
    [{ fromMaterialId: 'm', toMaterialId: 'm2', kind: 'translatedFrom' },
      { fromMaterialId: 'm2', toMaterialId: 'm', kind: 'summarizedFrom' }],
    [{ fromMaterialId: 'm', toMaterialId: 'm2', kind: 'related' },
      { fromMaterialId: 'm2', toMaterialId: 'm', kind: 'related' }],
  ]) assert.equal(await s.updateMaterial('m', {}, { relations }), false);
  assert.equal(await s.updateMaterial('m', {}, { provenance: { links: [{ url: 'https://user@example.com/' }] } }), false);
  assert.equal(entries.get(key), before);
});

test('Batch 2 blocks destructive source changes connected to an observation and retains all bytes', async () => {
  const d = graphFixture();
  const before = JSON.stringify(d);
  entries.set(key, before);
  const s = new Store();
  assert.equal(await s.deleteMaterial('m2'), false);
  assert.equal(await s.updateMaterial('m', { content: '变化' }), false);
  assert.equal(await s.updateMaterial('m', {}, { provenance: { formedAt: { kind: 'unknown' } } }), false);
  assert.equal(await s.updateMaterial('m2', {}, { relations: [] }), false);
  assert.equal(entries.get(key), before);
});
