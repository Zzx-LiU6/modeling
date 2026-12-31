import { el } from "../utils/dom";
import { back, draftAccess, hasContextualBack } from "../navigation";
import { parseHash } from "../router";

export interface LayoutHeaderAction {
  label: string;
  title?: string;
  onClick: () => void;
}

export interface LayoutOptions {
  title: string;
  subtitle?: string;
  content: HTMLElement;
  showBack?: boolean;
  contextualBack?: boolean;
  backLabel?: string;
  titleClass?: string;
  backTo?: string;
  headerAction?: LayoutHeaderAction;
}

const destinations = [
  ["/", "研究工作台", "工作台", "home"], ["/people", "人物档案", "人物", "users"],
  ["/materials", "材料库", "材料", "library"], ["/research", "研究库", "研究", "research"],
  ["/search", "全局搜索", "搜索", "search"],
  ["/data", "数据管理", "数据", "data"],
  ["/more", "更多", "更多", "more"],
  ["/how-it-works", "使用指南", "指南", "help"],
] as const;

function navigation() {
  const nav = el("nav", { class: "archive-nav", "aria-label": "工作空间" });
  const routes = parseHash(location.hash);
  const active = {
    home: "/", people: "/people", personDetail: "/people", editPerson: "/people", newPerson: "/people",
    functionDetail: "/people", materials: "/materials", newMaterial: "/materials", editMaterial: "/materials",
    observations: "/materials", newObservation: "/materials", observationDetail: "/materials", editObservation: "/materials", observationNotFound: "/materials",
    materialDetail: "/materials", addAnalysis: "/research", researchLibrary: "/research", newResearch: "/research",
    researchDetail: "/research", editResearch: "/research", addMaterialsToResearch: "/research",
    search: "/search", data: "/data", more: "/more", howItWorks: "/how-it-works", notFound: "",
  }[routes.name];
  nav.append(el("a", { class: "archive-brand", href: "#/", "aria-label": "Noema 首页" }, [
    el("span", { class: "brand-mark" }, ["N"]), el("span", {}, ["Noema"]),
  ]));
  for (const [path, title, short, icon] of destinations) {
    const item = el("a", { href: "#" + path, class: "archive-destination nav-" + icon, title, "aria-label": title }, [
      el("span", { class: "nav-icon icon-" + icon, "aria-hidden": "true" }),
      el("span", { class: "nav-full" }, [title]), el("span", { class: "nav-short" }, [short]),
    ]);
    if (path === active || (path === "/more" && ["/data", "/how-it-works", "/search"].includes(active))) item.setAttribute("aria-current", "location");
    nav.append(item);
  }
  return nav;
}

export function renderLayout(options: LayoutOptions): HTMLElement {
  const root = el("div", { class: "layout" });

  const route = parseHash(location.hash).name;
  const home = route === "home";
  const header = el("header", { class: home ? "app-header workspace-header" : "app-header" });
  const actions = home ? el("div", { class: "workspace-header-actions" }) : header;
  const utility = el("div", { class: "page-utility" });
  const showBack = options.showBack || (options.contextualBack && hasContextualBack());
  if (showBack) {
    const backBtn = el("button", { class: "btn btn-back", type: "button" }, [
      options.backLabel ?? "← 返回",
    ]);
    backBtn.addEventListener("click", () => {
      back(options.backTo ?? "/");
    });
    utility.append(backBtn);
  }

  const titleWrap = el("div", { class: "app-title-wrap" });
  titleWrap.append(el("a", { class: "brand-mark mobile-brand", href: "#/", "aria-label": "Noema 首页" }, ["N"]));
  titleWrap.appendChild(el("h1", { tabindex: "-1", class: ["app-title", options.titleClass].filter(Boolean).join(" ") }, [options.title]));
  if (options.subtitle) {
    titleWrap.appendChild(
      el("p", { class: "app-subtitle" }, [options.subtitle])
    );
  }
  header.appendChild(titleWrap);

  if (options.headerAction) {
    const actionBtn = el(
      "button",
      {
        class: "btn btn-primary",
        type: "button",
        title: options.headerAction.title ?? options.headerAction.label,
      },
      [options.headerAction.label]
    );
    actionBtn.addEventListener("click", options.headerAction.onClick);
    actions.append(actionBtn);
  }

  if (!["search", "more"].includes(route)) {
    (showBack ? utility : actions).append(el("a", { class: "btn mobile-search", href: "#/search", "aria-label": "全局搜索" },
      [el("span", { class: "nav-icon icon-search", "aria-hidden": "true" })]));
  }
  if (home) header.append(actions);
  header.append(draftAccess());
  if (showBack) root.append(utility);
  root.append(header);

  const main = el("main", { class: "app-main" });
  main.appendChild(options.content);
  root.appendChild(main);

  const editing = ["newPerson", "editPerson", "newMaterial", "editMaterial",
    "newResearch", "editResearch", "addAnalysis", "addMaterialsToResearch", "newObservation", "editObservation"].includes(route);
  return el("div", { class: editing ? "archive-shell archive-edit-mode" : "archive-shell" }, [navigation(), root]);
}