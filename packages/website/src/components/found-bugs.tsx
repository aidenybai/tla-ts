import { IconSearch } from "@pierre/icons";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { featuredBugs, npmBugCount } from "virtual:site-data";
import { ContentBlocks } from "@/components/content";
import { BugsLink } from "@/components/project-links";
import { Link } from "@/components/ui/link";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { type BugCategory, type BugListing, getDiffSummary } from "@/lib/site-data";
import { createPartsContext } from "@/lib/utils";
import { BUGS_ROUTE, getBugPatchRoute } from "@/router";

interface Logo {
  viewBox: string;
  path: string;
}

interface LogoProps {
  bug: BugListing;
  className: string;
}

const NPM_LOGO = {
  viewBox: "0 0 24 24",
  path: "M1.763 0C.786 0 0 .786 0 1.763v20.474C0 23.214.786 24 1.763 24h20.474c.977 0 1.763-.786 1.763-1.763V1.763C24 .786 23.214 0 22.237 0zM5.13 5.323l13.837.019-.009 13.836h-3.464l.01-10.382h-3.456L12.04 19.17H5.113z",
};
const LOGOS = new Map<string, Logo>([
  [
    "t3code",
    {
      viewBox: "15.5309 37 94.3941 56.96",
      path: "M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z",
    },
  ],
  [
    "effect",
    {
      viewBox: "0 0 24 24",
      path: "M11.846.007a.8.8 0 0 0-.312.103L.454 6.346a.8.8 0 0 0-.397.855.8.8 0 0 0 .408.78L3.99 9.976 1.033 11.64a.76.76 0 0 0-.374.838c-.033.265.07.541.378.715l10.546 5.967a.8.8 0 0 0 .61.073.8.8 0 0 0 .27-.094l10.548-5.968c.31-.175.412-.454.376-.72a.76.76 0 0 0-.383-.79l-3.01-1.693 3.554-2.012a.8.8 0 0 0 .399-.836.8.8 0 0 0-.412-.753L12.455.13a.8.8 0 0 0-.28-.097.8.8 0 0 0-.227-.033m6.482 10.853 2.78 1.566-9.205 5.21-9.21-5.213 2.76-1.554 5.99 3.387a.83.83 0 0 0 .638.076.8.8 0 0 0 .285-.098zm3.572 6.03a.75.75 0 0 0-.35.098l-9.67 5.47-9.635-5.45a.75.75 0 0 0-1.01.267.717.717 0 0 0 .27.99l9.976 5.644a.75.75 0 0 0 .372.098c.079 0 .294-.026.46-.117l9.978-5.645a.716.716 0 0 0 .27-.99.75.75 0 0 0-.661-.364",
    },
  ],
  [
    "solid",
    {
      viewBox: "0 0 24 24",
      path: "M11.558.788A9.082 9.082 0 0 0 9.776.99l-.453.15c-.906.303-1.656.755-2.1 1.348l-.301.452-2.035 3.528c.426-.387.974-.698 1.643-.894h.001l.613-.154h.001a8.82 8.82 0 0 1 1.777-.206c2.916-.053 6.033 1.148 8.423 2.36 2.317 1.175 3.888 2.32 3.987 2.39L24 5.518c-.082-.06-1.66-1.21-3.991-2.386-2.393-1.206-5.521-2.396-8.45-2.343zM8.924 5.366a8.634 8.634 0 0 0-1.745.203l-.606.151c-1.278.376-2.095 1.16-2.43 2.108-.334.948-.188 2.065.487 3.116.33.43.747.813 1.216 1.147L12.328 10h.001a6.943 6.943 0 0 1 6.013 1.013l2.844-.963c-.17-.124-1.663-1.2-3.91-2.34-2.379-1.206-5.479-2.396-8.352-2.344zm5.435 4.497a6.791 6.791 0 0 0-1.984.283L2.94 13.189 0 18.334l9.276-2.992a6.945 6.945 0 0 1 7.408 2.314v.001c.695.903.89 1.906.66 2.808l2.572-4.63c.595-1.041.45-2.225-.302-3.429a6.792 6.792 0 0 0-5.255-2.543zm-3.031 5.341a6.787 6.787 0 0 0-2.006.283L.008 18.492c.175.131 2.02 1.498 4.687 2.768 2.797 1.332 6.37 2.467 9.468 1.712l.454-.152h.002c1.278-.376 2.134-1.162 2.487-2.09.353-.93.207-2.004-.541-2.978a6.791 6.791 0 0 0-5.237-2.548z",
    },
  ],
  [
    "ink",
    {
      viewBox: "0 0 66 35",
      path: "M0 0h6v35H0zM12 0h6v35h-6zM18 0h3v14h-3zM21 7h3v14h-3zM24 14h3v14h-3zM27 21h3v14h-3zM30 28h3v7h-3zM33 0h6v35h-6zM45 0h6v35h-6zM51 14h6v7h-6zM57 7h3v21h-3zM60 0h3v14h-3zM60 21h3v14h-3zM63 0h3v7h-3zM63 28h3v7h-3z",
    },
  ],
  [
    "typescript",
    {
      viewBox: "0 0 24 24",
      path: "M1.125 0C.502 0 0 .502 0 1.125v21.75C0 23.498.502 24 1.125 24h21.75c.623 0 1.125-.502 1.125-1.125V1.125C24 .502 23.498 0 22.875 0zm17.363 9.75c.612 0 1.154.037 1.627.111a6.38 6.38 0 0 1 1.306.34v2.458a3.95 3.95 0 0 0-.643-.361 5.093 5.093 0 0 0-.717-.26 5.453 5.453 0 0 0-1.426-.2c-.3 0-.573.028-.819.086a2.1 2.1 0 0 0-.623.242c-.17.104-.3.229-.393.374a.888.888 0 0 0-.14.49c0 .196.053.373.156.529.104.156.252.304.443.444s.423.276.696.41c.273.135.582.274.926.416.47.197.892.407 1.266.628.374.222.695.473.963.753.268.279.472.598.614.957.142.359.214.776.214 1.253 0 .657-.125 1.21-.373 1.656a3.033 3.033 0 0 1-1.012 1.085 4.38 4.38 0 0 1-1.487.596c-.566.12-1.163.18-1.79.18a9.916 9.916 0 0 1-1.84-.164 5.544 5.544 0 0 1-1.512-.493v-2.63a5.033 5.033 0 0 0 3.237 1.2c.333 0 .624-.03.872-.09.249-.06.456-.144.623-.25.166-.108.29-.234.373-.38a1.023 1.023 0 0 0-.074-1.089 2.12 2.12 0 0 0-.537-.5 5.597 5.597 0 0 0-.807-.444 27.72 27.72 0 0 0-1.007-.436c-.918-.383-1.602-.852-2.053-1.405-.45-.553-.676-1.222-.676-2.005 0-.614.123-1.141.369-1.582.246-.441.58-.804 1.004-1.089a4.494 4.494 0 0 1 1.47-.629 7.536 7.536 0 0 1 1.77-.201zm-15.113.188h9.563v2.166H9.506v9.646H6.789v-9.646H3.375z",
    },
  ],
  [
    "ramda",
    {
      viewBox: "0 0 256 306",
      path: "M22 25.1a77 77 0 0 1 99.2-12.4c17 11 29.3 28.8 34.1 48.4 1 3.8.8 8.4 4 11 6.2 1.6 12.6.5 18.8 1.6a80 80 0 0 1 41.2 25q3.9 4.1 6.1 9.5c8.1 16.7 9.4 35.5 12.8 53.5 3 24.1 7.3 48 11.3 72 3.6 22.3 7.4 44.7 6.3 67.3-5-1.9-9.3-5.7-11-10.9-2.6-8-3.4-16.6-4.4-25-.4-3.6-3.3-7-7.1-6.6-5.6 0-8 7-6.3 11.4 2.8 6.7 8 12 12.7 17.2 2.7 2.8 3.7 6.7 5.8 9.8 2.7 3.2 6.6 5 10.4 6.7-1.4.8-2.5 2.3-4.3 2.1-5.7.3-11.5 0-17.2 0-7.1 0-14.3.8-21.3-.6-9.8-24.4-21-48-31.7-72l-16-36c-6.2-13.2-11.5-26.8-18-39.8-1-4.6-3.7-8.5-5.4-12.7a189 189 0 0 0-9.2-19.6q-25.5 48.1-50 96.5c-14 27.8-29.2 55-42 83.3l-39-.5c33.7-63.4 66.4-127.3 99.5-191q4.7-8.4 8.3-17.3c-6.4 1.9-12.2 5.4-18.8 6.5A73 73 0 0 1 50 97.4c16.3-14.9 39.4-20.5 61-19.4a50 50 0 0 0-8.3-16.2c4.5-8.2 11.7-14 18.7-20-10.1-1.1-18.8 5.7-25 12.9q-5.9-4-12.2-6.9c.7-7.4 4-14 7.4-20.4-8.2 2-13 9.8-15.4 17.3q-7.7-1-15.5-.5-1.4-8.7-.4-17.6c-6.5 4-6.3 12.4-6.3 19q-7.2 2.7-13.9 6.7-3.7-6.1-6.4-12.7c-3.2 5.6-.8 12.2 1.5 17.7q-3.9 5.7-7.2 12l-10-5.5c.9 4.8 4 8.6 8 11.2q-1.5 7.6-1.6 15.3l-10.3.8c2.8 3 6.9 3.8 10.8 4q1.5 6.3 3.7 12.2l-6.3 6.3q4.3-.6 8.5-2c3.6 3.4 8 5.6 12.3 8l-.8 4 4.2-2.7c8 2.3 16.8 3.4 24.8.6 5-1.5 9-5 13.9-6.8-1.9 8.6-9 15-16.6 18.6-11 5.3-24 3.8-35.1-.4a41 41 0 0 1-18.9-13.5A58 58 0 0 1 .2 86 83 83 0 0 1 22 25.1m162.6 121q-1.2 6.4.8 12.6c3.6 10 14.2 14.7 23 19.3l-2-6.7c-11.3-1.2-17.8-17.5-8.8-25.4l-3.3-7.7c-3.7 1.9-8.4 3.6-9.7 8m14.9 7c-1 4.7 0 10.4 5.1 12-1.2-4.1-2.1-8.7-5.1-12",
    },
  ],
  [
    "date-fns",
    {
      viewBox: "0 0 24 24",
      path: "M1.065 6.534C.355 8.246 0 10.068 0 11.999c0 1.932.355 3.754 1.065 5.466a13.768 13.768 0 0 0 3.068 4.549h2.685c-2.784-2.756-4.176-6.094-4.176-10.015 0-3.92 1.392-7.258 4.176-10.014H4.133a13.768 13.768 0 0 0-3.068 4.549Zm21.869 10.931c.71-1.712 1.066-3.534 1.066-5.466 0-1.931-.356-3.753-1.066-5.465a13.768 13.768 0 0 0-3.068-4.549h-2.685c2.784 2.756 4.176 6.094 4.176 10.014 0 3.921-1.392 7.259-4.176 10.015h2.685a13.768 13.768 0 0 0 3.068-4.549ZM11.63 3.299H9.854v10.21h1.776v-.033l7.218-7.218-1.151-1.151-6.067 6.067V3.299Z",
    },
  ],
  [
    "semver",
    {
      viewBox: "0 0 24 24",
      path: "M.357 9.024A12.07 12.07 0 002.97 19.867a12.051 12.051 0 0010.38 4.063c7.768-.703 13.086-9.799 9.517-16.8-.416-1.19-2.07-.368-1.903.596.287.7.526 1.421.713 2.155a9.983 9.983 0 01-3.926 10.25 9.965 9.965 0 01-14.807-3.809A9.984 9.984 0 014.44 5.448a9.968 9.968 0 014.85-3.044 9.868 9.868 0 017.02.631.333.333 0 01.155.429l-3.962 10.62c-.107.81-.69.786-.797 0l-2.38-7.37a1.572 1.572 0 00-.773-.988c-1.19-.56-3.093.667-2.379 2.155l3.914 10.441c.524 1.393 1.023 1.834 2.058 1.834s1.535-.44 2.058-1.834L20 3.94a1.036 1.036 0 00-.369-1.19C13.1-2.907 2.32.641.357 9.023z",
    },
  ],
  [
    "lodash",
    {
      viewBox: "0 0 24 24",
      path: "m0 20.253h24v2.542h-24zm18.061-15.041.223.031c1.933-.071 3.885 1.006 4.882 2.674.844 1.566.976 3.458.712 5.187-.204 1.657-1.149 3.234-2.644 4.027-2.177 1.139-5.085 1.017-7.017-.59-1.994-1.942-2.461-5.136-1.444-7.678.711-2.207 3-3.661 5.288-3.63zm.234 1.8h-.183c-1.424-.03-2.777.915-3.285 2.237-.732 1.831-.732 4.17.691 5.695 1.17 1.434 3.458 1.597 4.882.438 1.525-1.312 1.83-3.59 1.322-5.451-.275-1.648-1.78-2.929-3.458-2.929zm-18.295-5.807h2.237v14.847h8.848v1.831h-11.085z",
    },
  ],
  [
    "zustand",
    {
      viewBox: "0 0 128 128",
      path: "M100 4q4 3 6 8 1 6-1 12l-2 9q3 6 9 11l2-1 8 2 4 5q0 6-3 10t-6 3v3q1 24-16 41-16 14-36 16h-3q-25 1-44-16A55 55 0 0 1 4 67q2-11 7-21c3-4 3-4 3-9l-1-2q-1-11 5-20 4-4 10-3t11 7v2l2-1q9-3 18-4h2l17 2 1-3q6-14 21-11ZM35 53a7 7 0 1 0 14 0a7 7 0 1 0-14 0ZM93 39a7 7 0 1 0 14 0a7 7 0 1 0-14 0ZM54 65a25 25 0 1 0 50 0a25 25 0 1 0-50 0ZM69 53q0-6 9-7t11 4q0 5-6 8l1 11q7-7 14-5-8 3-14 10l-1 8-7 2-2-10q-5-4-13-3 4-6 15-3l-1-10q-6-1-6-5Z",
    },
  ],
  [
    "luxon",
    {
      viewBox: "0 0 180 180",
      path: "M90 0a90 90 0 1 1 0 180A90 90 0 1 1 90 0Zm0 13a77 77 0 1 0 0 154 77 77 0 1 0 0-154Zm0 51a65 40 0 1 1 0 80 65 40 0 1 1 0-80Zm0 11a53 29 0 1 0 0 58 53 29 0 1 0 0-58ZM87 39h6l4 66q-5 9-15 3L49 78l4-5 30 19Z",
    },
  ],
  [
    "zod",
    {
      viewBox: "0 0 24 24",
      path: "M2.584 3.582a2.247 2.247 0 0 1 2.112-1.479h14.617c.948 0 1.794.595 2.115 1.487l2.44 6.777a2.248 2.248 0 0 1-.624 2.443l-9.61 8.52a2.247 2.247 0 0 1-2.963.018L.776 12.773a2.248 2.248 0 0 1-.64-2.467Zm12.038 4.887-9.11 5.537 5.74 5.007c.456.399 1.139.396 1.593-.006l5.643-5.001H14.4l6.239-3.957c.488-.328.69-.947.491-1.5l-1.24-3.446a1.535 1.535 0 0 0-1.456-1.015H5.545a1.535 1.535 0 0 0-1.431 1.01l-1.228 3.37z",
    },
  ],
  [
    "yaml",
    {
      viewBox: "0 0 24 24",
      path: "m0 .97 4.111 6.453v4.09h2.638v-4.09L11.053.969H8.214L5.58 5.125 2.965.969Zm12.093.024-4.47 10.544h2.114l.97-2.345h4.775l.804 2.345h2.26L14.255.994Zm1.133 2.225 1.463 3.87h-3.096zm3.06 9.475v10.29H24v-2.199h-5.454v-8.091zm-12.175.002v10.335h2.217v-7.129l2.32 4.792h1.746l2.4-4.96v7.295h2.127V12.696h-2.904L9.44 17.37l-2.455-4.674Z",
    },
  ],
  [
    "ajv",
    {
      viewBox: "0 0 24 24",
      path: "M8.705 4.718a980.02 980.02 0 0 1 1.211 3.19l2.962 7.886c.198.526-.054 1.17-.583 1.366-.311.116-.655.06-.926-.11l-1.454 1.418c.81.775 1.985 1.034 3.116.614 1.602-.593 2.387-2.416 1.79-4.008L10.984 4.718zm4.153.013 4.57 11.72 1.924.008L24 4.783l-2.404-.011-3.193 8.832-3.141-8.861zm-8.309.013L0 16.421l2.354.01 1.092-2.91 4.112.019 1.08 2.92 2.355.012L6.572 4.754zm.999 2.592L7.15 11.94l-3.316-.016z",
    },
  ],
  [
    "rxjs",
    {
      viewBox: "0 0 24 24",
      path: "M7.402 2.343c-2.224.984-3.615 2.583-4.4 3.747-.852 1.268-1.184 2.319-1.184 2.328-.002.036.005-.017 0 .019-.246.7-.473 1.798-.473 1.807-.265 1.344-.142 2.593-.142 2.612l.029.246a9.58 9.58 0 01.132-1.012c.019-.133.37-2.016 1.694-3.511.142-.218 1.675-2.233 4.495-2.233.606 0 1.24.094 1.874.283h.019c.038.01.87.313 1.173.464.284.142.786.36.795.36h.02c2.715 1.325 5.062 1.75 5.081 1.76.672.114 1.278.17 1.817.17 1.079 0 1.855-.236 2.262-.69.237-.26.307-.559.293-.814.019-.985-.785-2.044-1.467-2.754a10.868 10.868 0 00-1.542-1.344c-2.044-1.514-4.23-2.28-6.52-2.28-2.347.009-3.937.832-3.956.842zm7.419 2.659c.284 0 .511.227.511.51a.509.509 0 01-.511.512.509.509 0 01-.511-.511c0-.284.227-.511.511-.511zm-6.605-1.94c.075 0 .123.019.142.019l3.227 1.003-.123.255-1.543-.482c-.548-.17-1.12-.351-1.656-.52-.01 0-.028-.01-.047-.01-.02 0-.048 0-.067.01-.293.075-1.097.359-1.334.785a.481.481 0 00-.038.378c0 .01.17.54.596 1.088l2.14-.104 1.428-.066-.142.293-3.549.17c-.53-.643-.738-1.286-.738-1.286C6.181 3.554 8.083 3.07 8.083 3.07c.045-.001.09-.006.133-.01zm11.223 15.747c2.177-.946 3.104-2.584 3.104-2.584 2.035-2.772 1.344-5.697 1.344-5.697-1.296 2.82-2.48 3.596-2.48 3.596 3.19-4.854.02-7.788.02-7.788C22.723 9.1 21 12.468 21 12.468c-1.448 3.048-3.502 4.136-3.502 4.136 2.29.426 3.975-1.117 3.975-1.117-3.284 3.549-6.842 3.379-6.842 3.379 1.495 1.675 3.738 1.533 3.738 1.533-2.934.69-5.688-.284-7.95-2.167-.425-.35-.832-.73-1.21-1.136-.144-.15-.28-.31-.417-.464-.047 1.751 1.779 3.379 1.779 3.379-2.29-.947-3.34-3-3.34-3s-1.543-2.631-.426-5.631c1.107-2.962 4.419-3.626 4.504-3.645-.251-.117-.644-.292-.814-.367-.293-.142-1.145-.455-1.145-.455a6.397 6.397 0 00-1.798-.274c-2.792 0-4.277 2.11-4.277 2.11-1.316 1.477-1.628 3.388-1.628 3.388-.37 1.827.028 3.748.028 3.748s.038.151.048.217c.303.72.69 1.43 1.145 2.101 2.46 3.672 6.454 4.94 6.454 4.94 5.914 2.006 9.955-.946 9.955-.946 3.72-2.555 4.467-5.508 4.467-5.508-3.01 2.338-4.306 2.12-4.306 2.12zM1.307 14.948a12.545 12.545 0 01-.36-1.78c-.01-.098-.025-.207-.037-.302 0 0-.133-1.287.151-2.697 0 0 .01-.038.02-.095.036-.203.093-.407.132-.577.085-.37.208-.814.33-1.174 0 0 1.307-4.287 5.726-6.245 0 0 1.524-.805 3.823-.862-.162-.16-.349-.329-.51-.435-1.08-.72-2.688-.956-3.663.057-.293.303-.54.634-.814.937-.312.34-.69.624-1.126.785-.378.142-.757.114-1.145.18-.397.066-.804.208-1.126.464-.35.284-.492.662-.53 1.097-.038.341-.028.691-.047 1.032-.048 1.003-.37 1.287-1.089 1.845-.303.227-.558.53-.747.852-.568 1.003.34 2.044.388 3.057.01.208-.01.416-.085.615-.076.217-.228.36-.35.54-.171.236-.285.52-.237.813.047.293.199.568.34.823.275.455.616.862.975 1.25.012.016.038.04.054.052l-.073-.232z",
    },
  ],
  [
    "mobx",
    {
      viewBox: "0 0 24 24",
      path: "M1.402 0C.625 0 0 .625 0 1.402v21.196C0 23.375.625 24 1.402 24h21.196c.777 0 1.402-.625 1.402-1.402V1.402C24 .625 23.375 0 22.598 0zm2.882 5.465h3.038v13.068H4.284v-.986h1.863V6.45H4.284zm12.394 0h3.038v.985h-1.863v11.098h1.863v.986h-3.038zm-7.856 3.55h1.35c.108.441.234.914.378 1.418.153.495.31.99.472 1.485.171.486.342.958.513 1.417.171.46.333.869.486 1.229.153-.36.315-.77.486-1.229.171-.459.338-.931.5-1.417.17-.495.328-.99.472-1.485.153-.504.284-.977.392-1.418h1.296a34.295 34.295 0 0 1-1.242 3.78 56.44 56.44 0 0 1-1.364 3.24h-1.134a63.191 63.191 0 0 1-1.377-3.24 36.226 36.226 0 0 1-1.228-3.78Z",
    },
  ],
  [
    "redux-toolkit",
    {
      viewBox: "0 0 24 24",
      path: "M16.634 16.504c.87-.075 1.543-.84 1.5-1.754-.047-.914-.796-1.648-1.709-1.648h-.061a1.71 1.71 0 00-1.648 1.769c.03.479.226.869.494 1.153-1.048 2.038-2.621 3.536-5.005 4.795-1.603.838-3.296 1.154-4.944.93-1.378-.195-2.456-.81-3.116-1.799-.988-1.499-1.078-3.116-.255-4.734.6-1.17 1.499-2.023 2.099-2.443a9.96 9.96 0 01-.42-1.543C-.868 14.408-.416 18.752.932 20.805c1.004 1.498 3.057 2.456 5.304 2.456.6 0 1.23-.044 1.843-.194 3.897-.749 6.848-3.086 8.541-6.532zm5.348-3.746c-2.32-2.728-5.738-4.226-9.634-4.226h-.51c-.253-.554-.837-.899-1.498-.899h-.045c-.943 0-1.678.81-1.647 1.753.03.898.794 1.648 1.708 1.648h.074a1.69 1.69 0 001.499-1.049h.555c2.309 0 4.495.674 6.488 1.992 1.527 1.005 2.622 2.323 3.237 3.897.538 1.288.509 2.547-.045 3.597-.855 1.647-2.294 2.517-4.196 2.517-1.199 0-2.367-.375-2.967-.644-.36.298-.96.793-1.394 1.093 1.318.598 2.652.943 3.94.943 2.922 0 5.094-1.647 5.919-3.236.898-1.798.824-4.824-1.47-7.416zM6.49 17.042c.03.899.793 1.648 1.708 1.648h.06a1.688 1.688 0 001.648-1.768c0-.9-.779-1.647-1.693-1.647h-.06c-.06 0-.15 0-.226.029-1.243-2.098-1.768-4.347-1.572-6.772.12-1.828.72-3.417 1.797-4.735.9-1.124 2.593-1.68 3.747-1.708 3.236-.061 4.585 3.971 4.689 5.574l1.498.45C17.741 3.197 14.686.62 11.764.62 9.02.62 6.49 2.613 5.47 5.535 4.077 9.43 4.991 13.177 6.7 16.174c-.15.195-.24.539-.21.868z",
    },
  ],
  ["ms", { viewBox: "0 0 24 24", path: "M12 1.61 24 22.39H0Z" }],
]);

const ProjectLogo = (props: LogoProps) => {
  const logo = LOGOS.get(props.bug.slug) ?? LOGOS.get(props.bug.project.toLowerCase()) ?? NPM_LOGO;
  return (
    <svg
      aria-hidden
      viewBox={logo.viewBox}
      className={cn("shrink-0 fill-current", props.className)}
    >
      <path d={logo.path} />
    </svg>
  );
};

interface BugProps {
  bug: BugListing;
}

const FixLink = (props: BugProps) => (
  <a
    href={getBugPatchRoute(props.bug.slug)}
    aria-label={`${props.bug.project} proposed patch, ${getDiffSummary(props.bug.additions, props.bug.deletions)}. ${props.bug.title}`}
    className="relative z-10 rounded-xs font-mono text-xs/5 whitespace-nowrap tabular-nums underline-offset-4 pointer-coarse:-my-4 pointer-coarse:py-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint"
  >
    <span className="text-success">+{props.bug.additions}</span>{" "}
    <span className="text-destructive">−{props.bug.deletions}</span>
  </a>
);

export const BugSource = (props: BugProps) => (
  <p className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
    <span className="flex items-center gap-2 text-foreground">
      <ProjectLogo bug={props.bug} className="h-4 w-6" />
      {props.bug.project}
    </span>
    <Link href={getBugPatchRoute(props.bug.slug)}>Proposed patch</Link>
    <FixLink bug={props.bug} />
  </p>
);

const BugName = (props: BugProps) => (
  <span className="flex min-w-0 items-center gap-2 text-foreground">
    <ProjectLogo bug={props.bug} className="h-3.5 w-5" />
    <a
      href={`${BUGS_ROUTE}/${props.bug.slug}`}
      aria-label={`${props.bug.project} case study. ${props.bug.title}`}
      className="truncate font-medium outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-faint"
    >
      {props.bug.project}
    </a>
  </span>
);

interface BugCardsProps {
  bugs: BugListing[];
}

export const BugCards = (props: BugCardsProps) => (
  <ul className="overflow-hidden rounded-[0.875rem] border text-sm">
    {props.bugs.map((bug) => (
      <li
        key={bug.slug}
        className="relative flex flex-col gap-1 border-b px-4 py-3 wrap-anywhere last:border-b-0 hover:bg-muted/50"
      >
        <div className="flex items-center justify-between gap-4">
          <BugName bug={bug} />
          <FixLink bug={bug} />
        </div>
        <div className="[&_code]:box-decoration-clone [&_code]:wrap-anywhere [&_code]:whitespace-normal">
          <ContentBlocks blocks={[{ kind: "paragraph", text: bug.summary }]} />
        </div>
      </li>
    ))}
  </ul>
);

export const FoundBugs = () => (
  <>
    <BugCards bugs={featuredBugs} />
    {npmBugCount > 0 && <BugsLink count={npmBugCount} />}
  </>
);

type BugTab = "all" | BugCategory;

const BUG_TABS: { value: BugTab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "correctness", label: "Correctness" },
  { value: "security", label: "Security" },
  { value: "performance", label: "Performance" },
];

interface BugIndexState {
  bugs: BugListing[];
  tab: BugTab;
  setTab: (tab: BugTab) => void;
  query: string;
  setQuery: (query: string) => void;
  matches: BugListing[];
}

const bugIndexContext = createPartsContext<BugIndexState>("BugIndex.Root");

interface BugIndexRootProps {
  bugs: BugListing[];
  children: ReactNode;
}

const BugIndexRoot = (props: BugIndexRootProps) => {
  const [tab, setTab] = useState<BugTab>("all");
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = props.bugs.filter((bug) => {
    const text = `${bug.project} ${bug.title} ${bug.summary}`.toLowerCase();
    return (tab === "all" || bug.category === tab) && terms.every((term) => text.includes(term));
  });
  return (
    <bugIndexContext.PartsContext
      value={{ bugs: props.bugs, tab, setTab, query, setQuery, matches }}
    >
      {props.children}
    </bugIndexContext.PartsContext>
  );
};

const BugIndexTabs = () => {
  const index = bugIndexContext.useParts();
  return (
    <ToggleGroup.Root
      label="Bug category"
      variant="pill"
      className="max-sm:w-full max-sm:[&>button]:flex-1 max-sm:[&>button]:px-1"
      value={index.tab}
      onValueChange={(value) =>
        index.setTab(BUG_TABS.find((tab) => tab.value === value)?.value ?? "all")
      }
    >
      {BUG_TABS.map((tab) => (
        <ToggleGroup.Item key={tab.value} value={tab.value}>
          {tab.label}
          <span className="ml-1 text-faint tabular-nums max-sm:hidden">
            {tab.value === "all"
              ? index.bugs.length
              : index.bugs.filter((bug) => bug.category === tab.value).length}
          </span>
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
};

const BugIndexSearch = () => {
  const index = bugIndexContext.useParts();
  return (
    <label className="relative flex items-center">
      <IconSearch className="pointer-events-none absolute left-3 size-4 text-faint" />
      <input
        type="search"
        aria-label="Search bugs"
        placeholder="Search bugs"
        value={index.query}
        onChange={(event) => index.setQuery(event.target.value)}
        className="h-9 w-full rounded-lg border bg-card pr-3 pl-9 text-sm text-foreground outline-none placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint max-sm:text-base pointer-coarse:h-11 [&::-webkit-search-cancel-button]:appearance-none"
      />
    </label>
  );
};

const ROW_HEIGHT_PX = 40;
const LIST_BORDER_PX = 2;
const PRERENDERED_ROWS = 30;

const BugIndexList = () => {
  const index = bugIndexContext.useParts();
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const virtualizer = useWindowVirtualizer({
    count: index.matches.length,
    estimateSize: () => ROW_HEIGHT_PX,
    getItemKey: (position) => index.matches[position].slug,
    overscan: 12,
    scrollMargin,
  });
  const virtualRows = virtualizer.getVirtualItems();
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list !== null)
      setScrollMargin(Math.round(list.getBoundingClientRect().top + window.scrollY));
  });
  if (index.matches.length === 0)
    return (
      <p role="status" className="rounded-[0.875rem] border px-4 py-2.5 text-sm wrap-anywhere">
        {index.query.trim() === "" ? "No bugs here yet." : `No bugs match “${index.query.trim()}”.`}
      </p>
    );
  const rows =
    virtualRows.length > 0
      ? virtualRows.map((row) => row.index)
      : index.matches.slice(0, PRERENDERED_ROWS).map((_bug, position) => position);
  return (
    <div
      ref={listRef}
      className="relative overflow-hidden rounded-[0.875rem] border text-sm"
      style={{ height: virtualizer.getTotalSize() + LIST_BORDER_PX }}
    >
      <ul
        className="absolute inset-x-0 top-0"
        style={{
          transform: `translateY(${(virtualRows[0]?.start ?? scrollMargin) - scrollMargin}px)`,
        }}
      >
        {rows.map((position) => {
          const bug = index.matches[position];
          return (
            <li
              key={bug.slug}
              ref={virtualizer.measureElement}
              data-index={position}
              className={cn(
                "relative flex items-center gap-x-3 gap-y-0.5 px-4 hover:bg-muted/50 max-sm:flex-wrap max-sm:py-2.5 sm:h-10 sm:pointer-coarse:h-11",
                position < index.matches.length - 1 && "border-b",
              )}
            >
              <div
                className={cn(
                  "min-w-0 max-sm:flex-1 sm:w-44 sm:shrink-0",
                  index.matches[position - 1]?.project === bug.project &&
                    "sm:[&_a]:text-transparent sm:[&_svg]:invisible",
                )}
              >
                <BugName bug={bug} />
              </div>
              <span className="min-w-0 max-sm:order-last max-sm:basis-full sm:flex-1 sm:truncate">
                {bug.title}
              </span>
              <FixLink bug={bug} />
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export const BugIndex = {
  Root: BugIndexRoot,
  Tabs: BugIndexTabs,
  Search: BugIndexSearch,
  List: BugIndexList,
};
