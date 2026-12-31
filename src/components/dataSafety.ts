import { BACKUP_PREFIX, backupKeys, canWrite } from "../core/storage";
import { downloadJSON } from "../core/importExport";
import { store } from "../store";
import type { AppData } from "../types/model";
import { el } from "../utils/dom";

const layerCounts = [
  ["materialProvenance", "材料来源"], ["materialRelations", "材料来源关系"], ["observations", "观察"],
  ["observationMaterials", "观察材料关联"], ["observationPeople", "观察人物关联"],
  ["observationRelations", "观察关系"], ["researchObservations", "研究观察引用"],
] as const;

export function counts(data: AppData): string {
  const { people, materials, analyses, modelSnapshots } = data.library;
  const peopleLinks = materials.reduce((n, m) => n + m.personIds.length, 0);
  const citations = analyses.reduce((n, a) => n + a.materialIds.length, 0);
  const layer = layerCounts.map(([table, label]) => label + " " + data.materialObservation[table].length);
  return [`人物 ${people.length}，材料 ${materials.length}，研究 ${analyses.length}，参与关联 ${peopleLinks}，引用 ${citations}，快照 ${modelSnapshots.length}`, ...layer].join("，");
}

// These values come from the committed library and validated JSON. Object key
// order is irrelevant, array order matters, and undefined object fields are omitted.
function equalJSON(before: unknown, after: unknown): boolean {
  if (before === after) return true;
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return false;
  if (Array.isArray(before) || Array.isArray(after)) {
    return Array.isArray(before) && Array.isArray(after) && before.length === after.length
      && before.every((value, i) => equalJSON(value, after[i]));
  }
  const first = before as Record<string, unknown>;
  const second = after as Record<string, unknown>;
  const keys = Object.keys(first).filter(key => first[key] !== undefined);
  return keys.length === Object.keys(second).filter(key => second[key] !== undefined).length
    && keys.every(key => Object.prototype.hasOwnProperty.call(second, key) && equalJSON(first[key], second[key]));
}

function differences<T>(before: readonly T[], after: readonly T[], key: (row: T) => string, label: string) {
  const old = new Map(before.map(row => [key(row), row]));
  let added = 0, changed = 0;
  for (const row of after) {
    const id = key(row);
    const previous = old.get(id);
    if (!previous) added++;
    else if (!equalJSON(previous, row)) changed++;
    old.delete(id);
  }
  return `${label}：新增 ${added}，变化 ${changed}，移除 ${old.size}`;
}

export function preview(current: AppData, incoming: AppData): string {
  const { library: old, materialObservation: before } = current;
  const { library: next, materialObservation: after } = incoming;
  const changes = (["people", "materials", "analyses"] as const).map((table, index) =>
    differences(old[table] as readonly { id: string }[], next[table], row => row.id, ["人物", "材料", "研究"][index]));
  const key = (...parts: string[]) => JSON.stringify(parts);
  const relation = (kind: string, from: string, to: string, undirected: boolean) =>
    undirected && from > to ? key(kind, to, from) : key(kind, from, to);
  const layerChanges = [
    differences(before.materialProvenance, after.materialProvenance, row => row.materialId, "材料来源"),
    differences(before.materialRelations, after.materialRelations, row =>
      relation(row.kind, row.fromMaterialId, row.toMaterialId, row.kind === "related"), "材料来源关系"),
    differences(before.observations, after.observations, row => row.id, "观察"),
    differences(before.observationMaterials, after.observationMaterials, row => key(row.observationId, row.materialId), "观察材料关联"),
    differences(before.observationPeople, after.observationPeople, row => key(row.observationId, row.personId), "观察人物关联"),
    differences(before.observationRelations, after.observationRelations, row =>
      relation(row.kind, row.fromObservationId, row.toObservationId, row.kind !== "derivedFrom"), "观察关系"),
    differences(before.researchObservations, after.researchObservations, row => key(row.analysisId, row.observationId), "研究观察引用"),
  ];
  const attention = (data: AppData["materialObservation"]) => {
    const gaps = data.observations.reduce((total, row) => total + (row.basisGaps?.length ?? 0), 0);
    const reviews = [...data.observationMaterials, ...data.observationRelations].filter(row => row.needsReview).length;
    return `依据缺口 ${gaps}，待复核关联 ${reviews}`;
  };
  return [
    "结构及引用校验通过。将整库替换，不合并。",
    "当前：" + counts(current), "导入：" + counts(incoming), ...changes, ...layerChanges,
    "当前：" + attention(before) + "。导入：" + attention(after) + "。",
    "替换前会保留本地原件，占用同源存储。空间不足将停止。请另存离线备份。",
  ].join("\n");
}

export function snapshotFilename(kind: "current" | "tab-snapshot" | "candidate-unverified" | "candidate-unsubmitted" | "unverified-storage") {
  return `cognitive-model-${kind}-${new Date().toISOString().replace(/:/g, "-")}.json`;
}

export function readFormalSnapshot(status: HTMLElement, recovery: HTMLElement) {
  const { snapshot, stale } = store.readPersistedSnapshot();
  recovery.replaceChildren();
  if (snapshot.kind === "ready") {
    status.textContent = stale
      ? "本页快照已过期。备份取自本次读取并验证的持久化主库。页面和草稿保留原状态。"
      : "已读取并验证当前持久化主库。";
    return { raw: snapshot.raw!, filename: snapshotFilename("current") };
  }
  const freshness = snapshot.kind === "unavailable" ? "本页快照的新鲜度无法核对。" : stale ? "本页快照已过期。" : "";
  status.textContent = freshness + (snapshot.kind === "empty" ? "尚无持久化主库，无法生成正式备份。"
    : "无法生成当前正式备份。" + (snapshot.kind === "migration" ? "主库仍待迁移。" : "error" in snapshot ? snapshot.error : ""));
  const raw = snapshot.raw;
  if (raw !== null) recovery.append(button("下载未验证的主库原始数据", () => downloadJSON(snapshotFilename("unverified-storage"), raw)));
  return null;
}

function button(label: string, action: () => void) {
  const node = el("button", { class: "btn", type: "button" }, [label]);
  node.addEventListener("click", action);
  return node;
}

export function readableBackups(): string[] | undefined {
  try {
    return backupKeys().filter(key => {
      try { return localStorage.getItem(key) !== null; }
      catch { return false; }
    });
  } catch { return undefined; }
}

export function backupRisk() {
  return el("p", {}, ["历史原件与主库可能共享浏览器存储配额。清理站点数据可能同时移除两者，请另存离线副本。"]);
}

const backupTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "UTC", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit",
  second: "2-digit", hourCycle: "h23",
});

export function appendBackups(container: HTMLElement, keys = readableBackups()) {
  try {
    if (!keys?.length) return;
    const list = el("details", {}, [
      el("summary", {}, [`迁移及替换前的本地原件（${keys.length}）`]),
    ]);
    for (const key of keys) {
      const date = key.slice(BACKUP_PREFIX.length);
      const timestamp = new Date(date);
      const time = el("time", { datetime: date, title: date }, [
        Number.isNaN(timestamp.getTime()) ? date : backupTime.format(timestamp) + "（UTC）",
      ]);
      list.appendChild(el("p", { class: "backup-row" }, [time, button("下载原件", () => {
        try {
          const raw = localStorage.getItem(key);
          if (raw === null) throw new Error("找不到该原件。");
          downloadJSON("original-" + date + ".json", raw);
        } catch (err) {
          store.setError("读取原件失败：" + String(err));
        }
      })]));
    }
    container.appendChild(list);
  } catch (err) {
    store.setError("无法列出原件：" + String(err));
  }
}

// This sibling of #app survives every view's clear(container).
export function mountMessages(app: HTMLElement) {
  const pending = el("div");
  const error = el("div");
  const alerts = el("div", { role: "alert", "aria-atomic": "true" }, [pending, error]);
  const notice = el("div", { id: "app-notice", role: "status", "aria-atomic": "true" });
  const region = el("div", { class: "data-messages" }, [alerts, notice]);
  app.before(region);
  if (typeof ResizeObserver === "function") new ResizeObserver(() => {
    document.documentElement.style.setProperty("--message-height", (region.closest("dialog") ? 0 : region.offsetHeight) + "px");
  }).observe(region);
  let dismissSuccess: number | undefined;
  if (!canWrite()) {
    region.prepend(el("div", { class: "banner banner-error" }, [
      "当前环境不支持 Web Locks，已禁止本地写入。可查看和导出。请在 HTTPS 或 localhost 上使用支持 Web Locks 的浏览器。",
    ]));
  }
  let busyFocus: HTMLElement | undefined;
  store.onBusy = busy => {
    if (busy) {
      const active = document.activeElement;
      busyFocus = active instanceof HTMLElement && app.contains(active) ? active : undefined;
    }
    app.inert = busy;
    if (!busy && busyFocus && document.activeElement === document.body) {
      const target = busyFocus.isConnected ? busyFocus : app.querySelector<HTMLElement>(".app-title");
      target?.focus({ preventScroll: true });
    }
  };
  store.onMessage = (kind, message, draft, verificationPending) => {
    error.replaceChildren();
    notice.replaceChildren();
    window.clearTimeout(dismissSuccess);
    const target = verificationPending ? pending : kind === "error" ? error : notice;
    const body = el("div", {}, [message]);
    if (draft) {
      const snapshot = JSON.stringify(draft, null, 2);
      body.appendChild(el("p", {}, [verificationPending
        ? "候选副本含本次尝试提交的私人资料。核对主库后再决定是否重试。"
        : "本次候选资料未提交。可重试，也可在离开前下载完整副本。"]));
      const filename = snapshotFilename(verificationPending ? "candidate-unverified" : "candidate-unsubmitted");
      body.appendChild(button(verificationPending ? "导出待核对候选副本" : "导出未保存副本",
        () => downloadJSON(filename, snapshot)));
      if (verificationPending) {
        const status = el("p", { "aria-live": "polite" });
        const recovery = el("div");
        body.append(button("重新读取主库", () => {
          const verified = readFormalSnapshot(status, recovery);
          if (verified) recovery.append(button("下载已验证的持久化主库",
            () => downloadJSON(verified.filename, verified.raw)));
        }), status, recovery);
      }
    }
    const banner = el("div", { class: kind === "success" ? "banner banner-notice success-toast" : "banner banner-" + kind }, [body]);
    const close = button(verificationPending ? "确认已核对" : "×", () => banner.remove());
    if (!verificationPending) close.setAttribute("aria-label", "关闭提示");
    banner.append(close);
    target.append(banner);
    if (kind === "success") dismissSuccess = window.setTimeout(() => banner.remove(), 3000);
  };
}

export function renderStartup(app: HTMLElement): boolean {
  const state = store.startup;
  if ("data" in state) return false;
  const panel = el("main", { class: "layout" });
  const raw = state.raw;
  panel.appendChild(el("h1", {}, [state.kind === "migration" ? "待迁移的本地资料" : "本地资料保护模式"]));
  if (state.kind === "migration") {
    panel.appendChild(el("p", {}, [
      `v${state.version} → v${state.candidate.schemaVersion}，结构及关联校验通过。迁移后：` +
      counts(state.candidate) + "。确认后先备份原件，再写入独立的 v8 主库。旧库继续保留，旧版后续写入不会同步。空间不足将停止。",
    ]));
    if (canWrite()) {
      const confirm = button("备份并迁移", () => void store.confirmMigration());
      const status = el("p", { role: "status", tabindex: "-1" });
      const defer = button("暂不迁移", () => {
        confirm.remove();
        defer.remove();
        status.textContent = "已暂缓迁移，旧库原件保留。可重新读取后再决定。";
        status.focus();
      });
      panel.append(confirm, defer, status);
    }
  } else {
    panel.appendChild(el("p", {}, [state.error, " 未写入任何资料。请保留原件，在独立环境核对后恢复。"]));
  }
  if (raw !== null) panel.appendChild(button("下载原件", () => downloadJSON("original.json", raw)));
  panel.appendChild(button("重新读取", () => location.reload()));
  const originals = readableBackups();
  if (originals?.length) {
    panel.append(backupRisk());
    appendBackups(panel, originals);
  }
  app.appendChild(panel);
  return true;
}
