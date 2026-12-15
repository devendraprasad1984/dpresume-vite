export const PrintIt = (list = [], classes = "") => {
  return list.map((li, index) => {
    return <li key={li} className={`wid100 ${classes}`}>
      <span style={{fontWeight: "bold"}}>{String(index+1).padStart(2, '0')} - {li}</span>
    </li>;
  });
};

const PrintList = (list, classes, parentClass = "") => {
  return <ul className={`margin--y-5 ${parentClass}`}>{
    PrintIt(list, classes)
  }</ul>;
};

export default PrintList;