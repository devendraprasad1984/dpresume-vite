import React, { useSyncExternalStore } from "react";
import isPropValid from "@emotion/is-prop-valid";
import { CopyBlock, paraisoLight } from "react-code-blocks";
import { StyleSheetManager } from "styled-components";

// react-code-blocks passes custom props (copied, codeBlock, ...) to styled DOM elements;
// styled-components v6 no longer filters them, so only forward valid HTML attributes.
const shouldForwardProp = (prop, target) =>
  typeof target !== "string" || isPropValid(prop);

// The highlighter's inline styles serialize differently on server vs client, so render on the client only.
const subscribe = () => () => {};
const useIsClient = () => useSyncExternalStore(subscribe, () => true, () => false);

const CodeBlockComponent = ({
  text = "Sample component",
  language = "javascript"
}) => {
  const isClient = useIsClient();
  return <div className="demo">
    {isClient && (
      <StyleSheetManager shouldForwardProp={shouldForwardProp}>
        <CopyBlock
          text={text}
          theme={paraisoLight}
          language={language}
          showLineNumbers
          codeBlock
          wrapLines
        />
      </StyleSheetManager>
    )}
    <br/>
  </div>;
};
export default CodeBlockComponent;
