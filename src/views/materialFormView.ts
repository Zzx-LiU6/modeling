import { materialSources } from "../core/materialSources";
import { sourceEditor } from "../components/materialSources";
import { store } from "../store";
import { beginEditorPersonAddition, bindEditor } from "../navigation";
import { el, clear } from "../utils/dom";
import { formatCalendarDate } from "../utils/date";
import { byName } from "../utils/librarySort";
import { renderLayout } from "../components/layout";
import { showPersonQuickCreate } from "../components/modal";
import { changedFields, editorActions, editorSection, feedback, labeled, readText } from "../components/editorFields";
import { PERSON_TYPE_LABELS } from "../types/enums";

export interface MaterialFormOptions { editMaterialId?: string; presetPersonId?: string }

export function renderMaterialForm(container: HTMLElement, options: MaterialFormOptions = {}): void {
  clear(container);
  const editing = options.editMaterialId ? store.getMaterial(options.editMaterialId) : undefined;
  if (options.editMaterialId && !editing) {
    container.append(renderLayout({
      title: "未找到", showBack: true, backTo: "/materials",
      content: el("p", { class: "empty-state" }, ["未找到该材料。"]),
    }));
    return;
  }
  const preset = options.presetPersonId && store.getPerson(options.presetPersonId);
  const backTo = editing ? `/materials/${encodeURIComponent(editing.id)}`
    : preset ? `/person/${encodeURIComponent(preset.id)}` : "/materials";
  const title = el("input", { id: "mat-title", maxlength: "120", "aria-required": "true" });
  const readTitle = readText(title, editing?.title, "");
  const content = el("textarea", { id: "mat-content", rows: "14", "aria-required": "true" });
  const readContent = readText(content, editing?.content, "");
  const source = el("input", { id: "mat-source", maxlength: "80",
    list: "material-source-history" });
  const readSource = readText(source, editing?.source, "");
  const sources = el("datalist", { id: "material-source-history" }, store.getAllSources().map(s => el("option", { value: s })));
  const dateRequired = Boolean(editing?.date);
  const date = el("input", { id: "mat-date", type: "date", "aria-required": String(dateRequired), "aria-describedby": "mat-date-help" });
  date.value = editing?.date ?? "";
  const dateHelp = el("p", { id: "mat-date-help", class: "hint" });
  const updateDateHelp = () => {
    dateHelp.textContent = date.value ? formatCalendarDate(date.value) : "请选择年、月、日。";
  };
  date.addEventListener("input", updateDateHelp);
  updateDateHelp();
  const people = personPicker(editing?.personIds ?? (preset ? [preset.id] : []));
  const tags = tagEditor(editing?.tags ?? []);
  const errors = feedback("material-error");
  const metadata = editorSection("归档信息",
    labeled(dateRequired ? "发生日期（必填）" : "发生日期", date), dateHelp, labeled("历史来源说明", source), sources, tags.node);
  const owner = editing?.id ?? "";
  const initialSources = materialSources(store.editorVersion().data, owner);
  const sourceFields = sourceEditor(owner, initialSources, store.getMaterials());
  const form = el("form", { class: "form archive-editor material-editor" }, [
    el("div", { class: "editor-columns" }, [
      el("div", { class: "editor-stack" }, [
        editorSection("原始记录", labeled("标题（必填）", title), labeled("原始材料（必填）", content)),
        editorSection("相关人物", people.node),
      ]),
      metadata,
    ]),
    sourceFields.node, errors.node, editorActions(editing ? "保存" : "保存材料", backTo),
  ]);
  form.addEventListener("input", errors.reset);

  const values = () => {
    let body = readContent();
    if (editing && body !== editing.content && editing.content.includes("\r\n")
        && !/[\r\n]/.test(editing.content.replace(/\r\n/g, ""))) {
      body = body.replace(/\n/g, "\r\n");
    }
    return {
      date: date.value || undefined, source: readSource(), title: readTitle(), content: body,
      tags: tags.values(), personIds: [...people.selected],
    };
  };
  bindEditor(form, () => ({ ...values(), sources: sourceFields.read() }), async () => {
    errors.reset();
    const input = values();
    if (!input.title.trim()) { errors.show("请填写标题。", title); return; }
    if (!input.content.trim()) { errors.show("请填写原始材料。", content); return; }
    if (dateRequired && !input.date) { errors.show("请填写发生日期。", date); return; }
    if (editing) {
      if (await store.updateMaterial(editing.id, changedFields(editing, input), sourceFields.read())) return backTo;
    } else {
      const material = await store.addMaterial(input, sourceFields.read(), owner);
      if (material) return `/materials/${encodeURIComponent(material.id)}`;
    }
  }, () => [["materials", editing?.id],
    ...[...new Set([...(editing?.personIds ?? []), ...people.selected])].map(id => ["people", id] as const),
    ...new Set([...initialSources.relations, ...(sourceFields.read().relations ?? [])]
      .flatMap(row => [row.fromMaterialId, row.toMaterialId]).filter(id => id && id !== owner)
      .map(id => ["materials", id] as const)),
  ], [people.node, sourceFields.node]);
  container.append(renderLayout({ title: editing ? "编辑材料" : "新建材料", content: form, showBack: true, backTo }));
}

export function personPicker(initial: readonly string[]) {
  const selected = new Set(initial);
  const search = el("input", { type: "search", id: "material-people-search", class: "search-input",
    placeholder: "姓名或人物类型" });
  const selectedList = el("div", { class: "person-chips", "aria-label": "已选人物" });
  const count = el("span", { class: "archive-empty", "aria-live": "polite" });
  const results = el("div", { class: "person-chips editor-person-results" });
  const create = el("button", { type: "button", class: "btn" }, ["＋ 新建人物"]);

  function draw() {
    count.textContent = selected.size ? `已选 ${selected.size} 人` : "未关联人物";
    selectedList.replaceChildren();
    results.replaceChildren();
    const keyword = search.value.trim().toLowerCase();
    for (const p of store.getPeople()) {
      const active = selected.has(p.id);
      if (!active && ![p.name, PERSON_TYPE_LABELS[p.type]].some(text => text.toLowerCase().includes(keyword))) continue;
      const button = el("button", { type: "button", class: active ? "person-chip active" : "person-chip",
        "aria-pressed": String(active) }, [p.name]);
      button.onclick = () => {
        if (active) selected.delete(p.id);
        else selected.add(p.id);
        draw();
        search.focus();
      };
      (active ? selectedList : results).append(button);
    }
    if (!results.childElementCount) results.append(el("span", { class: "archive-empty" }, ["没有其他匹配人物。"]));
  }
  search.oninput = draw;
  create.onclick = () => showPersonQuickCreate(async input => {
    const apply = beginEditorPersonAddition();
    if (!apply) return false;
    const person = await store.addPerson(input, true);
    if (!person || !apply(person.id)) return false;
    selected.add(person.id);
    draw();
    return true;
  });
  draw();
  return { selected, node: el("div", { class: "editor-people" }, [
    count, selectedList, labeled("搜索人物", search), results, create,
  ]) };
}

function tagEditor(initial: string[]) {
  // Existing tags are individual values, not a string that must be split again.
  const recorded = [...initial];
  const counts = new Map<string, number>();
  for (const material of store.getData().materials) {
    for (const tag of new Set(material.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const known = [...counts].sort(([a,x],[b,y]) => y - x || byName.compare(a,b));
  const input = el("input", { id: "mat-tags", placeholder: "输入新标签或搜索已有标签", "aria-describedby": "tags-help" });
  const chips = el("div", { class: "detail-chips", "aria-label": "现有标签" });
  const hints = el("div", { class: "detail-chips", "aria-label": "标签建议" });
  const recordedGroup = el("div", { class: "tag-group" }, [el("p", {}, ["已选标签"]), chips]);
  const suggestions = el("div", { class: "tag-group" }, [el("p", {}, ["建议标签"]), hints]);
  const split = (value: string) => value.split(/[,，]/).map(fragment => fragment.trim()).filter(Boolean);
  const values = () => [...recorded, ...split(input.value)];
  function draw() {
    chips.replaceChildren(...recorded.map((tag, i) => {
      const remove = el("button", { class: "filter-chip", type: "button", "aria-label": "移除标签 " + tag }, [tag + " ×"]);
      remove.onclick = () => { recorded.splice(i, 1); draw(); input.focus(); };
      return remove;
    }));
    const last = Math.max(input.value.lastIndexOf(","), input.value.lastIndexOf("，"));
    const fragment = input.value.slice(last + 1).trim().toLowerCase();
    const used = new Set(values());
    hints.replaceChildren(...known.filter(([tag]) => !used.has(tag) && tag.toLowerCase().includes(fragment))
      .slice(0, 8).map(([tag, frequency]) => {
        const button = el("button", { class: "filter-chip", type: "button" }, [`${tag} · ${frequency}`]);
        button.onclick = () => {
          recorded.push(...split(input.value.slice(0, last + 1)), tag);
          input.value = "";
          draw();
          input.focus();
        };
        return button;
      }));
    recordedGroup.hidden = recorded.length === 0;
    suggestions.hidden = hints.childElementCount === 0;
  }
  const add = el("button", { class: "btn", type: "button" }, ["添加标签"]);
  const exact = el("button", { class: "btn", type: "button" }, ["原样添加为单个标签"]);
  let composing = false;
  function addTags(tags: string[]) {
    if (composing || !tags.length) return;
    recorded.push(...tags);
    input.value = "";
    draw();
    input.focus();
  }
  add.onclick = () => addTags(split(input.value));
  exact.onclick = () => addTags(input.value.trim() ? [input.value] : []);
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; draw(); });
  input.oninput = () => { if (!composing) draw(); };
  input.onpaste = event => {
    const text = event.clipboardData?.getData("text/plain");
    if (composing || !text || !/[,，]/.test(text)) return;
    event.preventDefault();
    addTags(split(input.value.slice(0, input.selectionStart ?? 0) + text + input.value.slice(input.selectionEnd ?? 0)));
  };
  input.onkeydown = event => {
    if (event.key === "Enter" && !composing && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      addTags(split(input.value));
    }
  };
  draw();
  return { values, node: el("div", { class: "editor-tags" }, [
    recordedGroup, labeled("新增标签", input),
    el("p", { id: "tags-help", class: "hint" }, ["逗号可分隔多个标签。含逗号的单个标签请选择原样添加。"]),
    el("div", { class: "editor-inline-actions" }, [add, exact]), suggestions,
  ]) };
}
