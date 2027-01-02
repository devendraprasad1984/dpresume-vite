const repoUrls = [
  "https://github.com/devendraprasad1984/mrm_dev",
  "https://github.com/devendraprasad1984/obsidian_vault_memory",
  "https://github.com/devendraprasad1984/dpresume-vite",
  "https://github.com/devendraprasad1984/dprwa",
  "https://github.com/devendraprasad1984/SanskarApp",
  "https://github.com/devendraprasad1984/BDFAPP_EXPO",
];

const githubRepos = repoUrls.map((url) => {
  const title = url.split("/").filter(Boolean).pop() || url;
  return {title, url};
});

export default githubRepos;
