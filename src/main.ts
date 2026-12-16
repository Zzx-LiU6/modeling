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
  if (route.name === "newResearch" && /^\/person\/[^/]+\/add-analysis(\?|$)/.test(rawHash)) {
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
      renderResearchForm(app!, { presetPersonId: route.personId });
      break;
    case "functionDetail":
      renderFunctionDetail(app!, route.personId, route.fn);
      break;
    case "materials":
      renderMaterialLibrary(app!);
      break;
    case "researchLibrary":
      renderResearchLibrary(app!);
      break;
    case "newMaterial":
      renderMaterialForm(app!);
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

startNavigation(app, () => render(parseHash(window.location.hash)),
  () => store.setError("资料库在搜索期间已变更。请保留当前输入并核对最新资料后再编辑。"));
store.subscribe(archiveChanged);

/* 首次访问：无数据且未 onboarded 时弹欢迎 */
const data = store.getData();
const hasAnyData =
  data.people.length > 0 ||
  data.materials.length > 0 ||
  data.analyses.length > 0;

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