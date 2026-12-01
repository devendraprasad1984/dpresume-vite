"use client";
import {usePathname, useRouter} from "next/navigation";
import appEnum from "../enums/appEnum.js";

const AppsNavs = () => {
  const router = useRouter();
  const pathname = usePathname();
  const handleNavigate = (path) => {
    if (pathname?.includes(path)) {
      window.location.reload();
      return;
    }
    router.replace(`/apps/${path}/`);
  };

  return <div className="row gap2">
    <button className="bg-dark text-light"
            onClick={() => handleNavigate(appEnum.appKeys.ReduxCounterApp)}>{appEnum[appEnum.appKeys.ReduxCounterApp]}</button>
  </div>;

};
export default AppsNavs;
