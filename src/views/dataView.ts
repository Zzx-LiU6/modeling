import { store } from "../store";
import { el } from "../utils/dom";
import { renderLayout } from "../components/layout";
import { readableBackups } from "../components/dataSafety";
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
  const overview = el("dl", { class: "data-overview" });
  for (const [label, value] of [
    ["人物", data.people.length], ["材料", data.materials.length], ["研究", data.analyses.length],
    ["格式版本", "v" + data.schemaVersion], ["可读本地原件", originals?.length ?? "无法读取"],
    ["模型快照", data.modelSnapshots.length],
  ]) {
    overview.append(el("div", { class: "archive-panel" }, [el("dt", {}, [String(label)]), el("dd", {}, [String(value)])]));
  }
  const actions = el("div", { class: "home-actions" });
  const exportBtn = el("button", { class: "btn" }, ["导出 JSON"]);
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
    el("p", {}, ["导入会先校验并预览变化。确认整库替换后，应用会先保护已有主库原件。"]),
    actions,
  ]);
  const history = el("section", { class: "archive-panel" }, [
    el("h2", {}, ["历史原件"]),
    el("p", {}, ["迁移或替换前保存的原件与主库共享本站存储。清除站点数据可能同时删除两者。"]),
  ]);
  if (originals?.length) appendBackups(history, originals);
  else history.append(el("p", { class: "archive-empty" }, [originals ? "暂无可读原件。" : "无法读取本地原件列表。"]));
  const pending = el("section", { class: "archive-panel" }, [
    el("h2", {}, ["未保存候选副本"]),
    el("p", {}, ["保存失败时可从错误提示下载本次候选副本。它保存尝试提交的内容，尚未成为当前资料库。"]),
  ]);
  container.append(renderLayout({ title: "数据管理", showBack: true, content:
    el("div", { class: "detail-stack" }, [overview, el("div", { class: "detail-columns" }, [current, history]), pending]) }));
}
