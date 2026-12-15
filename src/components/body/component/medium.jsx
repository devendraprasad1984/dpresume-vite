import PrintList from "./printList.jsx";

const multiRepoMergeStory = <div className="col gap1">
  <a className="hyperlink text-muted" href="https://medium.com/@devendraprasad1984/mrm-multi-repository-merge-64cbbbdbb02c" target="_blank">MRM story on medium</a>
</div>;


const Medium = () => {
  return <div className="dp-card hover-lift anim-shimmer">
    <div className="dp-card__title">Medium</div>
    {PrintList([multiRepoMergeStory], "counter-color-peach", "")}
  </div>;
};

export default Medium;
