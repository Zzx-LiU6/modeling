import { store } from "../store";
import { bindEditor } from "../navigation";
import { formatCalendarDate } from "../utils/date";
import { el, clear } from "../utils/dom";
import type { PersonType } from "../types/enums";
import { renderLayout } from "../components/layout";
import { changedFields, editorActions, editorSection, feedback, labeled, option, personIdentity, readText } from "../components/editorFields";

export interface PersonFormOptions { editPersonId?: string }

export function renderPersonForm(container: HTMLElement, options: PersonFormOptions = {}): void {
  clear(container);
  const editing = options.editPersonId ? store.getPerson(options.editPersonId) : undefined;
  if (options.editPersonId && !editing) {
    container.append(renderLayout({
      title: "未找到", showBack: true, backTo: "/people",
      content: el("p", { class: "empty-state" }, ["未找到该人物。"]),
    }));
    return;
  }
  const backTo = editing ? `/person/${encodeURIComponent(editing.id)}` : "/people";
  const { name, type, fields, readName } = personIdentity("person", editing);
  const birthday = el("input", { id: "person-birthday", type: "date", "aria-describedby": "person-birthday-hint" });
  const readBirthday = readText(birthday, editing?.birthday);
  const birthdayField = labeled("生日", birthday);
  const birthdayHint = el("p", { class: "hint", id: "person-birthday-hint" });
  birthdayField.append(birthdayHint);
  const birthdayFeedback = () => {
    birthdayHint.textContent = birthday.value ? formatCalendarDate(birthday.value) : "选填，请选择年、月、日。";
  };
  birthday.addEventListener("input", birthdayFeedback);
  birthdayFeedback();

  const mbti = el("input", { id: "person-mbti", maxlength: "8" });
  const readMbti = readText(mbti, editing?.mbti);
  const existingGender = editing?.gender ?? "";
  const genderChoices = ["男", "女", "其他"];
  if (existingGender && !genderChoices.includes(existingGender)) genderChoices.push(existingGender);
  const gender = el("select", { id: "person-gender" }, [option("", "不指定"), ...genderChoices.map(value => option(value, value))]);
  const readGender = readText(gender, editing?.gender);
  const description = el("textarea", { id: "person-desc", rows: "5", maxlength: "300" });
  const readDescription = readText(description, editing?.description);
  const errors = feedback("person-error");
  const content = el("form", { class: "form archive-editor" }, [
    editorSection("档案资料",
      el("div", { class: "editor-field-grid" }, [...fields, birthdayField,
        labeled("MBTI（档案记录）", mbti), labeled("性别", gender)]),
      labeled("简短描述", description)),
    errors.node, editorActions(editing ? "保存" : "创建", backTo),
  ]);
  content.addEventListener("input", errors.reset);
  const values = () => ({
    name: readName(), type: type.value as PersonType,
    birthday: readBirthday(),
    mbti: readMbti(),
    gender: readGender(),
    description: readDescription(),
  });
  bindEditor(content, values, async () => {
    errors.reset();
    const input = values();
    if (!input.name.trim()) { errors.show("请输入名称。", name); return; }
    if (editing) {
      if (await store.updatePerson(editing.id, changedFields(editing, input))) return backTo;
    } else {
      const person = await store.addPerson(input);
      if (person) return `/person/${encodeURIComponent(person.id)}`;
    }
  }, () => [["people", editing?.id]]);
  container.append(renderLayout({ title: editing ? "编辑人物" : "新建人物", content, showBack: true, backTo }));
}
