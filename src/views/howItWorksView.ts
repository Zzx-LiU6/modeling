import { el, clear } from "../utils/dom";
import { renderLayout } from "../components/layout";

export function renderHowItWorks(container: HTMLElement): void {
  clear(container);

  const steps = el("ol", { class: "guide-steps" });
  const stages = [
    ["人物", "为正在观察的人建立档案。"],
    ["材料", "归档原始材料，例如采访、聊天、Bubble 或事件记录。事情发生后就可以保存，理解可以随后形成。"],
    ["观察", "基础观察直接关联一份或多份材料，并可为每份单独记录原文位置。综合观察从已保存的依据观察归纳而来。观察描述由你填写。"],
    ["研究", "选择研究对象，然后引用材料、观察或两者。至少有一份有效直接材料，或一条可追溯到现存材料的观察。依据缺失的观察可以作为补充。"],
    ["人物理解", "随着材料和研究积累，对人物形成较稳定的理解，并根据新的记录持续核对。"],
  ];
  for (const [label, description] of stages) {
    steps.append(el("li", {}, [el("h3", {}, [label]), el("p", {}, [description])]));
  }
  const content = el("div", { class: "guide detail-stack" }, [
    el("section", { class: "archive-panel" }, [
      el("h2", {}, ["从材料开始"]),
      el("p", {}, ["Noema 是以人物研究为中心的个人研究工作台。可以从人物档案、材料库或研究库开始。"]),
      steps, el("blockquote", {}, ["理解从来不是一个完成时。"]),
    ]),
    el("section", { class: "archive-panel" }, [
      el("h2", {}, ["可选的理论视角"]),
      el("p", {}, ["需要解释时，可以使用荣格认知功能（",
        el("span", { lang: "en" }, ["Jungian cognitive functions"]), "）等理论视角。材料和研究可独立保存。"]),
    ]),
    el("section", { class: "archive-panel" }, [
      el("h2", {}, ["记录和核对依据"]),
      el("p", {}, ["聊天、自述和个人回忆可原样存作材料。用来源属性标记当事人自述、第三方记述或公开资料；日期不确定时可以保留时间范围，公开链接可选。"]),
      el("p", {}, ["从材料详情创建基础观察，或将另一份材料关联到已有基础观察。重复录入前先在观察记录中搜索；发现可能重复时可以手工建立提示。"]),
      el("p", {}, ["依据齐全只表示来源链路完整。若部分分支失去依据会标记不完整；无法追溯到现存材料则标记缺失。待复核独立显示，可以在核对后确认指定的依据边。"]),
      el("p", {}, ["可以继续从材料直接新建研究，也可以在研究编辑器选择观察。观察引用保留自己的追溯路径，八维证据仍需手工记录。V2.2 不包含大五人格积分。"]),
    ]),
    el("section", { class: "archive-panel" }, [
      el("h2", {}, ["迁移、备份与恢复"]),
      el("p", {}, ["如果当前浏览器有 v7 资料，先下载原件，核对预览后选择“备份并迁移”。v8 使用独立主库，旧客户端的编辑不会自动同步。"]),
      el("p", {}, ["在数据管理下载正式备份。恢复时先核对导入预览和目标资料库，确认后整库替换。旧版备份可以通过迁移预览导入；建议先在隔离浏览器资料中验证。"]),
    ]),
    el("div", {}, [el("a", { class: "btn btn-primary", href: "#/" }, ["进入研究工作台"])]),
  ]);

  container.append(renderLayout({ title: "使用指南", showBack: true, backTo: "/", content }));
}
