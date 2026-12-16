import { el, clear } from "../utils/dom";
import { renderLayout } from "../components/layout";

export function renderHowItWorks(container: HTMLElement): void {
  clear(container);

  const steps = el("ol", { class: "guide-steps" });
  const stages = [
    ["人物", "为正在观察的人建立档案。"],
    ["材料", "归档原始材料，例如采访、聊天、Bubble 或事件记录。事情发生后就可以保存，理解可以随后形成。"],
    ["研究", "把相关材料放在一起，记录观察、想法和判断。可以先积累材料，再逐渐明确研究问题。"],
    ["人物理解", "随着材料和研究积累，对人物形成较稳定的理解，并根据新的记录持续核对。"],
  ];
  for (const [label, description] of stages) {
    steps.append(el("li", {}, [el("h3", {}, [label]), el("p", {}, [description])]));
  }
  const content = el("div", { class: "guide detail-stack" }, [
    el("section", { class: "archive-panel" }, [
      el("h2", {}, ["从材料开始"]),
      el("p", {}, ["Cognitive Model 用于归档和研究。先保存发生过的事情，再逐步形成对人物的理解。"]),
      steps,
    ]),
    el("section", { class: "archive-panel" }, [
      el("h2", {}, ["可选的理论视角"]),
      el("p", {}, ["需要解释时，可以使用荣格认知功能（",
        el("span", { lang: "en" }, ["Jungian cognitive functions"]), "）等理论视角。材料和研究可独立保存。"]),
    ]),
    el("div", {}, [el("a", { class: "btn btn-primary", href: "#/" }, ["进入研究工作台"])]),
  ]);

  container.append(renderLayout({ title: "使用指南", showBack: true, backTo: "/", content }));
}
