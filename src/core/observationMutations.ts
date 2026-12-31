import type { AppData } from "../types/model";
import type { MaterialObservation, Observation } from "../types/materialObservation";
import { generateId } from "../utils/id";
import { equalJSON } from "./equalJSON";
import { ObservationGraph } from "./observationGraph";
import { check } from "./validation";

export type Basis =
  | { kind: "material"; id: string; locator?: string }
  | { kind: "observation"; id: string; note?: string };
type ObservationFields = Pick<Observation, "title" | "description" | "contentType" | "occurredOrApplicable" | "contextAndLimitations">;
export type ObservationInput = ObservationFields & { formation: Observation["formation"]; bases: readonly Basis[]; personIds?: readonly string[] };
export type ObservationUpdate = Partial<ObservationFields> & { personIds?: readonly string[] };
export type HintKind = "related" | "possiblyDuplicate";
export type ObservationChange =
  | { kind: "deleteMaterial"; id: string }
  | { kind: "deleteObservation"; id: string }
  | { kind: "unlinkBasis"; id: string; basis: Basis }
  | { kind: "closeGap"; id: string; gapId: string }
  | { kind: "convert"; id: string; formation: Observation["formation"]; bases: readonly Basis[] };

const editable = ["title", "description", "contentType", "occurredOrApplicable", "contextAndLimitations"] as const;

export function requireObservation(layer: MaterialObservation, id: string) {
  const observation = layer.observations.find(row => row.id === id);
  check(observation, "观察已不存在。");
  return observation;
}

function advance(layer: MaterialObservation, observation: Observation, now: string) {
  observation.updatedAt = now;
  const id = observation.id;
  for (const edge of layer.observationRelations) {
    if (edge.kind === "derivedFrom" && edge.toObservationId === id) edge.needsReview = true;
  }
}

function addBasis(layer: MaterialObservation, observation: Observation, basis: Basis) {
  check((observation.formation === "primary" && basis.kind === "material")
    || (observation.formation === "derived" && basis.kind === "observation"), "该依据与观察的形成方式不兼容。");
  if (basis.kind === "material") {
    layer.observationMaterials.push({ observationId: observation.id, materialId: basis.id, locator: basis.locator });
  } else {
    layer.observationRelations.push({ fromObservationId: observation.id, toObservationId: basis.id, kind: "derivedFrom", note: basis.note });
  }
}

function setPeople(layer: MaterialObservation, id: string, personIds: readonly string[]) {
  const old = new Map(layer.observationPeople.filter(row => row.observationId === id).map(row => [row.personId, row]));
  layer.observationPeople = layer.observationPeople.filter(row => row.observationId !== id);
  for (const personId of personIds) layer.observationPeople.push(old.get(personId) ?? { observationId: id, personId });
}

function updateFields(observation: Observation, patch: Partial<ObservationFields>) {
  let changed = false;
  for (const field of editable) {
    if (!(field in patch) || equalJSON(observation[field], patch[field])) continue;
    // Allow optional fields to be cleared, while the existing v8 validator guards the title.
    Object.assign(observation, { [field]: patch[field] });
    changed = true;
  }
  return changed;
}

export function createObservation(layer: MaterialObservation, input: ObservationInput, now: string) {
  check(input.bases.length > 0, "新建观察至少需要一条依据。");
  const observation: Observation = {
    id: generateId("observation"), title: input.title, formation: input.formation, createdAt: now, updatedAt: now,
  };
  updateFields(observation, input);
  layer.observations.push(observation);
  setPeople(layer, observation.id, input.personIds ?? []);
  for (const basis of input.bases) addBasis(layer, observation, basis);
  return observation;
}

export function editObservation(layer: MaterialObservation, id: string, patch: ObservationUpdate, now: string) {
  const observation = requireObservation(layer, id);
  let changed = updateFields(observation, patch);
  if (patch.personIds !== undefined) {
    const old = layer.observationPeople.filter(row => row.observationId === id).map(row => row.personId);
    if (!equalJSON([...old].sort(), [...patch.personIds].sort())) {
      setPeople(layer, id, patch.personIds);
      changed = true;
    }
  }
  if (changed) advance(layer, observation, now);
}

export function addObservationBasis(data: AppData, id: string, basis: Basis, gapId: string | undefined, now: string) {
  const layer = data.materialObservation;
  const observation = requireObservation(layer, id);
  if (gapId !== undefined) {
    const gap = observation.basisGaps?.find(row => row.gapId === gapId);
    check(gap?.basisKind === basis.kind, "找不到可由该依据修复的缺口。");
    if (basis.kind === "observation") {
      check(new ObservationGraph(data).hasUsableBasis(basis.id), "修复缺口需要可追溯至现存材料的依据。");
    }
    observation.basisGaps = observation.basisGaps!.filter(row => row.gapId !== gapId);
  }
  addBasis(layer, observation, basis);
  advance(layer, observation, now);
}

export function findBasis(layer: MaterialObservation, id: string, basis: Basis) {
  return basis.kind === "material"
    ? layer.observationMaterials.find(edge => edge.observationId === id && edge.materialId === basis.id)
    : layer.observationRelations.find(edge => edge.kind === "derivedFrom" && edge.fromObservationId === id && edge.toObservationId === basis.id);
}

export function editBasis(layer: MaterialObservation, id: string, basis: Basis, now: string, acknowledge: boolean) {
  const observation = requireObservation(layer, id);
  const edge = findBasis(layer, id, basis);
  check(edge, "该依据边已不存在。");
  const key = basis.kind === "material" ? "locator" : "note";
  const updated = key in basis && !equalJSON(Reflect.get(edge, key), Reflect.get(basis, key));
  if (updated) Object.assign(edge, { [key]: Reflect.get(basis, key) });
  const reviewed = acknowledge && edge.needsReview;
  if (reviewed) delete edge.needsReview;
  if (updated || reviewed) advance(layer, observation, now);
}

export function editHint(layer: MaterialObservation, id: string, otherId: string, kind: HintKind, note: string | undefined, action: "add" | "edit" | "remove") {
  check(kind === "related" || kind === "possiblyDuplicate", "无效的无向观察关系类型。");
  const index = layer.observationRelations.findIndex(edge => edge.kind === kind
    && ((edge.fromObservationId === id && edge.toObservationId === otherId)
      || (edge.fromObservationId === otherId && edge.toObservationId === id)));
  if (action === "remove") {
    check(index >= 0, "该观察关系已不存在。");
    layer.observationRelations.splice(index, 1);
  } else if (action === "edit") {
    check(index >= 0, "该观察关系已不存在。");
    layer.observationRelations[index].note = note;
  } else {
    check(index < 0, "同类型观察关系已存在。");
    const [fromObservationId, toObservationId] = id < otherId ? [id, otherId] : [otherId, id];
    layer.observationRelations.push({ fromObservationId, toObservationId, kind, note });
  }
}

function recordGaps(layer: MaterialObservation, ids: Set<string>, basisKind: Basis["kind"], cause: "targetDeleted" | "unlinked", now: string) {
  for (const observation of layer.observations) {
    if (!ids.has(observation.id)) continue;
    (observation.basisGaps ??= []).push({ gapId: generateId("gap"), basisKind, cause, recordedAt: now });
    observation.updatedAt = now;
  }
  for (const edge of layer.observationRelations) {
    if (edge.kind === "derivedFrom" && ids.has(edge.toObservationId)) edge.needsReview = true;
  }
}

export function markMaterialsForReview(layer: MaterialObservation, ids: ReadonlySet<string>) {
  for (const edge of layer.observationMaterials) {
    if (ids.has(edge.materialId)) edge.needsReview = true;
  }
}

export function removeObservationPerson(layer: MaterialObservation, personId: string, now: string) {
  const affected = new Set(layer.observationPeople.filter(edge => edge.personId === personId).map(edge => edge.observationId));
  layer.observationPeople = layer.observationPeople.filter(edge => edge.personId !== personId);
  for (const row of layer.observations) if (affected.has(row.id)) row.updatedAt = now;
  for (const edge of layer.observationRelations) {
    if (edge.kind === "derivedFrom" && affected.has(edge.toObservationId)) edge.needsReview = true;
  }
}

export function materialDeletionEffects(data: AppData, id: string) {
  const sources = data.materialObservation.materialRelations.filter(row => row.fromMaterialId === id || row.toMaterialId === id);
  const neighbors = new Set(sources.map(row => row.fromMaterialId === id ? row.toMaterialId : row.fromMaterialId));
  return { sources, neighbors };
}

function deleteMaterial(data: AppData, id: string, now: string) {
  const { library, materialObservation: layer } = data;
  check(library.materials.some(row => row.id === id), "材料已不存在。");
  const { neighbors } = materialDeletionEffects(data, id);
  const direct = new Set(layer.observationMaterials.filter(row => row.materialId === id).map(row => row.observationId));
  layer.observationMaterials = layer.observationMaterials.filter(row => row.materialId !== id);
  recordGaps(layer, direct, "material", "targetDeleted", now);
  markMaterialsForReview(layer, neighbors);
  layer.materialProvenance = layer.materialProvenance.filter(row => row.materialId !== id);
  layer.materialRelations = layer.materialRelations.filter(row => row.fromMaterialId !== id && row.toMaterialId !== id);
  library.materials = library.materials.filter(row => row.id !== id);
  for (const analysis of library.analyses) {
    if (!analysis.materialIds.includes(id)) continue;
    analysis.materialIds = analysis.materialIds.filter(materialId => materialId !== id);
    analysis.updatedAt = now;
  }
}

export function applyObservationChange(data: AppData, change: ObservationChange, now: string) {
  const layer = data.materialObservation;
  const { id } = change;
  if (change.kind === "deleteMaterial") {
    deleteMaterial(data, id, now);
    return;
  }
  const observation = requireObservation(layer, id);
  switch (change.kind) {
    case "deleteObservation": {
      const incoming = new Set(layer.observationRelations
        .filter(edge => edge.kind === "derivedFrom" && edge.toObservationId === id).map(edge => edge.fromObservationId));
      layer.observations = layer.observations.filter(row => row.id !== id);
      layer.observationRelations = layer.observationRelations.filter(edge => edge.fromObservationId !== id && edge.toObservationId !== id);
      layer.observationMaterials = layer.observationMaterials.filter(edge => edge.observationId !== id);
      layer.observationPeople = layer.observationPeople.filter(edge => edge.observationId !== id);
      layer.researchObservations = layer.researchObservations.filter(edge => edge.observationId !== id);
      recordGaps(layer, incoming, "observation", "targetDeleted", now);
      break;
    }
    case "unlinkBasis": {
      const edge = findBasis(layer, id, change.basis);
      check(edge, "该依据边已不存在。");
      layer.observationMaterials = layer.observationMaterials.filter(row => row !== edge);
      layer.observationRelations = layer.observationRelations.filter(row => row !== edge);
      recordGaps(layer, new Set([id]), change.basis.kind, "unlinked", now);
      break;
    }
    case "closeGap": {
      check(observation.basisGaps?.some(gap => gap.gapId === change.gapId), "该依据缺口已不存在。");
      check(new ObservationGraph(data).hasUsableBasis(id), "观察缺少可追溯材料，补齐依据后才能缩小范围。");
      observation.basisGaps = observation.basisGaps!.filter(gap => gap.gapId !== change.gapId);
      advance(layer, observation, now);
      break;
    }
    case "convert":
      check(change.formation !== observation.formation && change.bases.length > 0, "请为另一种形成方式明确选择新依据。");
      layer.observationMaterials = layer.observationMaterials.filter(edge => edge.observationId !== id);
      layer.observationRelations = layer.observationRelations
        .filter(edge => edge.kind !== "derivedFrom" || edge.fromObservationId !== id);
      observation.formation = change.formation;
      delete observation.basisGaps;
      for (const basis of change.bases) addBasis(layer, observation, basis);
      advance(layer, observation, now);
      break;
  }
}
