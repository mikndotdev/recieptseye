import React from "react";
import ReactDOM from "react-dom/client";
import { Toasts } from "../components/Toasts";
import { MobileApp } from "./MobileApp";
import "../index.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MobileApp />
    <Toasts />
  </React.StrictMode>,
);
