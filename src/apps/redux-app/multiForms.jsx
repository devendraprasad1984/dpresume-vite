import React from "react";
import SubmitForm from "../form/submitForm.jsx";
import { useSelector } from "react-redux";
import allSectors from "./reducers/allSectors.js";
import SimpleNameForm from "../form/simpleNameForm.jsx";

const MultiForm = () => {
  const counter = useSelector(allSectors.counterSelector);

  const renderAllForms = () =>
    Array.from({length: Math.max(counter, 0)}, (_, i) => <SimpleNameForm key={i} index={i}/>);

  if (counter <= 0) {
    return <div>no forms found</div>;
  }

  return <React.Fragment>
    <SubmitForm/>
    {renderAllForms()}
  </React.Fragment>;
};
export default MultiForm;