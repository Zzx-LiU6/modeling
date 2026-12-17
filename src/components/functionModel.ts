import type { PersonModel, FunctionModel } from "../types/model";
import {
  COGNITIVE_FUNCTIONS,
  CONFIDENCE_LABELS,
  FUNCTION_DESCRIPTIONS,
  EVIDENCE_LEVEL_LABELS,
  TENDENCY_LABELS,
} from "../types/enums";
import { el } from "../utils/dom";
import { navigate } from "../router";

export function renderFunctionModel(
  model: PersonModel,
  personId: string
): HTMLElement {
  const wrap = el("div", { class: "function-model" });
  const byFunction = new Map(model.functions.map(fm => [fm.function, fm]));
  const functions = COGNITIVE_FUNCTIONS.flatMap(fn => {
    const fm = byFunction.get(fn);
    return fm ? [fm] : [];
  });
  const ul = el("ul", { class: "function-list" });
  for (const fm of functions) {
    ul.appendChild(renderFunctionCard(fm, personId));
  }
  wrap.append(renderEvidenceDistribution(functions), ul);
  return wrap;
}

function renderEvidenceDistribution(functions: readonly FunctionModel[]): HTMLElement {
  const count = el("button", { class: "btn", type: "button", "aria-pressed": "true" }, ["证据条数"]);
  const weight = el("button", { class: "btn", type: "button", "aria-pressed": "false" }, ["加权证据"]);
  const scaleLabel = el("p", { class: "model-note", "aria-live": "polite" });
  const rows = el("ul", { class: "evidence-plot" });

  function draw(weighted: boolean) {
    const values = functions.map(fm => ({
      fn: fm.function,
      against: weighted ? fm.againstWeight : fm.againstCount,
      support: weighted ? fm.supportWeight : fm.supportCount,
    }));
    const max = Math.max(0, ...values.flatMap(({ against, support }) => [against, support]));
    count.setAttribute("aria-pressed", String(!weighted));
    weight.setAttribute("aria-pressed", String(weighted));
    const unit = weighted ? "强度和" : "条";
    scaleLabel.textContent = max
      ? `统一尺度：反证 ${max} ← 0 → 支持 ${max}（${unit}）`
      : "暂无证据，两侧均为 0。";
    const bar = (side: string, value: number) => el("span", { class: "evidence-half " + side }, [
      el("span", { class: "evidence-bar", style: `width:${max ? (value / max) * 100 : 0}%` }),
    ]);
    rows.replaceChildren(...values.map(({ fn, against, support }) => el("li", {}, [
      el("div", {
        class: "evidence-plot-row", role: "img",
        "aria-label": `${fn} ${FUNCTION_DESCRIPTIONS[fn]}，反证 ${against}，支持 ${support}（${unit}）`,
      }, [
        el("span", {}, [fn]), el("span", { class: "evidence-number" }, [String(against)]),
        el("span", { class: "evidence-track" }, [bar("against", against), bar("support", support)]),
        el("span", { class: "evidence-number" }, [String(support)]),
      ]),
    ])));
  }
  count.onclick = () => draw(false);
  weight.onclick = () => draw(true);
  draw(false);
  return el("section", { class: "evidence-distribution", "aria-label": "整体证据分布" }, [
    el("h3", {}, ["整体证据分布"]),
    el("div", { class: "editor-inline-actions", role: "group", "aria-label": "证据分布显示方式" }, [count, weight]),
    el("p", { class: "model-note" }, ["证据条数统计支持与反证的数量。加权证据分别展示两侧的强度之和。"]),
    el("p", { class: "model-note" }, ["左侧反证，右侧支持。结果仅反映当前收集的证据，不能用于衡量能力、估算人格类型概率或作标准化心理测量。"]),
    scaleLabel, rows,
  ]);
}

function renderFunctionCard(fm: FunctionModel, personId: string): HTMLElement {
  const li = el("li", {
    class: `function-card tendency-${fm.overallTendency}`,
  });
  const btn = el("button", { class: "function-card-inner", type: "button" });
  btn.addEventListener("click", () => {
    navigate(
      `/person/${encodeURIComponent(personId)}/function/${fm.function}`
    );
  });

  btn.appendChild(el("div", { class: "fn-name" }, [fm.function + " · " + FUNCTION_DESCRIPTIONS[fm.function]]));
  btn.appendChild(
    el("div", { class: "fn-tendency" }, [
      `综合倾向：${TENDENCY_LABELS[fm.overallTendency]}`,
    ])
  );
  btn.appendChild(
    el("div", { class: "fn-confidence" }, [
      `支持置信度：${CONFIDENCE_LABELS[fm.confidenceLabel]}`,
    ])
  );
  btn.appendChild(
    el("div", { class: "fn-evidence" }, [
      `证据充分度：${EVIDENCE_LEVEL_LABELS[fm.evidenceLevel]}`,
    ])
  );
  btn.appendChild(
    el("div", { class: "fn-counts" }, [
      `支持 ${fm.supportCount} 条 · 反证 ${fm.againstCount} 条`,
    ])
  );

  if (fm.supportCount > 0 && fm.againstCount > 0) {
    btn.appendChild(el("div", { class: "fn-note" }, ["支持与反证并存"]));
  }

  li.appendChild(btn);
  return li;
}