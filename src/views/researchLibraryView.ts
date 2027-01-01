import type { Analysis } from "../types/model";
import { store } from "../store";
import { navigate } from "../router";
import { el, clear } from "../utils/dom";
import { COGNITIVE_FUNCTIONS, DIRECTION_LABELS, FUNCTION_DESCRIPTIONS } from "../types/enums";
import { renderLayout } from "../components/layout";
import { renderLibrary, type Option } from "../components/library";
import { formatDate } from "../utils/date";
import { byName, recordSorts } from "../utils/librarySort";

export function renderResearchLibrary(container: HTMLElement): void {
  clear(container);
  const data = store.getData();
  const graph = store.observations();
  const observationCount = (row: Analysis) => graph.observationsForResearch(row.id).length;
  const sourceKind = (row: Analysis) => row.materialIds.length
    ? (observationCount(row) ? "mixed" : "material")
    : (observationCount(row) ? "observation" : "no");
  const people: Option[] = data.people.map(person => [person.id, person.name]);
  people.sort((a,b) => byName.compare(a[1], b[1]));
  if (data.analyses.some(study => study.subjectPersonId === null)) people.push(["", "未绑定人物"]);
  const functions = new Set(data.analyses.flatMap(study => study.evidence.map(e => e.function)));
  const directions = new Set(data.analyses.flatMap(study => study.evidence.map(e => e.direction)));
  const content = renderLibrary<Analysis>({
    items: data.analyses, searchLabel: "搜索标题、研究对象、摘录、观察或证据",
    sort: recordSorts<Analysis>(),
    filters: [
      { key: "person", label: "研究对象", options: people },
      { key: "function", label: "认知功能", options: COGNITIVE_FUNCTIONS.filter(fn => functions.has(fn))
        .map(fn => [fn, `${fn} · ${FUNCTION_DESCRIPTIONS[fn]}`]) },
      { key: "direction", label: "证据方向", options: [...directions].map(dir => [dir, DIRECTION_LABELS[dir]]),
        note: "功能和方向须匹配同一条证据。" },
      { key: "theory", label: "理论使用", options: [["yes", "使用理论"], ["no", "未使用理论"]] },
      { key: "sources", label: "来源状态", options: [["material", "仅引用材料"], ["observation", "仅引用观察"], ["mixed", "混合引用"], ["no", "无关联来源"]] },
    ],
    date: { label: "创建日期", value: row => formatDate(row.createdAt) },
    search: row => [
      row.title || "未命名研究", row.subjectLabel, row.excerpt, row.interpretation,
      ...row.traits.flatMap(trait => [trait.name, trait.description]),
      ...row.evidence.flatMap(e => [e.function, FUNCTION_DESCRIPTIONS[e.function], DIRECTION_LABELS[e.direction], e.reasoning]),
    ],
    matches: (row, selected) => selected.any("person", row.subjectPersonId ?? "")
      && selected.any("theory", row.evidence.length ? "yes" : "no")
      && selected.any("sources", sourceKind(row))
      && ((!selected.has("function") && !selected.has("direction"))
        || row.evidence.some(e => selected.any("function", e.function) && selected.any("direction", e.direction))),
    card: (row, date) => renderResearchCard(row, date, observationCount(row)), listClass: "rl-list", unit: "条研究",
    empty: "还没有研究。",
  });
  const create = el("button", { class: "btn btn-primary", type: "button" }, ["＋ 新建研究"]);
  create.onclick = () => navigate("/research/new");
  container.append(renderLayout({ title: "研究库", contextualBack: true, backTo: "/", content:
    el("div", {}, [el("div", { class: "library-top" }, [create]), content]) }));
}

function renderResearchCard(a: Analysis, date: string, observationCount: number): HTMLElement {
  const li = el("li", { class: "rl-card" });
  const btn = el("button", { class: "rl-card-inner", type: "button" });
  btn.addEventListener("click", () =>
    navigate(`/analysis/${encodeURIComponent(a.id)}`)
  );

  /* 标题 */
  if (a.title) {
    btn.appendChild(el("div", { class: "rl-card-title" }, [a.title]));
  } else {
    btn.appendChild(
      el("div", { class: "rl-card-title rl-card-title-untitled" }, [
        "未命名研究",
      ])
    );
  }

  /* meta：研究谁 + 材料数 */
  const metaParts: string[] = [];
  if (a.subjectPersonId) {
    metaParts.push(`研究谁 · ${a.subjectLabel}`);
  } else {
    metaParts.push(`原人物：${a.subjectLabel}（已删除）`);
  }
  const matCount = a.materialIds.length;
  if (matCount) metaParts.push(`${matCount} 份材料`);
  if (observationCount) metaParts.push(`${observationCount} 条观察`);
  if (!matCount && !observationCount) metaParts.push("无关联来源");
  btn.appendChild(el("div", { class: "rl-card-meta" }, metaParts.map(part => el("span", {}, [part]))));

  /* 观察 / 引用预览 */
  const text = a.interpretation || a.excerpt;
  if (text) {
    const truncated = text.length > 140 ? text.slice(0, 140) + "…" : text;
    btn.appendChild(el("p", { class: "rl-card-text" }, [truncated]));
  }

  /* chips */
  if (a.traits.length > 0 || a.evidence.length > 0) {
    const chips = el("div", { class: "rl-card-chips" });
    for (const t of a.traits) {
      chips.appendChild(
        el("span", { class: "fn-chip fn-chip-trait" }, [t.name])
      );
    }
    for (const e of a.evidence) {
      chips.appendChild(
        el("span", { class: `fn-chip fn-chip-${e.direction}` }, [
          el("strong", {}, [e.function]),
          " · ",
          DIRECTION_LABELS[e.direction],
          " · ",
          String(e.strength),
        ])
      );
    }
    btn.appendChild(chips);
  }

  /* 时间 */
  btn.appendChild(
    el("div", { class: "rl-card-footer" }, [
      date,
    ])
  );

  li.appendChild(btn);
  return li;
}