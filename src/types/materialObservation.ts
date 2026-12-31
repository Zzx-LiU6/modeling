export const VISIBILITIES = ["public", "private", "unknown"] as const;
export const CARRIERS = ["chat", "interview", "video", "audio", "article", "note", "other", "unknown"] as const;
export const ORIGINS = ["directObservation", "selfReport", "thirdPartyAccount", "other", "unknown"] as const;
export const RECORDING_TIMINGS = ["contemporaneous", "retrospective", "unknown"] as const;
export const RECORD_FORMS = ["original", "processed", "unknown"] as const;
export const MATERIAL_RELATIONS = ["translatedFrom", "excerptedFrom", "repostedFrom", "summarizedFrom", "related"] as const;
export const CONTENT_TYPES = ["behavior", "pattern", "opinion", "preference", "emotion", "selfAssessment", "other", "unclassified"] as const;
export const FORMATIONS = ["primary", "derived"] as const;
export const OBSERVATION_RELATIONS = ["derivedFrom", "possiblyDuplicate", "related"] as const;
export const GAP_CAUSES = ["targetDeleted", "unlinked"] as const;

export interface TimeBounds { start?: string; end?: string }
export type ObservationTime =
  | { kind: "calendar"; value: string }
  | ({ kind: "range" } & TimeBounds)
  | { kind: "approximate"; label: string; range?: TimeBounds }
  | { kind: "unknown" };

export interface MaterialProvenance {
  materialId: string;
  visibility?: typeof VISIBILITIES[number];
  carriers?: typeof CARRIERS[number][];
  origins?: typeof ORIGINS[number][];
  providers?: string[];
  recordingTimings?: typeof RECORDING_TIMINGS[number][];
  recordForm?: typeof RECORD_FORMS[number];
  formedAt?: ObservationTime;
  notes?: string;
  links?: { url: string; label?: string }[];
}

export interface MaterialRelation {
  fromMaterialId: string;
  toMaterialId: string;
  kind: typeof MATERIAL_RELATIONS[number];
  note?: string;
}

export interface BasisGap {
  gapId: string;
  basisKind: "material" | "observation";
  cause: typeof GAP_CAUSES[number];
  recordedAt: string;
}

export interface Observation {
  id: string;
  title: string;
  formation: typeof FORMATIONS[number];
  createdAt: string;
  updatedAt: string;
  description?: string;
  contentType?: typeof CONTENT_TYPES[number];
  occurredOrApplicable?: ObservationTime;
  contextAndLimitations?: string;
  basisGaps?: BasisGap[];
}

export interface MaterialObservation {
  materialProvenance: MaterialProvenance[];
  materialRelations: MaterialRelation[];
  observations: Observation[];
  observationMaterials: { observationId: string; materialId: string; locator?: string; needsReview?: true }[];
  observationPeople: { observationId: string; personId: string }[];
  observationRelations: {
    fromObservationId: string; toObservationId: string; kind: typeof OBSERVATION_RELATIONS[number];
    note?: string; needsReview?: true;
  }[];
  researchObservations: { analysisId: string; observationId: string }[];
}
