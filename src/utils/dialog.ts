const focusable = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

export function openDialog(dialog: HTMLDialogElement, initial: HTMLElement, dismiss: () => void): (restoreFocus?: boolean) => void {
  const opener = document.activeElement;
  dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
  dialog.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
      dismiss();
    }
  });
  dialog.addEventListener("keydown", event => {
    if (event.key !== "Tab") return;
    const items = [...dialog.querySelectorAll<HTMLElement>(focusable)].filter(item => item.getClientRects().length);
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  });
  document.body.append(dialog);
  dialog.showModal();
  initial.focus();
  return (restoreFocus = true) => {
    dialog.close();
    dialog.remove();
    if (!restoreFocus) return;
    if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) {
      opener.focus({ preventScroll: true });
    } else {
      document.querySelector<HTMLElement>(".app-title")?.focus({ preventScroll: true });
    }
  };
}
