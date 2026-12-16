import { viewState } from "../navigation";
import { store } from "../store";
import { navigate } from "../router";
import { el, clear } from "../utils/dom";
import {
  PERSON_TYPE_LABELS,
  PERSON_TYPES,
  type PersonType,
} from "../types/enums";
import { renderLayout } from "../components/layout";
import { renderPersonCard } from "../components/personCard";

interface PeopleState {
  query: string;
  typeFilter: PersonType | "";
}

export function renderPeople(container: HTMLElement): void {
  const state = viewState<PeopleState>("list", () => ({
    query: "",
    typeFilter: "",
  }));
  clear(container);

  const content = el("div", { class: "view-home" });

  const newPersonBtn = el("button", { class: "btn btn-primary" }, ["新建人物"]);
  newPersonBtn.addEventListener("click", () => navigate("/new"));
  content.appendChild(newPersonBtn);

  /* ------- 搜索 + 类型筛选 ------- */
  const listWrap = el("div", { class: "home-people-list-wrap" });
  const people = store.getPeople();

  if (people.length > 0) {
    const searchRow = el("div", { class: "home-search-row" });
    const searchInput = el("input", {
      type: "search",
      class: "search-input",
      placeholder: "搜索人物…", "aria-label": "搜索人物",
    }) as HTMLInputElement;
    searchInput.value = state.query;
    searchInput.addEventListener("input", () => {
      state.query = searchInput.value;
      refresh();
    });
    searchRow.appendChild(searchInput);

    const typeSelect = el("select", {
      class: "filter-select", "aria-label": "人物类型",
    }) as HTMLSelectElement;
    typeSelect.appendChild(el("option", { value: "" }, ["全部类型"]));
    for (const t of PERSON_TYPES) {
      const opt = el("option", { value: t }, [PERSON_TYPE_LABELS[t]]);
      if (state.typeFilter === t) opt.selected = true;
      typeSelect.appendChild(opt);
    }
    typeSelect.addEventListener("change", () => {
      state.typeFilter = typeSelect.value as PersonType | "";
      refresh();
    });
    searchRow.appendChild(typeSelect);

    content.appendChild(searchRow);
  }

  content.appendChild(listWrap);

  function refresh(): void {
    clear(listWrap);
    const all = store.getPeople();
    const q = state.query.trim().toLowerCase();
    const filtered = all.filter((p) => {
      if (state.typeFilter && p.type !== state.typeFilter) return false;
      if (q) {
        const haystack = [p.name, p.description ?? ""]
          .join("\n")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    if (all.length === 0) {
      listWrap.appendChild(
        el("div", { class: "empty-state" }, [
          "还没有人物档案。点击「新建人物」开始记录。",
        ])
      );
      return;
    }

    if (filtered.length === 0) {
      listWrap.appendChild(
        el("div", { class: "empty-soft" }, ["没有匹配的人物。"])
      );
      return;
    }

    const ul = el("ul", { class: "person-list" });
    for (const person of filtered) ul.appendChild(renderPersonCard(person));
    listWrap.appendChild(ul);
  }

  refresh();

  container.appendChild(renderLayout({ title: "人物档案", showBack: true, backTo: "/", content }));
}
