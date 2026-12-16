import { renderLayout } from "../components/layout";
import { el } from "../utils/dom";

export function renderMore(container: HTMLElement) {
  container.append(renderLayout({ title: "更多", showBack: true, content:
    el("div", { class: "detail-stack more-links" }, [
      el("a", { href: "#/search", class: "archive-panel detail-link" }, ["全局搜索"]),
      el("a", { href: "#/data", class: "archive-panel detail-link" }, ["数据管理"]),
      el("a", { href: "#/how-it-works", class: "archive-panel detail-link" }, ["使用指南"]),
    ]) }));
}
