import { openDialog } from "../utils/dialog";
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
  const modal = el("dialog", { class: "modal", "aria-labelledby": "confirm-title", "aria-describedby": "confirm-description" });
  modal.append(el("h2", { class: "modal-title", id: "confirm-title" }, [options.title]),
    el("p", { class: "modal-message", id: "confirm-description" }, [options.message]));

  const actions = el("div", { class: "modal-actions" });

  const cancelBtn = el("button", { class: "btn", type: "button" }, [
    options.cancelText ?? "取消",
  ]);
  const cancel = () => { close(); options.onCancel?.(); };
  cancelBtn.addEventListener("click", cancel);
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
    close();
    options.onConfirm();
  });
  actions.appendChild(confirmBtn);
  modal.appendChild(actions);
  const close = openDialog(modal, cancelBtn, cancel);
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
  const messages = document.querySelector<HTMLElement>(".data-messages");
  const app = document.getElementById("app");
  const modal = el("dialog", { class: "modal archive-editor quick-person-modal", "aria-labelledby": "quick-person-title" });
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
    errors.show("人物提交未确认。请查看保存提示，材料草稿会保留。");
    return false;
  }

  function cleanup() {
    unregister();
    if (messages && app) app.before(messages);
    close();
  }

  name.onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void create(); }
  };
  if (messages) modal.append(messages); // Recovery downloads remain inside the modal focus boundary.
  const close = openDialog(modal, name, () => closeInlineEditor());
}
