import type { ComponentType } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import Layout from "@/app/layout";
import { createJsTlaWorker, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import { getPageFile, NOT_FOUND_ROUTE } from "./router";
import "./app/globals.css";

const pages = import.meta.glob<ComponentType>("./app/**/page.tsx", { import: "default" });
const route = location.pathname.replace(/(?:\/index\.html|\.html|\/)$/, "") || "/";
const worker = createJsTlaWorker();
if (route === "/playground") worker.start();
const [Page] = await Promise.all([
  (pages[getPageFile(route)] ?? pages[getPageFile(NOT_FOUND_ROUTE)])(),
  document.fonts.load('400 16px "OpenMono"'),
]);

const root = document.getElementById("root");
const page = (
  <jsTlaWorkerContext.PartsContext value={worker}>
    <Layout>
      <Page />
    </Layout>
  </jsTlaWorkerContext.PartsContext>
);
if (root?.hasChildNodes()) hydrateRoot(root, page);
else if (root) createRoot(root).render(page);
