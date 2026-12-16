import { store } from "../store";
import { navigate } from "../router";
import { el, clear } from "../utils/dom";
import {
  exportAppData,
  downloadJSON,
  validateAppData,
} from "../core/importExport";
import { parseLibraryJSON } from "../core/validation";
import { preview, appendBackups } from "../components/dataSafety";
import { showModal } from "../components/modal";
import { renderLayout } from "../components/layout";
import { renderPersonCard } from "../components/personCard";

import { formatDateTime } from "../utils/date";

function link(label: string, path: string, className = "") {
  return el("a", { href: "#" + path, class: className }, [label]);
}

function section(title: string, body: HTMLElement, path?: string) {
  const head = el("header", { class: "section-head" }, [el("h2", {}, [title])]);
  if (path) head.append(link("查看全部", path));
  return el("section", { class: "archive-panel" }, [head, body]);
}

function recent(rows: { id: string; title?: string; stamp: string }[], prefix: string, limit: number, empty: string) {
  const list = el("ul", { class: "activity-list" });
  for (const row of rows.sort((a,b) => Date.parse(b.stamp) - Date.parse(a.stamp)).slice(0, limit)) {
    list.append(el("li", {}, [
      link(row.title || "未命名研究", prefix + encodeURIComponent(row.id)),
      el("time", { datetime: row.stamp }, [formatDateTime(row.stamp)]),
    ]));
  }
  return list.childElementCount ? list : el("p", { class: "archive-empty" }, [empty]);
}

export function renderHome(container: HTMLElement): void {
  clear(container);
  const data = store.getData();
  const content = el("div", { class: "workspace-home" });
  const stats = el("div", { class: "archive-stats" });
  for (const [label, path, count] of [
    ["人物档案", "/people", data.people.length], ["原始材料", "/materials", data.materials.length],
    ["研究记录", "/research", data.analyses.length],
  ] as const) {
    stats.append(el("a", { href: "#" + path }, [el("span", {}, [label]), el("strong", {}, [String(count)])]));
  }
  const people = el("ul", { class: "person-list" });
  for (const p of store.getPeople().slice(0,4)) people.append(renderPersonCard(p));
  const materials = recent(data.materials.map(m => ({ ...m, stamp: m.createdAt })), "/materials/", 2, "还没有原始材料。");
  const studies = recent(data.analyses.map(a => ({ ...a, stamp: a.updatedAt })), "/analysis/", 3, "还没有研究记录。");
  const left = el("div", { class: "archive-column" }, [
    section("人物档案", people.childElementCount ? people : link("新建人物", "/new"), "/people"),
    section("最近收录的材料", materials, "/materials"),
  ]);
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
      const current = store.getData();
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

  const backups = el("div", {}, [actions]);
  appendBackups(backups);
  const right = el("div", { class: "archive-column" }, [
    section("最近更新的研究", studies, "/research"), section("本地备份", backups),
  ]);
  content.append(stats, el("div", { class: "archive-columns" }, [left, right]));
  container.append(renderLayout({ title: "研究工作台", content, headerAction: {
    label: "＋ 新建材料", title: "新建材料", onClick: () => navigate("/materials/new"),
  }}));
}
