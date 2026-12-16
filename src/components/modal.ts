import { registerInlineEditor, closeInlineEditor } from "../navigation";
import { el } from "../utils/dom";
import type { PersonType } from "../types/enums";
import { feedback, personIdentity } from "./editorFields";

export interface ModalOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
}

export function showModal(options: ModalOptions): void {
  const backdrop = el("div", { class: "modal-backdrop" });
  const modal = el("div", { class: "modal" });

  modal.appendChild(el("h3", { class: "modal-title" }, [options.title]));
  modal.appendChild(el("p", { class: "modal-message" }, [options.message]));

  const actions = el("div", { class: "modal-actions" });

  const cancelBtn = el("button", { class: "btn", type: "button" }, [
    options.cancelText ?? "取消",
  ]);
  cancelBtn.addEventListener("click", () => {
    cleanup();
    options.onCancel?.();
  });
  actions.appendChild(cancelBtn);

  const confirmBtn = el(
    "button",
    {
      class: `btn ${options.danger ? "btn-danger" : "btn-primary"}`,
      type: "button",
    },
    [options.confirmText ?? "确认"]
  );
  confirmBtn.addEventListener("click", () => {
    cleanup();
    options.onConfirm();
  });
  actions.appendChild(confirmBtn);
  modal.appendChild(actions);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  function cleanup() {
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  }

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) {
      cleanup();
      options.onCancel?.();
    }
  });
}

/* ---------------- 内联快速新建人物 ---------------- */

export interface QuickPersonInput {
  name: string;
  type: PersonType;
}

export function showPersonQuickCreate(
  onConfirm: (input: QuickPersonInput) => Promise<boolean>,
  onCancel?: () => void
): void {
  const opener = document.activeElement as HTMLElement | null;
  const page = document.querySelector<HTMLElement>(".archive-shell");
  const backdrop = el("div", { class: "modal-backdrop quick-person-backdrop" });
  const modal = el("div", { class: "modal archive-editor", role: "dialog", "aria-labelledby": "quick-person-title" });
  const { name, type, fields } = personIdentity("quick-person");
  const errors = feedback("quick-person-error");
  modal.append(el("h3", { class: "modal-title", id: "quick-person-title" }, ["新建人物"]), ...fields, errors.node);
  modal.addEventListener("input", errors.reset);

  const cancel = el("button", { class: "btn", type: "button" }, ["取消"]);
  const confirm = el("button", { class: "btn btn-primary", type: "button" }, ["创建并选中"]);
  cancel.onclick = () => closeInlineEditor();
  confirm.onclick = () => void create();
  modal.append(el("div", { class: "modal-actions" }, [cancel, confirm]));
  const initialType = type.value;
  const unregister = registerInlineEditor({
    dirty: () => name.value !== "" || type.value !== initialType,
    save: create,
    saving: () => confirm.disabled,
    close: () => { cleanup(); onCancel?.(); },
  });

  async function create(): Promise<boolean> {
    if (confirm.disabled) return false;
    errors.reset();
    if (!name.value.trim()) { errors.show("请输入名称。", name); return false; }
    confirm.disabled = true;
    try {
      if (await onConfirm({ name: name.value.trim(), type: type.value as PersonType })) {
        cleanup();
        return true;
      }
    } finally { confirm.disabled = false; }
    errors.show("人物未保存。可重试或取消，材料草稿会保留。");
    return false;
  }

  function onKey(event: KeyboardEvent) {
    if (document.querySelector("dialog[open]")) return; // The exit confirmation owns focus.
    if (event.key === "Escape") { event.preventDefault(); closeInlineEditor(); }
    if (event.key !== "Tab") return;
    const items = [...modal.querySelectorAll<HTMLElement>("input, select, button:not(:disabled)"),
      ...document.querySelectorAll<HTMLElement>(".data-messages [role=alert] button")];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
      event.preventDefault();
      (event.shiftKey ? items[items.length - 1] : items[0])?.focus();
    }
  }

  function cleanup() {
    unregister();
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
    if (page) page.inert = false;
    opener?.focus();
  }

  name.onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void create(); }
  };
  backdrop.onclick = event => { if (event.target === backdrop) closeInlineEditor(); };
  backdrop.append(modal);
  document.body.append(backdrop);
  if (page) page.inert = true;
  document.addEventListener("keydown", onKey);
  name.focus();
}
