import Industry from "./industry.jsx";
import Skills from "./skills.jsx";
import LiveApps from "./liveApps.jsx";
import Community from "./community.jsx";
import Medium from "./medium.jsx";

const panels = [LiveApps, Community, Medium, Skills, Industry];

const Right = () => {
  return <div className="col gap10">
    {panels.map((Panel) => (
      <div key={Panel.name}>
        <Panel/>
      </div>
    ))}
  </div>;
};

export default Right;
