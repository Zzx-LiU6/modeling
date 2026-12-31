import type { MaterialObservation } from "../types/materialObservation";
import type { AppData } from "../types/model";

export const SCHEMA_VERSION = 8;

export function createMaterialObservation(): MaterialObservation {
  return {
    materialProvenance: [], materialRelations: [], observations: [], observationMaterials: [],
    observationPeople: [], observationRelations: [], researchObservations: [],
  };
}

export function createEmptyAppData(): AppData {
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    library: {
      app: { createdAt: now, updatedAt: now },
      people: [], materials: [], analyses: [], modelSnapshots: [],
    },
    materialObservation: createMaterialObservation(),
  };
}
