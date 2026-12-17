import { store } from "../store";
import { bindEditor, newMaterialForResearch } from "../navigation";
import { el, clear } from "../utils/dom";
import {
  COGNITIVE_FUNCTIONS, FUNCTION_DESCRIPTIONS, DIRECTION_LABELS, STRENGTH_LABELS,
  type CognitiveFunction, type EvidenceDirection, type EvidenceStrength,
} from "../types/enums";
import type { Evidence, Trait } from "../types/model";
import { renderLayout } from "../components/layout";
import { changedFields, editorActions, editorSection, feedback, labeled, option, readText } from "../components/editorFields";
import { materialPicker } from "../components/materialPicker";
import { checkEvidenceMultiplicity, evidenceCounts, evidenceLimit } from "../core/evidence";

export interface ResearchFormOptions {
  presetPersonId?: string;
  presetMaterialId?: string;
  editAnalysisId?: string;
}

export function renderResearchForm(container: HTMLElement, options: ResearchFormOptions = {}): void {
  clear(container);
  const editing = options.editAnalysisId ? store.getAnalysis(options.editAnalysisId) : undefined;
  const person = options.presetPersonId ? store.getPerson(options.presetPersonId) : undefined;
  const material = options.presetMaterialId ? store.getMaterial(options.presetMaterialId) : undefined;
  if ((options.editAnalysisId && !editing) || (options.presetMaterialId && !material) || (options.presetPersonId && !person)) {
    const backTo = options.editAnalysisId ? "/research" : options.presetMaterialId ? "/materials" : "/people";
    container.append(renderLayout({
      title: "未找到关联记录", showBack: true, backTo,
      content: el("p", { class: "empty-state" }, ["该研究、材料或人物已不可用。"]),
    }));
    return;
  }
  const people = store.getPeople();
  const backTo = editing ? `/analysis/${encodeURIComponent(editing.id)}`
    : material ? `/materials/${encodeURIComponent(material.id)}`
    : person ? `/person/${encodeURIComponent(person.id)}` : "/research";

  const form = el("form", { class: "form archive-editor research-form" });
  const errors = feedback("research-error");
  form.addEventListener("input", errors.reset);

  const subjectSelect = el("select", { id: "res-subject", "aria-required": "true" },
    [option("", "请选择研究对象"), ...people.map(p => option(p.id, p.name))]);
  if (people.length) subjectSelect.value = people[0].id;

  function subjectId() {
    return editing ? editing.subjectPersonId : person?.id ?? (subjectSelect.value || null);
  }
  const fixedSubject = editing
    ? editing.subjectLabel + (editing.subjectPersonId ? "" : "（原人物已删除）")
    : person?.name;
  if (!people.length && !editing) subjectSelect.setAttribute("aria-describedby", "research-no-people");
  const subject = editorSection("研究对象", fixedSubject
    ? el("p", { class: "field-fixed" }, [fixedSubject])
    : labeled("研究对象（必填）", subjectSelect));
  if (!people.length && !editing) subject.append(el("p", { id: "research-no-people", class: "hint" }, ["请先创建人物档案。"]));

  if (material) {
    const preview = el("details", { class: "material-preview" }, [
      el("summary", {}, ["查看原始材料"]),
      el("p", { class: "hint" }, [`${material.title} · ${material.date}`]),
      el("pre", { class: "material-panel-content" }, [material.content]),
    ]);
    subject.append(preview);
  }

  const selected = new Set(editing?.materialIds ?? (material ? [material.id] : []));
  const pickerSummary = el("summary");
  const picker = materialPicker({
    selected, subject: subjectId,
    onSelection: count => { pickerSummary.textContent = `选择材料 · 已选 ${count} 份`; },
  });
  subjectSelect.onchange = picker.reset;
  const pickDetails = el("details", { class: "research-picker-details", open: "" }, [pickerSummary, picker.node]);
  const create = el("button", { type: "button", class: "btn" }, ["去材料库新建材料 →"]);
  create.onclick = () => newMaterialForResearch(id => {
    if (id) selected.add(id);
    picker.refresh();
  });
  const confirm = el("button", { type: "button", class: "btn" }, ["确认选材"]);
  confirm.onclick = () => {
    pickDetails.open = false;
    pickDetails.querySelector("summary")?.focus();
  };
  pickDetails.append(el("div", { class: "editor-inline-actions" }, [create, confirm]));
  const sources = editorSection("关联材料", pickDetails);
  if (editing && editing.materialIds.length === 0) {
    sources.prepend(el("p", { class: "editor-note" }, ["此研究目前没有关联材料，仍可维护原有笔记。"]));
  }

  const title = el("input", { id: "research-title", maxlength: "200" });
  const readTitle = readText(title, editing?.title);
  const excerpt = el("textarea", { id: "research-excerpt", rows: "3", maxlength: "1000", placeholder: "引用片段（可选）" });
  const readExcerpt = readText(excerpt, editing?.excerpt);
  const interpretation = el("textarea", { id: "research-interpretation", rows: "7", maxlength: "4000", placeholder: "我的观察（可选）" });
  const readInterpretation = readText(interpretation, editing?.interpretation);

  const traits = editTraits(editing?.traits ?? []);
  const evidence = editEvidence(editing?.evidence ?? []);
  const theory = el("details", { class: "editor-section editor-theory" }, [
    el("summary", {}, ["可选理论解释"]), evidence.node,
  ]);
  theory.open = evidence.rows.length > 0;
  form.append(
    el("div", { class: "editor-columns" }, [
      el("div", { class: "editor-stack" }, [
        subject, sources,
        editorSection("研究笔记", labeled("研究标题", title), labeled("原文摘录", excerpt), labeled("观察与解释", interpretation)),
        editorSection("人物判断", traits.node),
      ]),
      theory,
    ]),
    errors.node, editorActions(editing ? "保存" : "保存研究", backTo),
  );

  const values = () => ({
    subjectPersonId: subjectId(), materialIds: [...selected],
    title: readTitle(),
    excerpt: readExcerpt(),
    interpretation: readInterpretation(),
    traits: traits.rows, evidence: evidence.rows,
  });
  bindEditor(form, values, async () => {
    errors.reset();
    const id = subjectId();
    if (!editing && !id) { errors.show("请选择有效的研究对象。", subjectSelect); return; }
    if (!selected.size && (!editing || editing.materialIds.length > 0)) {
      pickDetails.open = true;
      errors.show("请至少选择一份相关材料。", picker.node.querySelector("input") ?? undefined);
      return;
    }
    const emptyTrait = traits.rows.findIndex(t => !t.name.trim());
    if (emptyTrait >= 0) {
      errors.show("请填写这条人物判断的名称。", traits.node.querySelector<HTMLInputElement>(`#trait-name-${emptyTrait}`) ?? undefined);
      return;
    }
    const input = values();
    try {
      checkEvidenceMultiplicity(input.evidence, editing?.evidence);
      if (editing) {
        if (await store.updateAnalysis(editing.id, changedFields(editing, input))) return backTo;
      } else if (id) {
        const created = await store.addAnalysis({ ...input, subjectPersonId: id });
        if (created) return `/analysis/${encodeURIComponent(created.id)}`;
      }
    } catch (error) {
      errors.show(error instanceof Error ? error.message : String(error));
    }
  }, () => [["analyses", editing?.id], ["people", subjectId()], ["materials", material?.id],
    ...[...new Set([...(editing?.materialIds ?? []), ...selected])].map(id => ["materials", id] as const),
  ], [subjectSelect, picker.node, create]);

  container.append(renderLayout({
    title: editing ? "编辑研究" : "开始一次研究", content: form, showBack: true, backTo,
  }));
}

function removeRow(label: string, remove: () => void) {
  const button = el("button", { class: "btn-text-danger", type: "button", "aria-label": label }, ["移除"]);
  button.onclick = remove;
  return button;
}

function editTraits(saved: Trait[]) {
  const rows = saved.map(row => ({ ...row }));
  const list = el("div", { class: "editor-repeat-list" });
  const add = el("button", { type: "button", class: "btn" }, ["＋ 添加人物判断"]);
  function draw() {
    list.replaceChildren(...rows.map((row, i) => {
      const name = el("input", { id: `trait-name-${i}`, maxlength: "80", "aria-required": "true" });
      const description = el("input", { id: `trait-description-${i}`, maxlength: "500" });
      const readName = readText(name, row.name, "");
      const readDescription = readText(description, row.description);
      const originalDescription = row.description;
      name.oninput = () => { row.name = readName(); };
      description.oninput = () => {
        const value = readDescription();
        row.description = value === originalDescription ? originalDescription : value || undefined;
      };
      return el("fieldset", { class: "trait-row editor-repeat" }, [
        el("legend", {}, [`判断 ${i + 1}`]),
        labeled("名称（必填）", name), labeled("描述", description),
        removeRow(`移除判断 ${i + 1}`, () => { rows.splice(i, 1); draw(); add.focus(); }),
      ]);
    }));
  }
  add.onclick = () => {
    rows.push({ name: "" });
    draw();
    list.querySelector<HTMLInputElement>(`#trait-name-${rows.length - 1}`)?.focus();
  };
  draw();
  return { rows, node: el("div", { class: "editor-repeat-wrap" }, [list, add]) };
}

function editEvidence(saved: Evidence[]) {
  const rows = saved.map(row => ({ ...row }));
  const list = el("div", { class: "editor-repeat-list" });
  const note = el("p", { class: "editor-note" });
  const add = el("button", { type: "button", class: "btn" }, ["＋ 添加认知功能判断"]);
  const originalCounts = evidenceCounts(saved);
  function draw() {
    const counts = evidenceCounts(rows);
    const duplicates = [...counts].filter(([, count]) => count > 1);
    note.hidden = !duplicates.length;
    note.textContent = duplicates.length
      ? `历史重复证据（${duplicates.map(([fn, count]) => fn + " × " + count).join("、")}）逐条保留并参与计权。可单独编辑或移除。`
      : "";
    const next = COGNITIVE_FUNCTIONS.find(fn => !counts.has(fn))
      ?? COGNITIVE_FUNCTIONS.find(fn => (counts.get(fn) ?? 0) < evidenceLimit(originalCounts, fn));
    add.disabled = next === undefined;
    add.title = add.disabled ? "认知功能证据均已达到上限" : "";
    add.onclick = () => {
      if (!next) return;
      rows.push({ function: next, direction: "support", strength: 3 });
      draw();
      list.querySelector<HTMLSelectElement>(`#evidence-function-${rows.length - 1}`)?.focus();
    };
    list.replaceChildren(...rows.map((row, i) => {
      const fn = el("select", { id: `evidence-function-${i}` }, COGNITIVE_FUNCTIONS
        .filter(f => (counts.get(f) ?? 0) - Number(f === row.function) < evidenceLimit(originalCounts, f))
        .map(f => option(f, `${f} · ${FUNCTION_DESCRIPTIONS[f]}`)));
      fn.value = row.function;
      fn.onchange = () => {
        row.function = fn.value as CognitiveFunction;
        draw(); list.querySelector<HTMLSelectElement>(`#evidence-function-${i}`)?.focus();
      };
      const direction = el("select", { id: `evidence-direction-${i}` },
        Object.entries(DIRECTION_LABELS).map(([key, label]) => option(key, label)));
      direction.value = row.direction;
      direction.onchange = () => { row.direction = direction.value as EvidenceDirection; };
      const strength = el("select", { id: `evidence-strength-${i}` },
        Object.entries(STRENGTH_LABELS).map(([key, label]) => option(key, key + " · " + label)));
      strength.value = String(row.strength);
      strength.onchange = () => { row.strength = Number(strength.value) as EvidenceStrength; };
      const reason = el("textarea", { id: `evidence-reason-${i}`, rows: "4" });
      const readReason = readText(reason, row.reasoning);
      const originalReason = row.reasoning;
      reason.oninput = () => {
        const value = readReason();
        row.reasoning = value === originalReason ? originalReason : value || undefined;
      };
      return el("fieldset", { class: "evidence-row editor-repeat" }, [
        el("legend", {}, [`证据 ${i + 1}`]),
        labeled("认知功能", fn), labeled("证据方向", direction), labeled("强度", strength),
        el("div", { class: "evidence-reason" }, [labeled("判断理由", reason)]),
        removeRow(`移除证据 ${i + 1}`, () => { rows.splice(i, 1); draw(); add.focus(); }),
      ]);
    }));
  }
  draw();
  return { rows, node: el("div", { class: "editor-repeat-wrap" }, [note, list, add]) };
}
