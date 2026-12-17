import { viewState } from "../navigation";
import { formatCalendarDate } from "../utils/date";
import { el } from "../utils/dom";

export type Option = readonly [value: string, label: string];
export interface FilterGroup {
  key: string;
  label: string;
  options: Option[];
  note?: string;
  searchable?: boolean;
  suggested?: Option[];
}
export interface SortOption<T> {
  label: string;
  compare(a: T, b: T): number;
  date?(row: T): string;
}

interface LibraryState {
  query: string;
  sort: number;
  page: number;
  open: boolean;
  selected: Record<string, string[]>;
  options: Record<string, { query: string; limit: number; offset: number; all: boolean; open: boolean }>;
  from: string;
  to: string;
}
export interface Selection {
  any(key: string, value: string): boolean;
  all(key: string, values: readonly string[]): boolean;
  has(key: string): boolean;
}
interface LibraryOptions<T> {
  items: readonly T[];
  searchLabel: string;
  sort: SortOption<T>[];
  filters: FilterGroup[];
  date?: { label: string; value(row: T): string };
  search(row: T): readonly (string | undefined)[];
  matches(row: T, selected: Selection): boolean;
  card(row: T, date: string): HTMLElement;
  listClass: string;
  unit: string;
  empty: string;
}

const OPTION_STEP = 8;
const OPTION_LIMIT = 32;
const PAGE_SIZE = 20;
const normalize = (value: string) => value.trim().toLowerCase();

export function renderLibrary<T>(config: LibraryOptions<T>): HTMLElement {
  const state = viewState<LibraryState>("library", () => ({
    query: "", sort: 0, page: 1, open: false, selected: {}, options: {}, from: "", to: "",
  }));
  const allowed = new Map(config.filters.map(group => [group.key, new Map(group.options)]));
  for (const [key, values] of Object.entries(state.selected)) {
    const valid = values.filter(value => allowed.get(key)?.has(value));
    if (valid.length !== values.length) state.page = 1;
    state.selected[key] = valid;
  }
  const selection: Selection = {
    has: key => !!state.selected[key]?.length,
    any: (key, value) => !selection.has(key) || state.selected[key].includes(value),
    all: (key, values) => !selection.has(key) || state.selected[key].every(value => values.includes(value)),
  };

  const query = el("input", { type: "search", "aria-label": config.searchLabel,
    placeholder: config.searchLabel, class: "search-input" });
  query.value = state.query;
  query.oninput = () => { state.query = query.value; resetPage(); };
  const sort = el("select", { "aria-label": "排序", class: "filter-select" },
    config.sort.map((option, i) => el("option", { value: String(i) }, [option.label])));
  sort.value = String(state.sort);
  sort.onchange = () => { state.sort = Number(sort.value); resetPage(); };

  const filters = el("details", { class: "catalog-filters archive-panel" });
  const toggle = el("summary", {}, ["筛选条件"]);
  filters.open = state.open;
  filters.ontoggle = () => { state.open = filters.open; };
  const selectedWrap = el("div", { class: "catalog-selected", "aria-label": "已选条件" });
  const results = el("div");
  const count = el("p", { class: "library-summary", "aria-live": "polite", tabindex: "-1" });
  const clear = el("button", { class: "btn-link", type: "button" }, ["清空筛选"]);
  const groupGrid = el("div", { class: "filter-groups" });
  const groupRefresh: (() => void)[] = [];
  const groupReset: (() => void)[] = [];
  filters.append(toggle, groupGrid);

  function choose(key: string, value: string) {
    const before = state.selected[key] ?? [];
    state.selected[key] = before.includes(value) ? before.filter(item => item !== value) : [...before, value];
    resetPage();
  }

  for (const group of config.filters) {
    const groupState = state.options[group.key] ??= {
      query: "", limit: OPTION_STEP, offset: 0, all: false, open: !matchMedia("(max-width: 640px)").matches,
    };
    const section = el("details", { class: "filter-group", "data-filter": group.key });
    section.open = groupState.open;
    section.ontoggle = () => { groupState.open = section.open; };
    const field = el("div", { class: "filter-group-body" });
    section.append(el("summary", {}, [group.label]), field);
    if (group.note) field.append(el("p", { class: "archive-empty" }, [group.note]));
    const controls = el("div", { class: "filter-options" });
    const searchable = group.options.length > OPTION_STEP || group.searchable;
    const matchesKeyword = (option: Option, keyword: string) => normalize(option[1]).includes(keyword);
    const keyword = normalize(groupState.query);
    if (!searchable || (keyword && !group.options.some(option => matchesKeyword(option, keyword)))) {
      groupState.query = "";
      groupState.limit = OPTION_STEP;
      groupState.offset = 0;
    }
    const search = searchable ? el("input", { type: "search", class: "search-input", "aria-label": "搜索" + group.label,
      placeholder: "搜索全部选项" }) : undefined;
    if (search) {
      search.value = groupState.query;
      search.oninput = () => {
        groupState.query = search.value;
        groupState.limit = OPTION_STEP;
        groupState.offset = 0;
        drawOptions();
        drawSelection();
      };
      field.append(search);
    }
    groupReset.push(() => {
      Object.assign(groupState, { query: "", limit: OPTION_STEP, offset: 0, all: false });
      if (search) search.value = "";
    });
    function drawOptions() {
      const active = document.activeElement as HTMLElement | null;
      const activeValue = controls.contains(active) ? active?.dataset.value : undefined;
      const keyword = normalize(groupState.query);
      const suggested = !keyword && !groupState.all ? group.suggested : undefined;
      const matching = keyword ? group.options.filter(option => matchesKeyword(option, keyword))
        : suggested ?? group.options;
      if (groupState.offset >= matching.length) groupState.offset = 0;
      const visible = matching.slice(groupState.offset, groupState.offset + groupState.limit);
      const buttons = visible.map(([value, label]) => {
        const button = el("button", { type: "button", class: "filter-chip", "data-value": value,
          "aria-pressed": String(state.selected[group.key]?.includes(value) ?? false) }, [label]);
        button.onclick = () => choose(group.key, value);
        return button;
      });
      controls.replaceChildren(...buttons);
      if (matching.length === 0) {
        controls.append(el("span", { class: "archive-empty" }, [suggested && group.options.length ? "暂无高频标签" : "没有匹配选项"]));
      }
      if (groupState.offset > 0) {
        const prev = el("button", { type: "button", class: "btn-link" }, ["上一组选项"]);
        prev.onclick = () => {
          groupState.offset = Math.max(0, groupState.offset - OPTION_LIMIT);
          groupState.limit = OPTION_LIMIT;
          drawOptions();
          controls.querySelector("button")?.focus();
        };
        controls.append(prev);
      }
      if (!suggested && matching.length > groupState.offset + groupState.limit) {
        const atLimit = groupState.limit >= OPTION_LIMIT;
        const more = el("button", { type: "button", class: "btn-link" },
          [atLimit ? "下一组选项" : "显示更多"]);
        more.onclick = () => {
          const firstNew = groupState.limit;
          if (atLimit) { groupState.offset += OPTION_LIMIT; groupState.limit = OPTION_STEP; }
          else groupState.limit += OPTION_STEP;
          drawOptions();
          (controls.querySelectorAll<HTMLButtonElement>("button.filter-chip")[atLimit ? 0 : firstNew])?.focus();
        };
        controls.append(more);
      }
      if (suggested && group.options.length > visible.length) {
        const all = el("button", { type: "button", class: "btn-link" }, ["查看更多标签"]);
        all.onclick = () => {
          groupState.all = true;
          groupState.limit = visible.length < OPTION_STEP ? OPTION_STEP : OPTION_STEP * 2;
          drawOptions();
          controls.querySelector("button")?.focus();
        };
        controls.append(all);
      }
      if (activeValue !== undefined) buttons.find(button => button.dataset.value === activeValue)?.focus();
    }
    field.append(controls);
    groupGrid.append(section);
    groupRefresh.push(drawOptions);
  }

  const dates: HTMLInputElement[] = [];
  if (config.date) {
    const field = el("fieldset", { class: "filter-group date-range" }, [el("legend", {}, [config.date.label])]);
    for (const [key, label] of [["from", "从"], ["to", "至"]] as const) {
      const input = el("input", { type: "date", class: "filter-date", "aria-label": config.date.label + label });
      input.value = state[key];
      input.onchange = () => { state[key] = input.value; resetPage(); };
      dates.push(input);
      field.append(el("label", {}, [label, input]));
    }
    groupGrid.append(field);
  }

  function drawSelection() {
    selectedWrap.replaceChildren();
    let total = 0;
    for (const group of config.filters) {
      for (const value of state.selected[group.key] ?? []) {
        const label = allowed.get(group.key)!.get(value)!;
        const chip = el("button", { type: "button", class: "filter-chip", "aria-label": `移除${group.label}：${label}` }, [label + " ×"]);
        chip.onclick = () => { choose(group.key, value); toggle.focus(); };
        selectedWrap.append(chip);
        total++;
      }
    }
    if (state.from || state.to) {
      const chip = el("button", { type: "button", class: "filter-chip", "aria-label": "移除日期范围" },
        [`${formatCalendarDate(state.from) || "不限"} 至 ${formatCalendarDate(state.to) || "不限"} ×`]);
      chip.onclick = () => { resetDates(); resetPage(); toggle.focus(); };
      selectedWrap.append(chip);
      total++;
    }
    toggle.textContent = total ? `筛选条件（${total}）` : "筛选条件";
    clear.hidden = !state.query && total === 0 && !Object.values(state.options).some(group => group.query);
  }
  function resetDates() {
    state.from = state.to = "";
    dates.forEach(input => { input.value = ""; });
  }
  clear.onclick = () => {
    query.value = state.query = "";
    state.selected = {};
    groupReset.forEach(reset => reset());
    resetDates();
    resetPage();
    query.focus();
  };

  function resetPage() {
    state.page = 1;
    draw();
  }
  function draw() {
    drawSelection();
    groupRefresh.forEach(refresh => refresh());
    const keyword = normalize(state.query);
    const order = config.sort[state.sort];
    const records = config.items.filter(row => {
      const day = config.date?.value(row) ?? "";
      return (!keyword || config.search(row).some(text => text?.toLowerCase().includes(keyword)))
        && (!state.from || day >= state.from) && (!state.to || day <= state.to)
        && config.matches(row, selection);
    }).sort(order.compare);
    count.textContent = `共 ${records.length} ${config.unit}`;
    results.replaceChildren();
    if (!records.length) {
      results.append(el("p", { class: "empty-soft" },
        [config.items.length ? `没有匹配的${config.unit.slice(1)}。` : config.empty]));
      return;
    }
    const pages = Math.ceil(records.length / PAGE_SIZE);
    state.page = Math.min(state.page, pages);
    const first = (state.page - 1) * PAGE_SIZE;
    results.append(el("ul", { class: config.listClass },
      records.slice(first, first + PAGE_SIZE).map(row => config.card(row, order.date?.(row) ?? ""))));
    if (pages > 1) {
      results.append(renderPager(state.page, pages, page => {
        state.page = page;
        draw();
        count.scrollIntoView({ block: "start" });
        count.focus({ preventScroll: true });
      }));
    }
  }
  const library = el("div", { class: "catalog" }, [
    el("div", { class: "catalog-toolbar" }, [query, sort, clear]), selectedWrap, count, filters, results,
  ]);
  draw();
  return library;
}

function renderPager(page: number, pages: number, select: (next: number) => void) {
  const nav = el("nav", { class: "library-pager", "aria-label": "结果分页" });
  function button(label: string, target: number, name: string) {
    const current = page === target && label === String(page);
    const control = el("button", { type: "button", class: current ? "pager-btn active" : "pager-btn",
      "aria-label": name }, [label]);
    if (current) control.setAttribute("aria-current", "page");
    control.disabled = target < 1 || target > pages;
    control.onclick = () => select(target);
    return control;
  }
  nav.append(button("‹", page - 1, "上一页"));
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
  numbers.forEach((n, i) => {
    if (i && n > numbers[i - 1] + 1) nav.append(el("span", { "aria-hidden": "true" }, ["…"]));
    nav.append(button(String(n), n, `第 ${n} 页`));
  });
  nav.append(button("›", page + 1, "下一页"));
  return nav;
}
