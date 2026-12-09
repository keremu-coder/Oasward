import { myData } from "@/lib/mydata.server";
import { seatCore } from "@/lib/seatcore.server";

// Any signed-in person may download the records that name them. Only their own identity is ever used; no company or person is taken from the request.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  try {
    const data = await myData(found.ctx.company, found.ctx.me);
    return new Response(JSON.stringify(data, null, 2), { headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="my-oasward-data.json"', "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}
