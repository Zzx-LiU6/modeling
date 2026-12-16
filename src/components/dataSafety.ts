import { BACKUP_PREFIX, backupKeys, canWrite } from "../core/storage";
import { downloadJSON } from "../core/importExport";
import { store } from "../store";
import type { AppData } from "../types/model";
import { el } from "../utils/dom";

export function counts(data: AppData): string {
  const peopleLinks = data.materials.reduce((n, m) => n + m.personIds.length, 0);
  const citations = data.analyses.reduce((n, a) => n + a.materialIds.length, 0);
  return `人物 ${data.people.length}，材料 ${data.materials.length}，研究 ${data.analyses.length}，参与关联 ${peopleLinks}，引用 ${citations}，快照 ${data.modelSnapshots.length}`;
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

export function preview(current: AppData, incoming: AppData): string {
  const changes = (["people", "materials", "analyses"] as const).map((table, index) => {
    const old = new Map(current[table].map(row => [row.id, row] as const));
    let added = 0, changed = 0;
    for (const row of incoming[table]) {
      const previous = old.get(row.id);
      if (!previous) added++;
      else if (!equalJSON(previous, row)) changed++;
      old.delete(row.id);
    }
    return ["人物", "材料", "研究"][index] + `：新增 ${added}，变化 ${changed}，移除 ${old.size}`;
  });
  return [
    "结构及引用校验通过。将整库替换，不合并。",
    "当前：" + counts(current), "导入：" + counts(incoming), ...changes,
    "替换前会保留本地原件，占用同源存储。空间不足将停止。请另存离线备份。",
  ].join("\n");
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
  const error = el("div", { role: "alert", "aria-atomic": "true" });
  const notice = el("div", { role: "status", "aria-atomic": "true" });
  const region = el("div", { class: "data-messages" }, [error, notice]);
  app.before(region);
  if (typeof ResizeObserver === "function") new ResizeObserver(() => {
    document.documentElement.style.setProperty("--message-height", (region.closest("dialog") ? 0 : region.offsetHeight) + "px");
  }).observe(region);
  app.addEventListener("input", () => notice.replaceChildren());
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
    const target = kind === "error" ? error : notice;
    const body = el("div", {}, [message]);
    if (draft) {
      const snapshot = JSON.stringify(draft, null, 2);
      body.appendChild(el("p", {}, [verificationPending
        ? "候选副本含本次尝试提交的私人资料。核对主库后再决定是否重试。"
        : "本次候选资料未提交。可重试，也可在离开前下载完整副本。"]));
      body.appendChild(button(verificationPending ? "导出待核对候选副本" : "导出未保存副本",
        () => downloadJSON("unsaved.json", snapshot)));
      if (verificationPending) body.appendChild(button("重新读取主库", () => location.reload()));
    }
    const close = button("×", () => target.replaceChildren());
    close.setAttribute("aria-label", "关闭提示");
    target.appendChild(
      el("div", { class: "banner banner-" + kind }, [body, close])
    );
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
      counts(state.candidate) + "。确认后先备份原件再写入，空间不足将停止。请先下载离线副本。",
    ]));
    if (canWrite()) panel.appendChild(button("备份并迁移", () => void store.confirmMigration()));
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
