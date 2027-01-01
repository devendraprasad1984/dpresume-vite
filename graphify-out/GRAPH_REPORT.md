# Graph Report - dpresume-vite  (2027-01-01)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 522 nodes · 868 edges · 27 communities (16 shown, 11 thin omitted)
- Extraction: 94% EXTRACTED · 6% INFERRED · 0% AMBIGUOUS · INFERRED: 48 edges (avg confidence: 0.85)
- Token cost: 43,691 input · 349 output

## Graph Freshness
- Built from commit: `f5909209`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Preact App Dependencies
- Apps Pages and Routing
- Webpack Container Package Config
- JavaScript Utility Functions
- Navigation Menus
- Root Layout and Styles
- Resume and About Pages
- Home Page and Certifications
- Redux Forms and Counter
- Redux Actions and Reducers
- JS Concepts and Design Patterns
- Desktop Body Sections
- App Shell and Footer
- Counter Web Component
- PWA Web Manifest
- Webpack Module Federation
- Projects Page
- Prism Syntax Highlighter
- User Card Web Component
- HTTP Post Helpers
- Screen Size Hook
- Test Class Script
- Shared Constant Enums

## God Nodes (most connected - your core abstractions)
1. `PrintList()` - 11 edges
2. `printTitle()` - 11 edges
3. `MyCounter` - 9 edges
4. `AppsHome()` - 9 edges
5. `Home()` - 9 edges
6. `IFrameWrapper()` - 8 edges
7. `AppShell()` - 8 edges
8. `printLine()` - 8 edges
9. `NavLink()` - 8 edges
10. `FieldSetWrapper()` - 7 edges

## Surprising Connections (you probably didn't know these)
- `AppPage()` --calls--> `AppsHome()`  [EXTRACTED]
  app/apps/[id]/page.jsx → apps/appsHome.jsx
- `AppsPage()` --calls--> `AppsHome()`  [EXTRACTED]
  app/apps/page.jsx → apps/appsHome.jsx
- `VanillaJSRedux()` --calls--> `IFrameWrapper()`  [EXTRACTED]
  apps/vanila-js-redux/vanila-js-redux.jsx → components/contextual/iframe.jsx
- `VanillaJSHome()` --calls--> `IFrameWrapper()`  [EXTRACTED]
  apps/vanila-js/vanila-js-home.jsx → components/contextual/iframe.jsx
- `SimpleForm()` --calls--> `MyButton()`  [EXTRACTED]
  apps/simpleForm/simpleForm.jsx → components/contextual/button.jsx

## Import Cycles
- None detected.

## Communities (27 total, 11 thin omitted)

### Community 0 - "Preact App Dependencies"
Cohesion: 0.05
Nodes (47): dependencies, preact@^10.11.3, preact-render-to-string@^5.2.6, preact-router@^3.2.1, devDependencies, cross-env@^7.0.3, enzyme@^3.11.0, enzyme-adapter-preact-pure@^4.0.0 (+39 more)

### Community 1 - "Apps Pages and Routing"
Cohesion: 0.08
Nodes (29): AppPage(), dynamicParams, AppsPage(), metadata, AppList, AppMenu(), SimpleAppOptions(), AppsHome() (+21 more)

### Community 2 - "Webpack Container Package Config"
Cohesion: 0.06
Nodes (41): author, dependencies, html-webpack-plugin@5.5.0, nodemon@^2.0.15, webpack@^5.88.0, webpack-cli@4.10.0, webpack-dev-server@4.7.4, description (+33 more)

### Community 3 - "JavaScript Utility Functions"
Cohesion: 0.10
Nodes (21): addCurry(), annonymousCurry(), debounce(), flattenArrayTest(), flattenObjectTest(), handleFetchAutoRetry(), handlePipes(), handlePromisePollyfill() (+13 more)

### Community 4 - "Navigation Menus"
Cohesion: 0.10
Nodes (26): activeClassStyle, commonHelper(), seeIfActive(), HeaderNav(), navItems, Left(), activeClassStyle, LeftMobile() (+18 more)

### Community 5 - "Root Layout and Styles"
Cohesion: 0.06
Nodes (4): firaCode, manrope, metadata, viewport

### Community 6 - "Resume and About Pages"
Cohesion: 0.08
Nodes (10): AboutPage(), metadata, metadata, ResumePage(), BehindBars(), Title(), About(), Resume() (+2 more)

### Community 7 - "Home Page and Certifications"
Cohesion: 0.11
Nodes (22): HomePage(), Counter(), handleTimer(), ContextSampleApp(), SimpleForm(), certs, CertsModal(), CertsView() (+14 more)

### Community 8 - "Redux Forms and Counter"
Cohesion: 0.11
Nodes (15): SimpleNameForm(), SubmitForm(), CounterComponent(), ReduxCounterMain(), MultiForm(), allSectors, counterAsyncDecrement, counterAsyncIncrement (+7 more)

### Community 9 - "Redux Actions and Reducers"
Cohesion: 0.12
Nodes (12): todoAction(), getTodoContent(), ENUMS, Auth0(), init, TestUpDown(), init, ToDo() (+4 more)

### Community 10 - "JS Concepts and Design Patterns"
Cohesion: 0.15
Nodes (11): JsConceptsPage(), metadata, Creational(), DesignConceptTable(), DesignPatterns(), JsConcepts(), CodeBlockComponent(), subscribe() (+3 more)

### Community 11 - "Desktop Body Sections"
Cohesion: 0.18
Nodes (14): BodyDesktop(), Community(), Industry(), leaders, appLinks, apps, LiveApps(), Medium() (+6 more)

### Community 12 - "App Shell and Footer"
Cohesion: 0.18
Nodes (12): RootLayout(), AppShell(), useLegacyHashRedirect(), BodyMobile(), Badges(), badgeRows, Footer(), getClientSign() (+4 more)

### Community 14 - "PWA Web Manifest"
Cohesion: 0.22
Nodes (8): background_color, display, icons, name, orientation, short_name, start_url, theme_color

### Community 15 - "Webpack Module Federation"
Cohesion: 0.29
Nodes (4): HtmlWebpackPlugin, ModuleFederationPlugin, HtmlWebpackPlugin, ModuleFederationPlugin

### Community 16 - "Projects Page"
Cohesion: 0.43
Nodes (4): metadata, ProjectsPage(), ProjectList(), projects

## Knowledge Gaps
- **11 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `useMobile()` connect `App Shell and Footer` to `Home Page and Certifications`?**
  _High betweenness centrality (0.006) - this node is a cross-community bridge._
- **Should `Preact App Dependencies` be split into smaller, more focused modules?**
  _Cohesion score 0.05202661826981246 - nodes in this community are weakly interconnected._
- **Why does `AppShell()` connect `App Shell and Footer` to `Navigation Menus`, `Root Layout and Styles`?**
  _High betweenness centrality (0.004) - this node is a cross-community bridge._
- **Should `Apps Pages and Routing` be split into smaller, more focused modules?**
  _Cohesion score 0.07922077922077922 - nodes in this community are weakly interconnected._
- **Why does `Home()` connect `Home Page and Certifications` to `Desktop Body Sections`, `App Shell and Footer`?**
  _High betweenness centrality (0.003) - this node is a cross-community bridge._
- **Should `Webpack Container Package Config` be split into smaller, more focused modules?**
  _Cohesion score 0.057004830917874394 - nodes in this community are weakly interconnected._
- **Should `JavaScript Utility Functions` be split into smaller, more focused modules?**
  _Cohesion score 0.09682539682539683 - nodes in this community are weakly interconnected._