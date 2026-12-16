import type { Person } from "../types/model";
import { PERSON_TYPE_LABELS } from "../types/enums";
import { el } from "../utils/dom";
import { formatDateTime } from "../utils/date";
import { store } from "../store";
import { navigate } from "../router";

export interface PersonCardCounts {
  materials: number;
  studies: number;
  traits: number;
  evidence: number;
}

function readCounts(id: string): PersonCardCounts {
  const studies = store.getAnalysesForPerson(id);
  return {
    materials: store.getMaterialsForPerson(id).length,
    studies: studies.length,
    traits: studies.reduce((total, a) => total + a.traits.length, 0),
    evidence: studies.reduce((total, a) => total + a.evidence.length, 0),
  };
}

export function renderPersonCard(person: Person, counts = readCounts(person.id),
                                 date = `更新于 ${formatDateTime(person.updatedAt)}`): HTMLElement {
  const li = el("li", { class: "person-card" });
  const card = el("div", { class: "person-card-inner" });

  const mainBtn = el("button", {
    class: "person-card-main",
    type: "button",
  });
  mainBtn.addEventListener("click", () =>
    navigate(`/person/${encodeURIComponent(person.id)}`)
  );
  card.appendChild(mainBtn);

  const pinBtn = el(
    "button",
    {
      class: `person-pin-btn ${person.pinned ? "active" : ""}`,
      type: "button",
      title: person.pinned ? "取消置顶" : "置顶",
      "aria-label": person.pinned ? "取消置顶" : "置顶",
      "aria-pressed": String(!!person.pinned),
    },
    [el("span", { class: "nav-icon icon-pin", "aria-hidden": "true" })]
  );
  pinBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    store.togglePersonPin(person.id);
  });
  card.appendChild(pinBtn);

  mainBtn.appendChild(
    el("div", { class: "person-card-title" }, [person.name])
  );

  const metaParts: string[] = [
    PERSON_TYPE_LABELS[person.type],
    `材料 ${counts.materials} 份`,
    `研究 ${counts.studies} 条`,
  ];
  if (counts.traits > 0) metaParts.push(`人物判断 ${counts.traits} 条`);
  if (counts.evidence > 0) metaParts.push(`八维证据 ${counts.evidence} 条`);
  if (date) metaParts.push(date);

  mainBtn.appendChild(el("div", { class: "person-card-meta" }, metaParts.map(part => el("span", {}, [part]))));

  if (person.description) {
    mainBtn.appendChild(
      el("div", { class: "person-card-desc" }, [person.description])
    );
  }

  li.appendChild(card);
  return li;
}