import { relatedObservationSection } from "../components/observationUI";
import { store } from "../store";
import { navigate } from "../router";
import { el, clear } from "../utils/dom";
import { formatCalendarDate, formatDateTime } from "../utils/date";
import { DIRECTION_LABELS, STRENGTH_LABELS, FUNCTION_DESCRIPTIONS } from "../types/enums";
import { renderLayout } from "../components/layout";
import { showModal } from "../components/modal";

export function renderResearchDetail(
  container: HTMLElement,
  analysisId: string
): void {
  clear(container);
  const analysis = store.getAnalysis(analysisId);
  if (!analysis) {
    const nf = el("div", { class: "empty-state" }, ["未找到该研究。"]);
    container.appendChild(
      renderLayout({
        title: "未找到",
        showBack: true,
        backTo: "/research",
        content: nf,
      })
    );
    return;
  }

  const content = el("div", { class: "view-research-detail" });

  /* 头部 */
  const head = el("div", { class: "research-detail-head" });

  const meta = el("div", { class: "research-detail-meta" });
  const subject = el("div", { class: "research-subject" }, [el("span", {}, ["研究对象"])]);
  if (analysis.subjectPersonId) {
    const person = store.getPerson(analysis.subjectPersonId);
    const link = el(
      "button",
      { type: "button", class: "rn-subject-link" },
      [person?.name ?? analysis.subjectLabel]
    );
    link.addEventListener("click", () =>
      navigate(`/person/${encodeURIComponent(analysis.subjectPersonId!)}`)
    );
    subject.appendChild(link);
  } else {
    subject.appendChild(
      el("span", { class: "rn-subject-missing" }, [
        `原人物：${analysis.subjectLabel}（已删除）`,
      ])
    );
  }
  meta.appendChild(
    el("span", {}, [`更新于 ${formatDateTime(analysis.updatedAt)}`])
  );
  head.append(subject, meta);

  const actions = el("div", { class: "research-detail-actions" });
  const editBtn = el("button", { class: "btn", type: "button" }, ["编辑研究"]);
  editBtn.addEventListener("click", () =>
    navigate(`/analysis/${encodeURIComponent(analysisId)}/edit`)
  );
  actions.appendChild(editBtn);

  const delBtn = el(
    "button",
    { class: "btn-text-danger", type: "button" },
    ["删除研究"]
  );
  delBtn.addEventListener("click", () => {
    showModal({
      title: "删除研究",
      operation: "delete", targets: [["analyses", analysisId]],
      message: `将删除《${analysis.title || "未命名研究"}》（${analysis.subjectLabel}）。引用的材料本身不受影响。`,
      confirmText: "删除",
      danger: true,
      onConfirm: async stillHere => {
        if (!await store.deleteAnalysis(analysisId)) return;
        if (!stillHere()) { store.setSuccess(`已保存。已删除研究《${analysis.title || "未命名研究"}》。`); return; }
        if (analysis.subjectPersonId) {
          navigate(`/person/${encodeURIComponent(analysis.subjectPersonId)}`);
        } else {
          navigate("/");
        }
      },
    });
  });
  actions.appendChild(delBtn);
  head.appendChild(actions);
  content.appendChild(head);
  const primary = el("div", { class: "detail-stack" });
  const secondary = el("aside", { class: "detail-stack", "aria-label": "理论解释" });
  content.append(el("div", { class: "detail-columns" }, [primary, secondary]));

  /* 相关材料 */
  const matSection = el("section", { class: "research-detail-section archive-panel" });
  const matHead = el("div", { class: "section-head" });
  matHead.appendChild(el("h3", {}, ["关联原文"]));
  matHead.appendChild(
    el("span", { class: "section-count" }, [
      String(analysis.materialIds.length),
    ])
  );
  matSection.appendChild(matHead);

  if (analysis.materialIds.length === 0) {
    matSection.appendChild(el("p", { class: "empty" }, ["已无引用材料。"]));
    // Old v1 migrations used the same observation ID in both generated IDs.
    // An empty list may also be intentional. Never recreate an edge on read.
    const prefix = "analysis_migrated_";
    const candidate = analysisId.startsWith(prefix)
      ? store.getMaterial("material_migrated_" + analysisId.slice(prefix.length))
      : undefined;
    if (candidate) {
      const review = el("details", { class: "material-preview" });
      review.appendChild(el("summary", {}, ["核对旧版候选材料 · " + candidate.title]));
      review.appendChild(el("p", {}, [
        "两条记录的旧观察编号相同，也可能是你主动移除的引用。请核对原文后再决定。",
      ]));
      review.appendChild(el("pre", { class: "material-panel-content" }, [candidate.content]));
      const restore = el("button", { type: "button", class: "btn" }, ["关联这份材料"]);
      restore.addEventListener("click", () => showModal({
        title: "确认添加引用",
        operation: "link", targets: [["analyses", analysisId], ["materials", candidate.id]],
        message: `将《${candidate.title}》关联到《${analysis.title || "未命名研究"}》？`,
        confirmText: "确认关联",
        onConfirm: () => store.addMaterialsToAnalysis(analysisId, [candidate.id]),
      }));
      review.appendChild(restore);
      matSection.appendChild(review);
    }
  } else {
    const matList = el("ul", { class: "research-material-list" });
    for (const mid of analysis.materialIds) {
      const m = store.getMaterial(mid);
      if (!m) continue;
      const li = el("li", { class: "research-material-item" });
      const titleBtn = el(
        "button",
        { type: "button", class: "research-material-title" },
        [m.title]
      );
      titleBtn.addEventListener("click", () =>
        navigate(`/materials/${encodeURIComponent(m.id)}`)
      );
      li.appendChild(titleBtn);

      const metaRow = el("div", { class: "research-material-meta" });
      metaRow.appendChild(el("span", {}, [formatCalendarDate(m.date)]));
      if (m.source) metaRow.appendChild(el("span", {}, [m.source]));
      if (m.tags.length > 0) {
        for (const t of m.tags) {
          metaRow.appendChild(el("span", { class: "tag-chip" }, [t]));
        }
      }
      li.appendChild(metaRow);

      const removeBtn = el(
        "button",
        { type: "button", class: "btn-text-unlink research-material-remove", "aria-label": `解除引用：${m.title}` },
        ["解除引用"]
      );
      removeBtn.addEventListener("click", () => showModal({
        title: "解除材料引用",
        operation: "unlink", targets: [["analyses", analysisId], ["materials", m.id]],
        message: `将《${m.title}》从《${analysis.title || "未命名研究"}》（${analysis.subjectLabel}）的引用中移除。材料仍保留在材料库中。`,
        confirmText: "解除引用",
        onConfirm: () => store.removeMaterialFromAnalysis(analysisId, m.id),
      }));
      li.appendChild(removeBtn);
      const preview = el("details", { class: "research-source-preview" }, [
        el("summary", {}, ["预览原文"]),
        el("pre", { class: "material-panel-content" }, [m.content]),
      ]);
      preview.open = analysis.materialIds.length === 1;
      li.append(preview);

      matList.appendChild(li);
    }
    matSection.appendChild(matList);
  }

  const addMatBtn = el(
    "button",
    { type: "button", class: "btn btn-secondary research-add-material" },
    ["＋ 添加相关材料"]
  );
  addMatBtn.addEventListener("click", () =>
    navigate(`/analysis/${encodeURIComponent(analysisId)}/add-materials`)
  );
  matSection.appendChild(addMatBtn);
  primary.appendChild(matSection);
  const observations = store.observations().observationsForResearch(analysisId);
  if (observations.length) primary.append(relatedObservationSection(observations, "引用观察"));

  /* 引用片段 */
  if (analysis.excerpt) {
    const sec = el("section", { class: "research-detail-section archive-panel" });
    sec.appendChild(el("h3", {}, ["摘录"]));
    sec.append(el("p", { class: "archive-empty" }, ["本条摘录为手动记录，尚不支持定位至具体原文片段。"]));
    sec.appendChild(
      el("blockquote", { class: "rn-excerpt" }, [analysis.excerpt])
    );
    primary.appendChild(sec);
  }

  /* 我的观察 */
  if (analysis.interpretation) {
    const obsSection = el("section", { class: "research-detail-section archive-panel" });
    obsSection.appendChild(el("h3", {}, ["我的观察与解释"]));
    obsSection.appendChild(
      el("p", { class: "research-body" }, [analysis.interpretation])
    );
    primary.appendChild(obsSection);
  }

  /* 人物判断 */
  if (analysis.traits.length > 0) {
    const traitSection = el("section", { class: "research-detail-section archive-panel" });
    traitSection.appendChild(el("h3", {}, ["人物特征"]));
    const list = el("div", { class: "rn-traits" });
    for (const t of analysis.traits) {
      const traitEl = el("div", { class: "rn-trait" });
      traitEl.appendChild(el("div", { class: "rn-trait-name" }, [t.name]));
      if (t.description) {
        traitEl.appendChild(
          el("div", { class: "rn-trait-desc" }, [t.description])
        );
      }
      list.appendChild(traitEl);
    }
    traitSection.appendChild(list);
    primary.appendChild(traitSection);
  }

  const theory = el("details", { class: "archive-panel research-theory" }, [el("summary", {}, ["荣格八维分析"])]);
  theory.open = analysis.evidence.length > 0;
  if (!analysis.evidence.length) theory.append(el("p", { class: "archive-empty" }, ["暂无理论证据。"]));
  for (const e of analysis.evidence) {
    const row = el("div", { class: "theory-evidence" }, [
      el("h4", {}, [`${e.function} · ${FUNCTION_DESCRIPTIONS[e.function]}`]),
      el("span", { class: `fn-chip fn-chip-${e.direction}` },
        [`${DIRECTION_LABELS[e.direction]} · ${e.strength}（${STRENGTH_LABELS[e.strength]}）`]),
      el("p", { class: "related-reasoning" }, [e.reasoning || "未填写判断理由。"]),
    ]);
    if (analysis.subjectPersonId) {
      row.append(el("a", { class: "detail-link", href: `#/person/${encodeURIComponent(analysis.subjectPersonId)}/function/${e.function}` },
        ["查看功能详情"]));
    }
    theory.append(row);
  }
  secondary.append(theory);

  /* 空状态提示：完全没有内容时，给一句柔和的引导 */
  const hasAnyContent =
    analysis.interpretation ||
    analysis.excerpt ||
    analysis.traits.length > 0 ||
    analysis.evidence.length > 0;
  if (!hasAnyContent) {
    const references = [
      ...(analysis.materialIds.length ? ["直接材料"] : []),
      ...(observations.length ? ["观察引用"] : []),
    ];
    primary.appendChild(el("p", { class: "research-detail-hint" }, [
      references.length ? `已保存${references.join("和")}，尚未记录认知功能证据。` : "此研究尚无来源关联或认知功能证据。",
      "可在「编辑研究」中补充笔记或判断。",
    ]));
  }

  /* 时间 */
  content.appendChild(
    el("p", { class: "research-detail-time" }, [
      `记录于 ${formatDateTime(analysis.createdAt)}`,
    ])
  );

  container.appendChild(
    renderLayout({
      title: analysis.title || "未命名研究",
      titleClass: "research-detail-title",
      subtitle: "研究详情",
      showBack: true,
      backTo: "/research",
      content,
    })
  );
}