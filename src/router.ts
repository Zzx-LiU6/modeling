export type Route =
  | { name: "search" }
  | { name: "data" }
  | { name: "more" }
  | { name: "people" }
  | { name: "home" }
  | { name: "howItWorks" }
  | { name: "newPerson" }
  | { name: "editPerson"; personId: string }
  | { name: "personDetail"; personId: string }
  | { name: "newResearch"; personId?: string; evidence?: string }
  | { name: "functionDetail"; personId: string; fn: string }
  | { name: "materials" }
  | { name: "observations" }
  | { name: "newObservation"; materialId?: string; attach?: string }
  | { name: "observationDetail"; observationId: string }
  | { name: "editObservation"; observationId: string; convert: boolean; repair?: string; relation?: string }
  | { name: "observationNotFound" }
  | { name: "researchLibrary" }
  | { name: "newMaterial"; personId?: string }
  | { name: "editMaterial"; materialId: string }
  | { name: "materialDetail"; materialId: string }
  | { name: "addAnalysis"; materialId: string }
  | { name: "researchDetail"; analysisId: string }
  | { name: "editResearch"; analysisId: string }
  | { name: "addMaterialsToResearch"; analysisId: string }
  | { name: "notFound" };

export function parseHash(hash: string): Route {
  try {
    return parsePath(hash);
  } catch (err) {
    if (err instanceof URIError) return { name: hash.startsWith("#/observations/") ? "observationNotFound" : "notFound" };
    throw err;
  }
}

function parsePath(hash: string): Route {
  const raw = hash.replace(/^#/, "") || "/";
  const pathPart = raw.split("?")[0];
  const query = new URLSearchParams(raw.slice(pathPart.length));
  const parts = pathPart.split("/").filter(Boolean);

  if (parts.length === 1 && parts[0] === "people") return { name: "people" };
  if (parts.length === 1 && parts[0] === "search") return { name: "search" };
  if (parts.length === 1 && parts[0] === "data") return { name: "data" };
  if (parts.length === 1 && parts[0] === "more") return { name: "more" };
  if (parts.length === 0) return { name: "home" };
  if (parts[0] === "new") return { name: "newPerson" };
  if (parts[0] === "how-it-works") return { name: "howItWorks" };
  if (parts[0] === "research" && parts.length === 1)
    return { name: "researchLibrary" };

  if (pathPart === "/research/new") return { name: "newResearch" };

  if (parts[0] === "person" && parts[1]) {
    const personId = decodeURIComponent(parts[1]);
    if (parts.length === 2) return { name: "personDetail", personId };
    if (parts[2] === "edit") return { name: "editPerson", personId };
    if (parts[2] === "new-research") {
      const evidence = query.get("evidence");
      return evidence === null ? { name: "newResearch", personId } : { name: "newResearch", personId, evidence };
    }
    if (parts[2] === "add-analysis")
      return { name: "newResearch", personId };
    if (parts[2] === "function" && parts[3]) {
      return {
        name: "functionDetail",
        personId,
        fn: decodeURIComponent(parts[3]),
      };
    }
  }

  if (parts[0] === "observations") {
    if (parts.length === 1) return { name: "observations" };
    if (parts.length === 2 && parts[1] === "new") return { name: "newObservation", materialId: query.get("material") ?? undefined, attach: query.get("attach") ?? undefined };
    if (parts[1] === "new") return { name: "observationNotFound" };
    const observationId = decodeURIComponent(parts[1]);
    if (parts.length === 2) return { name: "observationDetail", observationId };
    if (parts.length === 3 && parts[2] === "edit") return { name: "editObservation", observationId, convert: query.get("convert") === "1", repair: query.get("repair") ?? undefined, relation: query.get("relation") ?? undefined };
    return { name: "observationNotFound" };
  }

  if (parts[0] === "materials") {
    if (parts.length === 1) return { name: "materials" };
    if (parts[1] === "new") {
      const personId = query.get("person");
      return personId ? { name: "newMaterial", personId } : { name: "newMaterial" };
    }
    const materialId = decodeURIComponent(parts[1]);
    if (parts.length === 2) return { name: "materialDetail", materialId };
    if (parts[2] === "edit") return { name: "editMaterial", materialId };
    if (parts[2] === "add-analysis")
      return { name: "addAnalysis", materialId };
  }

  if (parts[0] === "analysis" && parts[1]) {
    const analysisId = decodeURIComponent(parts[1]);
    if (parts.length === 2) return { name: "researchDetail", analysisId };
    if (parts[2] === "edit") return { name: "editResearch", analysisId };
    if (parts[2] === "add-materials")
      return { name: "addMaterialsToResearch", analysisId };
  }

  return { name: "notFound" };
}

export { navigate } from "./navigation";
