import { store, type ObservationChangePreview } from "../store";
import { pageContext, type DraftDependency } from "../navigation";
import { showModal } from "./modal";
import { integrityLabels } from "./observationUI";
import { el } from "../utils/dom";

export function confirmObservationAction(
  title: string, preview: ObservationChangePreview, targets: DraftDependency[], verb: string,
): Promise<boolean> {
  const graph = store.observations();
  const observations = preview.observations.map(row =>
    "《" + row.title + "》 · " + (row.after ? integrityLabels[row.after.integrity] + (row.after.needsReview ? "、待复核" : "") : "将删除"));
  const studies = preview.researchIds.map(id => "《" + (store.getAnalysis(id)?.title || "未命名研究") + "》");
  const former = [
    ...preview.previousMaterials.map(edge => (store.getMaterial(edge.materialId)?.title ?? edge.materialId) + (edge.locator ? " · " + edge.locator : "")),
    ...preview.previousDerivations.map(edge => graph.get(edge.toObservationId)?.title ?? edge.toObservationId),
  ];
  const required = preview.requiredUnlinks.map(ref => {
    const name = ref.kind === "research" ? store.getAnalysis(ref.id)?.title || "未命名研究" : graph.get(ref.id)?.title || ref.id;
    const input = el("input", { type: "checkbox" });
    return { ref, input, label: el("label", {}, [input, `允许解除${ref.kind === "research" ? "研究引用" : "归纳依赖"}《${name}》`]) };
  });
  const controls = required.length ? el("fieldset", { class: "observation-authorizations" }, [
    el("legend", {}, ["逐项授权解绑"]), ...required.map(row => row.label),
  ]) : undefined;
  const message = [
    ...(former.length ? ["原直接依据：" + former.join("；")] : []),
    ...(preview.previousGaps.length ? [`当前直接缺口 ${preview.previousGaps.length} 条。`] : []),
    ...(observations.length ? ["受影响的观察：", ...observations] : []),
    ...(studies.length ? ["受影响的研究：" + studies.join("、")] : []),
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
