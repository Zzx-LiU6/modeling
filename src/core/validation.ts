import type { Library } from "../types/model";
import { COGNITIVE_FUNCTIONS, PERSON_TYPES } from "../types/enums";

type Row = Record<string, unknown>;

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// A non-finite JSON number would be re-serialized as null, even in an extension.
export function parseLibraryJSON(raw: string): unknown {
  return JSON.parse(raw, (key, value) => {
    if (typeof value === "number") {
      check(Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)),
        "数值超出安全范围，请核对原件中的 " + key);
    }
    return value;
  });
}

export function record(value: unknown, path: string): Row {
  check(value && typeof value === "object" && !Array.isArray(value), path + " 需要对象。");
  return value as Row;
}

export function list(value: unknown, path: string): unknown[] {
  check(Array.isArray(value), path + " 需要数组。");
  return value;
}

export function rows(value: unknown, path: string): Row[] {
  return list(value, path).map((v, i) => record(v, path + "[" + i + "]"));
}

export function text(value: unknown, path: string): string {
  check(typeof value === "string" && value.trim(), path + " 需要非空文本。");
  return value;
}

export function optional(row: Row, path: string, fields: string[]) {
  for (const key of fields) {
    check(row[key] === undefined || typeof row[key] === "string", path + "." + key + " 需要文本。");
  }
}

function timestamps(row: Row, path: string) {
  for (const key of ["createdAt", "updatedAt"]) {
    const value = text(row[key], path + "." + key);
    check(Number.isFinite(Date.parse(value)), path + "." + key + " 时间无效。");
  }
}

export function entity(row: Row, ids: Set<string>, path: string): string {
  const id = text(row.id, path + ".id");
  check(id === id.trim() && !ids.has(id), path + " 的 ID 重复或含首尾空白。");
  // IDs also have to survive the hash router, independently of tag length.
  encodeURIComponent(id);
  ids.add(id);
  timestamps(row, path);
  return id;
}

function links(value: unknown, targets: Set<string>, path: string) {
  const seen = new Set<string>();
  for (const raw of list(value, path)) {
    const id = text(raw, path);
    check(targets.has(id) && !seen.has(id), path + " 引用不存在或重复：" + id);
    seen.add(id);
  }
}

// Validate in place without projecting onto a list of known fields. Never filter invalid rows.
export function validateLibrary(input: unknown, requireMaterialDate: boolean) {
  const root = record(input, "资料库");
  timestamps(record(root.app, "app"), "app");
  list(root.modelSnapshots, "modelSnapshots");

  const people = new Set<string>();
  const names = new Map<string, string>();
  for (const [i, p] of rows(root.people, "people").entries()) {
    const path = "people[" + i + "]";
    const id = entity(p, people, path);
    names.set(id, text(p.name, path + ".name"));
    check(PERSON_TYPES.some(t => t === p.type), path + ".type 无效。");
    check(p.pinned === undefined || typeof p.pinned === "boolean", path + ".pinned 无效。");
    optional(p, path, ["description", "birthday", "mbti", "gender"]);
  }

  const materials = new Set<string>();
  for (const [i, m] of rows(root.materials, "materials").entries()) {
    const path = "materials[" + i + "]";
    check(entity(m, materials, path) !== "new", path + " 的 ID 与新建路由冲突。");
    if (requireMaterialDate || m.date !== undefined) {
      const date = text(m.date, path + ".date");
      check(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
        && new Date(date).toISOString().slice(0, 10) === date, path + ".date 日期无效。");
    }
    text(m.title, path + ".title");
    text(m.content, path + ".content");
    // Legacy observations can explicitly have no source.
    check(typeof m.source === "string" && m.sourceType === "manual", path + " 来源无效。");
    for (const tag of list(m.tags, path + ".tags")) text(tag, path + ".tags");
    links(m.personIds, people, path + ".personIds");
  }

  const analyses = new Set<string>();
  for (const [i, a] of rows(root.analyses, "analyses").entries()) {
    const path = "analyses[" + i + "]";
    entity(a, analyses, path);
    text(a.subjectLabel, path + ".subjectLabel");
    if (a.subjectPersonId !== null) {
      const id = text(a.subjectPersonId, path + ".subjectPersonId");
      check(names.get(id) === a.subjectLabel, path + " 研究对象不存在或名称不一致。");
    }
    links(a.materialIds, materials, path + ".materialIds");
    optional(a, path, ["title", "excerpt", "interpretation"]);
    for (const t of rows(a.traits, path + ".traits")) {
      text(t.name, path + ".traits.name");
      optional(t, path + ".traits", ["description"]);
    }
    // Historical files can contain multiple valid evidence rows per function.
    for (const e of rows(a.evidence, path + ".evidence")) {
      const fn = text(e.function, path + ".evidence.function");
      check(COGNITIVE_FUNCTIONS.some(f => f === fn), path + " 认知功能无效。");
      check(e.direction === "support" || e.direction === "against", path + " 证据方向无效。");
      check(typeof e.strength === "number" && Number.isInteger(e.strength)
        && e.strength >= 1 && e.strength <= 5, path + " 证据强度无效。");
      optional(e, path + ".evidence", ["reasoning"]);
    }
  }
  return { people, materials, analyses };
}

export function assertV7(input: unknown): asserts input is Library & { schemaVersion: 7 } {
  check(record(input, "数据").schemaVersion === 7, "需要 v7 数据。");
  validateLibrary(input, true);
}
