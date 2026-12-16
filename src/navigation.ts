// History carries only a session token and position. View state and suspended editors live in this tab.
import { el } from "./utils/dom";

interface Editor {
  dirty(): boolean;
  save(): Promise<string | void>;
}
interface Entry {
  path: string;
  scroll: number;
  expanded: boolean[];
  state: Map<string, unknown>;
  research?: { nodes: Node[]; editor: Editor; append(id?: string): void };
  sourceResearch?: Entry;
}
let session = Math.random().toString(36);
function entry(path: string): Entry {
  return { path, scroll: 0, expanded: [], state: new Map() };
}
let entries: Entry[] = [];
let index = 0;
let root: HTMLElement;
let render: () => void;
let editor: Editor | undefined;
let busy = false;
let dialog: HTMLDialogElement | undefined;
interface InlineEditor {
  dirty(): boolean;
  save(): Promise<boolean>;
  saving(): boolean;
  close(): void;
}
let inline: InlineEditor | undefined;
let travel = false;
let afterUndo: (() => void) | undefined;

export function viewState<T>(key: string, initial: () => T): T {
  const values = entries[index].state;
  if (!values.has(key)) values.set(key, initial());
  return values.get(key) as T;
}

function remember() {
  const page = entries[index];
  page.scroll = window.scrollY;
  page.expanded = Array.from(root.querySelectorAll("details"), node => node.open);
}

function show(next: number) {
  editor = undefined;
  index = next;
  const page = entries[index];
  if (page.research) {
    root.replaceChildren(...page.research.nodes);
    editor = page.research.editor;
    page.research.append();
    delete page.research;
  } else {
    render();
  }
  if (entries[index] !== page) return; // A legacy URL was redirected during render.
  root.querySelectorAll("details").forEach((node, i) => {
    if (i < page.expanded.length) node.open = page.expanded[i];
  });
  window.scrollTo(0, page.scroll);
}

export function refreshView() {
  if (editor) return;
  remember();
  show(index);
}

function tag(position: number) { return { archiveSession: session, position }; }

function open(path: string, replace = false, page = entry(path)) {
  remember();
  if (replace) {
    history.replaceState(tag(index), "", "#" + path);
    entries[index] = page;
    show(index);
  } else {
    history.pushState(tag(index + 1), "", "#" + path);
    entries.splice(index + 1, Infinity, page);
    show(index + 1);
  }
}

function traverse(delta: number) {
  travel = true;
  history.go(delta);
}

async function submit(exit?: () => void) {
  if (busy || !editor) return;
  busy = true;
  try {
    const target = await editor.save();
    if (!target) return;
    editor = undefined;
    const parent = entries[index].sourceResearch;
    if (parent?.research) {
      parent.research.append(decodeURIComponent(target.slice("/materials/".length)));
      // Forward history now points at the saved material, with no second create form.
      const current = entries[index];
      current.path = target;
      current.sourceResearch = undefined;
      current.scroll = 0;
      current.expanded = [];
      history.replaceState(tag(index), "", "#" + target);
      traverse(-1);
      return;
    }
    if (exit) exit();
    else if (entries[index - 1]?.path === target) traverse(-1);
    else open(target, true);
  } finally { busy = false; }
}

export function bindEditor(form: HTMLFormElement, values: () => unknown, save: Editor["save"]) {
  const baseline = JSON.stringify(values());
  editor = {
    dirty: () => JSON.stringify(values()) !== baseline,
    save: async () => form.reportValidity() ? save() : undefined,
  };
  form.addEventListener("submit", event => { event.preventDefault(); void submit(); });
}

function guard(next: () => void) {
  if (busy || dialog || travel || afterUndo) return;
  if (inline) {
    closeInlineEditor(() => guard(next));
    return;
  }
  if (!editor?.dirty()) { next(); return; }
  confirmExit(next, () => void submit(next));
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

function confirmExit(discard: () => void, save: () => void) {
  const prompt = el("dialog", { class: "exit-dialog", "aria-labelledby": "exit-title" });
  prompt.append(el("h2", { id: "exit-title" }, ["有未保存的修改"]));
  function action(label: string, fn: () => void, primary = false) {
    const button = el("button", { type: "button", class: primary ? "btn btn-primary" : "btn" }, [label]);
    button.onclick = () => { prompt.close(); dialog = undefined; fn(); };
    prompt.append(button);
  }
  action("继续编辑", () => {});
  action("放弃修改", discard);
  action("保存并退出", save, true);
  dialog = prompt;
  prompt.onclose = () => { if (dialog === prompt) dialog = undefined; prompt.remove(); };
  document.body.append(prompt);
  prompt.showModal();
}

export function navigate(path: string) {
  if (entries[index]?.path !== path) guard(() => open(path));
}
export function redirect(path: string) { open(path, true); }
export function back(fallback: string) {
  guard(() => index ? traverse(-1) : open(fallback, true));
}

export function newMaterialForResearch(append: (id?: string) => void) {
  if (!editor || busy || travel) return;
  const child = entry("/materials/new");
  const parent = entries[index];
  // Retain this form's DOM and event closures so dynamic rows keep their identities.
  parent.research = { nodes: Array.from(root.childNodes), editor, append };
  child.sourceResearch = parent;
  open(child.path, false, child);
}

export function startNavigation(container: HTMLElement, draw: () => void) {
  root = container;
  render = draw;
  const path = () => location.hash.slice(1) || "/";
  // A reload can keep the source position without persisting form or filter values.
  const previous = history.state;
  if (typeof previous?.archiveSession === "string" && Number.isSafeInteger(previous.position)
      && previous.position >= 0 && previous.position < history.length) {
    session = previous.archiveSession;
    index = previous.position;
  }
  entries[index] = entry(path());
  history.replaceState(tag(index), "");
  history.scrollRestoration = "manual";

  document.addEventListener("click", event => {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#/"]');
    if (!anchor || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(anchor.hash.slice(1));
  });
  window.addEventListener("popstate", () => {
    let next = history.state?.archiveSession === session ? history.state.position as number : -1;
    if (next < 0) {
      // A manually entered hash also creates a browser history entry.
      const page = entry(path());
      entries.splice(index + 1, Infinity, page);
      next = index + 1;
      history.replaceState(tag(next), "");
    } else if (!entries[next]) {
      entries[next] = entry(path());
    }
    if (afterUndo && next === index) {
      const ask = afterUndo;
      afterUndo = undefined;
      ask();
      return;
    }
    if (next === index) return;
    if (!travel && (busy || dialog || inline || editor?.dirty())) {
      const delta = next - index;
      afterUndo = () => guard(() => traverse(delta));
      history.go(-delta);
      return;
    }
    travel = false;
    remember();
    show(next);
  });
  window.addEventListener("beforeunload", event => {
    if (editor?.dirty() || inline?.dirty() || entries.some(page => page.research?.editor.dirty())) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  show(index);
}
