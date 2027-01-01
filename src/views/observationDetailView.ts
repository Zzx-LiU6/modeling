import { store } from "../store";
import { clear, el } from "../utils/dom";
import { navigate } from "../router";
import { pageContext } from "../navigation";
import { renderLayout } from "../components/layout";
import { contentLabels, formationLabels, observationLink, observationPath, observationStatus } from "../components/observationUI";
import { confirmObservationAction } from "../components/observationConfirmation";
import { formatFormation } from "../components/materialSources";
import { showModal } from "../components/modal";
import { isRoutableGapId } from "../core/v8";
import type { Basis } from "../core/observationMutations";
import { missingObservation } from "./observationFormView";

const action = (title: string, path: string) => el("a", { class: "btn", href: "#" + path }, [title]);

function button(label: string, handler: () => void) {
  const node = el("button", { type: "button", class: "btn", "aria-label": label }, [label]);
  node.onclick = handler;
  return node;
}

function list(items: Node[]) {
  return el("ul", { class: "observation-links" }, items.map(item => el("li", {}, [item])));
}

function materialLink(id: string) {
  return el("a", { href: "#/materials/" + encodeURIComponent(id), class: "detail-link" }, [store.getMaterial(id)?.title ?? "材料已不可用"]);
}

export function renderObservationDetail(container: HTMLElement, id: string) {
  clear(container);
  const graph = store.observations();
  const row = graph.get(id);
  if (!row) { missingObservation(container); return; }
  const path = observationPath(id);
  const originalVersion = store.editorVersion();
  const info = el("section", { class: "archive-panel observation-reading" }, [
    el("h2", {}, ["观察记录"]),
    el("p", {}, [formationLabels[row.formation] + " · " + (row.contentType ? contentLabels[row.contentType] : "未填写内容类型")]),
    ...(row.description ? [el("p", { class: "observation-text" }, [row.description])] : []),
    ...(row.occurredOrApplicable ? [el("p", {}, ["发生时间或适用时期 · " + formatFormation(row.occurredOrApplicable)])] : []),
    ...(row.contextAndLimitations ? [el("div", {}, [el("h3", {}, ["情境与限制"]), el("p", { class: "observation-text" }, [row.contextAndLimitations])])] : []),
    ...(graph.personIds(id).length ? [el("h3", {}, ["相关人物"]), list(graph.personIds(id).map(personId =>
      el("a", { href: "#/person/" + encodeURIComponent(personId) }, [store.getPerson(personId)?.name ?? "人物已不可用"])))] : []),
  ]);
  const materialEdges = graph.directMaterials(id);
  const observationEdges = graph.directBases(id);
  const directly = el("section", { class: "archive-panel observation-basis" }, [
    el("h2", {}, [row.formation === "primary" ? "直接材料依据" : "直接依据观察"]),
    observationStatus(graph.summary(id)),
    el("p", { class: "hint" }, ["依据齐全只表示来源链路完整。请自行核对内容真实性。"]),
    el("p", {}, [`直接依据 ${materialEdges.length + observationEdges.length} 条`]),
  ]);

  function basisRow(basis: Basis, link: Node, text: string | undefined, needsReview?: true) {
    const title = basis.kind === "material" ? store.getMaterial(basis.id)?.title : graph.get(basis.id)?.title;
    const label = title ?? "依据";
    const targets = [["observations", id], [basis.kind === "material" ? "materials" : "observations", basis.id]] as const;
    const unlink = button("解除依据：" + label, async () => {
      const preview = store.previewObservationChange({ kind: "unlinkBasis", id, basis });
      if (preview) await confirmObservationAction("确认解除依据", preview, [...targets], "解除并记录缺口");
    });
    const review = button("确认复核：" + label, () => showModal({
      title: "确认依据复核", message: `确认已核对《${label}》的当前内容及引用位置？`,
      operation: "link", targets: [...targets], confirmText: "确认复核",
      onConfirm: () => store.acknowledgeObservationBasis(id, basis, originalVersion),
    }));
    return el("div", { class: "observation-edge" }, [
      link, ...(text ? [el("p", { class: "observation-text" }, [basis.kind === "material" ? "原文定位 · " : "依据备注 · ", text])] : []),
      el("div", { class: "editor-inline-actions" }, [unlink, ...(needsReview ? [el("span", { class: "observation-review" }, ["此边待复核"]), review] : [])]),
    ]);
  }
  directly.append(list([
    ...materialEdges.map(edge => basisRow({ kind: "material", id: edge.materialId }, materialLink(edge.materialId), edge.locator, edge.needsReview)),
    ...observationEdges.map(edge => basisRow({ kind: "observation", id: edge.toObservationId }, observationLink(edge.toObservationId), edge.note, edge.needsReview)),
  ]), action(row.formation === "primary" ? "添加材料依据或修改定位" : "添加依据观察或修改备注", path + "/edit"));
  if (row.basisGaps?.length) {
    directly.append(el("h3", {}, ["直接依据缺口"]), list(row.basisGaps.map(gap => {
      if (!isRoutableGapId(gap.gapId)) {
        return el("p", { class: "hint" }, ["此缺口的标识无法生成修复链接。请核对原始备份。"]);
      }
      return el("div", {}, [
        el("p", {}, [(gap.cause === "targetDeleted" ? "依据已删除" : "已解除依据") + " · " + gap.recordedAt.slice(0, 10)]),
        el("div", { class: "editor-inline-actions" }, [
          action("修复此缺口", path + "/edit?repair=" + encodeURIComponent(gap.gapId)),
          ...(graph.hasUsableBasis(id) ? [button("缩小依据范围", async () => {
            const preview = store.previewObservationChange({ kind: "closeGap", id, gapId: gap.gapId });
            if (preview) await confirmObservationAction("确认缩小依据范围", preview, [["observations", id]], "确认缩小范围");
          })] : []),
        ]),
      ]);
    })));
  }

  const trace = el("details", { class: "archive-panel observation-trace" }, [el("summary", {}, ["展开底层材料追溯"])]);
  trace.ontoggle = () => {
    if (!trace.open || trace.childElementCount > 1) return;
    const result = graph.trace(id);
    trace.append(el("p", {}, [`去重后的底层基础观察 ${result.primaryObservationIds.size} 条 · 底层材料 ${result.materialIds.size} 份`]));
    trace.append(pagedLinks([...result.primaryObservationIds], observationLink),
      pagedLinks([...result.materialIds], materialLink));
    if (result.derivations.length) {
      const edges = el("details", {}, [el("summary", {}, [`查看归纳路径中的关系（${result.derivations.length} 条）`])]);
      edges.ontoggle = () => {
        if (!edges.open || edges.childElementCount > 1) return;
        edges.append(pagedLinks(result.derivations, edge => el("span", {}, [
          observationLink(edge.fromObservationId), " 归纳自 ", observationLink(edge.toObservationId),
        ])));
      };
      trace.append(edges);
    }
  };

  const descendants = el("details", { class: "archive-panel" }, [el("summary", {}, ["下游综合观察"])]);
  descendants.ontoggle = () => {
    if (descendants.open && descendants.childElementCount === 1) {
      const downstream = graph.downstream(id);
      descendants.append(el("p", { class: "hint" }, [`共 ${downstream.observationIds.size} 条下游观察`]),
        pagedLinks([...downstream.observationIds], observationLink));
    }
  };
  const relations = el("details", { class: "archive-panel" }, [el("summary", {}, ["可能重复及相关观察"]),
    el("p", { class: "hint" }, ["可能重复是人工提示。系统不会自动合并观察。"]),
    el("div", { class: "editor-inline-actions" }, [action("标记可能重复", path + "/edit?relation=possiblyDuplicate"), action("建立相关观察", path + "/edit?relation=related")]),
    list(graph.relations(id).map(edge => {
      const other = edge.fromObservationId === id ? edge.toObservationId : edge.fromObservationId;
      const kind = edge.kind === "possiblyDuplicate" ? "possiblyDuplicate" : "related";
      const label = kind === "related" ? "相关观察" : "可能重复";
      return el("div", { class: "observation-edge" }, [
        el("span", {}, [label + " · ", observationLink(other)]), ...(edge.note ? [el("p", { class: "observation-text" }, [edge.note])] : []),
        button("解除" + label, () => showModal({
          title: "确认解除" + label, message: "只移除这条人工标记，两条观察仍保留。", operation: "unlink",
          targets: [["observations", id], ["observations", other]],
          onConfirm: () => store.editObservationHint(id, other, kind, "remove", originalVersion),
        })),
      ]);
    })),
  ]);
  const researchIds = graph.researchReferences(id);
  const research = el("section", { class: "archive-panel" }, [
    el("h2", {}, ["引用此观察的研究"]),
    ...(researchIds.length ? [pagedLinks(researchIds, key => el("a", { href: "#/analysis/" + encodeURIComponent(key) },
      [store.getAnalysis(key)?.title || "未命名研究"]))] : [el("p", { class: "archive-empty" }, ["暂无直接引用。"])]),
  ]);
  const advanced = el("details", { class: "archive-panel" }, [
    el("summary", {}, ["高级操作"]),
    el("div", { class: "editor-inline-actions" }, [
      action("转换形成方式", path + "/edit?convert=1"),
      button("删除观察", async () => {
        const origin = pageContext();
        const preview = store.previewObservationChange({ kind: "deleteObservation", id });
        if (!preview || !await confirmObservationAction("确认删除观察", preview, [["observations", id]], "删除观察")) return;
        if (origin.sameVisit()) navigate("/observations");
        else store.setSuccess(`已保存。已删除观察《${row.title}》。`);
      }),
    ]),
  ]);
  container.append(renderLayout({ title: row.title, showBack: true, backTo: "/observations",
    titleClass: "material-title",
    content: el("div", { class: "detail-stack observation-detail" }, [
      el("div", { class: "editor-inline-actions" }, [action("编辑观察", path + "/edit")]),
      info, directly, trace, descendants, relations, research, advanced,
    ]),
  }));
}

function pagedLinks<T>(items: readonly T[], render: (item: T) => Node) {
  const rows = el("ul", { class: "observation-links" });
  let start = 0;
  const next = button("显示更多", append);
  function append() {
    const end = Math.min(start + 20, items.length);
    for (; start < end; start++) rows.append(el("li", {}, [render(items[start])]));
    if (start === items.length) next.hidden = true;
  }
  append();
  return el("div", {}, [rows, next]);
}
