"use client";
import dynamic from "next/dynamic";
import appEnum from "../enums/appEnum.js";
import oneliners from "oneliners";

const LazySimpleForm = dynamic(() => import("../apps/simpleForm/simpleForm.jsx"), {ssr: false});
const LazyNetFlix = dynamic(() => import("../apps/netflix/netflix.jsx"), {ssr: false});
const LazyGeekAdmin = dynamic(() => import("../apps/geek/admin-video.jsx"), {ssr: false});
const LazyVanillaJSHome = dynamic(() => import("../apps/vanila-js/vanila-js-home.jsx"), {ssr: false});
const LazyVanillaJSRedux = dynamic(() => import("../apps/vanila-js-redux/vanila-js-redux.jsx"), {ssr: false});
const JSSampleFunctionOutput = dynamic(() => import("../apps/jsTests/jsTests.jsx"), {ssr: false});
const ReduxCounterApp = dynamic(() => import("../apps/redux-app/main.jsx"), {ssr: false});
const LazyContextSampleApp = dynamic(() => import("../apps/context-app/main.jsx"), {ssr: false});

export const appMap = {
  [appEnum[appEnum.appKeys.netflix]]: LazyNetFlix,
  [appEnum[appEnum.appKeys.simpleForm]]: LazySimpleForm,
  [appEnum[appEnum.appKeys.geekAdminVideo]]: LazyGeekAdmin,
  [appEnum[appEnum.appKeys.vanillJSHome]]: LazyVanillaJSHome,
  [appEnum[appEnum.appKeys.vanillJSRedux]]: LazyVanillaJSRedux,
  [appEnum[appEnum.appKeys.JSApps]]: JSSampleFunctionOutput,
  [appEnum[appEnum.appKeys.ReduxCounterApp]]: ReduxCounterApp,
  [appEnum[appEnum.appKeys.ContextSimpleApp]]: LazyContextSampleApp,
};

const useAppSelectorComponentMap = ({currentApp}) => {
  if (!oneliners.core.isPresent(currentApp)) {
    return;
  }
  return appMap[currentApp];
};
export default useAppSelectorComponentMap;