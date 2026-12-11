"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A guided walk-through of one payment, scene by scene. It is for showing how Oasward works to someone who has
 * never seen it. Every person, vendor and amount is made up. Nothing here is sent, saved or read from a company.
 * The refusals quoted in the "The book says" boxes are the real desk's words (lib/practice.test.ts keeps them in step).
 */

type NodeId = "raise" | "order" | "gate" | "vendor" | "sign" | "owner";
type State = "idle" | "done" | "broken" | "paper" | "waiting";
type Money = "locked" | "released" | "held" | "kept";

type Scene = {
  who: { name: string; role: string };
  title: string;
  body: string;
  says?: string;
  nodes: Partial<Record<NodeId, State>>;
  focus: NodeId[];
  money: Money;
  record: string;
};

type Story = { id: string; tab: string; headline: string; amount: string; vendor: string; what: string; scenes: Scene[]; result: string };

const NODES: { id: NodeId; label: string }[] = [
  { id: "raise", label: "Raised" },
  { id: "order", label: "Ordered" },
  { id: "gate", label: "Counted at the gate" },
  { id: "vendor", label: "A real company" },
  { id: "sign", label: "Officer signatures" },
  { id: "owner", label: "Owner" },
];

const MONEY: Record<Money, { label: string; note: string }> = {
  locked: { label: "Locked", note: "The money has not moved." },
  held: { label: "Held", note: "The book stopped it." },
  released: { label: "Released", note: "Two different hands. A real count." },
  kept: { label: "Kept in the company", note: "Refused. The money stays." },
};

const STORIES: Story[] = [
  {
    id: "good",
    tab: "A good bill",
    headline: "A normal bill, paid the safe way",
    amount: "₦4,200,000",
    vendor: "Eze Fuel Supply",
    what: "Diesel for the generators",
    result: "Paid, with a real count and two different hands. Every step is in the record.",
    scenes: [
      {
        who: { name: "Ngozi Eze", role: "Store clerk" },
        title: "A bill is filed",
        body: "Ngozi files the supplier's bill before anyone tells the bank to pay. The seat that asks for a payment can never be the seat that releases it.",
        nodes: { raise: "done" },
        focus: ["raise"],
        money: "locked",
        record: "Ngozi Eze asked for ₦4,200,000 to Eze Fuel Supply.",
      },
      {
        who: { name: "The book", role: "Checks, with no opinion" },
        title: "The book checks the paperwork",
        body: "It matches the bill to the purchase order and looks at the vendor: papers, and a bank account in the vendor's own name. Nothing is red.",
        nodes: { order: "done", vendor: "done", sign: "done" },
        focus: ["order", "vendor", "sign"],
        money: "locked",
        record: "PO-1042 matches the invoice. The vendor is a real company.",
      },
      {
        who: { name: "A gate counter", role: "Someone on the owner's list" },
        title: "Someone outside the bosses counts what arrived",
        body: "The gate counter counts the diesel under their own name. They never see the amount, so they cannot be pressured about the money. Nobody can file a count for them.",
        nodes: { gate: "done" },
        focus: ["gate"],
        money: "locked",
        record: "A gate counter counted 12,000 litres at the gate, under their own name.",
      },
      {
        who: { name: "Amaka Briggs", role: "Finance controller" },
        title: "A second, different hand releases it",
        body: "Finance releases a junior's bill that is under the owner's line, and only once the gate is a real count. Her release is the second key.",
        nodes: { owner: "done" },
        focus: ["owner"],
        money: "released",
        record: "Finance released ₦4,200,000. The chain closed here, not on paper.",
      },
    ],
  },
  {
    id: "fraud",
    tab: "A fraud attempt",
    headline: "An officer's bill to a vendor tied to staff",
    amount: "₦3,100,000",
    vendor: "Okoro Cement Trading",
    what: "Cement, 600 bags",
    result: "The money stayed in the company. Nobody had to guess, and the attempt is in the record with names.",
    scenes: [
      {
        who: { name: "Chinedu Okoro", role: "Head of procurement, an officer" },
        title: "An officer files a bill",
        body: "Chinedu raises a purchase order and a bill for 600 bags of cement. On paper it looks normal. The order matches.",
        nodes: { raise: "done", order: "done" },
        focus: ["raise", "order"],
        money: "locked",
        record: "Chinedu Okoro, an officer, asked for ₦3,100,000 to Okoro Cement Trading.",
      },
      {
        who: { name: "The book", role: "Checks, with no opinion" },
        title: "The book finds the tie",
        body: "The vendor's bank account is the same as an account on the staff list. The book does not ask whether that is believable. It freezes the vendor.",
        nodes: { vendor: "broken" },
        focus: ["vendor"],
        money: "held",
        record: "Hard stop. The vendor's account matches an account on the staff list. The vendor is frozen.",
      },
      {
        who: { name: "The other officers", role: "They sign beside him" },
        title: "Signatures that do not count",
        body: "The other officers can all sign. They are friends, and it takes a minute. The book treats those signatures as one hand, because they are all inside the same circle.",
        says: "The other officers can all sign beside them. That is still one hand. Only the owner releases this.",
        nodes: { sign: "paper" },
        focus: ["sign"],
        money: "held",
        record: "Officer signatures were added. They do not close the chain.",
      },
      {
        who: { name: "Amaka Briggs", role: "Finance controller" },
        title: "Finance tries to release it anyway",
        body: "Under pressure, finance clicks Release. The book refuses before anything moves, because nobody outside the bosses counted the bags.",
        says: "Nobody outside the bosses has counted this. Pay does not invent a count.",
        nodes: { gate: "broken" },
        focus: ["gate"],
        money: "held",
        record: "Finance tried to release it. Refused: no count by anyone on the owner's list.",
      },
      {
        who: { name: "The owner", role: "The other hand" },
        title: "The owner sees all of it, in one place",
        body: "The red marks, the family tie and the missing count are in front of the owner. The owner refuses. If the owner ever overrides a hard stop, a reason of at least 20 characters is required and kept with their name.",
        says: "Hard stop. Only the chairman can override, and the override is kept.",
        nodes: { owner: "broken" },
        focus: ["owner"],
        money: "kept",
        record: "The owner refused ₦3,100,000. The money stays.",
      },
    ],
  },
  {
    id: "split",
    tab: "Split bills",
    headline: "Two small bills, one big theft",
    amount: "₦2,700,000 + ₦2,700,000",
    vendor: "Marsh Site Services",
    what: "Site clearing, part 1 and part 2",
    result: "Each bill was under the line. Together they were not. The book added them up and the owner saw the total.",
    scenes: [
      {
        who: { name: "Ngozi Eze", role: "Store clerk" },
        title: "One job, cut into two bills",
        body: "The owner's line is ₦5,000,000. A bill under the line can be released by finance alone, so each bill is ₦2,700,000, the same vendor, the same morning.",
        nodes: { raise: "done", order: "done", vendor: "done" },
        focus: ["raise"],
        money: "locked",
        record: "Two bills of ₦2,700,000 were filed for Marsh Site Services the same morning.",
      },
      {
        who: { name: "The book", role: "Checks, with no opinion" },
        title: "The book adds them up",
        body: "It does not look at each bill alone. It adds the bills from the same vendor in the same window. The total is ₦5,400,000, which is over the line.",
        nodes: { sign: "done" },
        focus: ["sign"],
        money: "held",
        record: "Two bills, same vendor, same morning. Together ₦5,400,000, over the line.",
      },
      {
        who: { name: "Amaka Briggs", role: "Finance controller" },
        title: "Finance cannot close it alone",
        body: "Even with a real count, a total over the line needs the owner's key.",
        says: "Over ₦5,000,000. This needs the chairman’s key.",
        nodes: { gate: "done", owner: "waiting" },
        focus: ["owner"],
        money: "held",
        record: "Finance could not release it. Over the line. Sent to the owner.",
      },
    ],
  },
];

const MARK: Record<State, string> = { idle: "", done: "✓", broken: "✕", paper: "▢", waiting: "…" };
const LABEL: Record<State, string> = { idle: "Not yet", done: "Done", broken: "Broken", paper: "Paper only", waiting: "Waiting" };

function stateAt(story: Story, scene: number): Record<NodeId, State> {
  const out: Record<NodeId, State> = { raise: "idle", order: "idle", gate: "idle", vendor: "idle", sign: "idle", owner: "idle" };
  for (let i = 0; i <= scene; i += 1) Object.assign(out, story.scenes[i].nodes);
  return out;
}

const initials = (name: string) => name.split(" ").filter((part) => /^[A-Z]/.test(part)).slice(0, 2).map((part) => part[0]).join("") || "•";

export function PracticeDemo() {
  const [storyId, setStoryId] = useState(STORIES[0].id);
  const [scene, setScene] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const story = STORIES.find((item) => item.id === storyId) ?? STORIES[0];
  const last = story.scenes.length - 1;
  const now = story.scenes[scene];
  const states = stateAt(story, scene);
  const finished = scene === last;

  useEffect(() => {
    if (!playing) return undefined;
    if (finished) {
      setPlaying(false);
      return undefined;
    }
    timer.current = setTimeout(() => setScene((value) => Math.min(value + 1, last)), 5200);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [playing, scene, finished, last]);

  function choose(id: string) {
    setStoryId(id);
    setScene(0);
    setPlaying(false);
  }

  function next() {
    setPlaying(false);
    setScene((value) => Math.min(value + 1, last));
  }

  function back() {
    setPlaying(false);
    setScene((value) => Math.max(value - 1, 0));
  }

  function play() {
    if (finished) setScene(0);
    setPlaying((value) => !value);
  }

  const records = story.scenes.slice(0, scene + 1).map((item) => item.record).reverse();

  return (
    <section
      className="demo"
      aria-label="Watch Oasward protect a payment"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") next();
        if (event.key === "ArrowLeft") back();
      }}
    >
      <div className="demo-tabs" role="tablist" aria-label="Stories">
        {STORIES.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={item.id === storyId} className={item.id === storyId ? "demo-tab on" : "demo-tab"} onClick={() => choose(item.id)}>
            {item.tab}
          </button>
        ))}
      </div>

      <div className="demo-top">
        <div>
          <p className="demo-kicker">{story.headline}</p>
          <p className="demo-bill"><strong>{story.vendor}</strong> · {story.what}</p>
        </div>
        <p className="demo-amount">{story.amount}</p>
      </div>

      <div className={`demo-money m-${now.money}`} role="status" aria-live="polite">
        <span className="demo-lock" aria-hidden="true">{now.money === "released" ? "🔓" : "🔒"}</span>
        <span>
          <strong>{MONEY[now.money].label}</strong>
          <small>{MONEY[now.money].note}</small>
        </span>
      </div>

      <ol className="demo-chain" aria-label="The chain a payment has to close">
        {NODES.map((node) => {
          const state = states[node.id];
          const hot = now.focus.includes(node.id);
          return (
            <li key={node.id} className={`demo-node s-${state}${hot ? " hot" : ""}`}>
              <span className="demo-dot" aria-hidden="true">{MARK[state]}</span>
              <span className="demo-name">{node.label}</span>
              <span className="demo-state">{node.id === "owner" && state === "broken" ? "Refused" : LABEL[state]}</span>
            </li>
          );
        })}
      </ol>

      <div className="demo-bar" role="group" aria-label="Controls">
        <button type="button" onClick={back} disabled={scene === 0}>Back</button>
        <button type="button" className="primary" onClick={play}>{playing ? "Pause" : finished ? "Watch again" : "Play"}</button>
        <button type="button" onClick={next} disabled={finished}>Next</button>
      </div>
      <div className="demo-dots" aria-hidden="true">
        {story.scenes.map((item, index) => (
          <span key={item.title} className={index === scene ? "on" : index < scene ? "past" : ""} />
        ))}
      </div>

      <div className="demo-scene" key={`${story.id}-${scene}`}>
        <div className="demo-who">
          <span className="demo-avatar" aria-hidden="true">{initials(now.who.name)}</span>
          <span>
            <strong>{now.who.name}</strong>
            <small>{now.who.role}</small>
          </span>
          <span className="demo-step">Step {scene + 1} of {story.scenes.length}</span>
        </div>
        <h2>{now.title}</h2>
        <p>{now.body}</p>
        {now.says ? (
          <blockquote className="demo-says">
            <small>The book says</small>
            {now.says}
          </blockquote>
        ) : null}
        {finished ? <p className="demo-result">{story.result}</p> : null}
      </div>

      <div className="prac-record">
        <strong>The record (made up, not saved)</strong>
        <ul>
          {records.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
