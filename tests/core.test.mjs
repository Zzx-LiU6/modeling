import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

// Load the project's TS with its own build tool. No compiled test tree or browser profile.
const server = await createServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
after(() => server.close());
const { parseHash } = await server.ssrLoadModule('/src/router.ts');
const { validateAppData, exportAppData } = await server.ssrLoadModule('/src/core/importExport.ts');
const storage = await server.ssrLoadModule('/src/core/storage.ts');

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
  const { store } = await server.ssrLoadModule('/src/store.ts');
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
