import { type NextRequest, NextResponse } from "next/server";
import z from "zod";
import { getConfig } from "@/app/api/config/getConfig";
import { makeFetch, makePut } from "@/app/utils/makeFetch";
import { getViewpoint } from "@/app/utils/viewpoint";
import { API_DOMAIN } from "../constants";

const RESERVE_URL = `https://${API_DOMAIN}/v1/permits/temporary`;
const ALLOWED_DURATIONS = new Set(["PT1H", "PT2H", "PT4H"]);

export async function POST(request: NextRequest) {
  try {
    const viewpoint = getViewpoint();
    const body = await request.json();
    const { vehicle, notes, name, duration } = body;

    if (duration !== undefined && !ALLOWED_DURATIONS.has(duration)) {
      return NextResponse.json({ error: "Invalid duration" }, { status: 400 });
    }

    const config = getConfig();

    const reserveUrl = new URL(RESERVE_URL);
    reserveUrl.searchParams.append("viewpoint", viewpoint);
    reserveUrl.searchParams.append("location", config.location);
    reserveUrl.searchParams.append("policy", config.policy);
    reserveUrl.searchParams.append("tenant", config.tenant);
    reserveUrl.searchParams.append("token", config.token);
    reserveUrl.searchParams.append("vehicle", vehicle);
    reserveUrl.searchParams.append("space", config.space);
    reserveUrl.searchParams.append("duration", duration ?? config.duration);
    reserveUrl.searchParams.append("notes", notes);
    reserveUrl.searchParams.append("name", name);
    reserveUrl.searchParams.append("email", config.email);
    reserveUrl.searchParams.append("tel", config.tel);

    await makeFetch(reserveUrl, "POST", z.object());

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
