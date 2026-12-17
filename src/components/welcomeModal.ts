import { openDialog } from "../utils/dialog";
import { el } from "../utils/dom";

const ONBOARDING_KEY = "cognitive-model:onboarded";

export function isOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === "1";
  } catch {
    return false;
  }
}

export function markOnboarded(): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, "1");
  } catch {
    /* ignore */
  }
}

export interface WelcomeModalOptions {
  onExample: () => void;
  onStart: () => void;
  onDismiss: () => void;
}

export function showWelcomeModal(options: WelcomeModalOptions): void {
  const modal = el("dialog", {
    class: "modal welcome-modal welcome-modal-compact", "aria-labelledby": "welcome-title",
  });
  modal.appendChild(el("h2", { id: "welcome-title", class: "welcome-title" }, ["Noema"]));

  modal.appendChild(
    el("p", { class: "welcome-lead" }, [
      el("span", { lang: "en" }, ["Personal Research Workspace"]), " · 个人研究工作台",
    ])
  );

  modal.appendChild(
    el("blockquote", { class: "welcome-quote" }, [
      "Understanding is always a work in progress.", el("p", {}, ["理解从来不是一个完成时。"]),
    ])
  );

  const actions = el("div", {
    class: "welcome-actions welcome-actions-stack",
  });

  const exampleBtn = el(
    "button",
    { class: "btn", type: "button" },
    ["看一个例子"]
  );
  exampleBtn.addEventListener("click", () => {
    close();
    options.onExample();
  });
  actions.appendChild(exampleBtn);

  const startBtn = el(
    "button",
    { class: "btn btn-primary", type: "button" },
    ["开始使用"]
  );
  startBtn.addEventListener("click", () => {
    close();
    options.onStart();
  });
  actions.appendChild(startBtn);

  modal.appendChild(actions);
  const close = openDialog(modal, exampleBtn, () => { close(); options.onDismiss(); });
}