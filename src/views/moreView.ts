import { renderLayout } from "../components/layout";
import { el } from "../utils/dom";

export function renderMore(container: HTMLElement) {
  container.append(renderLayout({ title: "更多", showBack: true, content:
    el("div", { class: "more-links" }, [
      ["/search", "search", "全局搜索", "查找已归档的人物、材料和研究"],
      ["/data", "data", "数据管理", "导出资料库或查看可恢复的原件"],
      ["/how-it-works", "help", "使用指南", "了解归档、研究与证据计权"],
    ].map(([path, icon, label, description]) => el("a", { href: "#" + path, class: "more-link", "aria-label": label }, [
      el("span", { class: "nav-icon icon-" + icon, "aria-hidden": "true" }),
      el("span", {}, [el("strong", {}, [label]), el("small", {}, [description])]),
      el("span", { "aria-hidden": "true" }, ["›"]),
    ]))) }));
}
