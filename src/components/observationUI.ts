import { el } from "../utils/dom";
import { store } from "../store";
import type { ObservationSummary } from "../core/observationGraph";
import type { Observation } from "../types/materialObservation";

export const contentLabels: Record<NonNullable<Observation["contentType"]>, string> = {
  behavior: "行为", pattern: "模式", opinion: "观点", preference: "偏好", emotion: "情绪",
  selfAssessment: "自我评价", other: "其他", unclassified: "未分类",
};
export const formationLabels = { primary: "基础观察", derived: "综合观察" } as const;
export const integrityLabels = { complete: "依据齐全", partial: "依据不完整", missing: "依据缺失" } as const;
export const observationPath = (id: string) => "/observations/" + encodeURIComponent(id);

export function observationStatus(summary: ObservationSummary | undefined) {
  return el("span", { class: "observation-status" }, [
    el("span", { class: "tag-chip", "data-integrity": summary?.integrity ?? "missing" },
      [integrityLabels[summary?.integrity ?? "missing"]]),
    ...(summary?.needsReview ? [el("span", { class: "tag-chip observation-review" }, ["待复核"])] : []),
  ]);
}

export function observationLink(id: string) {
  return el("a", { class: "detail-link", href: "#" + observationPath(id) }, [store.observations().get(id)?.title ?? "观察已不可用"]);
}

export function materialTabs(active: "materials" | "observations") {
  return el("nav", { class: "archive-tabs", "aria-label": "材料库视图" }, [
    el("a", { class: "btn", href: "#/materials", ...(active === "materials" ? { "aria-current": "page" } : {}) }, ["原始材料"]),
    el("a", { class: "btn", href: "#/observations", ...(active === "observations" ? { "aria-current": "page" } : {}) }, ["观察记录"]),
  ]);
}

export function relatedObservationSection(ids: readonly string[], title = "相关观察", actions: Node[] = []) {
  const graph = store.observations();
  const items = el("ul", { class: "observation-links" });
  let start = 0;
  const next = el("button", { class: "btn", type: "button" }, ["显示更多相关观察"]);
  function showNext() {
    const end = Math.min(start + 20, ids.length);
    for (; start < end; start++) {
      const id = ids[start];
      items.append(el("li", {}, [observationLink(id), observationStatus(graph.summary(id))]));
    }
    next.hidden = start === ids.length;
  }
  next.onclick = showNext;
  showNext();
  return el("section", { class: "archive-panel observation-related" }, [
    el("h3", {}, [title]),
    ...(actions.length ? [el("div", { class: "editor-inline-actions" }, actions)] : []),
    ...(ids.length ? [items, next] : [el("p", { class: "archive-empty" }, ["暂无关联观察。"])]),
  ]);
}
