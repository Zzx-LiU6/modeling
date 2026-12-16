import { el } from "../utils/dom";
import { back } from "../navigation";
import { PERSON_TYPES, PERSON_TYPE_LABELS } from "../types/enums";
import type { Person } from "../types/model";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export const option = (value: string, label: string) => el("option", { value }, [label]);

export function labeled(label: string, control: Field, className = "form-group") {
  return el("div", { class: className }, [el("label", { for: control.id }, [label]), control]);
}

export function editorSection(title: string, ...children: Node[]) {
  return el("section", { class: "editor-section" }, [el("h2", {}, [title]), ...children]);
}

export function editorActions(label: string, fallback: string) {
  const cancel = el("button", { type: "button", class: "btn" }, ["取消"]);
  cancel.onclick = () => back(fallback);
  return el("div", { class: "form-actions" }, [
    el("button", { type: "submit", class: "btn btn-primary" }, [label]), cancel,
  ]);
}

export function feedback(id: string) {
  const node = el("p", { id, class: "form-error", "aria-live": "assertive", tabindex: "-1" });
  node.hidden = true;
  let invalid: Field | undefined;
  let inline: HTMLElement | undefined;
  function reset() {
    invalid?.removeAttribute("aria-invalid");
    invalid?.removeAttribute("aria-errormessage");
    inline?.remove();
    invalid = inline = undefined;
    node.hidden = true;
    node.textContent = "";
  }
  function show(message: string, field?: Field) {
    reset();
    if (field) {
      invalid = field;
      inline = el("p", { class: "form-error", id: id + "-field", "aria-live": "assertive" }, [message]);
      field.after(inline);
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-errormessage", inline.id);
      field.focus();
      return;
    }
    node.textContent = message;
    node.hidden = false;
    node.focus();
  }
  return { node, reset, show };
}

export function personIdentity(prefix: string, person?: Pick<Person, "name" | "type">) {
  const name = el("input", { id: prefix + "-name", type: "text", maxlength: "50", "aria-required": "true" });
  name.value = person?.name ?? "";
  const type = el("select", { id: prefix + "-type" }, PERSON_TYPES.map(key => option(key, PERSON_TYPE_LABELS[key])));
  if (person) type.value = person.type;
  return { name, type, fields: [labeled("名称（必填）", name), labeled("类型", type)] };
}
