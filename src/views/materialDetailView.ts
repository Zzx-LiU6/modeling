import { relatedObservationSection } from "../components/observationUI";
import { materialSources } from "../core/materialSources";
import { relationName, renderSourceFacts } from "../components/materialSources";
import { store } from "../store";
import { navigate } from "../router";
import { el, clear } from "../utils/dom";
import { viewState } from "../navigation";
import { renderLayout } from "../components/layout";
import { renderCompactAnalysisCard } from "../components/analysisCard";
import { formatCalendarDate } from "../utils/date";
import { showModal } from "../components/modal";

export function renderMaterialDetail(
  container: HTMLElement,
  materialId: string
): void {
  clear(container);
  const material = store.getMaterial(materialId);
  if (!material) {
    const nf = el("div", { class: "empty-state" }, ["未找到该材料。"]);
    container.appendChild(
      renderLayout({
        title: "未找到",
        showBack: true,
        backTo: "/materials",
        content: nf,
      })
    );
    return;
  }

  const analyses = store.getAnalysesForMaterial(materialId);
  const { provenance, relations } = materialSources(store.editorVersion().data, materialId);
  const relatedPeople = store.getPersonsForMaterial(materialId);

  const state = viewState("reading", () => ({ focused: false }));
  const content = el("div", { class: "view-material-detail", "data-focused": String(state.focused) });

  /* ------- 页头 ------- */
  const head = el("section", { class: "material-head" });

  const actions = el("div", { class: "material-actions" });
  const addBtn = el(
    "button",
    { class: "btn btn-primary btn-add-analysis", type: "button" },
    ["＋ 新建研究"]
  );
  addBtn.addEventListener("click", () =>
    navigate(`/materials/${encodeURIComponent(materialId)}/add-analysis`)
  );
  actions.appendChild(addBtn);

  const editBtn = el("button", { class: "btn", type: "button" }, [
    "编辑材料",
  ]);
  editBtn.addEventListener("click", () =>
    navigate(`/materials/${encodeURIComponent(materialId)}/edit`)
  );
  actions.appendChild(editBtn);

  const delBtn = el(
    "button",
    { class: "btn-text-danger", type: "button" },
    ["删除材料"]
  );
  delBtn.addEventListener("click", () => {
    const preview = store.previewObservationChange({ kind: "deleteMaterial", id: materialId });
    if (!preview) return;
    const count = analyses.length;
    const extra =
      count > 0
        ? `\n将从 ${count} 条引用它的研究中移除这份材料。研究本身会保留。`
        : "";
    const affected = preview.sourceRelations.map(row => {
      const other = store.getMaterial(row.fromMaterialId === materialId ? row.toMaterialId : row.fromMaterialId);
      return relationName(row.kind) + " · " + (other?.title ?? "");
    });
    const sourceImpact = [
      ...(provenance ? ["将移除这份材料的来源信息。"] : []),
      ...(affected.length ? ["将解除 " + affected.length + " 条来源关系，关联材料会保留：", ...affected] : []),
    ].join("\n");
    const integrityLabels = { complete: "依据齐全", partial: "依据不完整", missing: "依据缺失" };
    const observationImpact = preview.observations.map(row => {
      const kind = row.formation === "primary" ? "基础观察" : "综合观察";
      const result = row.after ? integrityLabels[row.after.integrity] + (row.after.needsReview ? "、待复核" : "") : "";
      return kind + "《" + row.title + "》" + (result ? " · " + result : "");
    });
    const studyImpact = preview.researchIds
      .map(id => "《" + (store.getAnalysis(id)?.title || "未命名研究") + "》");
    const graphImpact = observationImpact.length ? [
      "受影响的观察会保留：", ...observationImpact,
      ...(studyImpact.length ? ["受影响的研究会保留：" + studyImpact.join("、")] : []),
    ].join("\n") : "";
    showModal({
      title: "删除材料",
      operation: "delete",
      targets: [
        ["materials", materialId],
        ...relations.map(row => ["materials", row.fromMaterialId === materialId ? row.toMaterialId : row.fromMaterialId] as const),
        ...preview.researchIds.map(id => ["analyses", id] as const),
        ...preview.observations.map(row => ["observations", row.id] as const),
      ],
      message: `将永久删除《${material.title}》。${extra}` + (sourceImpact ? "\n" + sourceImpact : "") + (graphImpact ? "\n" + graphImpact : ""),
      confirmText: "删除",
      danger: true,
      onConfirm: async stillHere => {
        if (!await store.confirmObservationChange(preview)) return;
        if (!stillHere()) { store.setSuccess(`已保存。已删除材料《${material.title}》。`); return; }
        navigate("/materials");
      },
    });
  });
  actions.appendChild(delBtn);
  head.appendChild(actions);
  content.appendChild(head);

  const index = el("section", { class: "material-meta", "aria-label": "材料信息" });
  const facts = el("dl", { class: "detail-facts" }, [
    el("dt", {}, ["历史来源说明"]), el("dd", {}, [material.source || "未填写"]),
    el("dt", {}, ["历史发生日期"]), el("dd", {}, [material.date ? el("time", { datetime: material.date }, [formatCalendarDate(material.date)]) : "未记录"]),
  ]);
  const people = el("dd", { class: "detail-chips" });
  for (const person of relatedPeople) {
    people.append(el("a", { class: "detail-link", href: `#/person/${encodeURIComponent(person.id)}` }, [person.name]));
  }
  if (!people.childElementCount) people.textContent = "未关联人物";
  const tags = el("dd", { class: "detail-chips" }, material.tags.map(tag => el("span", { class: "tag-chip" }, [tag])));
  if (!tags.childElementCount) tags.textContent = "暂无标签";
  facts.append(el("dt", {}, ["相关人物"]), people, el("dt", {}, ["标签"]), tags);
  index.append(facts);

  const panel = el("article", { class: "archive-panel material-original" }, [
    el("h3", {}, ["原始记录"]),
    el("pre", { class: "material-panel-content" }, [material.content]),
  ]);

  const sources = el("section", { class: "archive-panel source-detail" }, [
    el("h3", {}, ["来源与形成时间"]), renderSourceFacts(provenance),
  ]);
  const groups = [
    { label: "上游来源", rows: relations.filter(row => row.kind !== "related" && row.fromMaterialId === materialId) },
    { label: "下游派生材料", rows: relations.filter(row => row.kind !== "related" && row.toMaterialId === materialId) },
    { label: "其他关联", rows: relations.filter(row => row.kind === "related") },
  ];
  for (const group of groups) {
    if (!group.rows.length) continue;
    const items = group.rows.flatMap(row => {
      const other = store.getMaterial(row.fromMaterialId === materialId ? row.toMaterialId : row.fromMaterialId);
      if (!other) return [];
      return [el("li", {}, [
        el("span", {}, [relationName(row.kind) + " · "]),
        el("a", { class: "detail-link", href: "#/materials/" + encodeURIComponent(other.id) }, [other.title]),
        ...(row.note ? [el("p", { class: "source-note" }, [row.note])] : []),
      ])];
    });
    sources.append(el("h4", {}, [group.label]), el("ul", { class: "source-links" }, items));
  }

  /* ------- 引用这份材料的研究 ------- */
  const analysisSection = el("section", { class: "material-analyses archive-panel" });
  const sectionHead = el("div", { class: "section-head" });
  sectionHead.appendChild(el("h3", {}, ["引用这份材料的研究"]));
  sectionHead.appendChild(
    el("span", { class: "section-count" }, [String(analyses.length)])
  );
  analysisSection.appendChild(sectionHead);

  if (analyses.length === 0) {
    analysisSection.appendChild(
      el("div", { class: "empty-soft" }, [
        "还没有研究引用这份材料。点「＋ 新建研究」开始。",
      ])
    );
  } else {
    for (const a of analyses) {
      analysisSection.appendChild(
        renderCompactAnalysisCard(a, { reference: true })
      );
    }
  }
  analysisSection.classList.add("reading-aside");
  const ids = store.observations().usesOfMaterial(materialId).map(edge => edge.observationId);
  const observationSection = relatedObservationSection(ids, "相关基础观察", [
    el("a", { class: "btn", href: "#/observations/new?material=" + encodeURIComponent(materialId) }, ["＋ 创建基础观察"]),
    el("a", { class: "btn", href: "#/observations/new?attach=" + encodeURIComponent(materialId) }, ["关联已有基础观察"]),
  ]);
  observationSection.classList.add("reading-aside");
  content.append(el("div", { class: "detail-stack material-reading" }, [index, panel, sources, observationSection, analysisSection]));
  const label = () => state.focused ? "退出专注" : "专注阅读";
  const layout = renderLayout({
    title: material.title,
    titleClass: "material-title",
    subtitle: "材料详情",
    showBack: true,
    backTo: "/materials",
    content,
    headerAction: {
      label: label(),
      onClick: () => {
        state.focused = !state.focused;
        content.dataset.focused = String(state.focused);
        readingButton.textContent = readingButton.title = label();
      },
    },
  });
  const readingButton = layout.querySelector<HTMLButtonElement>(".app-header .btn-primary")!;
  container.append(layout);
}
