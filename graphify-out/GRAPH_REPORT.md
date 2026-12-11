# Graph Report - src  (2026-12-11)

## Corpus Check
- 174 files · ~92,848 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 14 file(s) not represented in the graph (top: .drawio 11, (none) 2, .ico 1)

## Summary
- 525 nodes · 866 edges · 29 communities (18 shown, 11 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 47 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Preact App Deps
- Next Apps Routes
- JS Helper Utilities
- Header & Nav UI
- Fonts & Styles
- Root Layout & Shell
- Forms & Redux Demo
- API & Content Pages
- Products MFE Deps
- Redux Actions
- JS Concepts Pages
- Container MFE Deps
- Community & Live Apps
- Counter & Context Apps
- Footer & Badges
- Counter Web Component
- PWA Manifest
- Webpack Module Federation
- Projects Page
- Prism Syntax Highlight
- User Card Web Component
- HTTP Post Helpers
- Screen Hooks
- Test Element
- Const Enums

## God Nodes (most connected - your core abstractions)
1. `printTitle()` - 11 edges
2. `AppsHome()` - 9 edges
3. `PrintList()` - 9 edges
4. `Home()` - 9 edges
5. `MyCounter` - 9 edges
6. `printLine()` - 8 edges
7. `AppShell()` - 8 edges
8. `IFrameWrapper()` - 8 edges
9. `NavLink()` - 8 edges
10. `ENUMS` - 7 edges

## Surprising Connections (you probably didn't know these)
- `ContextSampleApp()` --indirect_call--> `contextReducers()`  [INFERRED]
  apps/context-app/main.jsx → _redux/reducers/contextReducers.js
- `AboutPage()` --calls--> `About()`  [EXTRACTED]
  app/about/page.jsx → components/routes/about.jsx
- `AppPage()` --calls--> `AppsHome()`  [EXTRACTED]
  app/apps/[id]/page.jsx → apps/appsHome.jsx
- `AppsPage()` --calls--> `AppsHome()`  [EXTRACTED]
  app/apps/page.jsx → apps/appsHome.jsx
- `JsConceptsPage()` --calls--> `JsConcepts()`  [EXTRACTED]
  app/js-concepts/page.jsx → apps/js-concepts/jsConcepts.jsx

## Import Cycles
- None detected.

## Communities (29 total, 11 thin omitted)

### Community 0 - "Preact App Deps"
Cohesion: 0.05
Nodes (47): dependencies, preact@^10.11.3, preact-render-to-string@^5.2.6, preact-router@^3.2.1, devDependencies, cross-env@^7.0.3, enzyme@^3.11.0, enzyme-adapter-preact-pure@^4.0.0 (+39 more)

### Community 1 - "Next Apps Routes"
Cohesion: 0.08
Nodes (29): AppPage(), dynamicParams, AppsPage(), metadata, AppList, AppMenu(), SimpleAppOptions(), AppsHome() (+21 more)

### Community 2 - "JS Helper Utilities"
Cohesion: 0.10
Nodes (21): addCurry(), annonymousCurry(), debounce(), flattenArrayTest(), flattenObjectTest(), handleFetchAutoRetry(), handlePipes(), handlePromisePollyfill() (+13 more)

### Community 3 - "Header & Nav UI"
Cohesion: 0.10
Nodes (26): activeClassStyle, commonHelper(), seeIfActive(), HeaderNav(), navItems, Left(), activeClassStyle, LeftMobile() (+18 more)

### Community 4 - "Fonts & Styles"
Cohesion: 0.06
Nodes (4): firaCode, manrope, metadata, viewport

### Community 5 - "Root Layout & Shell"
Cohesion: 0.11
Nodes (22): RootLayout(), HomePage(), AppShell(), useLegacyHashRedirect(), BodyDesktop(), BodyMobile(), certs, CertsModal() (+14 more)

### Community 6 - "Forms & Redux Demo"
Cohesion: 0.11
Nodes (15): SimpleNameForm(), SubmitForm(), CounterComponent(), ReduxCounterMain(), MultiForm(), allSectors, counterAsyncDecrement, counterAsyncIncrement (+7 more)

### Community 7 - "API & Content Pages"
Cohesion: 0.09
Nodes (10): AboutPage(), metadata, metadata, ResumePage(), BehindBars(), Title(), About(), Resume() (+2 more)

### Community 8 - "Products MFE Deps"
Cohesion: 0.08
Nodes (25): author, dependencies, faker@^4.1.0, html-webpack-plugin@5.5.0, nodemon@^2.0.15, webpack@^5.88.0, webpack-cli@4.10.0, webpack-dev-server@4.7.4 (+17 more)

### Community 9 - "Redux Actions"
Cohesion: 0.12
Nodes (12): todoAction(), getTodoContent(), ENUMS, Auth0(), init, TestUpDown(), init, ToDo() (+4 more)

### Community 10 - "JS Concepts Pages"
Cohesion: 0.15
Nodes (11): JsConceptsPage(), metadata, Creational(), DesignConceptTable(), DesignPatterns(), JsConcepts(), CodeBlockComponent(), subscribe() (+3 more)

### Community 11 - "Container MFE Deps"
Cohesion: 0.12
Nodes (20): author, dependencies, html-webpack-plugin@5.5.0, nodemon@^2.0.15, webpack@^5.88.0, webpack-cli@4.10.0, webpack-dev-server@4.7.4, description (+12 more)

### Community 12 - "Community & Live Apps"
Cohesion: 0.22
Nodes (11): Community(), Industry(), leaders, appLinks, apps, LiveApps(), PrintIt(), PrintList() (+3 more)

### Community 13 - "Counter & Context Apps"
Cohesion: 0.27
Nodes (8): Counter(), handleTimer(), ContextSampleApp(), SimpleForm(), HomeAppsWrapper(), architectureComparison, LazyContextSampleApp, contextReducers()

### Community 14 - "Footer & Badges"
Cohesion: 0.27
Nodes (8): Badges(), badgeRows, Footer(), getClientSign(), noopSubscribe(), sections, FooterLinks(), badges

### Community 16 - "PWA Manifest"
Cohesion: 0.22
Nodes (8): background_color, display, icons, name, orientation, short_name, start_url, theme_color

### Community 17 - "Webpack Module Federation"
Cohesion: 0.29
Nodes (4): HtmlWebpackPlugin, ModuleFederationPlugin, HtmlWebpackPlugin, ModuleFederationPlugin

### Community 18 - "Projects Page"
Cohesion: 0.43
Nodes (4): metadata, ProjectsPage(), ProjectList(), projects

## Knowledge Gaps
- **11 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `AppShell()` connect `Root Layout & Shell` to `Header & Nav UI`, `Fonts & Styles`, `Footer & Badges`?**
  _High betweenness centrality (0.004) - this node is a cross-community bridge._
- **Should `Preact App Deps` be split into smaller, more focused modules?**
  _Cohesion score 0.05202661826981246 - nodes in this community are weakly interconnected._
- **Why does `Home()` connect `Root Layout & Shell` to `Counter & Context Apps`?**
  _High betweenness centrality (0.003) - this node is a cross-community bridge._
- **Should `Next Apps Routes` be split into smaller, more focused modules?**
  _Cohesion score 0.07922077922077922 - nodes in this community are weakly interconnected._
- **Should `JS Helper Utilities` be split into smaller, more focused modules?**
  _Cohesion score 0.09682539682539683 - nodes in this community are weakly interconnected._
- **Should `Header & Nav UI` be split into smaller, more focused modules?**
  _Cohesion score 0.10420168067226891 - nodes in this community are weakly interconnected._
- **Should `Fonts & Styles` be split into smaller, more focused modules?**
  _Cohesion score 0.062388591800356503 - nodes in this community are weakly interconnected._