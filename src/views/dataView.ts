import { store } from "../store";
import { el } from "../utils/dom";
import { renderLayout } from "../components/layout";
import { readableBackups, backupRisk } from "../components/dataSafety";
import {
  exportAppData,
  downloadJSON,
  validateAppData,
} from "../core/importExport";
import { parseLibraryJSON } from "../core/validation";
import { preview, appendBackups } from "../components/dataSafety";
import { showModal } from "../components/modal";

export function renderData(container: HTMLElement) {
  const data = store.getData();
  const originals = readableBackups();
  const overview = el("section", { class: "archive-panel", "aria-label": "资料库概览" }, [
    statistics("data-overview", [
      ["人物", data.people.length], ["材料", data.materials.length], ["研究", data.analyses.length],
    ]),
    statistics("data-metadata", [
      ["格式版本", "v" + data.schemaVersion], ["可读本地原件", originals?.length ?? "无法读取"],
      ["模型快照", data.modelSnapshots.length],
    ]),
  ]);
  const actions = el("div", { class: "home-actions" });
  const exportBtn = el("button", { class: "btn btn-primary" }, ["导出 JSON"]);
  exportBtn.addEventListener("click", () => {
    downloadJSON(
      `cognitive-model-${new Date().toISOString().slice(0, 10)}.json`,
      exportAppData(store.getData())
    );
  });
  actions.appendChild(exportBtn);

  const importBtn = el("button", { class: "btn" }, ["导入 JSON"]);
  const fileInput = el("input", {
    type: "file",
    accept: ".json,application/json",
    style: "display:none",
  });
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const current = store.getData();
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const parsed = parseLibraryJSON(text);
      const result = validateAppData(parsed);
      if (result.errors.length || !result.data) {
        store.setError("导入失败：\n" + result.errors.join("\n"));
        return;
      }
      const data = result.data;
      if (!fileInput.isConnected) return;
      showModal({
        title: "确认导入",
        message: [file.name, result.notice, preview(current, data)].filter(Boolean).join("\n"),
        confirmText: "替换并导入",
        danger: true,
        onConfirm: () => {
          if (fileInput.isConnected) void store.replaceAll(data, current);
        },
      });
    } catch (e) {
      store.setError("导入失败：" + (e as Error).message);
    } finally {
      fileInput.value = "";
    }
  });
  importBtn.addEventListener("click", () => fileInput.click());
  actions.appendChild(importBtn);
  actions.appendChild(fileInput);


  const current = el("section", { class: "archive-panel" }, [
    el("h2", {}, ["当前资料库"]),
    el("p", {}, ["导出正式 v7 JSON，可在支持该格式的浏览器中恢复。文件包含私人资料，请另存离线副本。"]),
    el("p", {}, ["导入会先校验并预览变化。确认后将整库替换，替换前会保留已有主库原件。"]),
    actions,
  ]);
  const history = el("section", { class: "archive-panel" }, [
    el("h2", {}, ["历史原件"]),
    backupRisk(),
  ]);
  if (originals?.length) appendBackups(history, originals);
  else history.append(el("p", { class: "archive-empty" }, [originals ? "暂无可读原件。" : "无法读取本地原件列表。"]));
  const pending = el("section", { class: "archive-panel" }, [
    el("h2", {}, ["本次提交的候选副本"]),
    el("p", {}, ["保存失败或回读无法确认时，可从错误提示下载尝试提交的内容。若提示结果待核对，请先保存副本，再重新读取并检查实际资料库。"]),
  ]);
  container.append(renderLayout({ title: "数据管理", showBack: true, content:
    el("div", { class: "detail-stack" }, [overview, el("div", { class: "detail-columns" }, [current, history]), pending]) }));
}

function statistics(className: string, rows: [string, string | number][]) {
  return el("dl", { class: className }, rows.map(([label, value]) =>
    el("div", {}, [el("dt", {}, [label]), el("dd", {}, [String(value)])])));
}
