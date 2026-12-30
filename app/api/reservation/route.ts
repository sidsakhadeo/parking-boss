import { type NextRequest, NextResponse } from "next/server";
import z from "zod";
import { getConfig } from "@/app/api/config/getConfig";
import { makeFetch, makePut } from "@/app/utils/makeFetch";
import { getViewpoint } from "@/app/utils/viewpoint";
import { API_DOMAIN } from "../constants";

const TOKENS_URL = `https://${API_DOMAIN}/v1/accounts/auth/tokens`;
const RESERVE_URL = `https://${API_DOMAIN}/v1/permits/temporary`;
const ALLOWED_DURATIONS = new Set(["PT1H", "PT2H", "PT4H"]);

const authTokenSchema = z.object({
  token: z.string().min(1),
});

const createPermitSchema = z.object({
  permits: z.object({
    item: z.string().min(1),
    items: z.record(z.string(), z.unknown()),
  }),
});

function decodeJwtJti(jwt: string): string | undefined {
  const parts = jwt.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    ) as { jti?: unknown };
    return typeof payload.jti === "string" && payload.jti
      ? payload.jti
      : undefined;
  } catch {
    return undefined;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { vehicle, notes, name, duration } = body;

    if (duration !== undefined && !ALLOWED_DURATIONS.has(duration)) {
      return NextResponse.json({ error: "Invalid duration" }, { status: 400 });
    }

    const config = getConfig();
    const resolvedDuration = duration ?? config.duration;
    const viewpoint = new Date().toISOString();
    const tenant = config.tenant.trim();

    if (!tenant) {
      return NextResponse.json(
        { error: "Missing tenant configuration" },
        { status: 500 },
      );
    }

    const sharedParams: Array<[string, string]> = [
      ["location", config.location],
      ["policy", config.policy],
      ["issue", "true"],
      ["vehicle", vehicle],
      ["space", config.space],
      ["tel", config.tel],
      ["email", config.email],
      ["name", name],
      ["duration", resolvedDuration],
      ["viewpoint", viewpoint],
      ["auth_method", "resident"],
      ["log.client", "parkingattendant-v1"],
    ];
    if (notes) {
      sharedParams.push(["notes", notes]);
    }

    const tokenUrl = new URL(TOKENS_URL);
    for (const [key, value] of sharedParams) {
      tokenUrl.searchParams.append(key, value);
    }
    tokenUrl.searchParams.append("tenant", tenant);
    tokenUrl.searchParams.append("operation", "exchange");
    tokenUrl.searchParams.append("for", "issue");
    tokenUrl.searchParams.append("log.limit", "permits");

    const authBody = new URLSearchParams({
      location: config.location,
      tenant,
      password: config.token,
      limit: "permits",
    });
    if (config.policy) {
      authBody.set("context", config.policy);
    }

    const { token: tenantJwt } = await makeFetch(
      tokenUrl,
      "POST",
      authTokenSchema,
      authBody,
    );

    const reserveUrl = new URL(RESERVE_URL);
    for (const [key, value] of sharedParams) {
      reserveUrl.searchParams.append(key, value);
    }
    reserveUrl.searchParams.append("operation", "issue");
    const jti = decodeJwtJti(tenantJwt);
    if (jti) {
      reserveUrl.searchParams.append("log.tenant_jti", jti);
    }
    reserveUrl.searchParams.append("log.startDate", "");

    const formData = new FormData();
    formData.set("location", config.location);
    formData.set("policy", config.policy);
    formData.set("space", config.space);
    formData.set("vehicle", vehicle);
    formData.set("tenant", tenantJwt);
    formData.set("startDate", "");
    formData.set("duration", resolvedDuration);
    formData.set("name", name);
    formData.set("email", config.email);
    formData.set("tel", config.tel);
    if (notes) {
      formData.set("notes", notes);
    }

    const created = await makeFetch(
      reserveUrl,
      "POST",
      createPermitSchema,
      formData,
    );
    if (!created.permits.items[created.permits.item]) {
      throw new Error("No permit was created");
    }

    return NextResponse.json(
      { message: "Reservation created successfully" },
      { status: 201 },
    );
  } catch (error) {
    console.error("Failed to create reservation:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const viewpoint = getViewpoint();
    const body = await request.json();
    const { id } = body;

    const config = getConfig();

    const expiryURL = new URL(`https://${API_DOMAIN}/v1/permits/${id}/expires`);

    expiryURL.searchParams.append("viewpoint", viewpoint);
    expiryURL.searchParams.append("permit", id);
    expiryURL.searchParams.append("to", config.email);

    await makePut(expiryURL);

    return NextResponse.json(
      { message: "Reservation cancelled successfully" },
      { status: 200 },
    );
  } catch (error) {
    console.error("Failed to cancel reservation:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
