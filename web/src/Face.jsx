// The icon of an agent, which is also its state light: grey = not here, blinking = busy, red ring = waiting for the owner.
// To add one: put <name>.svg in web/src/icons/ and write icon: "<name>" at the member in config.mjs, then npm run build.
import React from "react";
import { stateWord, tone } from "./words.js";
import { badge } from "./twins.js";

const RAW = import.meta.glob("./icons/*.svg", { eager: true, query: "?raw", import: "default" });
const ICONS = Object.fromEntries(Object.entries(RAW).map(([path, svg]) => [path.slice("./icons/".length, -4), {
  url: `data:image/svg+xml,${encodeURIComponent(svg)}`,
  plain: svg.includes("currentColor"), // one colour: drawn in the colour of the member. Others keep their own colours
}]));

const draw = (icon) => (icon.plain ? { "--mask": `url("${icon.url}")` } : { backgroundImage: `url("${icon.url}")` });

export default function Face({ a }) {
  const icon = ICONS[a.icon] ?? ICONS.agent;
  return <i className={`face ${tone(a)}`} style={{ "--who": a.color }} title={stateWord(a)}><i className={icon.plain ? "mono" : ""} style={draw(icon)} />{badge(a) && <span className="no">{badge(a)}</span>}</i>;
}

// Only the picture, without the state light.
export function Mark({ a }) { const icon = ICONS[a.icon] ?? ICONS.agent; return <i className="face"><i className={icon.plain ? "mono" : ""} style={draw(icon)} /></i>; }

export const Icon = ({ name }) => <i className="glyph" aria-hidden="true" style={draw(ICONS[name])} />;
