import { equalJSON } from "./core/equalJSON";
import { hasResearchBasis, observationGraph, ObservationGraph, type MaterialBasisEdge, type ObservationEdge, type ObservationSummary } from "./core/observationGraph";
import {
  addObservationBasis, applyObservationChange, createObservation, editBasis, editHint, editObservation, findBasis,
  markMaterialsForReview, materialDeletionEffects, removeObservationPerson,
  type Basis, type HintKind, type ObservationChange, type ObservationInput, type ObservationUpdate,
} from "./core/observationMutations";
import { assertCurrent } from "./core/v8";
import { check } from "./core/validation";
import type { BasisGap, MaterialRelation, Observation } from "./types/materialObservation";
import { applyMaterialSources, materialRelationContext, sameMaterialProvenance, type SourceChanges } from "./core/materialSources";
import type {
  AppData,
  Library,
  Person,
  Material,
  Analysis,
  Evidence,
  Trait,
  MaterialFilters,
} from "./types/model";
import type { PersonType } from "./types/enums";
import { loadData, saveData, storageMatches, type LoadResult } from "./core/storage";
import { createEmptyAppData } from "./core/schema";
import { checkEvidenceMultiplicity } from "./core/evidence";
import { generateId } from "./utils/id";

type Listener = () => void;
export type EditorVersion = Readonly<{ data: AppData; generation: number }>;
type Addition = { table: "people" | "materials"; id: string };

export type UnlinkAuthorization = Readonly<{ kind: "observation" | "research"; id: string }>;
export interface ObservationChangePreview {
  readonly observations: readonly Readonly<{
    id: string; title: string; formation: Observation["formation"]; direct: boolean;
    before: ObservationSummary; after?: ObservationSummary;
  }>[];
  readonly researchIds: readonly string[];
  readonly requiredUnlinks: readonly UnlinkAuthorization[];
  readonly previousMaterials: readonly Readonly<MaterialBasisEdge>[];
  readonly previousDerivations: readonly Readonly<ObservationEdge>[];
  readonly previousGaps: readonly Readonly<BasisGap>[];
  readonly sourceRelations: readonly Readonly<MaterialRelation>[];
}

export interface NewPersonInput {
  name: string;
  type: PersonType;
  description?: string;
  birthday?: string;
  mbti?: string;
  gender?: string;
}

export type UpdatePersonInput = Partial<NewPersonInput>;

export interface NewMaterialInput {
  date?: string;
  source?: string;
  title: string;
  content: string;
  tags?: string[];
  personIds?: string[];
}

export type UpdateMaterialInput = Partial<NewMaterialInput>;

export interface NewAnalysisInput {
  subjectPersonId: string;
  title?: string;
  materialIds: string[];
  observationIds?: readonly string[];
  excerpt?: string;
  interpretation?: string;
  traits: Trait[];
  evidence: Evidence[];
}

export type UpdateAnalysisInput = Partial<Omit<NewAnalysisInput, "subjectPersonId"> & {
  subjectPersonId: string | null;
}>;

function byMaterialDate(a: Material, b: Material): number {
  return (b.date ?? "").localeCompare(a.date ?? "");
}

export class Store {
  private data: AppData;
  private base: LoadResult = loadData();
  private generation = 0;
  private addition?: Addition & { before: AppData; after: AppData };
  private busy = false;
  private listeners = new Set<Listener>();
  private observationPreviews = new WeakMap<ObservationChangePreview, {
    version: EditorVersion; candidate: AppData; authorizations: UnlinkAuthorization[];
  }>();
  onMessage?: (kind: "error" | "notice" | "success", message: string, draft?: AppData, verificationPending?: true) => void;
  onBusy?: (busy: boolean) => void;

  constructor() {
    // The placeholder is inaccessible to writers until startup is resolved.
    this.data = "data" in this.base ? this.base.data : createEmptyAppData();
  }

  get startup(): LoadResult {
    return this.base;
  }

  getData(): Library {
    return this.data.library;
  }

  editorVersion(): EditorVersion {
    return { data: this.data, generation: this.generation };
  }

  editorVersionMatches(version: EditorVersion): boolean {
    return version.data === this.data && version.generation === this.generation;
  }

  readPersistedSnapshot() {
    const snapshot = loadData();
    return { snapshot, stale: snapshot.kind === "unavailable" || snapshot.kind !== this.base.kind || snapshot.raw !== this.base.raw };
  }

  committedRaw(): string | null { return this.base.raw; }

  editorStorageMatches(): boolean {
    try { return ("data" in this.base || this.base.kind === "migration") && storageMatches(this.base); }
    catch { return false; }
  }

  verifiedAddition(before: EditorVersion, table: Addition["table"], id: string): EditorVersion | undefined {
    const receipt = this.addition;
    if (receipt?.before === before.data && receipt.after === this.data && this.generation === before.generation
        && receipt.table === table && receipt.id === id) return this.editorVersion();
  }

  setError(message: string): void {
    this.onMessage?.("error", message);
  }

  setNotice(message: string): void {
    this.onMessage?.("notice", message);
  }

  setSuccess(message: string): void {
    this.onMessage?.("success", message);
  }

  reportImportConflict(candidate: AppData): void {
    this.onMessage?.("error", "导入冲突。主库在预览后已变化，请保存候选副本并重新核对。", candidate);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private draft(): AppData {
    // The committed JSON is immutable. Reparse it to isolate all nested mutations.
    return this.base.kind === "ready" && this.base.raw !== null
      ? JSON.parse(this.base.raw)
      : JSON.parse(JSON.stringify(this.data));
  }

  private async persist(
    candidate: AppData, operation: "edit" | "import" | "migration" = "edit",
    redraw = true, addition?: Addition
  ): Promise<boolean> {
    if (this.busy) return false;
    if (!("data" in this.base) && this.base.kind !== "migration") {
      this.setError("本地数据未就绪，已禁止写入。");
      return false;
    }
    if ((operation === "migration") !== (this.base.kind === "migration")) return false;
    this.busy = true;
    this.onBusy?.(true);
    try {
      if (operation === "edit") candidate.library.app.updatedAt = new Date().toISOString();
      const result = await saveData(candidate, this.base, operation !== "edit");
      if (!result.ok) {
        this.onMessage?.("error", result.error, candidate, result.verificationPending);
        return false;
      }
      // Commit precisely what was stored, detached from form inputs and import previews.
      const before = this.data;
      this.data = JSON.parse(result.raw);
      if (operation !== "edit") this.generation++;
      this.addition = addition && { ...addition, before, after: this.data };
      this.base = { kind: "ready", raw: result.raw, data: this.data };
      const message = operation === "import" ? "导入成功。" :
        operation === "migration" ? "原件已备份，迁移成功。" :
        redraw ? "已保存。" : "人物已保存并选中，材料尚未保存。";
      this.onMessage?.(operation === "edit" && redraw ? "success" : "notice", message);
      if (redraw) for (const listener of this.listeners) listener();
      return true;
    } finally {
      this.busy = false;
      this.onBusy?.(false);
    }
  }

  async confirmMigration(): Promise<boolean> {
    if (this.base.kind !== "migration") return false;
    return this.persist(this.base.candidate, "migration");
  }

  async replaceAll(candidate: AppData, previewBase: AppData): Promise<boolean> {
    if (previewBase !== this.data) {
      this.setError("预览后数据已变化，请重新选择文件。");
      return false;
    }
    return this.persist(candidate, "import");
  }

  /* ---------------- People ---------------- */

  getPeople(): Person[] {
    return [...this.data.library.people].sort((a, b) => {
      const pa = a.pinned ? 1 : 0;
      const pb = b.pinned ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return (
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    });
  }

  getPerson(id: string): Person | undefined {
    return this.data.library.people.find((p) => p.id === id);
  }

  async addPerson(input: NewPersonInput, inline = false): Promise<Person | undefined> {
    const candidate = this.draft();
    const data = candidate.library;
    const now = new Date().toISOString();
    const person: Person = {
      id: generateId("person"),
      name: input.name.trim(),
      type: input.type,
      description: input.description?.trim() || undefined,
      birthday: input.birthday?.trim() || undefined,
      mbti: input.mbti?.trim() || undefined,
      gender: input.gender?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };
    data.people.push(person);
    return await this.persist(candidate, "edit", !inline, { table: "people", id: person.id }) ? person : undefined;
  }

  async updatePerson(id: string, input: UpdatePersonInput): Promise<boolean> {
    const candidate = this.draft();
    const data = candidate.library;
    const person = data.people.find((p) => p.id === id);
    if (!person) return false;
    const now = new Date().toISOString();
    const previousName = person.name;
    if (input.name !== undefined && input.name !== previousName) person.name = input.name.trim();
    if (input.type !== undefined) person.type = input.type;
    for (const field of ["description", "birthday", "mbti", "gender"] as const) {
      if (field in input && input[field] !== person[field]) person[field] = input[field]?.trim() || undefined;
    }
    person.updatedAt = now;
    if (person.name !== previousName) {
      for (const a of data.analyses) {
        if (a.subjectPersonId === id) a.subjectLabel = person.name;
      }
    }
    return this.persist(candidate);
  }

  async togglePersonPin(id: string): Promise<boolean> {
    const candidate = this.draft();
    const data = candidate.library;
    const person = data.people.find((p) => p.id === id);
    if (!person) return false;
    if (person.pinned) {
      delete person.pinned;
    } else {
      person.pinned = true;
    }
    return this.persist(candidate);
  }

  async deletePerson(id: string): Promise<boolean> {
    const candidate = this.draft();
    const data = candidate.library;
    data.people = data.people.filter((p) => p.id !== id);
    const now = new Date().toISOString();
    removeObservationPerson(candidate.materialObservation, id, now);

    for (const m of data.materials) {
      if (m.personIds.includes(id)) {
        m.personIds = m.personIds.filter((pid) => pid !== id);
        m.updatedAt = now;
      }
    }

    for (const a of data.analyses) {
      if (a.subjectPersonId === id) {
        a.subjectPersonId = null;
        a.updatedAt = now;
      }
    }
    return this.persist(candidate);
  }

  /* ---------------- Materials ---------------- */

  getMaterials(): Material[] {
    return [...this.data.library.materials].sort(byMaterialDate);
  }

  getMaterial(id: string): Material | undefined {
    return this.data.library.materials.find((m) => m.id === id);
  }

  getMaterialsForPerson(personId: string): Material[] {
    return this.data.library.materials.filter(m => m.personIds.includes(personId)).sort(byMaterialDate);
  }

  getPersonsForMaterial(materialId: string): Person[] {
    const material = this.getMaterial(materialId);
    if (!material) return [];
    const ids = new Set(material.personIds);
    return this.getPeople().filter((p) => ids.has(p.id));
  }

  getAllSources(): string[] {
    const set = new Set<string>();
    for (const m of this.data.library.materials) {
      if (m.source) set.add(m.source);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  getAllTags(): string[] {
    const set = new Set<string>();
    for (const m of this.data.library.materials) {
      for (const t of m.tags) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  searchMaterials(query: string, filters: MaterialFilters = {}): Material[] {
    const q = query.trim().toLowerCase();
    const list = this.getMaterials();
    return list.filter((m) => {
      if (filters.source && m.source !== filters.source) return false;
      if (filters.tag && !m.tags.includes(filters.tag)) return false;
      if (filters.dateFrom && (!m.date || m.date < filters.dateFrom)) return false;
      if (filters.dateTo && (!m.date || m.date > filters.dateTo)) return false;
      if (filters.personIds && filters.personIds.length > 0) {
        for (const pid of filters.personIds) {
          if (!m.personIds.includes(pid)) return false;
        }
      }
      if (q) {
        const haystack = [m.title, m.content, m.source, ...m.tags]
          .join("\n")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  async addMaterial(input: NewMaterialInput, sources: SourceChanges = {}, relationOwner?: string): Promise<Material | undefined> {
    const candidate = this.draft();
    const data = candidate.library;
    const now = new Date().toISOString();
    const material: Material = {
      id: generateId("material"),
      date: input.date,
      source: input.source?.trim() ?? "",
      title: input.title.trim(),
      content: input.content,
      tags: input.tags ?? [],
      personIds: [...(input.personIds ?? [])],
      sourceType: "manual",
      createdAt: now,
      updatedAt: now,
    };
    data.materials.push(material);
    const relations = sources.relations?.map(row => ({
      ...row,
      fromMaterialId: row.fromMaterialId === relationOwner ? material.id : row.fromMaterialId,
      toMaterialId: row.toMaterialId === relationOwner ? material.id : row.toMaterialId,
    }));
    if (!this.saveMaterialSources(candidate, material.id, { ...sources, relations })) return;

    for (const pid of material.personIds) {
      const person = data.people.find((p) => p.id === pid);
      if (person) person.updatedAt = now;
    }

    return await this.persist(candidate, "edit", true, { table: "materials", id: material.id }) ? material : undefined;
  }

  async updateMaterial(id: string, input: UpdateMaterialInput, sources: SourceChanges = {}): Promise<boolean> {
    const candidate = this.draft();
    const data = candidate.library;
    const material = data.materials.find((m) => m.id === id);
    if (!material) return false;
    if (!Object.keys(input).length && sources.provenance === undefined && sources.relations === undefined) {
      if (this.editorStorageMatches()) return true;
      this.setError("写入冲突。资料已变更，请重新加载并核对。");
      return false;
    }
    const meaningChanged = (["content", "date", "source"] as const)
      .some(field => input[field] !== undefined && input[field] !== material[field]);
    if (meaningChanged) markMaterialsForReview(candidate.materialObservation, new Set([id]));
    if (!this.saveMaterialSources(candidate, id, sources)) return false;
    const now = new Date().toISOString();

    if (input.date !== undefined) material.date = input.date;
    if (input.source !== undefined && input.source !== material.source) material.source = input.source.trim();
    if (input.title !== undefined && input.title !== material.title) material.title = input.title.trim();
    if (input.content !== undefined) material.content = input.content;
    if ("tags" in input) material.tags = input.tags ?? [];
    if ("personIds" in input) material.personIds = [...(input.personIds ?? [])];
    material.updatedAt = now;

    for (const pid of material.personIds) {
      const person = data.people.find((p) => p.id === pid);
      if (person) person.updatedAt = now;
    }

    return this.persist(candidate);
  }

  private saveMaterialSources(candidate: AppData, id: string, sources: SourceChanges) {
    if (sources.relations?.some(row => row.fromMaterialId !== id && row.toMaterialId !== id)) {
      this.setError("来源关系必须关联正在编辑的材料。");
      return false;
    }
    const affected = new Set<string>();
    if (sources.provenance !== undefined) {
      const existing = candidate.materialObservation.materialProvenance.find(row => row.materialId === id);
      const { materialId: _materialId, ...before } = existing ?? { materialId: id };
      const next = { ...sources.provenance, materialId: id };
      const { materialId: _nextId, ...after } = next;
      if (!sameMaterialProvenance(before, after)) affected.add(id);
    }
    if (sources.relations !== undefined) {
      const current = candidate.materialObservation.materialRelations.filter(row => row.fromMaterialId === id || row.toMaterialId === id);
      const key = (row: MaterialRelation) => JSON.stringify([row.kind, row.fromMaterialId, row.toMaterialId]);
      const previous = current.map(materialRelationContext);
      const next = sources.relations.map(materialRelationContext);
      const oldRows = new Map(previous.map(row => [key(row), row]));
      const newRows = new Map(next.map(row => [key(row), row]));
      for (const row of previous) if (!equalJSON(row, newRows.get(key(row)))) {
        affected.add(row.fromMaterialId);
        affected.add(row.toMaterialId);
      }
      for (const row of next) if (!equalJSON(row, oldRows.get(key(row)))) {
        affected.add(row.fromMaterialId);
        affected.add(row.toMaterialId);
      }
    }
    if (affected.size) markMaterialsForReview(candidate.materialObservation, affected);
    applyMaterialSources(candidate, id, sources);
    return true;
  }

  async deleteMaterial(id: string): Promise<boolean> {
    // Existing callers without a preview may delete only when the observation graph is unaffected.
    if (!this.getMaterial(id)) return false;
    const graph = this.observations();
    const { neighbors } = materialDeletionEffects(this.data, id);
    if (graph.usesOfMaterial(id).length || [...neighbors].some(neighbor => graph.usesOfMaterial(neighbor).length)) {
      this.setError("此材料涉及观察依据，请先预览影响并确认删除。");
      return false;
    }
    const candidate = this.draft();
    applyObservationChange(candidate, { kind: "deleteMaterial", id }, new Date().toISOString());
    return this.persist(candidate);
  }

  /* ---------------- Observations ---------------- */

  observations() { return observationGraph(this.data); }

  hasResearchBasis(materialIds: readonly string[], observationIds: readonly string[]): boolean {
    return hasResearchBasis(this.data, materialIds, observationIds);
  }

  private checkedVersion(version: EditorVersion) {
    if (this.editorVersionMatches(version) && this.editorStorageMatches()) return true;
    this.setError("写入冲突。资料已变更，请重新加载并核对依赖。");
    return false;
  }

  private async editObservationData<T>(version: EditorVersion, apply: (data: AppData) => T): Promise<T | undefined> {
    if (!this.checkedVersion(version)) return;
    const candidate = this.draft();
    let result: T;
    try { result = apply(candidate); }
    catch (error) {
      this.setError((error as Error).message);
      return;
    }
    return await this.persist(candidate) ? result : undefined;
  }

  addObservation(input: ObservationInput, version: EditorVersion) {
    return this.editObservationData(version, data => createObservation(data.materialObservation, input, new Date().toISOString()));
  }

  async updateObservation(id: string, patch: ObservationUpdate, version: EditorVersion, bases?: readonly Basis[]): Promise<boolean> {
    return Boolean(await this.editObservationData(version, data => {
      const now = new Date().toISOString();
      editObservation(data.materialObservation, id, patch, now);
      // Existing edges are edited in place. Removing one requires the dedicated impact preview.
      const seen = new Set<string>();
      for (const basis of bases ?? []) {
        check(!seen.has(basis.id), "观察依据重复。");
        seen.add(basis.id);
        if (findBasis(data.materialObservation, id, basis)) editBasis(data.materialObservation, id, basis, now, false);
        else addObservationBasis(data, id, basis, undefined, now);
      }
      return true;
    }));
  }

  async addObservationBasis(id: string, basis: Basis, version: EditorVersion, gapId?: string): Promise<boolean> {
    return Boolean(await this.editObservationData(version, data => {
      addObservationBasis(data, id, basis, gapId, new Date().toISOString());
      return true;
    }));
  }

  async updateObservationBasis(id: string, basis: Basis, version: EditorVersion): Promise<boolean> {
    return Boolean(await this.editObservationData(version, data => {
      editBasis(data.materialObservation, id, basis, new Date().toISOString(), false);
      return true;
    }));
  }

  async acknowledgeObservationBasis(id: string, basis: Basis, version: EditorVersion): Promise<boolean> {
    return Boolean(await this.editObservationData(version, data => {
      editBasis(data.materialObservation, id, basis, new Date().toISOString(), true);
      return true;
    }));
  }

  async editObservationHint(
    id: string, otherId: string, kind: HintKind, action: "add" | "edit" | "remove",
    version: EditorVersion, note?: string,
  ): Promise<boolean> {
    return Boolean(await this.editObservationData(version, data => {
      editHint(data.materialObservation, id, otherId, kind, note, action);
      return true;
    }));
  }

  async setResearchObservations(analysisId: string, observationIds: readonly string[], version: EditorVersion): Promise<boolean> {
    return Boolean(await this.editObservationData(version, data => {
      const analysis = data.library.analyses.find(row => row.id === analysisId);
      check(analysis, "研究已不存在。");
      check(this.hasResearchBasis(analysis.materialIds, observationIds)
        || equalJSON(this.observations().observationsForResearch(analysisId), observationIds),
      "研究至少需要一份有效直接材料，或一条可追溯至现存材料的观察。");
      this.replaceResearchLinks(data, analysisId, observationIds);
      return true;
    }));
  }

  previewObservationChange(change: ObservationChange): ObservationChangePreview | undefined {
    const version = this.editorVersion();
    if (!this.checkedVersion(version)) return;
    const candidate = this.draft();
    try {
      applyObservationChange(candidate, change, new Date().toISOString());
      assertCurrent(candidate);
    } catch (error) {
      this.setError((error as Error).message);
      return;
    }
    const graph = this.observations();
    const id = change.id;
    const material = change.kind === "deleteMaterial" ? materialDeletionEffects(this.data, id) : undefined;
    const directlyAffected = new Set(material
      ? graph.usesOfMaterial(id).map(edge => edge.observationId)
      : [id]);
    for (const neighbor of material?.neighbors ?? []) {
      for (const edge of graph.usesOfMaterial(neighbor)) directlyAffected.add(edge.observationId);
    }
    if (change.kind === "deleteObservation") {
      for (const edge of graph.directDependents(id)) directlyAffected.add(edge.fromObservationId);
    }
    const affected = graph.affectedBy(directlyAffected);
    if (material) {
      for (const research of this.getAnalysesForMaterial(id)) affected.researchIds.add(research.id);
    }
    const authorizations: UnlinkAuthorization[] = change.kind === "deleteObservation"
      ? [
        ...graph.directDependents(id).map(edge => ({ kind: "observation" as const, id: edge.fromObservationId })),
        ...graph.researchReferences(id).map(researchId => ({ kind: "research" as const, id: researchId })),
      ] : [];
    const after = affected.observationIds.size ? new ObservationGraph(candidate) : undefined;
    const preview: ObservationChangePreview = {
      observations: [...affected.observationIds].map(observationId => ({
        id: observationId,
        title: graph.get(observationId)!.title,
        formation: graph.formation(observationId)!,
        direct: directlyAffected.has(observationId),
        before: graph.summary(observationId)!,
        after: after?.summary(observationId),
      })),
      researchIds: [...affected.researchIds],
      requiredUnlinks: structuredClone(authorizations),
      previousMaterials: material ? [] : structuredClone(graph.directMaterials(id)),
      previousDerivations: material ? [] : structuredClone(graph.directBases(id)),
      previousGaps: material ? [] : structuredClone(graph.get(id)?.basisGaps ?? []),
      sourceRelations: structuredClone(material?.sources ?? []),
    };
    this.observationPreviews.set(preview, { version, candidate, authorizations });
    return preview;
  }

  async confirmObservationChange(
    preview: ObservationChangePreview, authorized: readonly UnlinkAuthorization[] = [],
  ): Promise<boolean> {
    const prepared = this.observationPreviews.get(preview);
    if (!prepared) {
      this.setError("该确认已失效，请重新预览影响。");
      return false;
    }
    this.observationPreviews.delete(preview);
    if (!this.checkedVersion(prepared.version)) return false;
    const keys = (items: readonly UnlinkAuthorization[]) => items.map(item => JSON.stringify([item.kind, item.id])).sort();
    if (!equalJSON(keys(authorized), keys(prepared.authorizations))) {
      this.setError("请逐项明确授权解除预览中的入向依赖及研究引用，再确认删除。");
      return false;
    }
    return this.persist(prepared.candidate);
  }

  /* ---------------- Analyses ---------------- */

  getAnalysis(id: string): Analysis | undefined {
    return this.data.library.analyses.find((a) => a.id === id);
  }

  getAnalysesForMaterial(materialId: string): Analysis[] {
    return this.data.library.analyses
      .filter((a) => a.materialIds.includes(materialId))
      .sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
  }

  getAnalysesForPerson(personId: string): Analysis[] {
    return this.data.library.analyses.filter((a) => a.subjectPersonId === personId);
  }

  getMaterialsForAnalysis(analysisId: string): Material[] {
    const a = this.getAnalysis(analysisId);
    if (!a) return [];
    return a.materialIds
      .map((mid) => this.getMaterial(mid))
      .filter((m): m is Material => !!m);
  }

  private replaceResearchLinks(candidate: AppData, analysisId: string, observationIds: readonly string[]) {
    const layer = candidate.materialObservation;
    const previous = new Map(layer.researchObservations.filter(row => row.analysisId === analysisId)
      .map(row => [row.observationId, row]));
    layer.researchObservations = layer.researchObservations.filter(row => row.analysisId !== analysisId);
    for (const observationId of observationIds) {
      layer.researchObservations.push(previous.get(observationId) ?? { analysisId, observationId });
    }
  }

  async addAnalysis(input: NewAnalysisInput): Promise<Analysis | undefined> {
    checkEvidenceMultiplicity(input.evidence);
    const candidate = this.draft();
    const data = candidate.library;
    if (!this.hasResearchBasis(input.materialIds, input.observationIds ?? [])) {
      throw new Error("请至少选择一份相关材料，或一条可追溯至现存材料的观察。");
    }
    const person = data.people.find(
      (p) => p.id === input.subjectPersonId
    );
    if (!person) throw new Error("研究人物不存在，无法创建研究。");
    const now = new Date().toISOString();

    const analysis: Analysis = {
      id: generateId("analysis"),
      subjectPersonId: person.id,
      subjectLabel: person.name,
      title: input.title?.trim() || undefined,
      materialIds: input.materialIds,
      excerpt: input.excerpt?.trim() || undefined,
      interpretation: input.interpretation?.trim() || undefined,
      traits: input.traits,
      evidence: input.evidence,
      createdAt: now,
      updatedAt: now,
    };
    data.analyses.push(analysis);
    this.replaceResearchLinks(candidate, analysis.id, input.observationIds ?? []);

    for (const mid of input.materialIds) {
      const material = data.materials.find((m) => m.id === mid);
      if (material) material.updatedAt = now;
    }
    person.updatedAt = now;

    return await this.persist(candidate) ? analysis : undefined;
  }

  async updateAnalysis(id: string, input: UpdateAnalysisInput): Promise<boolean> {
    const candidate = this.draft();
    const data = candidate.library;
    const analysis = data.analyses.find((a) => a.id === id);
    if (!analysis) return false;
    if (input.evidence !== undefined) checkEvidenceMultiplicity(input.evidence, analysis.evidence);
    if (analysis.subjectPersonId !== null && input.subjectPersonId === null) {
      throw new Error("请保留有效的研究对象。");
    }
    const former = this.observations().observationsForResearch(id);
    const materials = input.materialIds ?? analysis.materialIds;
    const observations = input.observationIds ?? former;
    const changedBasis = !equalJSON(materials, analysis.materialIds) || !equalJSON(observations, former);
    if (changedBasis && !materials.length && !this.hasResearchBasis(materials, observations)) {
      throw new Error("请至少保留一份相关材料，或一条可追溯至现存材料的观察。");
    }
    if (input.observationIds !== undefined && !equalJSON(input.observationIds, former)) {
      this.replaceResearchLinks(candidate, id, input.observationIds);
    }
    const now = new Date().toISOString();

    if (input.subjectPersonId !== undefined && input.subjectPersonId !== analysis.subjectPersonId) {
      const person = data.people.find(
        (p) => p.id === input.subjectPersonId
      );
      if (!person) throw new Error("研究人物不存在。");
      analysis.subjectPersonId = person.id;
      analysis.subjectLabel = person.name;
    }
    for (const field of ["title", "excerpt", "interpretation"] as const) {
      if (field in input && input[field] !== analysis[field]) analysis[field] = input[field]?.trim() || undefined;
    }
    if (input.materialIds !== undefined) analysis.materialIds = [...input.materialIds];
    if (input.traits !== undefined) analysis.traits = input.traits;
    if (input.evidence !== undefined) analysis.evidence = input.evidence;
    analysis.updatedAt = now;

    const person = analysis.subjectPersonId
      ? data.people.find((p) => p.id === analysis.subjectPersonId)
      : undefined;
    if (person) person.updatedAt = now;

    for (const mid of analysis.materialIds) {
      const m = data.materials.find((mm) => mm.id === mid);
      if (m) m.updatedAt = now;
    }

    return this.persist(candidate);
  }

  async addMaterialsToAnalysis(analysisId: string, materialIds: string[]): Promise<boolean> {
    const candidate = this.draft();
    const data = candidate.library;
    const analysis = data.analyses.find((a) => a.id === analysisId);
    if (!analysis) return false;
    const now = new Date().toISOString();
    const set = new Set(analysis.materialIds);
    for (const mid of materialIds) {
      set.add(mid);
    }
    analysis.materialIds = Array.from(set);
    analysis.updatedAt = now;
    for (const mid of analysis.materialIds) {
      const m = data.materials.find((mm) => mm.id === mid);
      if (m) m.updatedAt = now;
    }
    return this.persist(candidate);
  }

  async removeMaterialFromAnalysis(analysisId: string, materialId: string): Promise<boolean> {
    const candidate = this.draft();
    const data = candidate.library;
    const analysis = data.analyses.find((a) => a.id === analysisId);
    if (!analysis) return false;
    const now = new Date().toISOString();
    analysis.materialIds = analysis.materialIds.filter(
      (mid) => mid !== materialId
    );
    analysis.updatedAt = now;
    return this.persist(candidate);
  }

  async deleteAnalysis(id: string): Promise<boolean> {
    const candidate = this.draft();
    const data = candidate.library;
    data.analyses = data.analyses.filter((a) => a.id !== id);
    candidate.materialObservation.researchObservations = candidate.materialObservation.researchObservations
      .filter(edge => edge.analysisId !== id);
    return this.persist(candidate);
  }
}

export const store = new Store();