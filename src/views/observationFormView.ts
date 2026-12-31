import { store } from "../store";
import { activeEditorVersion, bindEditor, browseFromEditor, newMaterialForResearch } from "../navigation";
import { clear, el } from "../utils/dom";
import { renderLayout } from "../components/layout";
import { editorActions, editorSection, feedback, labeled, option, readText } from "../components/editorFields";
import { materialPicker } from "../components/materialPicker";
import { observationPicker } from "../components/observationPicker";
import { timeEditor } from "../components/materialSources";
import { contentLabels, formationLabels, observationPath } from "../components/observationUI";
import { confirmObservationAction } from "../components/observationConfirmation";
import { personPicker } from "./materialFormView";
import { CONTENT_TYPES, type Observation } from "../types/materialObservation";
import type { Basis, HintKind } from "../core/observationMutations";

type Options = { id?: string; materialId?: string; convert?: boolean; repair?: string; relation?: string; attach?: string };
type Formation = Observation["formation"];

export function missingObservation(container: HTMLElement, message = "观察已删除、不可用，或链接无效。") {
  clear(container);
  container.append(renderLayout({ title: "观察不可用", showBack: true, backTo: "/observations", content:
    el("div", { class: "archive-panel" }, [el("p", {}, [message]),
      el("a", { class: "btn", href: "#/observations" }, ["返回观察记录"])]),
  }));
}

function basisFields(initial: Basis[], owner: string | undefined, suggestedPerson: () => string | null, single = false) {
  const existing = new Set(initial.map(row => row.id));
  const added = new Set<string>();
  const fields = new Map<string, { node: HTMLElement; read(): Basis }>();
  const items = el("div", { class: "observation-basis-fields" });
  // Construction supplies the kind separately when no prior basis exists.
  function build(formation: Formation) {
    const material = formation === "primary";
    function update() {
      const ids = [...existing, ...added];
      for (const id of ids) {
        if (fields.has(id)) continue;
        const before = initial.find(row => row.id === id);
        const label = material ? store.getMaterial(id)?.title : store.observations().get(id)?.title;
        const heading = label ?? "依据已不可用";
        const input = el("textarea", { id: `basis-${formation}-${fields.size}`, rows: "2" });
        const read = readText(input, before?.kind === "material" ? before.locator : before?.note);
        const inspect = el("button", { type: "button", class: "btn-link", "aria-label": "浏览依据：" + heading }, ["浏览依据"]);
        inspect.onclick = () => browseFromEditor(material ? "/materials/" + encodeURIComponent(id) : observationPath(id));
        fields.set(id, {
          node: el("div", { class: "observation-basis-field" }, [
            el("strong", {}, [heading]), inspect, labeled(material ? "人工原文定位" : "依据备注", input),
          ]),
          read: () => material ? { kind: "material", id, locator: read() } : { kind: "observation", id, note: read() },
        });
      }
      // Keep fields mounted while selected; preserve inactive input for later reselection.
      for (const [id, field] of fields) {
        if (field.node.parentElement !== items) items.append(field.node);
        field.node.hidden = !ids.includes(id);
      }
    }
    const materialChoices = material ? materialPicker({ selected: added, subject: suggestedPerson, excluded: existing,
      single, onSelection: update }) : undefined;
    const picker = materialChoices ?? observationPicker({ selected: added, single,
      allow: id => id !== owner && !existing.has(id), onChange: update });
    const details = el("details", { class: "research-picker-details", ...(initial.length ? {} : { open: "" }) }, [
      el("summary", {}, [material ? "选择材料" : "选择依据观察"]), picker.node,
    ]);
    if (material) {
      const create = el("button", { type: "button", class: "btn" }, ["新建材料并返回"]);
      create.onclick = () => newMaterialForResearch(id => {
        if (single) added.clear();
        added.add(id);
        materialChoices?.refresh();
      });
      details.append(create);
    }
    update();
    return {
      node: el("div", { class: "observation-basis-selector" }, [details, items]),
      read: () => [...existing, ...added].map(id => fields.get(id)!.read()),
    };
  }
  return { build };
}

export function renderObservationForm(container: HTMLElement, { id, materialId, convert, repair, relation, attach }: Options = {}) {
  clear(container);
  const graph = store.observations();
  const row = id ? graph.get(id) : undefined;
  const preset = materialId ? store.getMaterial(materialId) : undefined;
  const attached = attach ? store.getMaterial(attach) : undefined;
  const gap = repair ? row?.basisGaps?.find(g => g.gapId === repair) : undefined;
  if ((id && !row) || (materialId && !preset) || (repair && !gap) || (attach && !attached)
      || (relation && relation !== "related" && relation !== "possiblyDuplicate")) {
    missingObservation(container, "观察、材料或指定依据已不可用。"); return;
  }
  const backTo = row ? observationPath(row.id) : preset || attached
    ? "/materials/" + encodeURIComponent((preset ?? attached)!.id) : "/observations";
  const form = el("form", { class: "form archive-editor observation-form" });
  const errors = feedback("observation-error");
  form.addEventListener("input", errors.reset);

  function mount(heading: string, label: string) {
    form.append(errors.node, editorActions(label, backTo));
    container.append(renderLayout({ title: heading, showBack: true, backTo, content: form }));
  }

  if (attached || relation) {
    const selected = new Set<string>();
    const picker = observationPicker({ selected, single: true,
      allow: other => attached ? graph.formation(other) === "primary" && !graph.directMaterials(other).some(edge => edge.materialId === attached.id) : other !== id });
    const note = el("textarea", { rows: "2", id: "link-note" });
    form.append(editorSection(attached ? `材料 · ${attached.title}` : (relation === "related" ? "相关观察" : "可能重复"),
      picker.node, labeled(attached ? "人工原文定位" : "关系备注", note)));
    bindEditor(form, () => ({ selected: [...selected], note: note.value }), async () => {
      const other = [...selected][0];
      if (!other) { errors.show("请选择一条观察。"); return; }
      const version = activeEditorVersion()!;
      const ok = attached
        ? await store.addObservationBasis(other, { kind: "material", id: attached.id, locator: note.value || undefined }, version)
        : await store.editObservationHint(id!, other, relation as HintKind, "add", version, note.value || undefined);
      if (ok) return attached ? observationPath(other) : backTo;
    }, () => [["materials", attached?.id], ["observations", id], ...[...selected].map(value => ["observations", value] as const)], [picker.node]);
    mount(attached ? "关联已有基础观察" : "建立观察关系", "保存关联");
    return;
  }

  if (row && (convert || gap)) {
    const target: Formation = convert ? row.formation === "primary" ? "derived" : "primary" : row.formation;
    const basis = basisFields([], row.id, () => null, Boolean(gap)).build(target);
    form.append(editorSection(convert ? "转换为" + formationLabels[target] : "为指定缺口选择新依据",
      el("p", { class: "hint" }, [convert ? "确认后替换原直接依据，观察内容和外部引用保留。" : "提交后修复这一条缺口。其他缺口保留。"]), basis.node));
    bindEditor(form, () => ({ bases: basis.read() }), async () => {
      const bases = basis.read();
      if (!bases.length || (gap && bases.length !== 1)) { errors.show("请选择有效的新依据。"); return; }
      if (gap) {
        if (await store.addObservationBasis(row.id, bases[0], activeEditorVersion()!, gap.gapId)) return backTo;
      } else {
        const preview = store.previewObservationChange({ kind: "convert", id: row.id, formation: target, bases });
        if (preview && await confirmObservationAction("确认转换形成方式", preview, [["observations", row.id]], "确认转换")) return backTo;
      }
    }, () => [["observations", row.id], ...basis.read().map(b => [b.kind === "material" ? "materials" : "observations", b.id] as const)], [basis.node]);
    mount(convert ? "转换形成方式" : "修复依据缺口", convert ? "预览转换影响" : "修复缺口");
    return;
  }

  const title = el("input", { id: "observation-title", "aria-required": "true" });
  const description = el("textarea", { id: "observation-description", rows: "5" });
  const context = el("textarea", { id: "observation-context", rows: "3" });
  const readTitle = readText(title, row?.title, "");
  const readDescription = readText(description, row?.description);
  const readContext = readText(context, row?.contextAndLimitations);
  const contentType = el("select", { id: "observation-content-type" }, [
    option("", "未填写"), ...CONTENT_TYPES.map(value => option(value, contentLabels[value])),
  ]);
  contentType.value = row?.contentType ?? "";
  const formation = el("select", { id: "observation-formation" }, [
    option("primary", formationLabels.primary), option("derived", formationLabels.derived),
  ]);
  formation.value = row?.formation ?? "primary";
  formation.disabled = !!row || !!preset;
  const time = timeEditor(row?.occurredOrApplicable, "发生时间或适用时期");
  const originalPeople = row ? graph.personIds(row.id) : [];
  const people = personPicker(originalPeople);
  const candidates = preset?.personIds.map(value => store.getPerson(value)?.name).filter(Boolean);
  const primary = basisFields(row ? graph.directMaterials(row.id).map(edge => ({ kind: "material", id: edge.materialId, locator: edge.locator }))
    : preset ? [{ kind: "material", id: preset.id }] : [], id, () => [...people.selected][0] ?? null).build("primary");
  const derived = basisFields(row ? graph.directBases(row.id).map(edge => ({ kind: "observation", id: edge.toObservationId, note: edge.note }))
    : [], id, () => null).build("derived");
  function update() {
    primary.node.hidden = formation.value !== "primary";
    derived.node.hidden = formation.value !== "derived";
  }
  formation.onchange = update;
  update();
  form.append(
    editorSection("观察内容", labeled("标题（必填）", title), labeled("描述", description), labeled("内容类型", contentType)),
    editorSection("直接依据", labeled("形成方式", formation), primary.node, derived.node,
      ...(row ? [el("p", { class: "hint" }, ["解除依据或转换形成方式请使用详情页的影响预览。"])] : [])),
    el("details", { class: "editor-section" }, [
      el("summary", {}, ["人物、时间与情境（可选）"]),
      ...(candidates?.length ? [el("p", { class: "hint" }, ["材料相关人物：" + candidates.join("、") + "。请确认后选择。"])] : []),
      people.node, time.node, labeled("情境与限制", context),
    ]),
  );
  const values = () => ({
    title: readTitle(), description: readDescription(), contextAndLimitations: readContext(),
    contentType: (contentType.value || undefined) as Observation["contentType"],
    formation: formation.value as Formation, personIds: [...people.selected], occurredOrApplicable: time.read(),
    bases: formation.value === "primary" ? primary.read() : derived.read(),
  });
  bindEditor(form, values, async () => {
    const { bases, formation: kind, ...input } = values();
    if (!input.title.trim()) { errors.show("请填写标题。", title); return; }
    if (!row && !bases.length) { errors.show("请至少选择一条直接依据。"); return; }
    const version = activeEditorVersion()!;
    if (row) {
      if (await store.updateObservation(row.id, input, version, bases)) return backTo;
    } else {
      const created = await store.addObservation({ ...input, formation: kind, bases }, version);
      if (created) return observationPath(created.id);
    }
  }, () => [["observations", id], ["materials", preset?.id],
    ...[...new Set([...originalPeople, ...people.selected])].map(value => ["people", value] as const),
    ...[...primary.read(), ...derived.read()].map(b => [b.kind === "material" ? "materials" : "observations", b.id] as const),
  ], [people.node, primary.node, derived.node, formation]);
  mount(row ? "编辑观察" : "新建观察", row ? "保存" : "保存观察");
}
