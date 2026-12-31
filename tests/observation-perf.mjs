import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { ObservationGraph } = await server.ssrLoadModule('/src/core/observationGraph.ts');
const { assertCurrent } = await server.ssrLoadModule('/src/core/v8.ts');
const { createEmptyAppData } = await server.ssrLoadModule('/src/core/schema.ts');

function fixture(width, depth) {
  const data = createEmptyAppData();
  const layer = data.materialObservation;
  data.library.people.push({ id: 'p', name: '合成对象', type: 'friend', ...data.library.app });
  for (let level = 0; level <= depth; level++) {
    for (let row = 0; row < width; row++) {
      const id = 'o-' + level + '-' + row;
      layer.observations.push({ id, title: id, formation: level === 0 ? 'primary' : 'derived', ...data.library.app });
      if (level === 0) {
        const materialId = 'm-' + row;
        data.library.materials.push({ id: materialId, source: '', sourceType: 'manual', title: materialId,
          content: '合成正文', tags: [], personIds: [], ...data.library.app });
        layer.observationMaterials.push({ observationId: id, materialId, locator: '第 1 段' });
        continue;
      }
      for (let offset = 0; offset < Math.min(width, 3); offset++) {
        const toObservationId = 'o-' + (level - 1) + '-' + ((row + offset) % width);
        layer.observationRelations.push({ fromObservationId: id, toObservationId, kind: 'derivedFrom' });
      }
    }
  }
  for (let row = 0; row < width; row++) {
    const id = 'r-' + row;
    data.library.analyses.push({ id, subjectPersonId: 'p', subjectLabel: '合成对象', materialIds: [],
      traits: [], evidence: [], ...data.library.app });
    layer.researchObservations.push({ analysisId: id, observationId: 'o-' + depth + '-' + row });
  }
  return data;
}

function measured(action) {
  const start = performance.now();
  const value = action();
  return { value, ms: performance.now() - start };
}

function summarize(values) {
  values.sort((a, b) => a - b);
  return { min: +values[0].toFixed(3), median: +values[Math.floor(values.length / 2)].toFixed(3), max: +values.at(-1).toFixed(3) };
}

try {
  assertCurrent(fixture(4, 10)); // Module/validator warm-up.
  console.log(JSON.stringify({ node: process.version, os: process.platform, architecture: process.arch, cpu: cpus()[0]?.model }));
  for (const [width, depth] of [[1, 2000], [1, 24000], [100, 160]]) {
    const data = fixture(width, depth);
    const layer = data.materialObservation;
    const timings = { validation: [], index: [], allSummaries: [], trace: [], impact: [] };
    for (let repeat = 0; repeat < 7; repeat++) {
      timings.validation.push(measured(() => assertCurrent(data)).ms);
      const indexed = measured(() => new ObservationGraph(data));
      timings.index.push(indexed.ms);
      const graph = indexed.value;
      const reading = measured(() => layer.observations.every(row => graph.summary(row.id)?.integrity === 'complete'));
      timings.allSummaries.push(reading.ms);
      assert.equal(reading.value, true);
      const tracing = measured(() => graph.trace('o-' + depth + '-0'));
      timings.trace.push(tracing.ms);
      assert.equal(tracing.value.primaryObservationIds.size, width);
      assert.equal(tracing.value.materialIds.size, width);
      const impact = measured(() => graph.affectedBy(['o-0-0']));
      timings.impact.push(impact.ms);
      assert.equal(impact.value.researchIds.size, width);
    }
    let cycleCheckMs;
    if (width === 1 && depth > 2000) {
      layer.observationRelations.push({ fromObservationId: 'o-1-0', toObservationId: 'o-' + depth + '-0', kind: 'derivedFrom' });
      cycleCheckMs = +measured(() => assert.throws(() => assertCurrent(data), /循环依赖/)).ms.toFixed(3);
      layer.observationRelations.pop();
    }
    console.log(JSON.stringify({
      width, depth, cycleCheckMs, serializedBytes: Buffer.byteLength(JSON.stringify(data)), observations: layer.observations.length, derivations: layer.observationRelations.length,
      materialEdges: layer.observationMaterials.length, studyEdges: layer.researchObservations.length,
      trials: 7, ms: Object.fromEntries(Object.entries(timings).map(([name, values]) => [name, summarize(values)])),
    }));
  }
} finally {
  await server.close();
}
