import "../styles/index.css";
import "../styles/tailwind.css";
import "../styles/fontFaces.css";
import "../styles/root.css";
import "../styles/theme.css";
import "../styles/control.css";
import "../styles/colors.css";
import "../styles/gimic.css";
import "../styles/routes.css";
import "../styles/main.css";
import "../styles/center.css";
import "../styles/shared.css";
import "../styles/header.css";
import "../styles/body.css";
import "../styles/footer.css";
import "../styles/mobile.css";
import "../styles/counter.css";
import "../styles/input.css";
import "../styles/button.css";
import "../styles/select.css";
import "../styles/media.css";
import "../styles/override.css";
import "../styles/_spinner.css";
import "../styles/jsTest.css";
import "../styles/grid-flex.css";
import "../styles/animations.css";
import "../styles/modern.css";
import "../styles/experienceDashboard.css";
import AppShell from "../components/appShell.jsx";

export const metadata = {
  title: "Devendra Prasad, Senior Staff Frontend Engineer, +91 9582797772",
  description: "Devendra Prasad, Senior Staff Frontend Engineer, +91 958 279 7772",
  icons: {icon: "/logo-icon.png"},
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

// Applies the saved/system theme before first paint (static HTML has no theme yet).
const themeBootstrap = `(function(){try{var t=localStorage.getItem("dp-theme");if(t!=="light"&&t!=="dark"){t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}document.documentElement.setAttribute("data-theme",t);}catch(e){}})();`;

export default function RootLayout({children}) {
  return <html lang="en" suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{__html: themeBootstrap}}/>
      <link rel="preload" as="image" href="/images/my-pic.jpeg"/>
      <link href="https://fonts.googleapis.com" rel="preconnect"/>
      <link crossOrigin="" href="https://fonts.gstatic.com" rel="preconnect"/>
      <link href="https://cdn.jsdelivr.net" crossOrigin="" rel="preconnect"/>
      {/* eslint-disable-next-line @next/next/no-page-custom-font -- App Router root layout applies to every page */}
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Poppins:ital,wght@0,100;0,200;0,300;0,400;0,500;0,600;0,700;0,800;0,900;1,100;1,200;1,300;1,400;1,500;1,600;1,700;1,800;1,900&display=swap"
      />
      <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/tailwindcss/dist/tailwind.min.css"/>
      <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/tonsky/FiraCode@1.206/distr/fira_code.css"/>
    </head>
    <body>
      <div id="loader-node" className="zero screen-center-fixed"></div>
      <div className="flex col" id="root">
        <AppShell>{children}</AppShell>
      </div>
    </body>
  </html>;
}
