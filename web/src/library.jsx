// The cards agents may use. Props are positional in OpenUI Lang, in the order written here.
// After changing a component run "npm run build": it also refreshes the list in AGENT_RULES.md.
import React from "react";
import { z } from "zod/v4";
import { defineComponent, createLibrary, useTriggerAction } from "@openuidev/react-lang";
import { Inline } from "./text.jsx";

const T = ({ children }) => <Inline text={String(children ?? "")} />;
const STATUS = { todo: "未開始", doing: "進行中", done: "完成", blocked: "卡住", failed: "失敗" };

const Notice = defineComponent({
  name: "Notice", description: "One important sentence.",
  props: z.object({ tone: z.enum(["info", "good", "warn", "bad"]), text: z.string() }),
  component: ({ props }) => <div className={`c-notice ${props.tone}`}><T>{props.text}</T></div>,
});
const TaskCard = defineComponent({
  name: "TaskCard", description: "One piece of work and its state.",
  props: z.object({ title: z.string(), assignee: z.string(), status: z.enum(["todo", "doing", "done", "blocked", "failed"]), detail: z.string().optional() }),
  component: ({ props }) => (
    <div className="c-task"><div className="c-row"><strong><T>{props.title}</T></strong><span className={`c-status ${props.status}`}>{STATUS[props.status] ?? props.status}</span></div>
      <small>{props.assignee}</small>{props.detail && <p><T>{props.detail}</T></p>}</div>),
});
const Progress = defineComponent({
  name: "Progress", description: "Progress in percent, 0 to 100.",
  props: z.object({ label: z.string(), percent: z.number(), note: z.string().optional() }),
  component: ({ props }) => {
    const n = Math.max(0, Math.min(100, Math.round(Number(props.percent) || 0)));
    return (<div className="c-progress"><div className="c-row"><span><T>{props.label}</T></span><b>{n}%</b></div>
      <div className="c-bar" role="progressbar" aria-valuenow={n} aria-valuemin={0} aria-valuemax={100} aria-label={props.label}><i style={{ width: `${n}%` }} /></div>
      {props.note && <small><T>{props.note}</T></small>}</div>);
  },
});
const Vote = defineComponent({
  name: "Vote", description: "Ask the owner to choose. A click sends the choice to you as a chat message.",
  props: z.object({ question: z.string(), options: z.array(z.string()) }),
  component: function VoteView({ props }) {
    const send = useTriggerAction();
    return (<div className="c-vote"><strong><T>{props.question}</T></strong>
      <div className="c-options">{(props.options ?? []).map((o, i) => <button type="button" key={i} onClick={() => send(`「${props.question}」我選：${o}`)}>{o}</button>)}</div></div>);
  },
});
const CompareTable = defineComponent({
  name: "CompareTable", description: "Columns, then rows of text cells.",
  props: z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.union([z.string(), z.number()]))) }),
  component: ({ props }) => (<div className="scroll"><table><thead><tr>{(props.columns ?? []).map((c, i) => <th key={i}><T>{c}</T></th>)}</tr></thead>
    <tbody>{(props.rows ?? []).map((r, i) => <tr key={i}>{(Array.isArray(r) ? r : [r]).map((c, j) => <td key={j}><T>{c}</T></td>)}</tr>)}</tbody></table></div>),
});
const Checklist = defineComponent({
  name: "Checklist", description: "Items already done, then items still open.",
  props: z.object({ title: z.string(), done: z.array(z.string()), open: z.array(z.string()) }),
  component: ({ props }) => (<div className="c-check"><strong><T>{props.title}</T></strong><ul>
    {(props.done ?? []).map((t, i) => <li className="done" key={`d${i}`}><T>{t}</T></li>)}
    {(props.open ?? []).map((t, i) => <li key={`o${i}`}><T>{t}</T></li>)}</ul></div>),
});
const Stack = defineComponent({
  name: "Stack", description: "The outer container. Always the root.",
  props: z.object({ children: z.array(z.union([Notice.ref, TaskCard.ref, Progress.ref, Vote.ref, CompareTable.ref, Checklist.ref])) }),
  component: ({ props, renderNode }) => <div className="c-stack">{renderNode(props.children)}</div>,
});

export const library = createLibrary({ root: "Stack", components: [Stack, Notice, TaskCard, Progress, Vote, CompareTable, Checklist] });
