"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Trip = {
  id: string; tag: string; origin: string; destination: string; cargo: string; plannedQty: number; state: string;
  planner: string; driver: string; iAmDriver: boolean; loader: string | null; loadedQty: number | null; seal: string | null; startedAt: string | null;
  receiver: string | null; receivedQty: number | null; sealIntact: boolean | null; reason: string | null;
};
type Vehicle = { id: string; tag: string; description: string; holder: string };
type StockToSend = { issue: string; item: string; quantity: number; project: string | null; mine: boolean };
type Flag = { kind: string; tripId: string; detail: string };

const STATE: Record<string, string> = { PLANNED: "Planned, waiting to be loaded", LOADED: "Loaded and sealed, waiting for the driver", IN_TRANSIT: "On the road", DELIVERED: "Delivered" };
const KIND: Record<string, string> = { overdue: "On the road too long", short: "Short delivery", seal_broken: "Seal not intact" };

export default function Panel() {
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [stock, setStock] = useState<StockToSend[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [vehicle, setVehicle] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [cargo, setCargo] = useState("");
  const [qty, setQty] = useState("");
  const [seal, setSeal] = useState("");
  const [intact, setIntact] = useState("yes");
  const [why, setWhy] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/trips", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setTrips([]);
        return;
      }
      setTrips(data.trips); setVehicles(data.vehicles); setFlags(data.flags); setStock(data.stock ?? []); setCan(data.permissions);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function run(body: Record<string, unknown>, done: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/core/trips", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice(done);
      setOrigin(""); setDestination(""); setCargo(""); setQty(""); setSeal(""); setWhy(""); setIntact("yes"); setVehicle(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("trip.watch") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>What deserves a second look</h2>
          {flags.length === 0 ? <p>Nothing right now.</p> : flags.map((f, i) => {
            const t = trips?.find((x) => x.id === f.tripId);
            return (
              <div key={i} style={card}>
                <b>{KIND[f.kind] ?? f.kind}</b>
                <div>{t ? `${t.tag}, ${t.origin} to ${t.destination}: ` : ""}{f.detail}.</div>
              </div>
            );
          })}
        </div>
      ) : null}

      {can.includes("trip.plan") && stock.length > 0 ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Stock handed out, not yet on a trip</h2>
          {stock.map((x) => (
            <div key={x.issue} style={card}>
              <b>{x.quantity} of {x.item}</b>{x.project ? <> for {x.project}</> : null}
              {x.mine ? <div><small>You handed this out, so someone else must plan its trip.</small></div> : vehicles.length === 0 ? <div>No free vehicle right now.</div> : open === "st:" + x.issue ? (
                <form onSubmit={(event) => { event.preventDefault(); void run({ action: "stocktrip", asset: vehicle || vehicles[0].id, origin, destination, issue: x.issue }, "Trip planned for the stock. A different person must load and seal exactly " + x.quantity + "."); }}>
                  <select style={field} value={vehicle || vehicles[0].id} onChange={(event) => setVehicle(event.target.value)}>
                    {vehicles.map((v) => <option key={v.id} value={v.id}>{v.tag}: {v.description} (driver {v.holder})</option>)}
                  </select>
                  <input style={field} placeholder="From" value={origin} onChange={(event) => setOrigin(event.target.value)} maxLength={80} />
                  <input style={field} placeholder="To" value={destination} onChange={(event) => setDestination(event.target.value)} maxLength={80} />
                  <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Plan the trip for this stock"}</button>
                </form>
              ) : <button style={button} type="button" onClick={() => setOpen("st:" + x.issue)}>Send this stock</button>}
            </div>
          ))}
        </div>
      ) : null}

      {can.includes("trip.plan") ? (
        open === "new" ? (
          vehicles.length === 0 ? <p>No free vehicle. Register one on the Assets screen with the category &quot;vehicle&quot;, or wait for a trip to finish.</p> : (
            <form style={card} onSubmit={(event) => { event.preventDefault(); void run({ action: "plan", asset: vehicle || vehicles[0].id, origin, destination, cargo, qty }, "Trip planned. A different person must load and seal it."); }}>
              <select style={field} value={vehicle || vehicles[0].id} onChange={(event) => setVehicle(event.target.value)}>
                {vehicles.map((v) => <option key={v.id} value={v.id}>{v.tag}: {v.description} (driver {v.holder})</option>)}
              </select>
              <input style={field} placeholder="From" value={origin} onChange={(event) => setOrigin(event.target.value)} maxLength={80} />
              <input style={field} placeholder="To" value={destination} onChange={(event) => setDestination(event.target.value)} maxLength={80} />
              <input style={field} placeholder="What is carried" value={cargo} onChange={(event) => setCargo(event.target.value)} maxLength={120} />
              <input style={field} placeholder="How many units" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
              <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Plan the trip"}</button>
            </form>
          )
        ) : <button style={button} type="button" onClick={() => setOpen("new")}>Plan a trip</button>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Trips</h2>
      {trips === null ? <p>Loading...</p> : trips.length === 0 ? <p>None yet.</p> : trips.map((t) => (
        <div key={t.id} style={card}>
          <b>{t.tag}: {t.origin} to {t.destination}</b>
          <div>{t.cargo}, {t.plannedQty} planned. Driver {t.iAmDriver ? "you" : t.driver}. Planned by {t.planner}.</div>
          <div>{STATE[t.state] ?? t.state}</div>
          {t.loader ? <div>Loaded by {t.loader}: {t.loadedQty} units{t.iAmDriver || can.includes("trip.load") ? `, seal ${t.seal}` : ""}.</div> : null}
          {t.startedAt ? <div>Left on {t.startedAt}.</div> : null}
          {t.state === "DELIVERED" ? <div>Received by {t.receiver}: {t.receivedQty} units. Seal {t.sealIntact ? "intact" : "NOT intact"}.{t.reason ? ` Reason: ${t.reason}` : ""}</div> : null}

          {t.state === "PLANNED" && can.includes("trip.load") && !t.iAmDriver ? (
            open === "ld:" + t.id ? (
              <form onSubmit={(event) => { event.preventDefault(); void run({ action: "load", trip: t.id, qty, seal }, "Loaded and sealed. The driver must accept it."); }}>
                <input style={field} placeholder="Units loaded" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                <input style={field} placeholder="Seal number" value={seal} onChange={(event) => setSeal(event.target.value)} maxLength={40} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record the load and seal"}</button>
              </form>
            ) : <button style={button} type="button" onClick={() => setOpen("ld:" + t.id)}>Load and seal</button>
          ) : null}

          {t.state === "LOADED" && t.iAmDriver ? (
            open === "st:" + t.id ? (
              <form onSubmit={(event) => { event.preventDefault(); void run({ action: "start", trip: t.id, seal }, "You accepted the load. Safe trip."); }}>
                <input style={field} placeholder="Write the seal number you see on the load" value={seal} onChange={(event) => setSeal(event.target.value)} maxLength={40} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Accept the load and set off"}</button>
              </form>
            ) : <button style={button} type="button" onClick={() => setOpen("st:" + t.id)}>Accept the load</button>
          ) : null}

          {t.state === "IN_TRANSIT" && can.includes("trip.receive") && !t.iAmDriver ? (
            open === "dl:" + t.id ? (
              <form onSubmit={(event) => { event.preventDefault(); void run({ action: "deliver", trip: t.id, qty, sealIntact: intact === "yes", reason: why }, "Delivery recorded."); }}>
                <input style={field} placeholder="Units you received" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                <select style={field} value={intact} onChange={(event) => setIntact(event.target.value)}>
                  <option value="yes">The seal was intact</option>
                  <option value="no">The seal was NOT intact</option>
                </select>
                <input style={field} placeholder="If short or the seal is not intact, write why" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record the delivery"}</button>
              </form>
            ) : <button style={button} type="button" onClick={() => setOpen("dl:" + t.id)}>Receive it</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
