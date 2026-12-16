import { store } from "../store";
import { bindEditor } from "../navigation";
import { formatCalendarDate } from "../utils/date";
import { el, clear } from "../utils/dom";
import type { PersonType } from "../types/enums";
import { renderLayout } from "../components/layout";
import { editorActions, editorSection, feedback, labeled, option, personIdentity } from "../components/editorFields";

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
  const { name, type, fields } = personIdentity("person", editing);
  const birthday = el("input", { id: "person-birthday", type: "date", "aria-describedby": "person-birthday-hint" });
  birthday.value = editing?.birthday ?? "";
  const initialBirthday = birthday.value;
  const birthdayField = labeled("生日", birthday);
  const birthdayHint = el("p", { class: "hint", id: "person-birthday-hint" });
  birthdayField.append(birthdayHint);
  const birthdayFeedback = () => {
    birthdayHint.textContent = birthday.value ? formatCalendarDate(birthday.value) : "选填，请选择年、月、日。";
  };
  birthday.addEventListener("input", birthdayFeedback);
  birthdayFeedback();
  if (!initialBirthday && editing?.birthday) {
    birthdayHint.textContent = `原记录：${editing.birthday}。可选择明确的年、月、日更新。`;
  }
  const mbti = el("input", { id: "person-mbti", maxlength: "8" });
  mbti.value = editing?.mbti ?? "";
  const existingGender = editing?.gender ?? "";
  const genderChoices = ["男", "女", "其他"];
  if (existingGender && !genderChoices.includes(existingGender)) genderChoices.push(existingGender);
  const gender = el("select", { id: "person-gender" }, [option("", "不指定"), ...genderChoices.map(value => option(value, value))]);
  gender.value = existingGender;
  const description = el("textarea", { id: "person-desc", rows: "5", maxlength: "300" });
  description.value = editing?.description ?? "";
  const errors = feedback("person-error");
  const content = el("form", { class: "form archive-editor" }, [
    editorSection("档案资料",
      el("div", { class: "editor-field-grid" }, [...fields, birthdayField,
        labeled("MBTI（档案记录）", mbti), labeled("性别", gender)]),
      labeled("简短描述", description)),
    errors.node, editorActions(editing ? "保存" : "创建", backTo),
  ]);
  content.addEventListener("input", errors.reset);
  bindEditor(content, () => [name.value, type.value, birthday.value, mbti.value, gender.value, description.value], async () => {
    errors.reset();
    if (!name.value.trim()) { errors.show("请输入名称。", name); return; }
    const input = {
      name: name.value, type: type.value as PersonType, birthday: editing && birthday.value === initialBirthday ? editing.birthday : birthday.value,
      mbti: mbti.value, gender: gender.value, description: description.value,
    };
    if (editing) {
      if (await store.updatePerson(editing.id, input)) return backTo;
    } else {
      const person = await store.addPerson(input);
      if (person) return `/person/${encodeURIComponent(person.id)}`;
    }
  });
  container.append(renderLayout({ title: editing ? "编辑人物" : "新建人物", content, showBack: true, backTo }));
}
