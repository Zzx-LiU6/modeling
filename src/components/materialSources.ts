import { el } from "../utils/dom";
import { labeled, option, readText } from "./editorFields";
import {
  VISIBILITIES, CARRIERS, ORIGINS, RECORDING_TIMINGS, RECORD_FORMS, MATERIAL_RELATIONS,
  type MaterialProvenance, type MaterialRelation, type ObservationTime,
} from "../types/materialObservation";
import type { Material } from "../types/model";
import type { SourceChanges } from "../core/materialSources";
import { assertSourceURL } from "../core/v8";

const visibility = ["公开", "私密", "未知"];
const carriers = ["聊天", "采访", "视频", "音频", "文章", "笔记", "其他", "未知"];
const origins = ["直接观察", "当事人自述", "第三方记述", "其他", "未知"];
const timings = ["同期记录", "事后记录", "未知"];
const forms = ["原始记录", "加工记录", "未知"];
const relationNames = ["翻译自", "节选自", "转载自", "整理或转述自", "其他关联"];

function labels(values: readonly string[], names: string[], selected: readonly string[]) {
  return selected.map(value => names[values.indexOf(value)]).join("、");
}

export function relationName(kind: MaterialRelation["kind"]) {
  return labels(MATERIAL_RELATIONS, relationNames, [kind]);
}

export function formatFormation(time: ObservationTime): string {
  const formatRange = (range: { start?: string; end?: string }) =>
    range.start && range.end ? `${range.start} 至 ${range.end}` : range.start ? `自 ${range.start} 起` : `截至 ${range.end}`;
  switch (time.kind) {
    case "calendar": return time.value;
    case "range": return formatRange(time);
    case "approximate": return time.range ? `${time.label}（${formatRange(time.range)}）` : time.label;
    case "unknown": return "明确未知";
  }
}

function button(label: string, action: () => void) {
  const node = el("button", { type: "button", class: "btn" }, [label]);
  node.onclick = action;
  return node;
}

let sequence = 0;
function textField(label: string, original?: string, multiline = false, hint?: string) {
  const control = multiline
    ? el("textarea", { id: `source-field-${++sequence}`, rows: hint ? "1" : "2", ...(hint ? { placeholder: hint } : {}) })
    : el("input", { id: `source-field-${++sequence}`, ...(hint ? { placeholder: hint } : {}) });
  const read = readText(control, original);
  return { control, read, node: labeled(label, control) };
}

function select<T extends string>(label: string, values: readonly T[], names: string[], initial?: T, blank?: string) {
  const control = el("select", { id: `source-field-${++sequence}` }, [
    ...(blank ? [option("", blank)] : []), ...values.map((value, i) => option(value, names[i])),
  ]);
  if (initial !== undefined) control.value = initial;
  return { control, read: () => (control.value || undefined) as T | undefined, node: labeled(label, control) };
}

function choices<T extends string>(label: string, values: readonly T[], names: string[], initial?: T[]) {
  const inputs = values.map(value => {
    const input = el("input", { type: "checkbox" });
    input.checked = initial?.includes(value) ?? false;
    return input;
  });
  const selected = () => values.filter((_, i) => inputs[i].checked);
  const baseline = selected();
  return {
    node: el("fieldset", { class: "source-choices" }, [el("legend", {}, [label]),
      ...inputs.map((input, i) => el("label", {}, [input, names[i]]))]),
    read: () => JSON.stringify(selected()) === JSON.stringify(baseline) ? initial : selected(),
  };
}

function repeating<T>(label: string, initial: T[], build: (row?: T) => { node: HTMLElement; read: () => T }, ordered = false) {
  const list = el("div", { class: "source-list" });
  const rows: { node: HTMLElement; read: () => T }[] = [];
  function append(value?: T, focus = false) {
    const row = build(value);
    function move(step: number) {
      const current = rows.indexOf(row);
      const target = rows[current + step];
      if (!target) return;
      rows[current] = target;
      rows[current + step] = row;
      if (step < 0) target.node.before(row.node);
      else target.node.after(row.node);
      row.node.querySelector<HTMLElement>("input, select")?.focus();
    }
    const remove = button("移除", () => {
      rows.splice(rows.indexOf(row), 1);
      row.node.remove();
      add.focus();
    });
    remove.setAttribute("aria-label", `移除${label}`);
    row.node.append(el("div", { class: "editor-inline-actions" }, [
      ...(ordered ? [button("上移", () => move(-1)), button("下移", () => move(1))] : []), remove,
    ]));
    rows.push(row);
    list.append(row.node);
    if (focus) row.node.querySelector<HTMLElement>("input, select")?.focus();
  }
  const add = button(`添加${label}`, () => append(undefined, true));
  initial.forEach(value => append(value));
  return { node: el("fieldset", { class: "source-group" }, [el("legend", {}, [label]), list, add]),
    read: () => rows.map(row => row.read()) };
}

export function timeEditor(initial?: ObservationTime, label = "材料形成时间") {
  const mode = select(label, ["calendar", "approximate", "range", "unknown"] as const,
    ["日历日期", "约略时间", "时间范围", "明确未知"], initial?.kind, "未填写");
  const calendar = textField("日历日期", initial?.kind === "calendar" ? initial.value : undefined, false, "年 / 年月 / 完整日期");
  const approximate = textField("约略描述", initial?.kind === "approximate" ? initial.label : undefined, false, "例如：约在春季");
  const bounds = initial?.kind === "range" ? initial : initial?.kind === "approximate" ? initial.range : undefined;
  const start = textField("范围起点", bounds?.start, false, "YYYY、YYYY-MM 或 YYYY-MM-DD");
  const end = textField("范围终点", bounds?.end, false, "留空表示无此边界");
  function visibility() {
    const kind = mode.read();
    calendar.node.hidden = kind !== "calendar";
    approximate.node.hidden = kind !== "approximate";
    start.node.hidden = end.node.hidden = kind !== "range" && kind !== "approximate";
  }
  mode.control.onchange = visibility;
  visibility();
  function read(): ObservationTime | undefined {
    const kind = mode.read();
    const range = { start: start.read() || undefined, end: end.read() || undefined };
    switch (kind) {
      case "calendar": return { ...(initial?.kind === kind ? initial : {}), kind, value: calendar.read() ?? "" };
      case "approximate": return { ...(initial?.kind === kind ? initial : {}), kind, label: approximate.read() ?? "",
        range: range.start || range.end ? { ...(initial?.kind === kind ? initial.range : {}), ...range } : undefined };
      case "range": return { ...(initial?.kind === kind ? initial : {}), kind, ...range };
      case "unknown": return initial?.kind === kind ? initial : { kind };
    }
  }
  return { read, node: el("div", {}, [mode.node, calendar.node, approximate.node, start.node, end.node]) };
}

function relatedMaterialPicker(materials: readonly Material[], initial?: string) {
  const endpoint = select("关联材料", [], [], undefined, "选择材料");
  const input = el("input", { id: `source-search-${++sequence}`, type: "search", placeholder: "标题、正文或来源" });
  const previous = button("上一页材料", () => { page--; draw(); });
  const next = button("下一页材料", () => { page++; draw(); });
  const status = el("span", { "aria-live": "polite" });
  const context = el("details", {}, [el("summary", {}, ["查看已选材料正文"]), el("pre", { class: "material-panel-content" })]);
  const lookup = new Map(materials.map(row => [row.id, row]));
  const index = materials.map(row => ({
    row, search: [row.title, row.content, row.source, ...row.tags].join(" ").toLowerCase(),
  }));
  let chosen = initial || "";
  let page = 0;
  function draw() {
    const q = input.value.trim().toLowerCase();
    const results = index.filter(record => record.search.includes(q));
    const pages = Math.max(1, Math.ceil(results.length / 30));
    page = Math.min(page, pages - 1);
    const entries = results.slice(page * 30, (page + 1) * 30).map(record => record.row);
    const selected = lookup.get(chosen);
    if (selected && !entries.some(row => row.id === chosen)) entries.unshift(selected);
    endpoint.control.replaceChildren(option("", "选择材料"), ...entries.map(row => option(row.id, row.title)));
    endpoint.control.value = chosen;
    context.hidden = !selected;
    context.querySelector("pre")!.textContent = selected?.content ?? "";
    previous.hidden = next.hidden = pages === 1;
    previous.disabled = page === 0;
    next.disabled = page + 1 === pages;
    status.textContent = `第 ${page + 1}/${pages} 页 · ${results.length} 份`;
  }
  input.oninput = () => { page = 0; draw(); };
  endpoint.control.onchange = () => { chosen = endpoint.control.value; draw(); };
  draw();
  return { read: () => chosen, node: el("div", {}, [
    labeled("搜索来源材料", input), endpoint.node,
    el("div", { class: "picker-pages" }, [previous, status, next]), context,
  ]) };
}

export function sourceEditor(owner: string, initial: { provenance?: MaterialProvenance; relations: MaterialRelation[] }, materials: Material[]) {
  const p = initial.provenance;
  const access = select("公开性", VISIBILITIES, visibility, p?.visibility, "未填写");
  const carrier = choices("材料载体", CARRIERS, carriers, p?.carriers);
  const origin = choices("信息来路", ORIGINS, origins, p?.origins);
  const timing = choices("记录时机", RECORDING_TIMINGS, timings, p?.recordingTimings);
  const form = select("记录形式", RECORD_FORMS, forms, p?.recordForm, "未填写");
  const notes = textField("来源备注", p?.notes, true);
  const time = timeEditor(p?.formedAt);
  const providers = repeating("信息提供者", p?.providers ?? [], (value: string | undefined) => {
    const field = textField("姓名或化名", value);
    return { node: el("div", { class: "source-row" }, [field.node]), read: () => field.read() ?? "" };
  });
  const links = repeating("来源链接", p?.links ?? [], (value: NonNullable<MaterialProvenance["links"]>[number] | undefined) => {
    const url = textField("链接地址", value?.url, true, "https://");
    const label = textField("链接名称", value?.label);
    return { node: el("div", { class: "source-row" }, [url.node, label.node]),
      read: () => ({ ...value, url: url.read() ?? "", label: label.read() }) };
  }, true);
  const candidates = materials.filter(row => row.id !== owner);
  const relations = repeating("来源关系", initial.relations, (row: MaterialRelation | undefined) => {
    const incoming = row !== undefined && row.toMaterialId === owner;
    const other = relatedMaterialPicker(candidates, row ? incoming ? row.fromMaterialId : row.toMaterialId : undefined);
    const kind = select("关系类型", MATERIAL_RELATIONS, relationNames, row?.kind);
    const direction = select("关联方向", ["upstream", "downstream"] as const,
      ["关联材料是上游来源", "关联材料是下游派生材料"], incoming ? "downstream" : "upstream");
    const note = textField("关系备注", row?.note, true);
    return { node: el("div", { class: "source-row" }, [other.node, kind.node, direction.node, note.node]), read: () => {
      const target = other.read() ?? "";
      const reverse = direction.read() === "downstream";
      // Keep an imported undirected edge in its original orientation unless explicitly edited.
      return { ...row, fromMaterialId: reverse ? target : owner, toMaterialId: reverse ? owner : target,
        kind: kind.read()!, note: note.read() };
    } };
  });
  const node = el("details", { class: "editor-section source-editor" }, [
    el("summary", {}, ["来源与形成时间（可选）"]), access.node, time.node, links.node,
    el("details", {}, [el("summary", {}, ["更多来源属性"]), carrier.node, origin.node, providers.node, timing.node, form.node, notes.node]),
    relations.node,
  ]);
  function read(): SourceChanges {
    const provenance = { ...p, visibility: access.read(), carriers: carrier.read(), origins: origin.read(),
      providers: p?.providers === undefined && !providers.read().length ? undefined : providers.read(),
      recordingTimings: timing.read(), recordForm: form.read(), notes: notes.read(), formedAt: time.read(),
      links: p?.links === undefined && !links.read().length ? undefined : links.read() };
    const next = relations.read();
    return {
      provenance: JSON.stringify(provenance) === JSON.stringify(p ?? {}) ? undefined : provenance,
      relations: JSON.stringify(next) === JSON.stringify(initial.relations) ? undefined : next,
    };
  }
  return { node, read };
}

export function renderSourceFacts(provenance?: MaterialProvenance): HTMLElement {
  const facts = el("dl", { class: "detail-facts source-facts" });
  const p = provenance;
  const fields: [string, string | undefined][] = [
    ["材料形成时间", p?.formedAt ? formatFormation(p.formedAt) : "未填写"],
    ["公开性", p?.visibility && labels(VISIBILITIES, visibility, [p.visibility])],
    ["材料载体", labels(CARRIERS, carriers, p?.carriers ?? [])],
    ["信息来路", labels(ORIGINS, origins, p?.origins ?? [])],
    ["信息提供者", p?.providers?.join("、")],
    ["记录时机", labels(RECORDING_TIMINGS, timings, p?.recordingTimings ?? [])],
    ["记录形式", p?.recordForm && labels(RECORD_FORMS, forms, [p.recordForm])],
    ["来源备注", p?.notes],
  ];
  for (const [label, value] of fields) if (value) facts.append(el("dt", {}, [label]), el("dd", {}, [value]));
  if (p?.links?.length) {
    const links = el("ul", { class: "source-links" });
    for (const link of p.links) {
      try { assertSourceURL(link.url); }
      catch { continue; }
      links.append(el("li", {}, [el("a", { href: link.url, target: "_blank", rel: "noopener noreferrer",
        referrerpolicy: "no-referrer" }, [link.label || link.url])]));
    }
    facts.append(el("dt", {}, ["来源链接"]), el("dd", {}, [links]));
  }
  return facts;
}
