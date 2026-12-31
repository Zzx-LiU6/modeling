import { store } from "../store";
import type { Observation } from "../types/materialObservation";
import { clear, el } from "../utils/dom";
import { renderLayout } from "../components/layout";
import { renderLibrary } from "../components/library";
import { contentLabels, formationLabels, materialTabs, observationLink, observationStatus } from "../components/observationUI";
import { recordSorts } from "../utils/librarySort";

export function renderObservationLibrary(container: HTMLElement) {
  clear(container);
  const graph = store.observations();
  const people = new Map(store.getPeople().map(p => [p.id, p.name]));
  const library = renderLibrary<Readonly<Observation>>({
    items: [...graph.all()], searchLabel: "搜索观察标题或描述", sort: recordSorts(),
    filters: [
      { key: "people", label: "相关人物", options: [...people], searchable: true },
      { key: "content", label: "内容类型", options: [["", "未填写"], ...Object.entries(contentLabels)] },
      { key: "formation", label: "形成方式", options: Object.entries(formationLabels) },
    ],
    search: row => [row.title, row.description],
    matches: (row, selection) => selection.all("people", graph.personIds(row.id))
      && selection.any("content", row.contentType ?? "") && selection.any("formation", row.formation),
    card: (row, date) => {
      const direct = row.formation === "primary" ? graph.directMaterials(row.id).length : graph.directBases(row.id).length;
      const names = graph.personIds(row.id).map(id => people.get(id)).filter(Boolean).join("、");
      return el("li", { class: "archive-panel observation-row" }, [
        el("h3", {}, [observationLink(row.id)]),
        el("p", { class: "hint" }, [`${formationLabels[row.formation]} · ${row.contentType ? contentLabels[row.contentType] : "未填写内容类型"} · 直接依据 ${direct} 条`]),
        ...(names ? [el("p", {}, [names])] : []),
        el("div", { class: "observation-row-meta" }, [observationStatus(graph.summary(row.id)), el("small", {}, [date])]),
      ]);
    },
    listClass: "observation-list", unit: "条观察", empty: "暂无观察记录。",
  });
  container.append(renderLayout({ title: "观察记录", contextualBack: true, backTo: "/materials", content:
    el("div", { class: "detail-stack" }, [
      materialTabs("observations"), el("div", { class: "library-top" }, [
        el("a", { href: "#/observations/new", class: "btn btn-primary" }, ["＋ 新建观察"]),
      ]), library,
    ]) }));
}
