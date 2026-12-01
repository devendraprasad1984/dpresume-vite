import React from "react";
import jsHelper from "./jsHelper.js";
import oneliners from "oneliners";

const outputContainer = "outputContainer";
const getDOM = () => oneliners.domHelpers.getByDOMId(outputContainer);
const JsTests = () => {
  const handleDebounce = () => jsHelper.debounce(getDOM());
  const handleThrottle = () => jsHelper.throttle(getDOM());
  const handleAddCurry = () => jsHelper.addCurry(getDOM());
  const handleAnnonymousCurry = () => jsHelper.annonymousCurry(getDOM());
  const handleDeepArrayFlatten = () => jsHelper.flattenArrayTest(getDOM());
  const handleDeepObjectFlatten = () => jsHelper.flattenObjectTest(getDOM());
  const handleProxyObject = () => jsHelper.handleProxyObject(getDOM());
  const handlePipes = () => jsHelper.handlePipes(getDOM()).then(r => r).catch(r => r);
  const handleFetchAutoRetry = () => jsHelper.handleFetchAutoRetry(getDOM()).then(r => r).catch(r => r);
  const handlePromisePollyfill = () => jsHelper.handlePromisePollyfill(getDOM()).then(r => r).catch(r => r);

  return <div className="col flex-wrap gap1">
    <div id={outputContainer} className="outputDiv border pad10 overflow"></div>
    <div className="row gap1 flex-wrap button-push-container mgrid mgrid2x2">
      <button className="" onClick={handleDebounce}>Debounce</button>
      <button className="" onClick={handleThrottle}>Throttle</button>
      <button className="" onClick={handleAddCurry}>Add Curry 3 args</button>
      <button className="" onClick={handleAnnonymousCurry}>Annonymous curry</button>
      <button className="" onClick={handleDeepArrayFlatten}>Deep flatten Array pollyfill</button>
      <button className="" onClick={handleDeepObjectFlatten}>Deep flatten Object pollyfill</button>
      <button className="" onClick={handleProxyObject}>Proxy Object</button>
      <button className="" onClick={handlePipes}>Pipe operation</button>
      <button className="" onClick={handleFetchAutoRetry}>Fetch auto retry</button>
      <button className="" onClick={handlePromisePollyfill}>promise.all pollyfill</button>
    </div>
  </div>;
};
export default JsTests;
