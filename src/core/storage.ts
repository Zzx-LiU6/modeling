import type { AppData } from "../types/model";
import { createEmptyAppData, SCHEMA_VERSION } from "./schema";
import { migrateToCurrent } from "./migrations";
import { assertCurrent } from "./v8";
import { check, parseLibraryJSON, record } from "./validation";

export const STORAGE_KEY = "cognitive-model:data:v8";
export const LEGACY_STORAGE_KEY = "cognitive-model:data";
export const BACKUP_PREFIX = "cognitive-model:original:";

export type LoadResult =
  | { kind: "empty" | "ready"; raw: string | null; data: AppData }
  | { kind: "migration"; raw: string; version: number; candidate: AppData }
  | { kind: "damaged" | "future" | "unavailable"; raw: string | null; error: string };

export type SaveResult = { ok: true; raw: string } | { ok: false; error: string; verificationPending?: true };

type WriteBaseline = Pick<Extract<LoadResult, { kind: "empty" | "ready" }>, "kind" | "raw">
  | Pick<Extract<LoadResult, { kind: "migration" }>, "kind" | "raw">;

// Read the authoritative key first. A present but invalid value never falls back.
export function loadData(): LoadResult {
  let raw: string | null;
  let legacy: boolean;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    legacy = raw === null;
    if (legacy) raw = localStorage.getItem(LEGACY_STORAGE_KEY);
  } catch (err) {
    return { kind: "unavailable", raw: null, error: "无法读取本地存储：" + String(err) };
  }
  if (raw === null) return { kind: "empty", raw, data: createEmptyAppData() };
  try {
    const parsed = parseLibraryJSON(raw);
    const version = record(parsed, "数据").schemaVersion;
    check(typeof version === "number" && Number.isInteger(version), "缺少有效的 schemaVersion。");
    if (version > SCHEMA_VERSION) {
      return { kind: "future", raw, error: `数据版本 v${version} 较新，请用支持该版本的应用打开。` };
    }
    if (!legacy) {
      assertCurrent(parsed);
      return { kind: "ready", raw, data: parsed };
    }
    check(version < SCHEMA_VERSION, "旧主库键包含非旧版数据，请下载原件后核对。");
    return { kind: "migration", raw, version, candidate: migrateToCurrent(parsed) };
  } catch (err) {
    return { kind: "damaged", raw, error: "本地数据校验失败：" + (err as Error).message };
  }
}

export function storageMatches(base: WriteBaseline): boolean {
  const current = localStorage.getItem(STORAGE_KEY);
  if (base.kind === "ready") return current === base.raw;
  return current === null && localStorage.getItem(LEGACY_STORAGE_KEY) === base.raw;
}

export function canWrite(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.locks?.request === "function";
}

export function backupKeys(): string[] {
  return Object.keys(localStorage).filter(k => k.startsWith(BACKUP_PREFIX)).sort().reverse();
}

// A failed replacement may already have staged an original. Reuse it on retry.
function protectOriginal(raw: string) {
  for (const key of backupKeys()) {
    if (localStorage.getItem(key) === raw) return;
  }
  const key = BACKUP_PREFIX + new Date().toISOString();
  if (localStorage.getItem(key) !== null) throw new Error("原件备份名称冲突，请重试。");
  localStorage.setItem(key, raw);
  if (localStorage.getItem(key) !== raw) throw new Error("原件备份校验失败。");
}

export async function saveData(
  candidate: AppData, base: WriteBaseline, protect = false
): Promise<SaveResult> {
  try {
    assertCurrent(candidate);
    const raw = JSON.stringify(candidate);
    if (!canWrite()) throw new Error("缺少 Web Locks，已禁止写入。请使用支持该功能的安全上下文。");

    // All cooperating tabs compare the complete base and commit inside the same
    // exclusive lock. No awaits or dialogs between the read and the atomic setItem.
    return await navigator.locks.request(LEGACY_STORAGE_KEY, { mode: "exclusive", ifAvailable: true }, lock => {
      if (!lock || !storageMatches(base)) {
        throw new Error("写入冲突。请先导出未保存副本，再重新加载并人工核对。");
      }
      if ((protect || base.kind === "migration") && base.raw !== null) {
        protectOriginal(base.raw);
        if (!storageMatches(base)) throw new Error("写入冲突。备份期间资料库已变化，请重新加载并核对。");
      }
      localStorage.setItem(STORAGE_KEY, raw);
      try {
        if (localStorage.getItem(STORAGE_KEY) === raw) return { ok: true as const, raw };
      } catch {
        // A write may have succeeded even when its verification fails.
      }
      return { ok: false as const, verificationPending: true as const,
        error: "无法确认写入结果。主库可能已变化，请先导出候选副本，再重新读取并核对主库。" };
    });
  } catch (err) {
    return { ok: false, error: "保存失败，未替换原库。" + (err as Error).message };
  }
}
