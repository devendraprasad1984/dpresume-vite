"use client";
import {useEffect} from "react";
import {useRouter} from "next/navigation";
import Footer from "./footer/footer.jsx";
import Header from "./header/header.jsx";
import BodyDesktop from "./body/bodyDesktop.jsx";
import BodyMobile from "./body/bodyMobile.jsx";
import useMobile from "../hooks/useMobile.js";
import useReveal from "../hooks/useReveal.js";
import useRailHeight from "../hooks/useRailHeight.js";

// Old HashRouter links (e.g. /#/projects) still circulate; forward them to the real route.
const useLegacyHashRedirect = () => {
  const router = useRouter();
  useEffect(() => {
    const {hash} = window.location;
    if (hash.startsWith("#/")) {
      router.replace(hash.slice(1) || "/");
    }
  }, [router]);
};

const AppShell = ({children}) => {
  const isMobile = useMobile();
  const MainBody = isMobile ? BodyMobile : BodyDesktop;
  useReveal();
  useRailHeight();
  useLegacyHashRedirect();

  return <div className="col space-between main-outer pad10 center">
    <header className="header anim-fade-down"><Header/></header>
    <section className="body flex row mcol space-between wid100">
      <MainBody>{children}</MainBody>
    </section>
    <footer className="footer reveal"><Footer/></footer>
  </div>;
};

export default AppShell;
