import { render } from "solid-js/web";
import { DEMO_SENTINEL } from "../shared/sentinel.ts";
import { App } from "./app.tsx";
import "./styles.css";

document.documentElement.dataset.pelenDemo = DEMO_SENTINEL;

const root = document.getElementById("root");
if (!root) throw new Error("#root element not found");
render(() => <App />, root);
