import { renderObservationDetail } from "./views/observationDetailView";
import { renderObservationForm } from "./views/observationFormView";
import { renderObservationLibrary } from "./views/observationLibraryView";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/components.css";
import "./styles/archive.css";

import { parseHash, navigate, type Route } from "./router";
import { redirect, archiveChanged, startNavigation } from "./navigation";
import { mountMessages, renderStartup } from "./components/dataSafety";
import { store } from "./store";
import { clear } from "./utils/dom";
import { renderPeople } from "./views/peopleView";
import { renderSearch } from "./views/searchView";
import { renderData } from "./views/dataView";
import { renderMore } from "./views/moreView";
import { renderHome } from "./views/homeView";
import { renderPersonForm } from "./views/personFormView";
import { renderPersonDetail } from "./views/personDetailView";
import { renderFunctionDetail } from "./views/functionDetailView";
import { renderMaterialLibrary } from "./views/materialLibraryView";
import { renderMaterialForm } from "./views/materialFormView";
import { renderMaterialDetail } from "./views/materialDetailView";
import { renderResearchForm } from "./views/researchFormView";
import { renderResearchDetail } from "./views/researchDetailView";
import { renderAddMaterials } from "./views/addMaterialsView";
import { renderResearchLibrary } from "./views/researchLibraryView";
import { renderHowItWorks } from "./views/howItWorksView";
import {
  isOnboarded,
  markOnboarded,
  showWelcomeModal,
} from "./components/welcomeModal";
import { showOnboardingExample } from "./components/onboardingExample";

const app = document.getElementById("app");
if (!app) throw new Error("#app not found");

mountMessages(app);

function render(route: Route): void {
  clear(app!);
  if (renderStartup(app!)) return;

  /* 旧路由的客户端 redirect */
  const rawHash = window.location.hash.replace(/^#/, "");
  if (route.name === "newResearch" && route.personId && /^\/person\/[^/]+\/add-analysis(\?|$)/.test(rawHash)) {
    const pid = route.personId;
    redirect(`/person/${encodeURIComponent(pid)}/new-research`);
    return;
  }

  switch (route.name) {
    case "people":
      renderPeople(app!);
      break;
    case "search":
      renderSearch(app!);
      break;
    case "data":
      renderData(app!);
      break;
    case "more":
      renderMore(app!);
      break;
    case "home":
      renderHome(app!);
      break;
    case "howItWorks":
      renderHowItWorks(app!);
      break;
    case "newPerson":
      renderPersonForm(app!);
      break;
    case "editPerson":
      renderPersonForm(app!, { editPersonId: route.personId });
      break;
    case "personDetail":
      renderPersonDetail(app!, route.personId);
      break;
    case "newResearch":
      renderResearchForm(app!, { presetPersonId: route.personId, evidence: route.evidence });
      break;
    case "functionDetail":
      renderFunctionDetail(app!, route.personId, route.fn);
      break;
    case "observations": renderObservationLibrary(app!); break;
    case "newObservation": renderObservationForm(app!, { materialId: route.materialId, attach: route.attach }); break;
    case "editObservation": renderObservationForm(app!, { id: route.observationId, convert: route.convert, repair: route.repair, relation: route.relation }); break;
    case "observationDetail": renderObservationDetail(app!, route.observationId); break;
    case "observationNotFound": renderObservationDetail(app!, ""); break;
    case "materials":
      renderMaterialLibrary(app!);
      break;
    case "researchLibrary":
      renderResearchLibrary(app!);
      break;
    case "newMaterial":
      renderMaterialForm(app!, { presetPersonId: route.personId });
      break;
    case "editMaterial":
      renderMaterialForm(app!, { editMaterialId: route.materialId });
      break;
    case "materialDetail":
      renderMaterialDetail(app!, route.materialId);
      break;
    case "addAnalysis":
      renderResearchForm(app!, { presetMaterialId: route.materialId });
      break;
    case "researchDetail":
      renderResearchDetail(app!, route.analysisId);
      break;
    case "editResearch":
      renderResearchForm(app!, { editAnalysisId: route.analysisId });
      break;
    case "addMaterialsToResearch":
      renderAddMaterials(app!, route.analysisId);
      break;
    case "notFound":
      redirect("/");
      return;
  }
}

startNavigation(app, () => render(parseHash(window.location.hash)));
store.subscribe(archiveChanged);

/* 首次访问：无数据且未 onboarded 时弹欢迎 */
const data = store.getData();
const hasAnyData =
  data.people.length > 0 ||
  data.materials.length > 0 ||
  data.analyses.length > 0 ||
  store.editorVersion().data.materialObservation.observations.length > 0;

if ("data" in store.startup && !isOnboarded() && !hasAnyData) {
  showWelcomeModal({
    onStart: () => {
      markOnboarded();
      navigate("/new");
    },
    onExample: () => {
      markOnboarded();
      showOnboardingExample({
        onFinish: () => navigate("/new"),
      });
    },
    onDismiss: () => {
      markOnboarded();
      /* 留在首页，不进行导航 */
    },
  });
}