import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import "./router/router.css";
import { RouterApp } from "./RouterApp";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RouterApp />
  </React.StrictMode>
);
