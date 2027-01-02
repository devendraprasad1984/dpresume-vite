"use client";
import Title from "../body/component/title.jsx";
import githubRepos from "../../core/githubRepos.js";

const GithubRepos = () => {
  return (
    <section className="dp-projects">
      <Title title="GitHub Repositories" />
      {githubRepos.map((repo) => (
        <article key={repo.url} className="dp-project dp-ranked-row hover-lift">
          <span className="dp-ranked__num" aria-hidden="true" />
          <a
            className="dp-project__head"
            href={repo.url}
            target="_blank"
            rel="noreferrer noopener"
            style={{ textDecoration: "none", color: "inherit" }}
          >
            <span className="dp-project__meta">
              <span className="dp-project__role">GitHub</span>
              <span className="dp-project__period">{repo.url}</span>
            </span>
            <span className="dp-project__title">{repo.title}</span>
          </a>
          <a
            className="dp-project__visit"
            href={repo.url}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={`Open ${repo.title} in new tab`}
          >
            {"Open \u2197"}
          </a>
        </article>
      ))}
    </section>
  );
};

export default GithubRepos;
