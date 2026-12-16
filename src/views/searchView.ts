import { store } from "../store";
import { back, viewState } from "../navigation";
import { renderLayout } from "../components/layout";
import { el } from "../utils/dom";
import { option } from "../components/editorFields";
import { PERSON_TYPE_LABELS, DIRECTION_LABELS, FUNCTION_DESCRIPTIONS } from "../types/enums";

const groups = ["人物", "材料", "研究"] as const;
type Group = typeof groups[number];
type Field = readonly [label: string, value: string | undefined];
interface Hit { title: string; path: string; field: string; matched: RegExpExecArray; value: string }
const PAGE_SIZE = 8;

function findHits(data: ReturnType<typeof store.getData>, pattern: RegExp): Record<Group, Hit[]> {
  const names = new Map(data.people.map(person => [person.id, person.name]));
  const results: Record<Group, Hit[]> = { 人物: [], 材料: [], 研究: [] };
  function add(group: Group, title: string, path: string, fields: Field[]) {
    for (const [field, value] of fields) {
      if (!value) continue;
      const matched = pattern.exec(value);
      if (matched) { results[group].push({ title, path, field, matched, value }); return; }
    }
  }
  for (const p of data.people) add("人物", p.name, "/person/" + encodeURIComponent(p.id), [
    ["姓名", p.name], ["类型", PERSON_TYPE_LABELS[p.type]], ["描述", p.description], ["生日", p.birthday],
    ["MBTI", p.mbti], ["性别", p.gender],
  ]);
  for (const m of data.materials) add("材料", m.title, "/materials/" + encodeURIComponent(m.id), [
    ["标题", m.title], ["正文", m.content], ["来源", m.source], ["发生日期", m.date],
    ...m.tags.map(tag => ["标签", tag] as const),
    ...m.personIds.map(id => ["关联人物", names.get(id)] as const),
  ]);
  for (const a of data.analyses) {
    const title = a.title || "未命名研究";
    add("研究", title, "/analysis/" + encodeURIComponent(a.id), [
      ["标题", title], ["研究对象", a.subjectLabel], ["摘录", a.excerpt], ["观察与解释", a.interpretation],
      ...a.traits.flatMap(t => [["判断名称", t.name], ["判断描述", t.description]] as const),
      ...a.evidence.flatMap(e => [["判断理由", e.reasoning], ["认知功能", e.function],
        ["认知功能", FUNCTION_DESCRIPTIONS[e.function]], ["证据方向", DIRECTION_LABELS[e.direction]]] as const),
    ]);
  }
  return results;
}

function excerpt(hit: Hit): HTMLElement {
  const start = hit.matched.index;
  const end = start + hit.matched[0].length;
  return el("p", { class: "search-excerpt" }, [
    start > 42 ? "…" : "", hit.value.slice(Math.max(start - 42, 0), start),
    el("mark", {}, [hit.matched[0]]),
    hit.value.slice(end, end + 62), end + 62 < hit.value.length ? "…" : "",
  ]);
}

export function renderSearch(container: HTMLElement) {
  const state = viewState("global-search", () => ({
    query: "", type: "", pages: { 人物: 0, 材料: 0, 研究: 0 }, last: "", entered: false,
  }));
  const input = el("input", { type: "text", role: "searchbox", class: "search-input", "aria-label": "跨库搜索",
    placeholder: "姓名、正文、标签或研究笔记" });
  input.value = state.query;
  const type = el("select", { "aria-label": "结果类型", class: "filter-select" },
    [option("", "全部类型"), ...groups.map(group => option(group, group))]);
  type.value = state.type;
  const clear = el("button", { type: "button", class: "btn" }, ["清空关键词"]);
  const results = el("div", { class: "detail-stack search-results" });
  const status = el("p", { class: "archive-empty", "aria-live": "polite" });
  let lastSearch: { data: ReturnType<typeof store.getData>; keyword: string; matches: Record<Group, Hit[]> } | undefined;
  function reset() {
    state.pages = { 人物: 0, 材料: 0, 研究: 0 };
    state.last = "";
    draw();
  }
  input.oninput = () => { state.query = input.value; reset(); };
  input.onkeydown = event => {
    if (event.key === "Escape" && !event.isComposing) { event.preventDefault(); back("/"); }
  };
  type.onchange = () => { state.type = type.value; reset(); };
  clear.onclick = () => { input.value = state.query = ""; reset(); input.focus(); };

  function draw(focusGroup?: Group) {
    results.replaceChildren();
    const keyword = state.query.trim();
    clear.disabled = !state.query;
    if (!keyword) {
      lastSearch = undefined;
      status.textContent = "输入关键词，搜索已保存的人物、材料及研究。";
      return;
    }
    const data = store.getData();
    if (lastSearch?.data !== data || lastSearch.keyword !== keyword) {
      const pattern = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
      lastSearch = { data, keyword, matches: findHits(data, pattern) };
    }
    const { matches } = lastSearch;
    const visible = groups.filter(group => !state.type || group === state.type);
    const total = visible.reduce((n, group) => n + matches[group].length, 0);
    status.textContent = total ? `共 ${total} 条结果` : "没有匹配结果。";
    for (const group of visible) {
      const hits = matches[group];
      const page = state.pages[group] = Math.min(state.pages[group], Math.max(0, Math.ceil(hits.length / PAGE_SIZE) - 1));
      const heading = el("h2", { tabindex: "-1" }, [`${group} · ${hits.length} 条`]);
      const section = el("section", { class: "archive-panel search-group", "aria-label": group + "结果" }, [heading]);
      const list = el("ul", { class: "search-hit-list" });
      for (const hit of hits.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
        const byName = hit.field === "姓名" || hit.field === "标题";
        const start = hit.matched.index;
        const end = start + hit.matched[0].length;
        const link = el("a", { href: "#" + hit.path, class: "detail-link search-hit-title", "aria-label": hit.title },
          byName ? [hit.title.slice(0, start), el("mark", {}, [hit.matched[0]]), hit.title.slice(end)] : [hit.title]);
        link.onclick = () => { state.last = link.hash; };
        list.append(el("li", {}, byName ? [link] : [link, el("small", { class: "search-field" }, [hit.field]), excerpt(hit)]));
      }
      section.append(list);
      if (hits.length > PAGE_SIZE) {
        const previous = el("button", { type: "button", class: "btn" }, ["上一页"]);
        const next = el("button", { type: "button", class: "btn" }, ["查看更多"]);
        previous.disabled = page === 0;
        next.disabled = (page + 1) * PAGE_SIZE >= hits.length;
        previous.onclick = () => { state.pages[group]--; draw(group); };
        next.onclick = () => { state.pages[group]++; draw(group); };
        section.append(el("div", { class: "picker-pages" }, [
          previous, el("span", {}, [`第 ${page + 1} / ${Math.ceil(hits.length / PAGE_SIZE)} 页`]), next,
        ]));
      }
      results.append(section);
      if (focusGroup === group) heading.focus();
    }
  }

  draw();
  container.append(renderLayout({
    title: "全局搜索", showBack: true, backLabel: "关闭搜索",
    content: el("div", { class: "detail-stack" }, [
      el("div", { class: "search-toolbar" }, [input, type, clear]), status, results,
    ]),
  }));
  if (!state.entered) { input.focus({ preventScroll: true }); state.entered = true; }
  else if (state.last) {
    [...results.querySelectorAll<HTMLAnchorElement>("a")].find(link => link.hash === state.last)?.focus({ preventScroll: true });
  }
}
