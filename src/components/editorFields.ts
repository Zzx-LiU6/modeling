import { el } from "../utils/dom";
import { back } from "../navigation";
import { PERSON_TYPES, PERSON_TYPE_LABELS } from "../types/enums";
import type { Person } from "../types/model";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export const option = (value: string, label: string) => el("option", { value }, [label]);

const historical = new WeakMap<Field, { raw: string; clear?: () => void }>();

// Browsers can drop line breaks in an input or rewrite them in a textarea.
export function readText(control: Field, original: string | undefined, fallback: string): () => string;
export function readText(control: Field, original?: string): () => string | undefined;
export function readText(control: Field, original?: string, fallback?: string) {
  control.value = original ?? fallback ?? "";
  const displayed = control.value;
  let cleared = false;
  if (original !== undefined && original !== displayed) {
    historical.set(control, {
      raw: original, clear: fallback === undefined ? () => {
        cleared = true;
        control.value = "";
        control.dispatchEvent(new Event("input", { bubbles: true }));
      } : undefined,
    });
  }
  return () => !cleared && control.value === displayed ? original ?? fallback : control.value;
}

export function changedFields<T extends object>(original: Partial<T>, input: T): Partial<T> {
  const keys = Object.keys(input) as (keyof T)[];
  return Object.fromEntries(keys.filter(key => JSON.stringify(original[key]) !== JSON.stringify(input[key]))
    .map(key => [key, input[key]])) as Partial<T>;
}

export function labeled(label: string, control: Field, className = "form-group") {
  const field = el("div", { class: className }, [el("label", { for: control.id }, [label]), control]);
  const saved = historical.get(control);
  if (saved) {
    const hintId = control.id + "-original-hint";
    const hint = el("p", { class: "hint", id: hintId }, ["控件显示与原值不同。未修改时仍保留原值。"]);
    control.setAttribute("aria-describedby", [control.getAttribute("aria-describedby"), hintId].filter(Boolean).join(" "));
    const details = el("details", {}, [
      el("summary", {}, ["查看原始值"]),
      el("pre", { class: "material-panel-content" }, [JSON.stringify(saved.raw)]),
    ]);
    if (saved.clear) {
      const clear = el("button", { class: "btn-link", type: "button", "aria-label": `清除原始值：${label}` }, ["清除原始值"]);
      clear.onclick = () => {
        saved.clear?.();
        hint.textContent = "已清空。保存后生效。";
        clear.disabled = true;
        control.focus();
      };
      details.append(clear);
    }
    field.append(hint, details);
  }
  return field;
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
  const readName = readText(name, person?.name, "");
  const type = el("select", { id: prefix + "-type" }, PERSON_TYPES.map(key => option(key, PERSON_TYPE_LABELS[key])));
  if (person) type.value = person.type;
  return { name, type, readName, fields: [labeled("名称（必填）", name), labeled("类型", type)] };
}
