import type { AppData } from "../types/model";
import {
  CARRIERS, CONTENT_TYPES, FORMATIONS, GAP_CAUSES, MATERIAL_RELATIONS, OBSERVATION_RELATIONS,
  ORIGINS, RECORD_FORMS, RECORDING_TIMINGS, VISIBILITIES,
} from "../types/materialObservation";
import { SCHEMA_VERSION } from "./schema";
import { check, entity, list, optional, record, rows, text, validateLibrary } from "./validation";

type Row = Record<string, unknown>;
type Edge = readonly [from: string, to: string];

// Unpaired UTF-16 surrogates cannot round-trip through a repair URL.
export function isRoutableGapId(id: string): boolean {
  return !/[\uD800-\uDFFF]/u.test(id);
}

function choice(value: unknown, values: readonly string[], path: string) {
  check(values.some(item => item === value), path + " 枚举值无效。");
}

function unique(seen: Set<string>, key: string, path: string) {
  check(!seen.has(key), path + " 重复。");
  seen.add(key);
}

function endpoint(row: Row, field: string, ids: Set<string> | Map<string, unknown>, path: string) {
  const id = text(row[field], path + "." + field);
  check(ids.has(id), path + "." + field + " 引用不存在：" + id);
  return id;
}

function calendarBounds(input: unknown, path: string): Edge {
  const value = text(input, path);
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value);
  check(match && match[1] !== "0000", path + " 日期精度无效。");
  const [, year, month, day] = match;
  const first = `${year}-${month ?? "01"}-${day ?? "01"}`;
  const parsed = new Date(first);
  check(Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === first, path + " 日期无效。");
  if (day) return [first, first];
  if (!month) return [first, year + "-12-31"];
  parsed.setUTCMonth(parsed.getUTCMonth() + 1, 0);
  return [first, parsed.toISOString().slice(0, 10)];
}

function range(input: unknown, path: string) {
  const value = record(input, path);
  check(value.start !== undefined || value.end !== undefined, path + " 至少填写一个边界。");
  const first = value.start === undefined ? undefined : calendarBounds(value.start, path + ".start")[0];
  const last = value.end === undefined ? undefined : calendarBounds(value.end, path + ".end")[1];
  check(!first || !last || first <= last, path + " 时间范围倒置。");
}

function temporal(input: unknown, path: string) {
  if (input === undefined) return;
  const value = record(input, path);
  switch (value.kind) {
    case "calendar": calendarBounds(value.value, path + ".value"); break;
    case "range": range(value, path); break;
    case "approximate":
      text(value.label, path + ".label");
      if (value.range !== undefined) range(value.range, path + ".range");
      break;
    case "unknown": break;
    default: throw new Error(path + " 时间类型无效。");
  }
}

function timestamp(input: unknown, path: string) {
  const value = text(input, path);
  const date = new Date(value);
  const canonical = value.includes(".") ? value : value.slice(0, -1) + ".000Z";
  check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(date.getTime()) && date.toISOString() === canonical, path + " 需要有效的 UTC 时间戳。");
}

export function assertSourceURL(input: unknown, field = "来源链接") {
  const url = text(input, field);
  check(/^https?:\/\//i.test(url) && url === url.trim() && !/[\x00-\x1f\x7f\\]/.test(url), field + " 需要绝对 HTTP(S) 地址。");
  const authority = url.slice(url.indexOf("://") + 3).split(/[/?#]/, 1)[0];
  check(authority && !authority.includes("@"), field + " 需要主机且不能包含凭证。");
  let parsed: URL;
  try { parsed = new URL(url); }
  catch { throw new Error(field + " 无效。"); }
  check(parsed.hostname && !parsed.username && !parsed.password, field + " 无效。");
}

function validateProvenance(input: unknown, materials: Set<string>) {
  const ids = new Set<string>();
  for (const [i, row] of rows(input, "materialProvenance").entries()) {
    const path = `materialProvenance[${i}]`;
    unique(ids, endpoint(row, "materialId", materials, path), path);
    if (row.visibility !== undefined) choice(row.visibility, VISIBILITIES, path + ".visibility");
    if (row.recordForm !== undefined) choice(row.recordForm, RECORD_FORMS, path + ".recordForm");
    for (const [field, values] of [["carriers", CARRIERS], ["origins", ORIGINS], ["recordingTimings", RECORDING_TIMINGS]] as const) {
      if (row[field] === undefined) continue;
      const seen = new Set<string>();
      for (const value of list(row[field], path + "." + field)) {
        choice(value, values, path + "." + field);
        unique(seen, String(value), path + "." + field);
      }
    }
    if (row.providers !== undefined) for (const provider of list(row.providers, path + ".providers")) text(provider, path + ".providers");
    optional(row, path, ["notes"]);
    temporal(row.formedAt, path + ".formedAt");
    if (row.links === undefined) continue;
    for (const [j, link] of rows(row.links, path + ".links").entries()) {
      const field = `${path}.links[${j}]`;
      assertSourceURL(link.url, field + ".url");
      optional(link, field, ["label"]);
    }
  }
}

function pair(row: Row, fromField: string, toField: string, ids: Set<string> | Map<string, unknown>,
  undirected: boolean, seen: Set<string>, path: string): Edge {
  const from = endpoint(row, fromField, ids, path);
  const to = endpoint(row, toField, ids, path);
  check(from !== to, path + " 不允许自引用。");
  unique(seen, JSON.stringify([row.kind, ...(undirected && from > to ? [to, from] : [from, to])]), path);
  optional(row, path, ["note"]);
  return [from, to];
}

function acyclic(edges: Edge[], path: string) {
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const [from, to] of edges) {
    incoming.set(from, incoming.get(from) ?? 0);
    incoming.set(to, (incoming.get(to) ?? 0) + 1);
    const targets = outgoing.get(from);
    if (targets) targets.push(to);
    else outgoing.set(from, [to]);
  }
  const queue = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
  for (let i = 0; i < queue.length; i++) {
    for (const target of outgoing.get(queue[i]) ?? []) {
      const count = incoming.get(target)! - 1;
      incoming.set(target, count);
      if (count === 0) queue.push(target);
    }
  }
  check(queue.length === incoming.size, path + " 存在循环依赖。");
}

function reviewFlag(row: Row, allowed: boolean, path: string) {
  check(row.needsReview === undefined || (allowed && row.needsReview === true), path + ".needsReview 无效。");
}

export function assertCurrent(input: unknown): asserts input is AppData {
  const root = record(input, "数据");
  check(root.schemaVersion === SCHEMA_VERSION, "需要 v8 数据。");
  const { people, materials, analyses } = validateLibrary(root.library, false);
  const layer = record(root.materialObservation, "materialObservation");
  validateProvenance(layer.materialProvenance, materials);

  const materialEdges: Edge[] = [];
  const materialPairs = new Set<string>();
  for (const [i, row] of rows(layer.materialRelations, "materialRelations").entries()) {
    const path = `materialRelations[${i}]`;
    choice(row.kind, MATERIAL_RELATIONS, path + ".kind");
    const edge = pair(row, "fromMaterialId", "toMaterialId", materials, row.kind === "related", materialPairs, path);
    if (row.kind !== "related") materialEdges.push(edge);
  }
  acyclic(materialEdges, "materialRelations");

  const observationIds = new Set<string>();
  const observations = new Map<string, { formation: unknown; hasBasis: boolean }>();
  for (const [i, row] of rows(layer.observations, "observations").entries()) {
    const path = `observations[${i}]`;
    const id = entity(row, observationIds, path);
    check(id !== "new", path + " 的 ID 与新建路由冲突。");
    text(row.title, path + ".title");
    timestamp(row.createdAt, path + ".createdAt");
    timestamp(row.updatedAt, path + ".updatedAt");
    choice(row.formation, FORMATIONS, path + ".formation");
    if (row.contentType !== undefined) choice(row.contentType, CONTENT_TYPES, path + ".contentType");
    optional(row, path, ["description", "contextAndLimitations"]);
    temporal(row.occurredOrApplicable, path + ".occurredOrApplicable");
    const gaps = row.basisGaps === undefined ? [] : rows(row.basisGaps, path + ".basisGaps");
    const gapIds = new Set<string>();
    for (const [j, gap] of gaps.entries()) {
      const field = `${path}.basisGaps[${j}]`;
      const gapId = text(gap.gapId, field + ".gapId");
      check(gapId === gapId.trim(), field + ".gapId 含首尾空白。");
      check(isRoutableGapId(gapId), field + ".gapId 包含无效 Unicode 字符，无法生成缺口修复链接。");
      unique(gapIds, gapId, field + ".gapId");
      check(gap.basisKind === (row.formation === "primary" ? "material" : "observation"), field + ".basisKind 不符合形成方式。");
      choice(gap.cause, GAP_CAUSES, field + ".cause");
      timestamp(gap.recordedAt, field + ".recordedAt");
    }
    observations.set(id, { formation: row.formation, hasBasis: gaps.length > 0 });
  }

  for (const [table, a, aIds, b, bIds] of [
    ["observationMaterials", "observationId", observationIds, "materialId", materials],
    ["observationPeople", "observationId", observationIds, "personId", people],
    ["researchObservations", "analysisId", analyses, "observationId", observationIds],
  ] as const) {
    const seen = new Set<string>();
    for (const [i, row] of rows(layer[table], table).entries()) {
      const path = `${table}[${i}]`;
      const first = endpoint(row, a, aIds, path);
      const second = endpoint(row, b, bIds, path);
      unique(seen, JSON.stringify([first, second]), path);
      if (table === "observationMaterials") {
        const observation = observations.get(first)!;
        check(observation.formation === "primary", path + " 仅基础观察可直接引用材料。");
        observation.hasBasis = true;
        optional(row, path, ["locator"]);
        reviewFlag(row, true, path);
      }
    }
  }

  const observationPairs = new Set<string>();
  const derivations: Edge[] = [];
  for (const [i, row] of rows(layer.observationRelations, "observationRelations").entries()) {
    const path = `observationRelations[${i}]`;
    choice(row.kind, OBSERVATION_RELATIONS, path + ".kind");
    const derived = row.kind === "derivedFrom";
    const edge = pair(row, "fromObservationId", "toObservationId", observationIds, !derived, observationPairs, path);
    reviewFlag(row, derived, path);
    if (derived) {
      const observation = observations.get(edge[0])!;
      check(observation.formation === "derived", path + " 仅综合观察可设置归纳依据。");
      observation.hasBasis = true;
      derivations.push(edge);
    }
  }
  acyclic(derivations, "observationRelations");
  for (const [id, observation] of observations) {
    check(observation.hasBasis, "观察 " + id + " 需要有效依据边或已记录的依据缺口。");
  }
}
