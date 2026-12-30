import React from "react";
import ReactDOM from "react-dom/client";
import { createHashRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { Toasts } from "./components/Toasts";
import { Layout } from "./Layout";
import { Analytics } from "./pages/Analytics";
import { applyInterface } from "./interface";
import { Home } from "./pages/Home";
import { Scanners } from "./pages/Scanners";
import { Settings } from "./pages/Settings";
import "./index.css";

applyInterface();

const router = createHashRouter([
  {
    path: "/",
    Component: Layout,
    children: [
      { index: true, Component: Home },
      { path: "analytics/:id?", Component: Analytics },
      { path: "scanners", Component: Scanners },
      { path: "settings", Component: Settings },
    ],
  },
]);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RouterProvider router={router} />
    <Toasts />
  </React.StrictMode>,
);
