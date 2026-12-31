import type { AppData, Library } from "../types/model";
import { createMaterialObservation, SCHEMA_VERSION } from "./schema";
import { assertCurrent } from "./v8";
import { assertV7, check, record, rows, text } from "./validation";

type Row = Record<string, unknown>;

function dated(row: Row, now: string): Row {
  return { createdAt: now, updatedAt: now, ...row };
}

function fromObservations(root: Row, names: Map<unknown, string>, now: string) {
  check(!("materials" in root || "analyses" in root), "v1 同时含有新旧数据表，需人工核对。");
  const materials: Row[] = [];
  const analyses: Row[] = [];
  const fields = new Set(["id", "personId", "date", "source", "content", "createdAt",
    "updatedAt", "judgmentNote", "globalCaveat", "evidence"]);
  for (const obs of rows(root.observations, "observations")) {
    // One old row becomes two entities. Do not guess which one owns unknown fields.
    for (const key of Object.keys(obs)) check(fields.has(key), "旧观察包含未识别字段：" + key);
    const id = text(obs.id, "observations.id");
    const personId = text(obs.personId, id + ".personId");
    check(names.has(personId), "旧观察找不到人物：" + id);
    const createdAt = obs.createdAt === undefined ? now : text(obs.createdAt, id + ".createdAt");
    const times = { createdAt, updatedAt: obs.updatedAt === undefined ? createdAt : obs.updatedAt };
    const date = obs.date === undefined || obs.date === "" ? createdAt.slice(0, 10) : text(obs.date, id + ".date");
    const source = obs.source === undefined ? "" : obs.source;
    check(typeof source === "string", id + ".source 无效。");
    const materialId = "material_migrated_" + id;
    materials.push({
      id: materialId, ...times, date, source, title: "[旧版观察] " + (source || date),
      content: obs.content, sourceType: "manual", tags: [], personIds: [personId],
    });
    const { judgmentNote = "", globalCaveat = "", evidence = [] } = obs;
    check(typeof judgmentNote === "string" && typeof globalCaveat === "string", id + " 判断字段无效。");
    const parts = [judgmentNote, globalCaveat && "保留意见：" + globalCaveat];
    analyses.push({
      id: "analysis_migrated_" + id, ...times, subjectPersonId: personId,
      subjectLabel: names.get(personId), materialIds: [materialId], traits: [], evidence,
      interpretation: parts.filter(Boolean).join("\n") || "（从旧版观察自动迁移）",
    });
  }
  return { materials, analyses };
}

function fromV2(row: Row, names: Map<unknown, string>): Row {
  const { materialId, ...rest } = row;
  check(materialId !== undefined || Array.isArray(row.materialIds), "v2 研究缺少材料引用字段。");
  const ids = materialId == null ? [] : [text(materialId, "materialId")];
  if (row.materialIds !== undefined && materialId !== undefined) {
    check(JSON.stringify(row.materialIds) === JSON.stringify(ids), "v2 单数和复数材料引用不一致。");
  }
  return { subjectLabel: names.get(row.subjectPersonId), materialIds: ids, ...rest };
}

// Only add defaults for fields introduced later. Invalid values are never coerced away.
function migrateToV7(input: unknown): Library & { schemaVersion: 7 } {
  const root = record(input, "数据");
  const v = root.schemaVersion;
  check(typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 7,
    "不支持或缺少 schemaVersion：" + String(v));
  if (v === 7) {
    assertV7(input);
    return input;
  }

  const now = new Date().toISOString();
  const people = rows(root.people, "people").map(p => ({
    ...dated(p, now), id: text(p.id, "people.id"), name: text(p.name, "people.name"),
    type: p.type === "idol" ? "public" : p.type,
  }));
  const names = new Map(people.map(p => [p.id, p.name]));
  const next: Row = {
    modelSnapshots: [], ...root, schemaVersion: 7, people,
    app: dated(root.app === undefined ? {} : record(root.app, "app"), now),
  };
  if (v === 1) {
    Object.assign(next, fromObservations(root, names, now));
    delete next.observations;
  } else {
    next.materials = rows(root.materials, "materials").map(m => ({
      ...(v < 5 ? { tags: [] } : {}), ...(v < 6 ? { personIds: [] } : {}),
      sourceType: "manual", ...dated(m, now),
    }));
    next.analyses = rows(root.analyses, "analyses").map(a => ({
      ...(v < 4 ? { traits: [] } : {}), ...dated(v === 2 ? fromV2(a, names) : a, now),
    }));
  }
  assertV7(next);
  return next;
}

export function migrateToCurrent(input: unknown): AppData {
  if (record(input, "数据").schemaVersion === SCHEMA_VERSION) {
    assertCurrent(input);
    return input;
  }
  const { schemaVersion: _legacyVersion, ...library } = migrateToV7(input);
  return { schemaVersion: SCHEMA_VERSION, library, materialObservation: createMaterialObservation() };
}
