import { store } from "../store";
import { bindEditor } from "../navigation";
import { el, clear } from "../utils/dom";
import { renderLayout } from "../components/layout";
import { materialPicker } from "../components/materialPicker";
import { editorActions, editorSection } from "../components/editorFields";

export function renderAddMaterials(container: HTMLElement, analysisId: string): void {
  clear(container);
  const research = store.getAnalysis(analysisId);
  if (!research) {
    container.append(renderLayout({
      title: "未找到", showBack: true, backTo: "/research",
      content: el("p", { class: "empty-state" }, ["未找到该研究。"]),
    }));
    return;
  }
  const target = `/analysis/${encodeURIComponent(analysisId)}`;
  const selected = new Set<string>();
  const picker = materialPicker({
    selected, subject: () => research.subjectPersonId, excluded: new Set(research.materialIds),
  });
  const content = el("form", { class: "form archive-editor" }, [
    editorSection(research.title || "未命名研究", picker.node),
    editorActions("确认添加", target),
  ]);
  bindEditor(content, () => [...selected], async () => {
    if (selected.size && !await store.addMaterialsToAnalysis(analysisId, [...selected])) return;
    return target;
  }, () => [["analyses", analysisId], ["people", research.subjectPersonId],
    ...[...new Set([...research.materialIds, ...selected])].map(id => ["materials", id] as const),
  ], [picker.node]);
  container.append(renderLayout({ title: "添加相关材料", showBack: true, backTo: target, content }));
}
