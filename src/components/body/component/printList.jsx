export const PrintIt = (list = [], classes = "") => {
  return list.map((li, index) => {
    if (typeof li !== "string") {
      return <li key={"item-" + index} className={`wid100 ${classes}`}>
        <span style={{fontWeight: "bold"}}>{String(index+1).padStart(2, '0')}</span> - <span>{li}</span>
      </li>;
    }
    return <li key={li} className={`wid100 ${classes}`}>
      <span style={{fontWeight: "bold"}}>{String(index+1).padStart(2, '0')}</span> - <span>{li}</span>
    </li>;
  });
};

const PrintList = (list, classes, parentClass = "") => {
  return <ul className={`margin--y-5 ${parentClass}`}>{
    PrintIt(list, classes)
  }</ul>;
};

export default PrintList;