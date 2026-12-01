"use client";
import {useEffect, useState} from "react";

const MOBILE_MAX_WIDTH = 768;

// Starts as desktop so the static (pre-rendered) HTML matches the first client render,
// then switches to the real viewport width once mounted.
const useMobile = () => {
  const [width, setWidth] = useState(null);

  useEffect(() => {
    const handleWindowSizeChange = () => setWidth(window.innerWidth);
    handleWindowSizeChange();
    window.addEventListener("resize", handleWindowSizeChange);
    return () => {
      window.removeEventListener("resize", handleWindowSizeChange);
    };
  }, []);

  return width !== null && width <= MOBILE_MAX_WIDTH;
};
export default useMobile;
