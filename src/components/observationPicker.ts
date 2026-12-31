import { store } from "../store";
import { el } from "../utils/dom";
import { labeled, option } from "./editorFields";
import { formationLabels, observationStatus } from "./observationUI";

type PickerOptions = {
  selected: Set<string>;
  allow?: (id: string) => boolean;
  onChange?: () => void;
  single?: boolean;
};

let sequence = 0;
const PAGE_SIZE = 20;

export function observationPicker({ selected, allow, onChange, single }: PickerOptions) {
  const graph = store.observations();
  const people = new Map(store.getData().people.map(p => [p.id, p.name]));
  const rows = [...graph.all()].filter(row => !allow || allow(row.id)).map(row => ({
    row, people: graph.personIds(row.id).map(id => people.get(id)).filter(Boolean).join("、"),
    search: [row.title, row.description].join(" ").toLowerCase(),
  }));
  const byId = new Map(rows.map(({ row }) => [row.id, row.title]));
  const key = ++sequence;
  const input = el("input", { id: "observation-search-" + key, type: "search", class: "search-input",
    placeholder: "标题或描述" });
  const scope = el("select", { id: "observation-scope-" + key }, [
    option("all", "全部观察"), option("primary", "基础观察"), option("derived", "综合观察"), option("selected", "仅已选"),
  ]);
  const selectedRows = el("div", { class: "observation-selected", "aria-label": "已选观察" });
  const list = el("div", { class: "material-picker" });
  const status = el("span", { "aria-live": "polite" });
  const previous = el("button", { type: "button", class: "btn" }, ["上一页观察"]);
  const next = el("button", { type: "button", class: "btn" }, ["下一页观察"]);
  let page = 0;

  function update(id: string, checked: boolean) {
    if (single) selected.clear();
    if (checked) selected.add(id);
    else selected.delete(id);
    onChange?.();
    draw();
  }

  function draw() {
    const keyword = input.value.trim().toLowerCase();
    const matches = rows.filter(({ row, search }) => search.includes(keyword)
      && (scope.value === "all" || scope.value === row.formation || (scope.value === "selected" && selected.has(row.id))));
    const last = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1);
    page = Math.min(last, page);
    status.textContent = `第 ${page + 1}/${last + 1} 页 · ${matches.length} 条 · 已选 ${selected.size} 条`;
    previous.disabled = page === 0;
    next.disabled = page === last;
    previous.hidden = next.hidden = last === 0;
    selectedRows.replaceChildren(...[...selected].map(id => {
      const remove = el("button", { type: "button", class: "btn-link", "aria-label": "取消观察 " + (byId.get(id) ?? id) },
        [byId.get(id) ?? id, " ×"]);
      remove.onclick = () => { update(id, false); input.focus(); };
      return remove;
    }));
    list.replaceChildren(...matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(({ row, people }) => {
      const control = el("input", { type: "checkbox", "aria-label": row.title });
      control.checked = selected.has(row.id);
      control.dataset.observationId = row.id;
      control.onchange = () => {
        update(row.id, control.checked);
        ([...list.querySelectorAll<HTMLInputElement>("input")].find(node => node.dataset.observationId === row.id) ?? input).focus();
      };
      return el("div", { class: "picker-result observation-picker-result" }, [
        el("label", { class: "material-picker-row" }, [control, el("span", { class: "material-picker-info" }, [
          el("strong", { class: "material-picker-title" }, [row.title]),
          el("span", { class: "material-picker-meta" }, [[formationLabels[row.formation], people].filter(Boolean).join(" · ")]),
        ])]),
        observationStatus(graph.summary(row.id)),
        el("details", {}, [
          el("summary", {}, ["查看观察依据"]),
          ...(row.description ? [el("p", { class: "observation-text" }, [row.description])] : []),
          el("ul", { class: "observation-links" }, [
            ...graph.directMaterials(row.id).map(edge => el("li", {}, [
              store.getMaterial(edge.materialId)?.title ?? "材料已不可用", ...(edge.locator ? [" · ", edge.locator] : []),
            ])),
            ...graph.directBases(row.id).map(edge => el("li", {}, [graph.get(edge.toObservationId)?.title ?? "观察已不可用"])),
          ]),
        ]),
      ]);
    }));
    if (!matches.length) list.append(el("p", { class: "archive-empty" }, ["没有匹配观察。"]));
  }
  input.oninput = scope.onchange = () => { page = 0; draw(); };
  previous.onclick = () => { page--; draw(); };
  next.onclick = () => { page++; draw(); };
  draw();
  return { node: el("div", { class: "observation-picker material-picker-wrap" }, [
    el("div", { class: "picker-controls" }, [labeled("搜索观察", input), labeled("观察范围", scope)]),
    selectedRows, list, el("div", { class: "picker-pages" }, [previous, status, next]),
  ]) };
}
