import { equalJSON } from "./equalJSON";
import type { AppData } from "../types/model";
import type { MaterialProvenance, MaterialRelation } from "../types/materialObservation";

export type SourceChanges = {
  provenance?: Omit<MaterialProvenance, "materialId">;
  relations?: MaterialRelation[];
};

export function materialSources(data: AppData, id: string) {
  const layer = data.materialObservation;
  return {
    provenance: layer.materialProvenance.find(row => row.materialId === id),
    relations: layer.materialRelations.filter(row => row.fromMaterialId === id || row.toMaterialId === id),
  };
}

export function applyMaterialSources(data: AppData, id: string, changes: SourceChanges) {
  const layer = data.materialObservation;
  if (changes.provenance !== undefined) {
    const index = layer.materialProvenance.findIndex(row => row.materialId === id);
    const row = { ...changes.provenance, materialId: id };
    if (index >= 0) layer.materialProvenance[index] = row;
    else layer.materialProvenance.push(row);
  }
  if (changes.relations !== undefined) {
    const incident = (row: MaterialRelation) => row.fromMaterialId === id || row.toMaterialId === id;
    const remaining = [...changes.relations];
    layer.materialRelations = layer.materialRelations.flatMap(row =>
      incident(row) ? remaining.splice(0, 1) : [row]).concat(remaining);
  }
}

export function sameMaterialProvenance(before: SourceChanges["provenance"], after: NonNullable<SourceChanges["provenance"]>) {
  // A link's human-readable label is presentation. Keep the URL and metadata in the comparison.
  const context = (value: NonNullable<SourceChanges["provenance"]>) => ({
    ...value, links: value.links?.map(({ label: _label, ...link }) => link),
  });
  return equalJSON(context(before ?? {}), context(after));
}

export function materialRelationContext(row: MaterialRelation): MaterialRelation {
  return row.kind === "related" && row.fromMaterialId > row.toMaterialId
    ? { ...row, fromMaterialId: row.toMaterialId, toMaterialId: row.fromMaterialId }
    : row;
}
