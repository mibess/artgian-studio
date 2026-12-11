import { z } from "zod";
import { getDb } from "../../../../db";
import { trafficVisits } from "../../../../db/schema";
import { requestOrigin } from "../../../../lib/request-origin";
import { isTrafficSource } from "../../../../lib/traffic-sources";

const visitSchema = z.strictObject({
  id: z.uuidv4(),
  source: z.string().refine(isTrafficSource),
});

export async function POST(request: Request) {
  if (request.headers.get("origin") !== requestOrigin(request) || request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response(null, { status: 403 });
  }
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return new Response(null, { status: 415 });
  }
  const visit = visitSchema.safeParse(await request.json().catch(() => null));
  if (!visit.success) return new Response(null, { status: 400 });

  const db = await getDb();
  await db.insert(trafficVisits).values({
    id: visit.data.id,
    source: visit.data.source,
    createdAt: new Date().toISOString(),
  }).onConflictDoNothing({ target: trafficVisits.id });
  return new Response(null, { status: 204 });
}
