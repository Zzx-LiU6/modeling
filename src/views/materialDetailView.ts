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
  const relatedPeople = store.getPersonsForMaterial(materialId);

  const state = viewState("reading", () => ({ focused: false }));
  const content = el("div", { class: "view-material-detail", "data-focused": String(state.focused) });

  /* ------- 页头 ------- */
  const head = el("section", { class: "material-head" });

  const actions = el("div", { class: "material-actions" });
  const addBtn = el(
    "button",
    { class: "btn btn-primary btn-add-analysis", type: "button" },
    ["＋ 开始一次研究"]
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
    const count = analyses.length;
    const extra =
      count > 0
        ? `\n将从 ${count} 条引用它的研究中移除这份材料。研究本身会保留。`
        : "";
    showModal({
      title: "删除材料",
      operation: "delete", targets: [["materials", materialId]],
      message: `将永久删除《${material.title}》。${extra}`,
      confirmText: "删除",
      danger: true,
      onConfirm: async stillHere => {
        if (!await store.deleteMaterial(materialId)) return;
        if (!stillHere()) { store.setNotice(`已保存。已删除材料《${material.title}》。`); return; }
        navigate("/materials");
      },
    });
  });
  actions.appendChild(delBtn);
  head.appendChild(actions);
  content.appendChild(head);

  const index = el("section", { class: "archive-panel" }, [el("h3", {}, ["材料索引"])]);
  const facts = el("dl", { class: "detail-facts" }, [
    el("dt", {}, ["来源"]), el("dd", {}, [material.source || "未填写"]),
    el("dt", {}, ["发生日期"]), el("dd", {}, [el("time", { datetime: material.date }, [formatCalendarDate(material.date)])]),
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
        "还没有研究引用这份材料。点「＋ 开始一次研究」开始。",
      ])
    );
  } else {
    for (const a of analyses) {
      analysisSection.appendChild(
        renderCompactAnalysisCard(a, { reference: true })
      );
    }
  }
  const aside = el("aside", { class: "detail-stack reading-aside", "aria-label": "材料索引与引用" }, [index, analysisSection]);
  content.append(el("div", { class: "detail-columns" }, [panel, aside]));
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
