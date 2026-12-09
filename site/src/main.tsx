import { initTheme } from "@pelen/kit/themes";
import { render } from "solid-js/web";
import { App } from "./app";
import "./styles.css";

const stopTheme = initTheme();
const root = document.getElementById("root");
if (!root) throw new Error("Missing docs root");
const dispose = render(() => <App />, root);
if (import.meta.hot) import.meta.hot.dispose(() => { dispose(); stopTheme(); });
