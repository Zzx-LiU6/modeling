import { relatedObservationSection } from "../components/observationUI";
import { refreshView, viewState } from "../navigation";
import { store } from "../store";
import { navigate } from "../router";
import { el, clear } from "../utils/dom";
import { formatCalendarDate } from "../utils/date";
import { PERSON_TYPE_LABELS } from "../types/enums";
import {
  computePersonModel,
  computePersonStats,
} from "../core/calculations";
import { renderLayout } from "../components/layout";
import { renderFunctionModel } from "../components/functionModel";
import {
  renderCompactAnalysisCard,
} from "../components/analysisCard";
import { showModal } from "../components/modal";
import type { Analysis, Trait, Material } from "../types/model";

const RESEARCH_PAGE_SIZE = 8;
const MATERIAL_PAGE_SIZE = 12;

function personViewState() {
  return viewState("person", () => ({
    researchLimit: RESEARCH_PAGE_SIZE, materialLimit: MATERIAL_PAGE_SIZE, query: "", tab: 0, managementOpen: false,
  }));
}

export function renderPersonDetail(
  container: HTMLElement,
  personId: string
): void {
  clear(container);
  const person = store.getPerson(personId);
  if (!person) {
    const nf = el("div", { class: "empty-state" }, ["未找到该人物档案。"]);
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

  const state = personViewState();

  const allAnalyses = store.getData().analyses;
  const allMaterials = store.getData().materials;
  const personAnalyses = store.getAnalysesForPerson(personId);
  const personMaterials = store.getMaterialsForPerson(personId);
  const stats = computePersonStats(personId, allMaterials, allAnalyses);
  const model = computePersonModel(personId, allAnalyses);

  const content = el("div", { class: "view-person-detail" });

  /* ------- 人物信息 ------- */
  const info = el("div", { class: "person-info" });

  const infoActions = el("div", { class: "info-actions" });

  const pin = el("button", { class: "btn", type: "button", "aria-pressed": String(!!person.pinned) },
    [person.pinned ? "取消置顶" : "置顶"]);
  pin.onclick = () => { void store.togglePersonPin(personId); };


  const addMaterial = () => {
    const button = el("button", { class: "btn", type: "button" }, ["添加材料"]);
    button.onclick = () => navigate(`/materials/new?person=${encodeURIComponent(personId)}`);
    return button;
  };
  const personPath = `/person/${encodeURIComponent(personId)}`;
  const editBtn = el("button", { class: "btn" }, ["编辑人物"]);
  editBtn.addEventListener("click", () =>
    navigate(`/person/${encodeURIComponent(personId)}/edit`)
  );

  const newResearchBtn = el(
    "button",
    { class: "btn btn-primary" },
    ["新建研究"]
  );
  newResearchBtn.addEventListener("click", () =>
    navigate(`/person/${encodeURIComponent(personId)}/new-research`)
  );
  infoActions.append(addMaterial(), newResearchBtn, editBtn);

  const deleteBtn = el(
    "button",
    { class: "btn-text-danger", type: "button" },
    ["删除人物"]
  );
  deleteBtn.addEventListener("click", () => {
    const rCount = personAnalyses.length;
    const mCount = personMaterials.length;
    const extraParts: string[] = [];
    if (mCount > 0) {
      extraParts.push(
        `${mCount} 份材料会保留，但会从该人物的相关人物中移除。`
      );
    }
    if (rCount > 0) {
      extraParts.push(
        `${rCount} 条研究会保留，但变成「原人物已删除」状态。`
      );
    }
    const graph = store.observations();
    const linked = graph.observationsForPerson(personId);
    const downstream = graph.affectedBy(linked.flatMap(id => graph.directDependents(id).map(edge => edge.fromObservationId)));
    if (linked.length) {
      extraParts.push(`将解除 ${linked.length} 条观察人物关联，观察保留。`,
        linked.map(id => `《${graph.get(id)?.title ?? id}》`).join("、"));
    }
    if (downstream.observationIds.size) {
      extraParts.push(`${downstream.observationIds.size} 条下游综合观察将显示待复核，原依据关系保留。`);
    }
    if (downstream.researchIds.size) {
      extraParts.push(`${downstream.researchIds.size} 条引用这些下游观察的研究会保留，并显示观察复核提示。`);
    }
    extraParts.push("材料、观察及研究均保留。");
    const extra = extraParts.length ? "\n" + extraParts.join(" ") : "";
    showModal({
      title: "删除人物",
      operation: "delete", targets: [["people", personId]],
      message: `将删除「${person.name}」。${extra}`,
      confirmText: "删除",
      danger: true,
      onConfirm: async stillHere => {
        if (!await store.deletePerson(personId)) return;
        if (!stillHere()) { store.setSuccess(`已保存。已删除人物「${person.name}」。`); return; }
        navigate("/people");
      },
    });
  });
  const management = el("details", { class: "record-actions" }, [
    el("summary", { class: "btn" }, ["更多操作"]),
    el("div", { class: "record-actions-list" }, [pin, deleteBtn]),
  ]);
  management.open = state.managementOpen;
  management.ontoggle = () => { state.managementOpen = management.open; };
  management.onkeydown = event => {
    if (event.key !== "Escape" || !management.open) return;
    event.preventDefault();
    management.open = false;
    management.querySelector("summary")?.focus();
  };
  infoActions.append(management);
  info.appendChild(infoActions);
  content.appendChild(info);

  /* ------- 基本资料 ------- */
  const hasBasicInfo =
    person.description ||
    person.birthday ||
    person.mbti ||
    person.gender;
  const basicSection = el("section", { class: "person-basic archive-panel" }, [el("h3", {}, ["基础资料"])]);
  if (hasBasicInfo) {
    const grid = el("div", { class: "basic-grid" });
    if (person.birthday) grid.appendChild(basicItem("生日", formatCalendarDate(person.birthday)));
    if (person.mbti) grid.appendChild(basicItem("MBTI", person.mbti));
    if (person.gender) grid.appendChild(basicItem("性别", person.gender));
    if (person.description)
      grid.appendChild(basicItem("描述", person.description, true));
    basicSection.appendChild(grid);
  } else {
    basicSection.append(el("p", { class: "archive-empty" }, ["暂无补充资料。"]));
  }

  /* ------- 统计 ------- */
  const statsSection = el("section", { class: "person-stats" });
  statsSection.appendChild(statItem("材料", String(stats.materialCount)));
  statsSection.appendChild(statItem("研究", String(stats.analysisCount)));
  statsSection.appendChild(statItem("人物特征", String(stats.traitCount)));
  statsSection.appendChild(statItem("八维证据", String(stats.evidenceCount)));


  /* ------- 相关材料（折叠） ------- */
  const overview = el("div", { id: "person-overview", role: "tabpanel", "aria-labelledby": "overview-tab" });
  const materialsPanel = el("div", { id: "person-materials", role: "tabpanel", "aria-labelledby": "materials-tab" },
    [el("div", { class: "library-top" }, [addMaterial()]), renderPersonMaterialsSection(personMaterials)]);

  /* ------- 我的研究 ------- */
  const researchSection = el("section", { class: "person-research archive-panel" });
  researchSection.appendChild(el("h3", {}, ["研究记录"]));

  const sortedResearch = [...personAnalyses].sort(
    (a, b) =>
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  if (sortedResearch.length === 0) {
    researchSection.appendChild(
      el("p", { class: "empty" }, [
        "还没有开始研究。你已经积累的材料会在上方等着你。",
      ])
    );
  } else {
    const listWrap = el("div", { class: "research-list" });
    const shown = sortedResearch.slice(0, state.researchLimit);
    for (const a of shown) {
      listWrap.appendChild(renderCompactAnalysisCard(a));
    }
    researchSection.appendChild(listWrap);

    if (sortedResearch.length > state.researchLimit) {
      const moreBtn = el(
        "button",
        { class: "btn-link research-more", type: "button" },
        [`显示更多（还有 ${sortedResearch.length - state.researchLimit} 条）`]
      );
      moreBtn.addEventListener("click", () => {
        state.researchLimit += RESEARCH_PAGE_SIZE;
        refreshView();
      });
      researchSection.appendChild(moreBtn);
    }
  }

  overview.appendChild(researchSection);

  /* ------- 人物判断 ------- */
  const facts = el("aside", { class: "detail-stack", "aria-label": "人物资料与概览" }, [
    el("section", { class: "archive-panel" }, [el("h3", {}, ["档案概览"]), statsSection]), basicSection,
    relatedObservationSection(store.observations().observationsForPerson(personId)),
  ]);
  const overviewBody = el("div", { class: "detail-stack" }, [researchSection, renderTraitSection(personAnalyses)]);
  overview.replaceChildren(el("div", { class: "detail-columns" }, [overviewBody, facts]));

  /* ------- 理论视角：荣格八维 ------- */
  const theory = el("section", { id: "person-theory", class: "archive-panel", role: "tabpanel", "aria-labelledby": "theory-tab" }, [
    el("h3", {}, ["荣格八维模型"]),
    el("p", { class: "model-note" }, ["以下模型根据针对该人物的研究实时计算，只反映当前证据的倾向，不代表这个人本身的固定类型。"]),
    el("a", { class: "btn", href: "#" + personPath + "/new-research?evidence=all" }, ["＋ 添加八维证据"]),
    renderFunctionModel(model, personId),
  ]);
  const tabs = el("div", { class: "person-tabs", role: "tablist", "aria-label": "人物详情" });
  const panels = [overview, materialsPanel, theory];
  const tabLabels = ["研究概览", "关联材料", "荣格八维"];
  function selectTab(selected: number) {
    state.tab = selected;
    panels.forEach((panel, i) => {
      panel.hidden = i !== selected;
      const button = tabs.children[i] as HTMLButtonElement;
      button.tabIndex = i === selected ? 0 : -1;
      button.setAttribute("aria-selected", String(i === selected));
    });
  }
  panels.forEach((panel, i) => {
    const button = el("button", { id: panel.getAttribute("aria-labelledby")!, type: "button", role: "tab",
      class: "btn", "aria-controls": panel.id }, [tabLabels[i]]);
    button.onclick = () => selectTab(i);
    button.onkeydown = event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const last = panels.length - 1;
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = event.key === "Home" ? 0 : event.key === "End" ? last : (i + delta + panels.length) % panels.length;
      selectTab(next);
      (tabs.children[next] as HTMLButtonElement).focus();
    };
    tabs.append(button);
  });
  selectTab(state.tab);
  content.append(tabs, ...panels);

  container.appendChild(
    renderLayout({
      title: person.name,
      titleClass: "person-name",
      subtitle: `人物档案 · ${PERSON_TYPE_LABELS[person.type]}`,
      showBack: true,
      backTo: "/people",
      content,
    })
  );
}

/* ---------------- 相关材料区块（折叠） ---------------- */

function renderPersonMaterialsSection(
  materials: Material[]
): HTMLElement {
  const section = el("section", { class: "person-materials archive-panel" });

  const details = el("details", {
    class: "person-materials-details",
  }) as HTMLDetailsElement;
  details.open = true;
  const state = personViewState();
  const summary = el("summary", { class: "person-materials-summary" });
  summary.appendChild(
    el("span", { class: "person-materials-title" }, ["相关材料"])
  );
  summary.appendChild(
    el("span", { class: "person-materials-count" }, [
      `（${materials.length} 份）`,
    ])
  );
  details.appendChild(summary);

  if (materials.length === 0) {
    details.appendChild(
      el("p", { class: "empty" }, [
        "还没有与该人物相关的材料。去材料库新建材料时，可以勾选该人物。",
      ])
    );
    section.appendChild(details);
    return section;
  }

  const searchRow = el("div", { class: "library-search" });
  const searchInput = el("input", {
    type: "search",
    class: "search-input",
    placeholder: "在相关材料中搜索…",
    "aria-label": "在相关材料中搜索",
  }) as HTMLInputElement;
  const savedQuery = state.query;
  searchInput.value = savedQuery;

  const listWrap = el("div", { class: "person-materials-list-wrap" });
  const moreWrap = el("div", { class: "person-materials-more" });

  function refresh(): void {
    const q = searchInput.value.trim().toLowerCase();
    state.query = searchInput.value;

    const filtered = materials.filter((m) => {
      if (!q) return true;
      const haystack = [m.title, m.content, m.source, ...m.tags]
        .join("\n")
        .toLowerCase();
      return haystack.includes(q);
    });

    clear(listWrap);
    clear(moreWrap);

    if (filtered.length === 0) {
      listWrap.appendChild(
        el("p", { class: "empty" }, ["没有匹配的材料。"])
      );
      return;
    }

    const shown = filtered.slice(0, state.materialLimit);
    const ul = el("ul", { class: "material-list" });
    for (const m of shown) {
      ul.appendChild(renderPersonMaterialRow(m));
    }
    listWrap.appendChild(ul);

    if (filtered.length > shown.length) {
      const moreBtn = el(
        "button",
        { type: "button", class: "btn-link research-more" },
        [`显示更多（还有 ${filtered.length - shown.length} 份）`]
      );
      moreBtn.addEventListener("click", () => {
        state.materialLimit += MATERIAL_PAGE_SIZE;
        refresh();
      });
      moreWrap.appendChild(moreBtn);
    }
  }

  searchInput.addEventListener("input", () => {
    state.materialLimit = MATERIAL_PAGE_SIZE;
    refresh();
  });

  searchRow.appendChild(searchInput);
  details.appendChild(searchRow);
  details.appendChild(listWrap);
  details.appendChild(moreWrap);

  refresh();

  section.appendChild(details);
  return section;
}

function renderPersonMaterialRow(m: Material): HTMLElement {
  const li = el("li", { class: "material-card" });
  const btn = el("button", { class: "material-card-inner", type: "button" });
  btn.addEventListener("click", () =>
    navigate(`/materials/${encodeURIComponent(m.id)}`)
  );

  btn.appendChild(el("div", { class: "material-card-title" }, [m.title]));

  const meta = el("div", { class: "material-card-meta" });
  meta.appendChild(el("span", {}, [formatCalendarDate(m.date)]));
  if (m.source) meta.appendChild(el("span", {}, [m.source]));
  btn.appendChild(meta);

  if (m.tags.length > 0) {
    const tagsWrap = el("div", { class: "material-card-tags" });
    for (const t of m.tags) {
      tagsWrap.appendChild(el("span", { class: "tag-chip" }, [t]));
    }
    btn.appendChild(tagsWrap);
  }

  li.appendChild(btn);
  return li;
}

/* ---------------- 人物判断 ---------------- */

interface TraitEntry {
  analysis: Analysis;
  trait: Trait;
}

function renderTraitSection(analyses: Analysis[]): HTMLElement {
  const section = el("section", { class: "person-traits-section archive-panel" });
  section.appendChild(el("h3", {}, ["人物特征"]));

  const entries: TraitEntry[] = [];
  for (const a of analyses) {
    for (const t of a.traits) {
      entries.push({ analysis: a, trait: t });
    }
  }

  entries.sort(
    (x, y) =>
      new Date(y.analysis.updatedAt).getTime() -
      new Date(x.analysis.updatedAt).getTime()
  );

  if (entries.length === 0) {
    section.appendChild(
      el("p", { class: "empty" }, [
        "还没有记录人物特征。",
      ])
    );
    return section;
  }

  section.appendChild(
    el("p", { class: "model-note" }, [
      "人物特征来自下列研究。",
    ])
  );

  const list = el("div", { class: "trait-entries" });
  for (const e of entries) list.appendChild(renderTraitEntry(e));
  section.appendChild(list);
  return section;
}

function renderTraitEntry(entry: TraitEntry): HTMLElement {
  const wrap = el("div", { class: "trait-entry" });

  wrap.appendChild(el("div", { class: "trait-entry-name" }, [entry.trait.name]));
  if (entry.trait.description) {
    wrap.appendChild(
      el("div", { class: "trait-entry-desc" }, [entry.trait.description])
    );
  }

  const sourceLabel = entry.analysis.title || "未命名研究";
  const matCount = entry.analysis.materialIds.length;
  wrap.appendChild(
    el("div", { class: "trait-entry-source" }, [
      el("a", { class: "detail-link", href: `#/analysis/${encodeURIComponent(entry.analysis.id)}` }, [sourceLabel]),
      " · ",
      matCount === 0 ? "无引用材料" : `引用 ${matCount} 份材料`,
    ])
  );

  return wrap;
}

/* ---------------- 通用 ---------------- */

function statItem(label: string, value: string): HTMLElement {
  const item = el("div", { class: "stat-item" });
  item.appendChild(el("div", { class: "stat-label" }, [label]));
  item.appendChild(el("div", { class: "stat-value" }, [value]));
  return item;
}

function basicItem(label: string, value: string, full = false): HTMLElement {
  const item = el("div", { class: full ? "basic-item basic-full" : "basic-item" });
  item.appendChild(el("div", { class: "basic-label" }, [label]));
  item.appendChild(el("div", { class: "basic-value" }, [value]));
  return item;
}