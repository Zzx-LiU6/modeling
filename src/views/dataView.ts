import { store } from "../store";
import { pageContext } from "../navigation";
import { el } from "../utils/dom";
import { renderLayout } from "../components/layout";
import { readableBackups, backupRisk, readFormalSnapshot, snapshotFilename } from "../components/dataSafety";
import {
  exportAppData,
  downloadJSON,
  validateAppData,
} from "../core/importExport";
import { parseLibraryJSON } from "../core/validation";
import { preview, appendBackups } from "../components/dataSafety";
import { showModal } from "../components/modal";

export function renderData(container: HTMLElement) {
  const snapshot = store.editorVersion().data;
  const data = snapshot.library;
  const tabRaw = store.committedRaw();
  const originals = readableBackups();
  const readStatus = el("p", { "aria-live": "polite" });
  const recovery = el("div");
  const overview = el("section", { class: "archive-panel", "aria-label": "资料库概览" }, [
    el("p", { class: "archive-empty" }, [
      `人物、材料、研究、版本与快照按本页快照统计${tabRaw === null ? "（尚无已加载主库）" : ""}。原件数量按打开本页时可读取的浏览器存储统计。`,
    ]),
    statistics("data-overview", [
      ["人物", data.people.length], ["材料", data.materials.length], ["研究", data.analyses.length],
    ]),
    statistics("data-metadata", [
      ["格式版本", "v" + snapshot.schemaVersion], ["可读本地原件", originals?.length ?? "无法读取"],
      ["模型快照", data.modelSnapshots.length],
    ]),
  ]);
  const actions = el("div", { class: "home-actions" });
  const exportBtn = el("button", { class: "btn btn-primary" }, ["导出备份"]);
  exportBtn.addEventListener("click", () => {
    const verified = readFormalSnapshot(readStatus, recovery);
    if (verified) downloadJSON(verified.filename, verified.raw);
  });
  actions.appendChild(exportBtn);
  const oldExport = el("button", { class: "btn", type: "button" }, ["当前标签页副本"]);
  oldExport.onclick = () => downloadJSON(snapshotFilename("tab-snapshot"), tabRaw ?? exportAppData(snapshot));

  const importBtn = el("button", { class: "btn" }, ["导入备份"]);
  const fileInput = el("input", {
    type: "file",
    accept: ".json,application/json",
    style: "display:none",
  });
  let fileRequest = 0;
  let dismissPreview: (() => void) | undefined;
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const request = ++fileRequest;
    dismissPreview?.();
    fileInput.value = "";
    const origin = pageContext();
    const isCurrent = () => origin.current() && fileInput.isConnected && request === fileRequest;
    const baseline = store.editorVersion();
    const current = baseline.data;
    try {
      const bytes = await file.arrayBuffer();
      if (!isCurrent()) return;
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const parsed = parseLibraryJSON(text);
      const result = validateAppData(parsed);
      if (result.errors.length || !result.data) {
        store.setError("导入失败：\n" + result.errors.join("\n"));
        return;
      }
      const data = result.data;
      if (!store.editorVersionMatches(baseline) || !store.editorStorageMatches()) {
        store.reportImportConflict(data);
        return;
      }
      dismissPreview = showModal({
        title: "确认导入",
        operation: "import",
        message: [file.name, result.notice, preview(current, data)].filter(Boolean).join("\n"),
        confirmText: "替换并导入",
        danger: true,
        onConfirm: () => { if (isCurrent()) return store.replaceAll(data, current); },
        onStale: () => store.reportImportConflict(data),
      });
    } catch (e) {
      if (isCurrent()) store.setError("导入失败：" + (e as Error).message);
    }
  });
  importBtn.addEventListener("click", () => fileInput.click());
  actions.appendChild(importBtn);
  actions.appendChild(fileInput);


  const current = el("section", { class: "archive-panel" }, [
    el("h2", {}, ["当前资料库"]),
    el("p", {}, ["导出备份会读取并校验最新已保存资料库。文件包含私人资料，请另存离线副本。"]),
    el("p", {}, ["导入会先校验并预览变化。确认后将整库替换，替换前会保留已有主库原件。"]),
    actions, readStatus, recovery,
  ]);
  const history = el("section", { class: "archive-panel" }, [
    el("h2", {}, ["历史原件"]),
    backupRisk(),
  ]);
  if (originals?.length) appendBackups(history, originals);
  else history.append(el("p", { class: "archive-empty" }, [originals ? "暂无可读原件。" : "无法读取本地原件列表。"]));
  const advanced = el("details", { class: "archive-panel recovery-options" }, [
    el("summary", {}, ["高级数据恢复选项"]),
    el("p", {}, ["当前标签页副本下载本页加载的数据，可能不是最新版本。"]), oldExport, history,
    el("p", {}, ["保存失败或回读无法确认时，可从错误提示下载尝试提交的内容。若提示结果待核对，请先保存副本，再重新读取并检查实际资料库。"]),
  ]);
  container.append(renderLayout({ title: "数据管理", showBack: true, content:
    el("div", { class: "detail-stack" }, [overview, current, ...(!originals ? [el("p", { class: "editor-note", role: "status" }, ["无法读取本地原件列表。"])] : []), advanced]) }));
}

function statistics(className: string, rows: [string, string | number][]) {
  return el("dl", { class: className }, rows.map(([label, value]) =>
    el("div", {}, [el("dt", {}, [label]), el("dd", {}, [String(value)])])));
}
