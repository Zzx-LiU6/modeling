import { openDialog } from "../utils/dialog";
import { pageContext, registerInlineEditor, closeInlineEditor, dependencyRecord, type DraftDependency } from "../navigation";
import { store } from "../store";
import { el } from "../utils/dom";
import type { PersonType } from "../types/enums";
import { feedback, personIdentity } from "./editorFields";

export type ModalOptions = {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: (stillHere: () => boolean) => void | Promise<unknown>;
  onCancel?: () => void;
  controls?: HTMLElement;
  canConfirm?: () => boolean;
} & (
  | { operation: "delete" | "unlink" | "link"; targets: DraftDependency[]; onStale?: () => void }
  | { operation: "import"; onStale: () => void }
);

export function showModal(options: ModalOptions): () => void {
  const origin = pageContext();
  const baseline = store.editorVersion();
  const targets = options.operation === "import" ? [] : options.targets;
  let awaitingDecision = true;
  const modal = el("dialog", { class: "modal", "aria-labelledby": "confirm-title", "aria-describedby": "confirm-description" });
  modal.append(el("h2", { class: "modal-title", id: "confirm-title" }, [options.title]),
    el("p", { class: "modal-message", id: "confirm-description" }, [options.message]));

  const actions = el("div", { class: "modal-actions" });

  const cancelBtn = el("button", { class: "btn", type: "button" }, [
    options.cancelText ?? "取消",
  ]);
  function dismiss(restoreFocus: boolean) {
    if (!awaitingDecision) return false;
    awaitingDecision = false;
    origin.signal.removeEventListener("abort", expire);
    close(restoreFocus);
    return true;
  }
  const expire = () => { dismiss(false); };
  const cancel = () => { if (dismiss(origin.current())) options.onCancel?.(); };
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
    if (!origin.current() || !modal.open) { expire(); return; }
    if (options.canConfirm && !options.canConfirm()) return;
    if (!dismiss(true)) return;
    if (!store.editorVersionMatches(baseline) || !store.editorStorageMatches()
        || targets.some(([table, id]) => !dependencyRecord(baseline.data, table, id))) {
      if (options.operation === "import") options.onStale();
      else { store.setError("操作冲突。资料已变更或目标已不可用，请核对后重新确认。"); options.onStale?.(); }
      return;
    }
    void options.onConfirm(origin.sameVisit);
  });
  actions.appendChild(confirmBtn);
  if (options.controls) {
    modal.append(options.controls);
    const sync = () => { confirmBtn.disabled = options.canConfirm ? !options.canConfirm() : false; };
    options.controls.addEventListener("change", sync);
    sync();
  }
  modal.appendChild(actions);
  const close = openDialog(modal, cancelBtn, cancel);
  origin.signal.addEventListener("abort", expire, { once: true });
  return cancel;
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
  const activity = el("p", { "aria-live": "polite", tabindex: "-1" });
  modal.append(activity, el("div", { class: "modal-actions" }, [cancel, confirm]));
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
    const submitted = { name: name.value.trim(), type: type.value as PersonType };
    name.disabled = type.disabled = confirm.disabled = cancel.disabled = true;
    activity.textContent = "正在保存人物，请稍候。";
    activity.focus();
    let saved = false;
    try {
      saved = await onConfirm(submitted);
    } catch (error) {
      store.setError(String(error));
    } finally {
      name.disabled = type.disabled = confirm.disabled = cancel.disabled = false;
      activity.textContent = "";
    }
    if (saved) {
      cleanup();
      return true;
    }
    // Preserve the submitted input and bring keyboard focus back to the form.
    errors.show("人物提交未确认。请查看保存提示，材料草稿会保留。");
    name.focus({ preventScroll: true });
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
