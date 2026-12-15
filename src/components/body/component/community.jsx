import PrintList from "./printList.jsx";

const oneliners = <div className="col gap1">
  <span className="skill-label wt500">Oneliners</span>
  <span className="size12 text-muted">core javascript utility helper methods</span>
  <span className="size12 bold">
    <a className="hyperlink link-sweep" href="https://www.npmjs.com/package/oneliners" target="_blank">npm i oneliners</a>
  </span>
</div>;
const vsCodeMultiRepoMergeTool = <div className="col gap1">
  <span className="skill-label wt500">MRM - Multi Repo Merge</span>
  <span className="size12 text-muted">vscode extension for managing multiple repo, git fetches and merges</span>
  <span className="size12 bold">
    <a className="hyperlink link-sweep" href="https://marketplace.visualstudio.com/publishers/devendraprasad1984">vscode marketplace</a>
  </span>
</div>;


const Community = () => {
  return <div className="dp-card hover-lift anim-shimmer">
    <div className="dp-card__title">Community</div>
    {PrintList([vsCodeMultiRepoMergeTool,oneliners], "counter-color-peach", "")}
  </div>;
};

export default Community;
