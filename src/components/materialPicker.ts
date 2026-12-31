import { store } from "../store";
import { formatCalendarDate } from "../utils/date";
import { el } from "../utils/dom";
import { labeled, option } from "./editorFields";

const PAGE_SIZE = 20;
interface PickerOptions {
  selected: Set<string>;
  subject(): string | null;
  excluded?: ReadonlySet<string>;
  separateSelection?: boolean;
  preferRelated?: boolean;
  onSelection?(count: number): void;
  single?: boolean;
}

export function materialPicker({ selected, subject, excluded, onSelection, separateSelection, preferRelated, single }: PickerOptions) {
  let page = 1;
  const search = el("input", { id: "picker-search", type: "search", class: "search-input",
    placeholder: "标题、正文、来源或标签" });
  const scope = el("select", { id: "picker-scope" }, [
    option("all", "全部材料"), option("subject", "研究对象相关"), option("selected", "仅已选"),
  ]);
  const source = el("select", { id: "picker-source" });
  source.append(option("", "全部来源"));
  const count = el("p", { class: "selected-chips-label", "aria-live": "polite" });
  const chips = el("div", { class: "selected-chips", "aria-label": "已选材料" });
  const selection = el("div", {}, [count, chips]);
  const list = el("div", { class: "material-picker" });
  const previous = el("button", { type: "button", class: "btn" }, ["上一页"]);
  const next = el("button", { type: "button", class: "btn" }, ["下一页"]);
  const pageInfo = el("span", { "aria-live": "polite" });
  const pager = el("div", { class: "picker-pages" }, [previous, pageInfo, next]);
  const node = el("div", { class: "material-picker-wrap" }, [
    el("div", { class: "picker-controls" }, [labeled("搜索材料", search), labeled("选材范围", scope), labeled("材料来源", source)]),
    ...(separateSelection ? [] : [selection]), list, pager,
  ]);

  function renderSelection() {
    onSelection?.(selected.size);
    count.textContent = `已选 ${selected.size} 份材料`;
    chips.replaceChildren();
    for (const id of selected) {
      const title = store.getMaterial(id)?.title ?? "材料已不可用";
      const remove = el("button", { type: "button", class: "selected-chip-remove", "aria-label": "取消选择 " + title }, ["×"]);
      remove.onclick = () => {
        selected.delete(id);
        refresh();
        (chips.querySelector<HTMLButtonElement>("button") ?? search).focus();
      };
      chips.append(el("span", { class: "selected-chip" }, [el("span", {}, [title]), remove]));
    }
  }

  function refresh() {
    const chosenSource = source.value;
    const availableSources = [...new Set(store.getData().materials.map(material => material.source))].sort();
    // Refresh after B08 because the newly committed material can introduce a source.
    source.replaceChildren(option("", "全部来源"), ...availableSources.map(s => option("source:" + s, s || "未填写来源")));
    source.value = availableSources.some(s => "source:" + s === chosenSource) ? chosenSource : "";
    const person = subject();
    const results = store.searchMaterials(search.value, {}).filter(m =>
      !excluded?.has(m.id)
      && (!source.value || source.value === "source:" + m.source)
      && (scope.value !== "subject" || (!!person && m.personIds.includes(person)))
      && (scope.value !== "selected" || selected.has(m.id)));
    const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
    page = Math.min(page, pages);
    list.replaceChildren();
    if (!results.length) list.append(el("p", { class: "archive-empty" }, [
      scope.value === "subject" && !person ? "当前没有有效研究对象，可切换到全部材料。" : "没有匹配材料。",
    ]));
    for (const m of results.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)) {
      const input = el("input", { type: "checkbox", value: m.id, "aria-label": m.title });
      input.checked = selected.has(m.id);
      input.onchange = () => {
        if (input.checked && single) selected.clear();
        if (input.checked) selected.add(m.id);
        else selected.delete(m.id);
        if (scope.value === "selected" || single) { refresh(); search.focus(); }
        else renderSelection();
      };
      const meta = [formatCalendarDate(m.date), m.source, ...m.tags.map(tag => "#" + tag)].filter(Boolean);
      const row = el("label", { class: "material-picker-row" }, [
        input, el("span", { class: "material-picker-info" }, [
          el("strong", { class: "material-picker-title" }, [m.title]),
          el("span", { class: "material-picker-meta" }, meta.map(text => el("span", {}, [text]))),
        ]),
      ]);
      list.append(el("div", { class: "picker-result" }, [row,
        el("details", {}, [el("summary", {}, ["查看正文"]), el("pre", { class: "material-panel-content" }, [m.content])]),
      ]));
    }
    previous.hidden = next.hidden = pages === 1;
    previous.disabled = page === 1;
    next.disabled = page >= pages;
    pageInfo.textContent = pages === 1 ? `共 ${results.length} 份` : `第 ${page} / ${pages} 页 · ${results.length} 份`;
    renderSelection();
  }

  const reset = () => { page = 1; refresh(); };
  search.oninput = source.onchange = scope.onchange = reset;
  previous.onclick = () => { page--; refresh(); };
  next.onclick = () => { page++; refresh(); };
  function resetSubject() {
    const id = subject();
    scope.value = id && store.getMaterialsForPerson(id).length ? "subject" : "all";
    reset();
  }
  if (preferRelated) resetSubject(); else refresh();
  return { node, refresh, resetSubject, selection };
}
