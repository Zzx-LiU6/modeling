import { observationGraph } from "./core/observationGraph";
import { materialSources } from "./core/materialSources";
// History stores navigation references only. Suspended forms belong to this document.
import { el } from "./utils/dom";
import { openDialog } from "./utils/dialog";
import { downloadJSON } from "./core/importExport";
import { store, type EditorVersion } from "./store";

export type DraftDependency = readonly [table: "people" | "materials" | "analyses" | "observations", id: string | null | undefined];

interface Editor {
  id: string;
  serial: number;
  form: HTMLFormElement;
  baseline: EditorVersion;
  values(): unknown;
  dependencies(): DraftDependency[];
  fixedChoices: HTMLElement[];
  dirty(): boolean;
  save(): Promise<string | void>;
  searchSuspended?: boolean;
  review?: string;
}
interface Position {
  id: string;
  position: number;
  path: string;
  key?: string;
}
interface Stamp extends Position {
  archiveSession: string;
  source?: Position;
  primary: boolean;
}
interface PageState {
  scroll: number;
  expanded: boolean[];
  state: Map<string, unknown>;
}
interface Entry extends Stamp, PageState {
  draftId?: string;
  sourceResearch?: string;
}
interface Draft extends PageState {
  owner: string;
  path: string;
  nodes: Node[];
  editor: Editor;
  append?: (id: string) => void;
  sourceResearch?: string;
}
interface BrowserEntry { key: string; index: number }
interface BrowserNavigation {
  currentEntry: BrowserEntry | null;
  entries(): BrowserEntry[];
}
let browser: BrowserNavigation | undefined;

const ordinaryCacheBudget = 96; // App cache budget, independent of browser history capacity.
const travelDeadline = 750;
const entries = new Map<string, Entry>();
const drafts = new Map<string, Draft>();
let current: Entry;
let session = Math.random().toString(36);
let root: HTMLElement;
let render: () => void;
let view = new AbortController();
let visit = {};
let editor: Editor | undefined;
let editorSequence = 0;
let busy = false;
let dialog: HTMLDialogElement | undefined;
interface InlineEditor {
  dirty(): boolean;
  save(): Promise<boolean>;
  saving(): boolean;
  close(): void;
}
let inline: InlineEditor | undefined;

interface Travel {
  origin: object;
  owner: string;
  to: Position;
  arrive: () => void;
  recover: () => void;
  releaseEditor?: () => void;
  timer: number;
}
let pending: Travel | undefined;
let late: { target: Position; owner: string } | undefined;

const identifier = () => Math.random().toString(36).slice(2);
const pathNow = () => location.hash.slice(1) || "/";
const emptyState = () => ({ scroll: 0, expanded: [], state: new Map<string, unknown>() });
function positionOf(page: Position): Position {
  return { id: page.id, position: page.position, path: page.path, key: page.key };
}
function entry(path: string, position: number, primary = false, source?: Position): Entry {
  return { id: identifier(), path, position, primary, source, archiveSession: session, ...emptyState() };
}
function tag(page: Entry): Stamp {
  return { ...positionOf(page), archiveSession: session, source: page.source, primary: page.primary };
}
function stamp(): Stamp | undefined {
  const state = history.state as Stamp | null;
  if (state && typeof state.archiveSession === "string" && typeof state.id === "string"
      && Number.isSafeInteger(state.position) && state.position >= 0 && state.path === pathNow()) return state;
}
function matches(actual: Position | undefined, target: Position) {
  return actual?.id === target.id && actual.position === target.position && actual.path === target.path;
}
function browserEntries() {
  const list = browser?.entries();
  return list?.length && browser?.currentEntry ? list : undefined;
}

export function pageContext() {
  const signal = view.signal;
  const owner = visit;
  const page = current.id;
  const hash = location.hash;
  const sameVisit = () => visit === owner && current.id === page && location.hash === hash && stamp()?.id === page;
  return { signal, current: () => !signal.aborted && sameVisit(), sameVisit };
}

export function viewState<T>(key: string, initial: () => T): T {
  const values = current.state;
  if (!values.has(key)) values.set(key, initial());
  return values.get(key) as T;
}

const materialLibraryVisits = new Map<string, { state: Entry["state"]; scroll: number; expanded: boolean[] }>();
const isMaterialLibrary = (path: string) => path === "/materials" || path === "/observations";

function remember() {
  current.scroll = window.scrollY;
  current.expanded = Array.from(root.querySelectorAll("details"), node => node.open);
  if (isMaterialLibrary(current.path)) materialLibraryVisits.set(current.path, {
    state: current.state, scroll: current.scroll, expanded: current.expanded,
  });
}

function rememberEntry(page: Entry) {
  const live = browserEntries();
  const keys = live && new Set(live.map(item => item.key));
  entries.delete(page.id);
  entries.set(page.id, page);
  for (const [id, item] of entries) {
    if (id !== page.id && ((keys && item.key && !keys.has(item.key)) || entries.size > ordinaryCacheBudget)) {
      entries.delete(id);
    }
  }
}

function draftAt(page: { id: string; draftId?: string } | undefined) {
  if (!page) return undefined;
  return drafts.get(page.draftId ?? "") ?? [...drafts.values()].find(record => record.owner === page.id);
}

function show(next: Entry, redraw = false) {
  if (!redraw) {
    visit = {};
    if (late?.owner !== next.id) late = undefined;
  }
  view.abort();
  view = new AbortController();
  editor = undefined;
  current = next;
  current.key = browser?.currentEntry?.key;
  rememberEntry(next);
  const draft = draftAt(next);
  if (draft && draft.owner === next.id) {
    drafts.delete(draft.editor.id);
    next.draftId = undefined;
    next.sourceResearch = draft.sourceResearch;
    next.scroll = draft.scroll;
    next.expanded = draft.expanded;
    next.state = draft.state;
    root.replaceChildren(...draft.nodes);
    editor = draft.editor;
    checkEditor(editor, true);
  } else {
    render();
  }
  if (current !== next) return; // A legacy URL was redirected during render.
  updateDraftAccess();
  root.querySelectorAll("details").forEach((node, i) => {
    if (i < next.expanded.length) node.open = next.expanded[i];
  });
  window.scrollTo(0, next.scroll);
  if (document.activeElement === document.body && !document.querySelector("dialog[open]")) {
    root.querySelector<HTMLElement>(".app-title")?.focus({ preventScroll: true });
  }
}

export function archiveChanged() {
  if (editor && editor.baseline.generation !== store.editorVersion().generation) checkEditor(editor);
  refreshView();
}

export function refreshView() {
  if (editor || pending || !matches(stamp(), current)) return;
  remember();
  show(current, true);
}

function write(page: Entry, replace: boolean) {
  if (replace) history.replaceState(tag(page), "", "#" + page.path);
  else history.pushState(tag(page), "", "#" + page.path);
  page.key = browser?.currentEntry?.key;
}

function open(path: string, replace = false, primary = false, draft?: Draft, sourceResearch?: string, detachSource = false) {
  remember();
  const old = current;
  const page = entry(path, old.position + (replace ? 0 : 1), primary, detachSource ? undefined : replace ? old.source : positionOf(old));
  if (draft) {
    draft.owner = page.id;
    page.draftId = draft.editor.id;
  }
  if (!primary && old.path !== path && isMaterialLibrary(old.path) && isMaterialLibrary(path)) {
    const saved = materialLibraryVisits.get(path);
    if (saved) Object.assign(page, { ...saved, state: structuredClone(saved.state) });
  }
  page.sourceResearch = sourceResearch;
  write(page, replace);
  if (replace) entries.delete(old.id);
  else for (const [id, saved] of entries) {
    if (saved.position > old.position) entries.delete(id); // Drafts have their own owners and payloads.
  }
  show(page);
}

function freezeTravelEditor() {
  const shell = root.querySelector<HTMLElement>(".archive-edit-mode");
  if (!shell || shell.inert) return;
  const focus = document.activeElement;
  const status = el("div", { class: "data-messages", role: "status", tabindex: "-1" }, [
    "正在切换页面，请稍候。编辑暂时暂停。",
  ]);
  shell.inert = true;
  shell.before(status);
  if (shell.contains(focus)) status.focus({ preventScroll: true });
  return () => {
    const restore = document.activeElement === status || document.activeElement === document.body;
    status.remove();
    shell.inert = false;
    // Let arrival or a replacement dialog take focus first.
    if (restore && focus instanceof HTMLElement) queueMicrotask(() => {
      if (focus.isConnected && document.activeElement === document.body) focus.focus({ preventScroll: true });
    });
  };
}

function stopTravel() {
  const request = pending;
  pending = undefined;
  if (!request) return;
  window.clearTimeout(request.timer);
  request.releaseEditor?.();
}

function distance(from: Position, to: Position) {
  const live = browserEntries();
  if (live && from.key && to.key) {
    const source = live.find(item => item.key === from.key);
    const target = live.find(item => item.key === to.key);
    return source && target ? target.index - source.index : undefined;
  }
  const delta = to.position - from.position;
  return Math.abs(delta) < history.length ? delta : undefined;
}

function reached(request: Travel) {
  const observed = stamp();
  const actualKey = browser?.currentEntry?.key;
  return request.origin === visit && request.owner === current.id && observed?.archiveSession === session
    && matches(observed, request.to)
    && (!request.to.key || !actualKey || request.to.key === actualKey);
}

function travel(from: Position, to: Position, arrive: () => void, recover: () => void) {
  const delta = distance(from, to);
  const observed = stamp();
  if (!delta || observed?.archiveSession !== session || !matches(observed, from)) { recover(); return; }
  const request: Travel = { origin: visit, owner: current.id, to, arrive, recover, timer: 0 };
  const timeOut = () => {
    if (pending !== request) return;
    stopTravel();
    if (request.origin !== visit || request.owner !== current.id) return;
    if (reached(request)) { arrive(); return; }
    recover();
    late = { target: to, owner: current.id };
  };
  request.timer = window.setTimeout(timeOut, travelDeadline);
  pending = request;
  request.releaseEditor = freezeTravelEditor();
  try { history.go(delta); }
  catch { timeOut(); }
}

function accept(target: Stamp) {
  remember();
  const known = entries.get(target.id);
  show(known && matches(known, target) ? known : { ...target, ...emptyState() });
}

function recoveryPath(path: string, fallback: string) {
  const [kind, id] = path.split("?")[0].split("/").filter(Boolean);
  if (!id) return path;
  let decoded: string;
  try { decoded = decodeURIComponent(id); }
  catch { return fallback; }
  if (kind === "person" && !store.getPerson(decoded)) return "/people";
  if (kind === "materials" && id !== "new" && !store.getMaterial(decoded)) return "/materials";
  if (kind === "observations" && id !== "new" && !store.observations().get(decoded)) return "/observations";
  if (kind === "analysis" && !store.getAnalysis(decoded)) return "/research";
  return path || fallback;
}

function go(target: Position, fallback: () => void) {
  const from = positionOf(current);
  const active = editor;
  const input = active && JSON.stringify(active.values());
  function authorized() {
    if (editor !== active) return false;
    if (!active || JSON.stringify(active.values()) === input) return true;
    // Retain the mounted editor if an already queued update changed its input.
    if (draftAt(current)?.editor === active) {
      drafts.delete(active.id);
      current.draftId = undefined;
      updateDraftAccess();
    }
    if (!matches(stamp(), current)) keepCurrent();
    store.setNotice("等待期间的编辑内容已保留。请核对后再次导航。");
    return false;
  }
  travel(from, target, () => {
    const observed = stamp();
    if (observed && authorized()) accept(observed);
  }, () => { if (authorized()) fallback(); });
}

function suspend(active: Editor, append?: Draft["append"]) {
  remember();
  current.draftId = active.id;
  drafts.set(active.id, {
    owner: current.id, path: current.path, editor: active, nodes: Array.from(root.childNodes),
    scroll: current.scroll, expanded: current.expanded, state: current.state, append,
    sourceResearch: current.sourceResearch,
  });
}

function moveToDraft(draft: Draft, replace = false) {
  open(draft.path, replace, false, draft, undefined, replace);
}

async function submit(exit?: () => void) {
  if (busy || pending || !editor) return;
  const active = editor;
  if (!checkEditor(active)) { store.setError(active.review!); return; }
  const origin = pageContext();
  busy = true;
  try {
    const target = await active.save();
    if (!target || editor !== active) return;
    editor = undefined;
    drafts.delete(active.id);
    if (!origin.sameVisit()) return;
    const parent = drafts.get(current.sourceResearch ?? "");
    if (parent?.append && target.startsWith("/materials/")) {
      const id = decodeURIComponent(target.slice("/materials/".length));
      if (advanceForAddition(parent.editor, active.baseline, "materials", id)) parent.append(id);
      // The forward entry becomes the saved material. The draft stays independently recoverable.
      const saved = entry(target, current.position, false, current.source);
      entries.delete(current.id);
      write(saved, true);
      current = saved;
      rememberEntry(saved);
      const parentPage = entries.get(parent.owner);
      if (parentPage) go(parentPage, () => moveToDraft(parent, true));
      else moveToDraft(parent, true);
      return;
    }
    if (exit) exit();
    else if (current.source?.path === target) go(current.source, () => open(target, true));
    else open(target, true);
  } finally { busy = false; }
}

export function dependencyRecord(data: EditorVersion["data"], table: DraftDependency[0], id: DraftDependency[1]) {
  if (table === "observations") return id == null ? undefined : observationGraph(data).get(id);
  return data.library[table].find(row => row.id === id);
}

function readDependencies(data: EditorVersion["data"], dependencies: DraftDependency[]) {
  return dependencies.flatMap(([table, id]) => id == null ? [] : [{
    table, id, record: dependencyRecord(data, table, id) ?? null,
    ...(table === "materials" ? { sources: materialSources(data, id) } : {}),
    ...(table === "analyses" && data.materialObservation.researchObservations.length
      ? { observationIds: observationGraph(data).observationsForResearch(id) } : {}),
    ...(table === "observations" ? observationReferences(data, id) : {}),
  }]);
}

function observationReferences(data: EditorVersion["data"], id: string) {
  const graph = observationGraph(data);
  const trace = graph.trace(id);
  const materials = new Map(data.library.materials.filter(row => trace.materialIds.has(row.id)).map(row => [row.id, row]));
  const provenance = data.materialObservation.materialProvenance.filter(row => trace.materialIds.has(row.materialId));
  const sources = data.materialObservation.materialRelations.filter(row =>
    trace.materialIds.has(row.fromMaterialId) || trace.materialIds.has(row.toMaterialId));
  return {
    personIds: graph.personIds(id),
    basisObservations: [...new Set(trace.derivations.map(edge => edge.toObservationId))].map(basisId => graph.get(basisId)),
    derivations: trace.derivations,
    materialEdges: trace.materialEdges,
    materials: [...trace.materialIds].map(materialId => materials.get(materialId)),
    provenance,
    sources,
    relations: graph.relations(id),
    researchIds: graph.researchReferences(id),
  };
}

function exportDraft(active: Editor, references = readDependencies(active.baseline.data, active.dependencies())) {
  downloadJSON("cognitive-model-editor-draft.json", JSON.stringify({
    kind: "editor-draft", route: active.form.dataset.draftRoute,
    input: active.values(), originalReferences: references,
  }, null, 2));
}

function checkEditor(active: Editor, resumed = false): boolean {
  if (active.review) return false;
  const current = store.editorVersion();
  const replaced = current.generation !== active.baseline.generation;
  if (!replaced && current.data === active.baseline.data && (!resumed || store.editorStorageMatches())) {
    if (resumed) active.searchSuspended = false;
    return true;
  }
  const dependencies = active.dependencies();
  const expected = readDependencies(active.baseline.data, dependencies);
  const dependencyChanged = !replaced
    && JSON.stringify(expected) !== JSON.stringify(readDependencies(current.data, dependencies));
  const reason = replaced ? "正式资料库已整库替换。" : dependencyChanged ? "原记录或关联对象已变化或删除。" : "正式资料库已变更。";
  active.review = (active.searchSuspended ? "资料库在搜索期间已变更。" : "") + reason
    + "草稿待核对，输入已保留。请下载草稿副本，并在最新资料中人工核对后重新编辑。";
  for (const control of active.fixedChoices) control.inert = true;
  const download = el("button", { class: "btn", type: "button" }, ["下载待核对草稿"]);
  download.onclick = () => exportDraft(active, expected);
  active.form.prepend(el("aside", { class: "editor-note", "aria-live": "polite" }, [
    el("p", {}, [active.review]), download,
  ]));
  return false;
}

function advanceForAddition(active: Editor, before: EditorVersion, table: "people" | "materials", id: string): boolean {
  if (active.review || active.baseline.data !== before.data || active.baseline.generation !== before.generation) return false;
  const verified = store.verifiedAddition(before, table, id);
  if (!verified) return false;
  active.baseline = verified;
  return true;
}

// The nested operation must begin on the same baseline and return its own verified result.
export function beginEditorPersonAddition() {
  const active = editor;
  if (!active || !checkEditor(active)) return;
  const before = active.baseline;
  const parent = drafts.get(current.sourceResearch ?? "")?.editor;
  return (id: string) => {
    const accepted = advanceForAddition(active, before, "people", id);
    if (accepted && parent) advanceForAddition(parent, before, "people", id);
    return accepted;
  };
}

export function activeEditorVersion() { return editor?.baseline; }

export function browseFromEditor(path: string) {
  if (!editor || busy || pending || !checkEditor(editor)) return;
  suspend(editor);
  open(path);
}

export function bindEditor(
  form: HTMLFormElement, values: () => unknown, save: Editor["save"],
  dependencies: Editor["dependencies"], fixedChoices: HTMLElement[] = [],
) {
  const initialInput = JSON.stringify(values());
  form.dataset.draftRoute = current.path;
  editor = {
    id: identifier(), serial: ++editorSequence, form, values, dependencies, fixedChoices, baseline: store.editorVersion(),
    dirty: () => JSON.stringify(values()) !== initialInput,
    save: async () => form.reportValidity() ? save() : undefined,
  };
  form.addEventListener("submit", event => { event.preventDefault(); void submit(); });
}

function guard(next: () => void, preserve?: "search" | "switch") {
  if (busy || dialog || pending) return;
  if (inline) {
    closeInlineEditor(() => guard(next, preserve));
    return;
  }
  if (!editor?.dirty() && !editor?.review) { next(); return; }
  confirmExit(next, () => void submit(next), preserve ? {
    label: preserve === "search" ? "保留草稿并搜索" : "保留当前草稿并切换",
    action: () => {
      editor!.searchSuspended = preserve === "search";
      suspend(editor!);
      next();
    },
  } : undefined);
}

export function registerInlineEditor(value: InlineEditor) {
  inline = value;
  return () => { if (inline === value) inline = undefined; };
}

export function closeInlineEditor(next = () => {}) {
  const active = inline;
  if (!active || active.saving() || busy || dialog) return;
  const leave = () => { active.close(); next(); };
  if (!active.dirty()) leave();
  else confirmExit(leave, async () => {
    busy = true;
    try {
      if (!await active.save()) return;
    } finally { busy = false; }
    next();
  });
}

function confirmExit(discard: () => void, save: () => void, preserve?: { label: string; action: () => void }) {
  const prompt = el("dialog", { class: "exit-dialog", "aria-labelledby": "exit-title" });
  prompt.append(el("h2", { id: "exit-title" }, ["有未保存的修改"]));
  const origin = pageContext();
  function action(label: string, fn: () => void, primary = false) {
    const button = el("button", { type: "button", class: primary ? "btn btn-primary" : "btn" }, [label]);
    button.onclick = () => { if (!origin.current() || dialog !== prompt) return; dismiss(); fn(); };
    prompt.append(button);
    return button;
  }
  const continueButton = action("继续编辑", () => {});
  if (preserve) action(preserve.label, preserve.action);
  action("放弃修改", discard);
  action("保存并退出", save, true);
  dialog = prompt;
  const expire = () => dismiss(false);
  function dismiss(restore = true) {
    if (dialog !== prompt) return;
    dialog = undefined;
    origin.signal.removeEventListener("abort", expire);
    close(restore);
  }
  const close = openDialog(prompt, continueButton, dismiss);
  origin.signal.addEventListener("abort", expire, { once: true });
}

export function hasContextualBack() {
  return !!current.source && !current.primary;
}

export function navigate(path: string, primary = false) {
  if (current.path !== path) guard(() => open(path, false, primary), path === "/search" ? "search" : undefined);
}

export function redirect(path: string) { open(path, true); }

export function back(fallback: string) {
  guard(() => {
    const source = current.source;
    const draft = drafts.get(current.sourceResearch ?? "") ?? draftAt(source);
    const destination = recoveryPath(source?.path ?? fallback, fallback);
    const recover = () => {
      if (draft) moveToDraft(draft, true);
      else open(destination, true, false, undefined, undefined, true);
    };
    if (source && (draft || destination === source.path)) go(source, recover);
    else recover();
  });
}

export function newMaterialForResearch(append: (id: string) => void) {
  if (!editor || busy || pending || !checkEditor(editor)) return;
  const active = editor;
  suspend(active, append);
  open("/materials/new", false, false, undefined, active.id);
}

function draftLabel(draft: Draft) {
  const input = draft.editor.values() as { title?: string; name?: string; content?: string; interpretation?: string };
  const path = draft.path;
  const type = path === "/new" || /^\/person\/[^/]+\/edit/.test(path) ? "人物"
    : path.startsWith("/observations/") ? "观察"
    : path.includes("/add-materials") ? "添加材料"
    : /^\/materials\/(new|[^/]+\/edit)/.test(path) ? "材料" : "研究";
  const label = (input.name || input.title || input.content || input.interpretation || "").trim().replace(/\s+/g, " ") || "未命名";
  return type + " · " + (label.length > 54 ? label.slice(0, 54) + "…" : label);
}

export function draftAccess() {
  const control = el("button", { class: "btn session-drafts", type: "button" }, ["会话草稿"]);
  control.hidden = drafts.size === 0;
  control.onclick = openDrafts;
  return control;
}

function updateDraftAccess() {
  for (const control of root.querySelectorAll<HTMLButtonElement>(".session-drafts")) {
    control.hidden = drafts.size === 0;
    control.textContent = "会话草稿（" + drafts.size + "）";
  }
}

function openDrafts() {
  if (!drafts.size) return;
  const origin = pageContext();
  const modal = el("dialog", { class: "modal session-draft-dialog", "aria-labelledby": "session-draft-title" });
  const list = el("ul", { class: "session-draft-list" });
  const closeButton = el("button", { class: "btn", type: "button" }, ["关闭"]);
  modal.append(el("h2", { id: "session-draft-title" }, ["会话草稿"]),
    el("p", {}, ["草稿只保留在当前页面会话。刷新或关闭会丢失尚未保存或下载的草稿。"]), list, closeButton);
  function draw() {
    const stored = store.editorStorageMatches();
    const records = [...drafts.values()].map(draft => ({ draft, summary: draftLabel(draft) }));
    const counts = new Map<string, number>();
    for (const { summary } of records) counts.set(summary, (counts.get(summary) ?? 0) + 1);
    list.replaceChildren(...records.map(({ draft, summary }) => {
      const label = (counts.get(summary) ?? 0) > 1 ? summary + " · 草稿 " + draft.editor.serial : summary;
      const resume = el("button", { class: "btn", type: "button", "aria-label": "恢复 " + label }, ["恢复"]);
      resume.onclick = () => {
        if (!origin.current() || !drafts.has(draft.editor.id)) return;
        dismiss();
        guard(() => moveToDraft(draft), "switch");
      };
      const discard = el("button", { class: "btn-text-danger", type: "button", "aria-label": "放弃 " + label }, ["放弃草稿"]);
      discard.onclick = () => {
        if (!origin.current()) return;
        const confirm = el("button", { class: "btn btn-danger", type: "button" }, ["确认放弃"]);
        const cancel = el("button", { class: "btn", type: "button" }, ["保留"]);
        discard.replaceWith(confirm, cancel);
        confirm.onclick = () => {
          if (!origin.current()) return;
          drafts.delete(draft.editor.id);
          updateDraftAccess();
          if (!drafts.size) dismiss();
          else { draw(); closeButton.focus(); }
        };
        cancel.onclick = () => { confirm.replaceWith(discard); cancel.remove(); discard.focus(); };
        confirm.focus();
      };
      const download = el("button", { class: "btn", type: "button", "aria-label": "下载 " + label }, ["下载"]);
      download.onclick = () => { if (origin.current() && drafts.has(draft.editor.id)) exportDraft(draft.editor); };
      const needsReview = !stored || draft.editor.review || !store.editorVersionMatches(draft.editor.baseline);
      return el("li", {}, [el("strong", {}, [label]), el("p", {}, [needsReview ? "待核对" : "已保留"]), resume, download, discard]);
    }));
  }
  function dismiss(restore = true) {
    origin.signal.removeEventListener("abort", expire);
    close(restore);
    if (restore && !drafts.size) root.querySelector<HTMLElement>(".app-title")?.focus({ preventScroll: true });
  }
  const expire = () => dismiss(false);
  closeButton.onclick = () => dismiss();
  draw();
  const close = openDialog(modal, list.querySelector("button") ?? closeButton, dismiss);
  origin.signal.addEventListener("abort", expire, { once: true });
}

function nativeTarget(): Stamp {
  const observed = stamp();
  if (observed?.archiveSession === session) return { ...observed, key: browser?.currentEntry?.key ?? observed.key };
  const target = entry(pathNow(), current.position + 1, false, positionOf(current));
  write(target, true);
  return tag(target);
}

// If the browser cannot undo a native move, re-anchor the still-mounted view in
// the current slot. The next accepted action can open the captured route directly.
function keepCurrent() {
  const old = current;
  const page = { ...old, id: identifier() };
  view.abort();
  view = new AbortController();
  visit = {};
  entries.delete(old.id);
  write(page, true);
  current = page;
  rememberEntry(page);
}

function handlePop(event: PopStateEvent) {
  const observed = stamp();
  // A queued or synthetic notification cannot grant access to a different actual entry.
  if (!event.isTrusted || event.state?.id !== history.state?.id) return;
  const request = pending;
  if (request && reached(request)) { stopTravel(); request.arrive(); return; }
  if (observed?.archiveSession === session && matches(observed, current)) return;
  stopTravel();
  const target = nativeTarget();
  if (late?.owner === current.id && matches(target, late.target)) {
    late = undefined;
    travel(target, positionOf(current), () => {}, keepCurrent);
    return;
  }
  if (busy || dialog || inline || editor?.dirty() || editor?.review) {
    const source = positionOf(current);
    const ask = () => {
      if (!editor && !busy) refreshView();
      guard(() => go(target, () => open(target.path, true, target.primary)),
        target.path === "/search" ? "search" : undefined);
    };
    travel(target, source, ask, () => { keepCurrent(); ask(); });
    return;
  }
  accept(target);
}

export function startNavigation(container: HTMLElement, draw: () => void) {
  browser = (window as Window & { navigation?: BrowserNavigation }).navigation;
  root = container;
  render = draw;
  const previous = stamp();
  if (previous) session = previous.archiveSession;
  current = previous ? { ...previous, ...emptyState() } : entry(pathNow(), 0);
  write(current, true);
  history.scrollRestoration = "manual";

  document.addEventListener("click", event => {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#/"]');
    if (!anchor || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(anchor.hash.slice(1), !!anchor.closest(".archive-nav"));
  });
  window.addEventListener("popstate", handlePop);
  window.addEventListener("beforeunload", event => {
    if (editor?.dirty() || editor?.review || inline?.dirty() || drafts.size) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  show(current);
}
