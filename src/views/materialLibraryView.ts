import { materialTabs } from "../components/observationUI";
import { formatFormation } from "../components/materialSources";
import type { Material } from "../types/model";
import { store } from "../store";
import { navigate } from "../router";
import { el, clear } from "../utils/dom";
import { formatCalendarDate } from "../utils/date";
import { renderLayout } from "../components/layout";
import { renderLibrary } from "../components/library";
import { byName, recordSorts } from "../utils/librarySort";

export function renderMaterialLibrary(container: HTMLElement): void {
  clear(container);
  const data = store.getData();
  const sourcesById = new Map(store.editorVersion().data.materialObservation.materialProvenance.map(row => [row.materialId, row]));
  const people = new Map(data.people.map(person => [person.id, person.name]));
  const tagCounts = new Map<string, number>();
  const references = new Map<string, number>();
  for (const material of data.materials) {
    for (const tag of new Set(material.tags)) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  }
  for (const research of data.analyses) {
    for (const id of research.materialIds) references.set(id, (references.get(id) ?? 0) + 1);
  }
  const sources = [...new Set(data.materials.map(material => material.source))].sort(byName.compare);
  const tags = [...tagCounts].sort(([a, x], [b, y]) => y - x || byName.compare(a, b));
  const tagOptions = tags.map(([tag, n]) => [tag, `${tag} · ${n}`] as const);
  const personOptions = [...people].sort((a, b) => byName.compare(a[1], b[1]));
  const newButton = el("button", { class: "btn btn-primary", type: "button" }, ["＋ 新建材料"]);
  newButton.onclick = () => navigate("/materials/new");
  const content = el("div", { class: "view-material-library" }, [
    materialTabs("materials"), el("div", { class: "library-top" }, [newButton]),
    renderLibrary<Material>({
      items: data.materials, searchLabel: "搜索标题、正文、来源、人物或标签",
      sort: [
        { label: "发生日期 · 最新优先", compare: (a, b) => compareMaterialDate(a, b, -1) },
        { label: "发生日期 · 最早优先", compare: (a, b) => compareMaterialDate(a, b, 1) },
        ...recordSorts<Material>(),
      ],
      filters: [
        { key: "people", label: "相关人物", options: personOptions, note: "同时涉及所选的所有人物。" },
        { key: "source", label: "来源", options: sources.map(source => [source, source || "未填写来源"]) },
        { key: "tags", label: "标签", searchable: true, options: tagOptions, suggested: tagOptions.slice(0, tags.filter(([, count]) => count >= 2).length),
          note: "同时包含所选的所有标签。按使用次数排序，可搜索低频标签。" },
        { key: "reference", label: "引用状态", options: [["yes", "已被引用"], ["no", "尚未被引用"]] },
      ],
      date: { label: "发生日期", value: material => material.date ?? "" },
      search: m => [m.title, m.content, m.source, ...m.personIds.map(id => people.get(id)), ...m.tags],
      matches: (m, selected) => selected.all("people", m.personIds) && selected.all("tags", m.tags)
        && selected.any("source", m.source) && selected.any("reference", references.has(m.id) ? "yes" : "no"),
      card: (m, date) => renderMaterialRow(m, people, references.get(m.id) ?? 0, date, sourcesById.get(m.id)?.formedAt),
      listClass: "material-list", unit: "份材料", empty: "还没有任何材料。点「＋ 新建材料」开始。",
    }),
  ]);
  container.append(renderLayout({ title: "材料库", contextualBack: true, backTo: "/", content }));
}

function renderMaterialRow(material: Material, people: Map<string, string>, count: number, date: string, formedAt?: Parameters<typeof formatFormation>[0]): HTMLElement {
  const li = el("li", { class: "material-card" });
  const btn = el("button", { class: "material-card-inner", type: "button" });

  btn.addEventListener("click", () => {
    navigate(`/materials/${encodeURIComponent(material.id)}`);
  });

  const titleRow = el("div", { class: "material-card-title-row" });
  titleRow.appendChild(
    el("div", { class: "material-card-title" }, [material.title])
  );
  btn.appendChild(titleRow);

  const meta = el("div", { class: "material-card-meta" });
  meta.appendChild(el("span", {}, [material.date ? "发生 · " + formatCalendarDate(material.date) : "日期未记录"]));
  if (formedAt) meta.appendChild(el("span", {}, ["形成 · " + formatFormation(formedAt)]));
  if (date) meta.appendChild(el("span", {}, [date]));
  if (material.source) meta.appendChild(el("span", {}, [material.source]));
  btn.appendChild(meta);

  if (material.personIds.length > 0) {
    const personsWrap = el("div", { class: "material-card-persons" });
    for (const pid of material.personIds) {
      const name = people.get(pid);
      if (!name) continue;
      personsWrap.appendChild(
        el("span", { class: "person-chip-mini" }, [name])
      );
    }
    btn.appendChild(personsWrap);
  }

  if (material.tags.length > 0) {
    const tagsWrap = el("div", { class: "material-card-tags" });
    for (const t of material.tags) {
      tagsWrap.appendChild(el("span", { class: "tag-chip" }, [t]));
    }
    btn.appendChild(tagsWrap);
  }

  if (count > 0) {
    btn.appendChild(
      el("div", { class: "material-card-footer" }, [
        `被 ${count} 条研究引用`,
      ])
    );
  }

  li.appendChild(btn);
  return li;
}
function compareMaterialDate(a: Material, b: Material, direction: number): number {
  if (!a.date || !b.date) return Number(!a.date) - Number(!b.date);
  return direction * a.date.localeCompare(b.date);
}
