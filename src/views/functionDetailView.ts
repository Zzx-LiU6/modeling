import { store } from "../store";
import { el, clear } from "../utils/dom";
import {
  COGNITIVE_FUNCTIONS,
  FUNCTION_DESCRIPTIONS,
  CONFIDENCE_LABELS,
  EVIDENCE_LEVEL_LABELS,
  TENDENCY_LABELS,
  DIRECTION_LABELS,
  STRENGTH_LABELS,
  type CognitiveFunction,
} from "../types/enums";
import { computeFunctionModel } from "../core/calculations";
import { renderLayout } from "../components/layout";
import { formatDateTime } from "../utils/date";
import { navigate } from "../router";

export function renderFunctionDetail(
  container: HTMLElement,
  personId: string,
  fn: string
): void {
  clear(container);
  const person = store.getPerson(personId);
  if (!person || !COGNITIVE_FUNCTIONS.includes(fn as CognitiveFunction)) {
    const nf = el("div", { class: "empty-state" }, ["未找到。"]);
    container.appendChild(
      renderLayout({
        title: "未找到",
        showBack: true,
        backTo: "/people",
        content: nf,
      })
    );
    return;
  }
  const cogFn = fn as CognitiveFunction;
  const personAnalyses = store.getAnalysesForPerson(personId);
  const model = computeFunctionModel(cogFn, personAnalyses);

  const content = el("div", { class: "view-function-detail" });

  const header = el("section", { class: "function-header archive-panel" });
  header.appendChild(
    el("h2", {}, [`${cogFn} · ${FUNCTION_DESCRIPTIONS[cogFn]}`])
  );

  const stats = el("dl", { class: "function-stats" });
  stats.appendChild(
    statItem("综合倾向", TENDENCY_LABELS[model.overallTendency])
  );
  stats.appendChild(
    statItem("支持置信度", CONFIDENCE_LABELS[model.confidenceLabel])
  );
  stats.appendChild(
    statItem("证据充分度", EVIDENCE_LEVEL_LABELS[model.evidenceLevel])
  );
  const breakdown = el("dl", { class: "function-breakdown" });
  breakdown.appendChild(statItem("支持证据", `${model.supportCount} 条`));
  breakdown.appendChild(statItem("反向证据", `${model.againstCount} 条`));
  breakdown.appendChild(statItem("支持权重", String(model.supportWeight)));
  breakdown.appendChild(statItem("反向权重", String(model.againstWeight)));
  breakdown.appendChild(statItem("净权重", String(model.netWeight)));
  breakdown.appendChild(statItem("支持分", String(model.confidenceScore)));
  header.append(el("a", { class: "btn", href: `#/person/${encodeURIComponent(personId)}/new-research?evidence=${cogFn}` },
    [`＋ 添加 ${cogFn} 证据`]));
  header.append(stats, el("p", { class: "note" }, ["结果基于当前人工记录的证据，不能作为经过验证的人格测量结论。"]),
    el("details", { class: "calculation-details" }, [el("summary", {}, ["查看计算明细"]), breakdown]));

  if (model.overallTendency === "balanced") {
    header.appendChild(
      el("p", { class: "note" }, [
        "支持与反证同时存在，当前模型暂不稳定。",
      ])
    );
  } else if (model.totalWeight === 0) {
    header.appendChild(el("p", { class: "note" }, ["暂无相关证据。"]));
  }
  content.appendChild(header);

  const related = personAnalyses.flatMap(study => study.evidence.filter(e => e.function === cogFn)
    .map(evidence => ({ study, evidence })))
    .sort((a, b) => Date.parse(b.study.updatedAt) - Date.parse(a.study.updatedAt));
  const evidenceSections = el("div", { class: "detail-columns function-evidence-columns" });
  for (const [direction, label] of [["support", "支持证据"], ["against", "反向证据"]] as const) {
    const group = related.filter(row => row.evidence.direction === direction);
    const section = el("section", { class: "archive-panel", "aria-label": label }, [
      el("div", { class: "section-head" }, [el("h3", {}, [label]), el("span", { class: "section-count" }, [String(group.length)])]),
    ]);
    if (!group.length) section.append(el("p", { class: "archive-empty" }, ["暂无证据。"]));
    const list = el("ul", { class: "related-list" });
    for (const { study, evidence } of group) {
      const title = el("button", { class: "btn-link related-title", type: "button" }, [study.title || "未命名研究"]);
      title.onclick = () => navigate(`/analysis/${encodeURIComponent(study.id)}`);
      const card = el("li", { class: "related-item" }, [
        title,
        el("div", { class: `tag tag-${evidence.direction}` }, [
          `${DIRECTION_LABELS[evidence.direction]} · 强度 ${evidence.strength}（${STRENGTH_LABELS[evidence.strength]}）`,
        ]),
        el("p", { class: "related-reasoning" }, [evidence.reasoning ? "判断理由 · " + evidence.reasoning : "未填写判断理由。"]),
        el("p", { class: "archive-empty" }, [
          study.materialIds.length ? `${study.materialIds.length} 份关联材料` : "无关联材料",
          " · 更新于 " + formatDateTime(study.updatedAt),
        ]),
      ]);
      list.append(card);
    }
    if (group.length) section.append(list);
    evidenceSections.append(section);
  }
  content.append(evidenceSections);

  container.appendChild(
    renderLayout({
      title: `${person.name} · ${cogFn}`,
      showBack: true,
      backTo: `/person/${encodeURIComponent(personId)}`,
      content,
    })
  );
}

function statItem(label: string, value: string): HTMLElement {
  const item = el("div", { class: "stat-item" });
  item.appendChild(el("dt", { class: "stat-label" }, [label]));
  item.appendChild(el("dd", { class: "stat-value" }, [value]));
  return item;
}