import { store } from "../store";
import { navigate } from "../router";
import { el, clear } from "../utils/dom";
import { PERSON_TYPE_LABELS, PERSON_TYPES } from "../types/enums";
import { renderLayout } from "../components/layout";
import { renderPersonCard, type PersonCardCounts } from "../components/personCard";
import { renderLibrary, type SortOption } from "../components/library";
import { byName, timestampSort } from "../utils/librarySort";
import { formatDateTime } from "../utils/date";
import type { Person } from "../types/model";

interface PersonRow extends PersonCardCounts {
  person: Person;
  activity: number;
  latestResearch?: string;
}

export function renderPeople(container: HTMLElement): void {
  clear(container);
  const data = store.getData();
  const byId = new Map<string, PersonRow>(data.people.map(person => [person.id, {
    person, materials: 0, studies: 0, traits: 0, evidence: 0, activity: -Infinity,
  }]));
  for (const material of data.materials) {
    for (const id of material.personIds) {
      const row = byId.get(id);
      if (row) row.materials++;
    }
  }
  for (const study of data.analyses) {
    const row = study.subjectPersonId ? byId.get(study.subjectPersonId) : undefined;
    if (!row) continue;
    row.studies++;
    row.traits += study.traits.length;
    row.evidence += study.evidence.length;
    const updated = Date.parse(study.updatedAt);
    if (updated > row.activity) {
      row.activity = updated;
      row.latestResearch = study.updatedAt;
    }
  }
  const options: SortOption<PersonRow>[] = [
    { label: "最近研究活动", compare: (a, b) => b.activity - a.activity,
      date: row => row.latestResearch ? "研究更新 · " + formatDateTime(row.latestResearch) : "暂无研究活动" },
    timestampSort("最近创建", "创建", row => row.person.createdAt),
    timestampSort("最早创建", "创建", row => row.person.createdAt, true),
    { label: "姓名 A–Z（拼音）", compare: (a, b) => byName.compare(a.person.name, b.person.name) },
    { label: "姓名 Z–A（拼音）", compare: (a, b) => byName.compare(b.person.name, a.person.name) },
    { label: "关联材料数 · 从多到少", compare: (a, b) => b.materials - a.materials },
    { label: "研究数量 · 从多到少", compare: (a, b) => b.studies - a.studies },
  ];
  const types = new Set(data.people.map(person => person.type));
  const add = el("button", { class: "btn btn-primary", type: "button" }, ["新建人物"]);
  add.onclick = () => navigate("/new");
  const content = el("div", { class: "view-home" }, [el("div", { class: "library-top" }, [add]), renderLibrary<PersonRow>({
    items: [...byId.values()], searchLabel: "搜索人物",
    sort: options.map(option => ({ ...option, compare: (a, b) =>
      Number(!!b.person.pinned) - Number(!!a.person.pinned)
      || option.compare(a,b) || byName.compare(a.person.name, b.person.name) })),
    filters: [{ key: "type", label: "人物类型", options: PERSON_TYPES.filter(type => types.has(type))
      .map(type => [type, PERSON_TYPE_LABELS[type]]) }],
    search: ({ person: p }) => [p.name, p.description, PERSON_TYPE_LABELS[p.type], p.birthday, p.gender, p.mbti],
    matches: ({ person }, selected) => selected.any("type", person.type),
    card: (row, date) => renderPersonCard(row.person, row, date),
    listClass: "person-list", unit: "位人物", empty: "还没有人物档案。点击「新建人物」开始记录。",
  })]);
  container.append(renderLayout({ title: "人物档案", contextualBack: true, backTo: "/", content }));
}
