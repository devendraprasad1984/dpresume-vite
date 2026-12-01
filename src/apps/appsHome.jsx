"use client";
import oneliners from "oneliners";
import React, {useRef, useState} from "react";
import {useParams} from "next/navigation";
import MyButton from "../components/contextual/button.jsx";
import appEnum from "../enums/appEnum.js";
import DOMEnum from "../enums/DOMEnum.js";
import useAppSelectorComponentMap, {appMap} from "../hooks/useAppSelectorComponentMap.js";
import AppList from "./appList.jsx";
import AppsNavs from "./appsNavs.jsx";

const AppsHome = () => {
  const params = useParams();
  const appKeys = Object.keys(appMap);
  const id = appEnum[params?.id] || appKeys[0];
  const [currentApp, setCurrentApp] = useState(id);
  const [routeId, setRouteId] = useState(id);
  const list2Ref = useRef();

  // Route param changed: reset the selection during render (no effect round-trip).
  if (id !== routeId) {
    setRouteId(id);
    setCurrentApp(id);
  }

  const ThisApp = useAppSelectorComponentMap({currentApp});
  if (oneliners.core.isNull(ThisApp)) {
    return "Please try later";
  }

  const handleAppSelectorButton = (e) => {
    e?.preventDefault();
    const select1 = oneliners.domHelpers.getByDOMId(DOMEnum.appSelectList1);
    const curVal = oneliners.core.coalesce(select1.value, list2Ref?.current?.dataset?.value);
    setCurrentApp(curVal);
  };
  return <div className="col gap2">
    <h2 className="bold">Some of my practice apps</h2>
    <div className="row border-bottom pad5 gap1 wid100 align-center">
      <AppList
        showVanilla={true}
        ref={list2Ref}
        defaultValue={currentApp}
        setCurrentApp={setCurrentApp}
      />
      <MyButton
        onClick={handleAppSelectorButton}
        classes="button-18"
      >Show</MyButton>
    </div>
    <AppsNavs/>
    <div className="size38 msize24 wt600">{currentApp}</div>
    {oneliners.core.isPresent(currentApp) && <div className="wid100 mwid100 col gap2">
      <React.Suspense fallback={null}>
        {/* eslint-disable-next-line react-hooks/static-components -- ThisApp comes from the module-level appMap, so its identity is stable */}
        <ThisApp/>
      </React.Suspense>
    </div>}
  </div>;
};
export default AppsHome;
