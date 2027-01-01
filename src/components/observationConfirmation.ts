import { store, type ObservationChangePreview } from "../store";
import { pageContext, type DraftDependency } from "../navigation";
import { showModal } from "./modal";
import { integrityLabels } from "./observationUI";
import { el } from "../utils/dom";
import { formatDateTime } from "../utils/date";

export function confirmObservationAction(
  title: string, preview: ObservationChangePreview, targets: DraftDependency[], verb: string,
): Promise<boolean> {
  const graph = store.observations();
  const observations = preview.observations.map(row =>
    "《" + row.title + "》 · " + (row.after ? integrityLabels[row.after.integrity] + (row.after.needsReview ? "、待复核" : "") : "将删除"));
  const studies = preview.researchIds.map(id => ({ id, row: store.getAnalysis(id) }));
  const titleCounts = new Map<string, number>();
  const titleOf = (row: ReturnType<typeof store.getAnalysis>) => row?.title || "未命名研究";
  for (const { row } of studies) {
    const title = titleOf(row);
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  }
  const descriptions = new Map(studies.map(({ id, row }) => {
    const title = titleOf(row);
    const context = (titleCounts.get(title) ?? 0) > 1 && row
      ? ` · ${row.subjectLabel} · 更新 ${formatDateTime(row.updatedAt)}` : "";
    return [id, `《${title}》${context}`] as const;
  }));
  const descriptionCounts = new Map<string, number>();
  for (const label of descriptions.values()) descriptionCounts.set(label, (descriptionCounts.get(label) ?? 0) + 1);
  const researchLabel = (id: string) => {
    const label = descriptions.get(id) ?? "《未命名研究》";
    return (descriptionCounts.get(label) ?? 0) > 1 ? `${label} · 记录 ID ${id}` : label;
  };
  const former = [
    ...preview.previousMaterials.map(edge => (store.getMaterial(edge.materialId)?.title ?? edge.materialId) + (edge.locator ? " · " + edge.locator : "")),
    ...preview.previousDerivations.map(edge => graph.get(edge.toObservationId)?.title ?? edge.toObservationId),
  ];
  const required = preview.requiredUnlinks.map(ref => {
    const label = ref.kind === "research" ? `研究引用${researchLabel(ref.id)}`
      : `归纳依赖《${graph.get(ref.id)?.title || ref.id}》`;
    const input = el("input", { type: "checkbox", value: ref.id });
    return { ref, input, label: el("label", {}, [input, "允许解除" + label]) };
  });
  const controls = required.length ? el("fieldset", { class: "observation-authorizations" }, [
    el("legend", {}, ["逐项授权解绑"]), ...required.map(row => row.label),
  ]) : undefined;
  const message = [
    ...(former.length ? ["原直接依据：" + former.join("；")] : []),
    ...(preview.previousGaps.length ? [`当前直接缺口 ${preview.previousGaps.length} 条。`] : []),
    ...(observations.length ? ["受影响的观察：", ...observations] : []),
    ...(studies.length ? ["受影响的研究：" + studies.map(({ id }) => researchLabel(id)).join("、")] : []),
  ].join("\n");
  const origin = pageContext();
  return new Promise(resolve => {
    let submitting = false;
    const expire = () => { if (!submitting) resolve(false); };
    origin.signal.addEventListener("abort", expire, { once: true });
    const finish = (ok: boolean) => { origin.signal.removeEventListener("abort", expire); resolve(ok); };
    showModal({ operation: "unlink", targets, title, message, controls, danger: true, confirmText: verb,
      canConfirm: () => required.every(row => row.input.checked),
      onCancel: () => finish(false), onStale: () => finish(false),
      onConfirm: async () => {
        submitting = true;
        try { finish(await store.confirmObservationChange(preview, required.filter(row => row.input.checked).map(row => row.ref))); }
        catch (error) { store.setError(String(error)); finish(false); }
      },
    });
  });
}
