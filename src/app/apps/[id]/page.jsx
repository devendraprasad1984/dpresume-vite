import AppsHome from "../../../apps/appsHome.jsx";
import appEnum from "../../../enums/appEnum.js";

// Static export: pre-render one page per known app key; anything else is a 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return Object.values(appEnum.appKeys).map((id) => ({id}));
}

export default function AppPage() {
  return <AppsHome/>;
}
