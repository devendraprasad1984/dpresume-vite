import React from "react";
import Right from "./component/right.jsx";

const BodyDesktop = ({children}) => {
  return <React.Fragment>
    <div className="wid100 main-center mwid100 overflow glass p-5 dark:bg-transparent dark:text-white">{children}</div>
    <div className="wid30 main-right mwid100 overflow"><Right/></div>
  </React.Fragment>;
};
export default BodyDesktop;
