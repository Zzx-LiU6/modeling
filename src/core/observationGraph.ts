import type { AppData } from "../types/model";
import type { MaterialObservation } from "../types/materialObservation";

export type MaterialBasisEdge = MaterialObservation["observationMaterials"][number];
export type ObservationEdge = MaterialObservation["observationRelations"][number];
type Formation = MaterialObservation["observations"][number]["formation"];
export type BasisIntegrity = "complete" | "partial" | "missing";
export type ObservationSummary = Readonly<{
  integrity: BasisIntegrity;
  needsReview: boolean;
}>;

function append<T>(map: Map<string, T[]>, id: string, value: T) {
  const values = map.get(id);
  if (values) values.push(value);
  else map.set(id, [value]);
}

/** One index per confirmed snapshot. Traversals visit each vertex and edge at most once. */
export class ObservationGraph {
  private readonly observations: ReadonlyMap<string, MaterialObservation["observations"][number]>;
  private readonly materials: ReadonlySet<string>;
  private readonly byObservation = new Map<string, MaterialBasisEdge[]>();
  private readonly byMaterial = new Map<string, MaterialBasisEdge[]>();
  private readonly bases = new Map<string, ObservationEdge[]>();
  private readonly dependents = new Map<string, ObservationEdge[]>();
  private readonly hints = new Map<string, ObservationEdge[]>();
  private readonly byResearch = new Map<string, string[]>();
  private readonly byCitedObservation = new Map<string, string[]>();
  private readonly people = new Map<string, string[]>();
  private readonly byPerson = new Map<string, string[]>();
  private readonly summaries = new Map<string, ObservationSummary>();

  constructor(data: AppData) {
    const layer = data.materialObservation;
    this.observations = new Map(layer.observations.map(row => [row.id, row]));
    this.materials = new Set(data.library.materials.map(row => row.id));
    for (const edge of layer.observationMaterials) {
      append(this.byObservation, edge.observationId, edge);
      append(this.byMaterial, edge.materialId, edge);
    }
    for (const edge of layer.observationRelations) {
      if (edge.kind === "derivedFrom") {
        append(this.bases, edge.fromObservationId, edge);
        append(this.dependents, edge.toObservationId, edge);
      } else {
        append(this.hints, edge.fromObservationId, edge);
        append(this.hints, edge.toObservationId, edge);
      }
    }
    for (const { analysisId, observationId } of layer.researchObservations) {
      append(this.byResearch, analysisId, observationId);
      append(this.byCitedObservation, observationId, analysisId);
    }
    for (const { observationId, personId } of layer.observationPeople) {
      append(this.people, observationId, personId);
      append(this.byPerson, personId, observationId);
    }
    this.computeSummaries();
  }

  get(id: string): Readonly<MaterialObservation["observations"][number]> | undefined { return this.observations.get(id); }
  all(): IterableIterator<Readonly<MaterialObservation["observations"][number]>> { return this.observations.values(); }
  summary(id: string) { return this.summaries.get(id); }
  hasUsableBasis(id: string) {
    const status = this.summary(id);
    return status !== undefined && status.integrity !== "missing";
  }
  formation(id: string): Formation | undefined { return this.get(id)?.formation; }

  directMaterials(id: string): readonly Readonly<MaterialBasisEdge>[] { return this.byObservation.get(id) ?? []; }
  usesOfMaterial(id: string): readonly Readonly<MaterialBasisEdge>[] { return this.byMaterial.get(id) ?? []; }
  directBases(id: string): readonly Readonly<ObservationEdge>[] { return this.bases.get(id) ?? []; }
  directDependents(id: string): readonly Readonly<ObservationEdge>[] { return this.dependents.get(id) ?? []; }
  relations(id: string): readonly Readonly<ObservationEdge>[] { return this.hints.get(id) ?? []; }
  possibleDuplicates(id: string) { return this.relations(id).filter(edge => edge.kind === "possiblyDuplicate"); }
  personIds(id: string): readonly string[] { return this.people.get(id) ?? []; }
  researchReferences(id: string): readonly string[] { return this.byCitedObservation.get(id) ?? []; }
  observationsForPerson(id: string): readonly string[] { return this.byPerson.get(id) ?? []; }
  observationsForResearch(id: string): readonly string[] { return this.byResearch.get(id) ?? []; }
  hasResearchBasis(materialIds: readonly string[], observationIds: readonly string[]) {
    return materialIds.some(id => this.materials.has(id)) || observationIds.some(id => this.hasUsableBasis(id));
  }
  researchReview(id: string) {
    return this.observationsForResearch(id).filter(observationId => this.summary(observationId)?.needsReview);
  }

  private walk(
    starting: Iterable<string>, edges: Map<string, ObservationEdge[]>,
    endpoint: "fromObservationId" | "toObservationId",
  ) {
    const observationIds = new Set([...starting].filter(id => this.observations.has(id)));
    const queue = [...observationIds];
    const derivations: Readonly<ObservationEdge>[] = [];
    for (let i = 0; i < queue.length; i++) {
      for (const edge of edges.get(queue[i]) ?? []) {
        derivations.push(edge);
        const id = edge[endpoint];
        if (observationIds.has(id)) continue;
        observationIds.add(id);
        queue.push(id);
      }
    }
    return { observationIds, derivations };
  }

  trace(id: string) {
    const { observationIds, derivations } = this.walk([id], this.bases, "toObservationId");
    const primaryObservationIds = new Set<string>();
    const materialIds = new Set<string>();
    const materialEdges: Readonly<MaterialBasisEdge>[] = [];
    for (const observationId of observationIds) {
      if (this.formation(observationId) !== "primary") continue;
      primaryObservationIds.add(observationId);
      for (const edge of this.directMaterials(observationId)) {
        if (!this.materials.has(edge.materialId)) continue;
        materialIds.add(edge.materialId);
        materialEdges.push(edge);
      }
    }
    return { primaryObservationIds, materialIds, materialEdges, derivations };
  }

  downstream(id: string) {
    const { observationIds, derivations } = this.walk([id], this.dependents, "fromObservationId");
    observationIds.delete(id);
    return { observationIds, derivations };
  }

  affectedBy(starting: Iterable<string>) {
    const { observationIds } = this.walk(starting, this.dependents, "fromObservationId");
    const researchIds = new Set<string>();
    for (const id of observationIds) {
      for (const analysisId of this.researchReferences(id)) researchIds.add(analysisId);
    }
    return { observationIds, researchIds };
  }

  private computeSummaries() {
    const pending = new Map([...this.observations.keys()].map(id => [id, this.directBases(id).length]));
    const queue = [...pending].filter(([, count]) => count === 0).map(([id]) => id);

    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      const observation = this.observations.get(id)!;
      const direct = this.directMaterials(id);
      const bases = this.directBases(id);
      const available = observation.formation === "primary"
        ? direct.some(edge => this.materials.has(edge.materialId))
        : bases.some(edge => this.hasUsableBasis(edge.toObservationId));
      const incomplete = Boolean(observation.basisGaps?.length)
        || bases.some(edge => this.summary(edge.toObservationId)?.integrity !== "complete");
      const needsReview = direct.some(edge => edge.needsReview)
        || bases.some(edge => edge.needsReview || this.summary(edge.toObservationId)?.needsReview);

      this.summaries.set(id, Object.freeze({
        integrity: !available ? "missing" : incomplete ? "partial" : "complete", needsReview,
      }));
      for (const edge of this.directDependents(id)) {
        const remaining = pending.get(edge.fromObservationId)! - 1;
        pending.set(edge.fromObservationId, remaining);
        if (remaining === 0) queue.push(edge.fromObservationId);
      }
    }
  }
}

const confirmedGraphs = new WeakMap<AppData, ObservationGraph>();

export function observationGraph(data: AppData) {
  let graph = confirmedGraphs.get(data);
  if (!graph) {
    graph = new ObservationGraph(data);
    confirmedGraphs.set(data, graph);
  }
  return graph;
}

/** Intended for new research and explicit changes to the chosen basis. */
export function hasResearchBasis(data: AppData, materialIds: readonly string[], observationIds: readonly string[]) {
  return observationGraph(data).hasResearchBasis(materialIds, observationIds);
}
