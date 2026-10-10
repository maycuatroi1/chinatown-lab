/**
 * Entry of the visualizer page (npm run dev).
 */
import { render } from "preact";
import { App } from "./app.tsx";

const root = document.getElementById("app");
if (root === null) throw new Error("index.html thiếu phần tử #app");
render(<App />, root);
