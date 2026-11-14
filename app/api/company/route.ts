import { randomBytes } from "crypto";
import { DOOR, openSeal, readCompany, readCookie, refuseCrossSite, writeCompany, type CompanyBook } from "@/lib/door.server";
import { exclusive } from "@/lib/exclusive";
import { addBill, clean, type BillInput } from "@/lib/intake";
import { isLive, todayStamp } from "@/lib/ledger";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = openSeal(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const company = await readCompany();
  return Response.json({ company });
}

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = openSeal(readCookie(request));
  if (!person || person.role !== "chairman") {
    return Response.json({ error: "Only the owner can put this company's name on the book." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as {
    name?: string;
    seats?: Record<string, string>;
    bill?: BillInput;
  } | null;
  if (!body) return Response.json({ error: "Nothing was sent." }, { status: 400 });

  try {
    const company = await exclusive("company", async () => {
      const book = await readCompany();
      if (typeof body.name === "string" && body.name.trim()) book.name = clean(body.name, 80);
      if (body.seats && typeof body.seats === "object") {
        for (const seat of DOOR) {
          const name = body.seats[seat.id];
          if (typeof name === "string" && name.trim()) book.seats[seat.id] = clean(name, 60);
        }
      }
      if (body.bill) {
        const added = addBill(book, body.bill, randomBytes(4).toString("hex"), isLive(), todayStamp());
        if ("error" in added) return added;
        book.vendors = added.ok.vendors;
        book.payments = added.ok.payments;
      }
      await writeCompany(book);
      return book;
    });
    if ("error" in company) return Response.json({ error: company.error }, { status: 400 });
    return Response.json({ company });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The record did not open.";
    if (message.startsWith("The record")) return Response.json({ error: message }, { status: 503 });
    throw error;
  }
}
