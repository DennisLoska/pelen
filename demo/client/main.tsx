import { initTheme } from "@pelen/kit/themes";
import { render } from "solid-js/web";
import { App } from "./app.js";
import "./styles.css";

initTheme();
render(() => <App />, document.getElementById("root")!);
