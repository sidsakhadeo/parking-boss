import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { NextRequest } from "next/server";
import { DELETE, POST } from "@/app/api/reservation/route";
import { setMockConfig } from "@/test/mocks/store";
import { mockFetch } from "@/test/utils/mockFetch";

const fixtureConfig = {
  email: "test@example.com",
  location: "loc-1",
  tenant: "tenant-1",
  token: "token-1",
  policy: "policy-1",
  space: "space-1",
  duration: "P1D",
  tel: "555-0100",
};

const sampleJwtPayload = Buffer.from(
  JSON.stringify({ jti: "jti-123" }),
).toString("base64url");
const sampleJwt = `header.${sampleJwtPayload}.sig`;

const permitCreatedPayload = {
  permits: {
    item: "perm-1",
    items: {
      "perm-1": { id: "perm-1" },
    },
  },
};

const mockReserveSuccess = () =>
  mockFetch(async (input) => {
    const url = input.toString();
    if (url.includes("/v1/accounts/auth/tokens")) {
      return new Response(JSON.stringify({ token: sampleJwt }));
    }
    if (url.includes("/v1/permits/temporary")) {
      return new Response(JSON.stringify(permitCreatedPayload));
    }
    throw new Error(`Unexpected fetch to ${url}`);
  });

const jsonRequest = (body: unknown) =>
  new NextRequest("http://localhost/api/reservation", {
    method: "POST",
    body: JSON.stringify(body),
  });

describe("POST /api/reservation", () => {
  beforeEach(() => {
    setMockConfig(fixtureConfig);
  });

  it("exchanges credentials for a tenant JWT and posts FormData to create a reservation", async () => {
    const fetchSpy = mockReserveSuccess();

    const response = await POST(
      jsonRequest({ vehicle: "ABC123", notes: "Tesla Model 3", name: "Jane" }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body).toEqual({ message: "Reservation created successfully" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const tokenUrl = new URL(String(fetchSpy.mock.calls[0][0]));
    const tokenInit = fetchSpy.mock.calls[0][1] as RequestInit;
    expect(tokenUrl.pathname).toBe("/v1/accounts/auth/tokens");
    expect(tokenUrl.searchParams.get("operation")).toBe("exchange");
    expect(tokenUrl.searchParams.get("for")).toBe("issue");
    expect(tokenUrl.searchParams.get("log.limit")).toBe("permits");
    expect(tokenUrl.searchParams.get("tenant")).toBe("tenant-1");
    expect(tokenInit.method).toBe("POST");
    expect(tokenInit.body).toBeInstanceOf(URLSearchParams);
    const authBody = tokenInit.body as URLSearchParams;
    expect(authBody.get("location")).toBe("loc-1");
    expect(authBody.get("tenant")).toBe("tenant-1");
    expect(authBody.get("password")).toBe("token-1");
    expect(authBody.get("limit")).toBe("permits");
    expect(authBody.get("context")).toBe("policy-1");

    const reserveUrl = new URL(String(fetchSpy.mock.calls[1][0]));
    const reserveInit = fetchSpy.mock.calls[1][1] as RequestInit;
    expect(reserveUrl.pathname).toBe("/v1/permits/temporary");
    expect(reserveUrl.searchParams.get("issue")).toBe("true");
    expect(reserveUrl.searchParams.get("operation")).toBe("issue");
    expect(reserveUrl.searchParams.get("auth_method")).toBe("resident");
    expect(reserveUrl.searchParams.get("log.client")).toBe(
      "parkingattendant-v1",
    );
    expect(reserveUrl.searchParams.get("log.tenant_jti")).toBe("jti-123");
    expect(reserveUrl.searchParams.get("token")).toBeNull();
    expect(reserveUrl.searchParams.get("password")).toBeNull();
    expect(reserveUrl.searchParams.get("tenant")).toBeNull();
    expect(reserveInit.method).toBe("POST");
    expect(reserveInit.body).toBeInstanceOf(FormData);
    const formData = reserveInit.body as FormData;
    expect(formData.get("tenant")).toBe(sampleJwt);
    expect(formData.get("token")).toBeNull();
    expect(formData.get("vehicle")).toBe("ABC123");
    expect(formData.get("notes")).toBe("Tesla Model 3");
    expect(formData.get("name")).toBe("Jane");
    expect(formData.get("email")).toBe("test@example.com");
    expect(formData.get("tel")).toBe("555-0100");
    expect(formData.get("space")).toBe("space-1");
    expect(formData.get("location")).toBe("loc-1");
    expect(formData.get("policy")).toBe("policy-1");
    expect(formData.get("startDate")).toBe("");
  });

  it("passes an allowed duration through to the external API", async () => {
    const fetchSpy = mockReserveSuccess();

    const response = await POST(
      jsonRequest({
        vehicle: "ABC123",
        notes: "Tesla Model 3",
        name: "Jane",
        duration: "PT2H",
      }),
    );

    expect(response.status).toBe(201);
    const calledUrl = new URL(String(fetchSpy.mock.calls[1][0]));
    const calledBody = (fetchSpy.mock.calls[1][1] as RequestInit)
      .body as FormData;
    expect(calledUrl.searchParams.get("duration")).toBe("PT2H");
    expect(calledBody.get("duration")).toBe("PT2H");
  });

  it("uses the configured duration when none is provided", async () => {
    const fetchSpy = mockReserveSuccess();

    await POST(
      jsonRequest({ vehicle: "ABC123", notes: "Tesla Model 3", name: "Jane" }),
    );

    const calledUrl = new URL(String(fetchSpy.mock.calls[1][0]));
    const calledBody = (fetchSpy.mock.calls[1][1] as RequestInit)
      .body as FormData;
    expect(calledUrl.searchParams.get("duration")).toBe("P1D");
    expect(calledBody.get("duration")).toBe("P1D");
  });

  it("rejects a duration that is not allowed", async () => {
    const fetchSpy = mockReserveSuccess();

    const response = await POST(
      jsonRequest({
        vehicle: "ABC123",
        notes: "Tesla Model 3",
        name: "Jane",
        duration: "P30D",
      }),
    );

    expect(response.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns a 500 when the external API call fails", async () => {
    spyOn(globalThis, "fetch").mockRejectedValue(new Error("network error"));

    const response = await POST(
      jsonRequest({ vehicle: "ABC123", notes: "Tesla Model 3", name: "Jane" }),
    );

    expect(response.status).toBe(500);
  });

  it("returns a 500 without calling permit creation when token exchange fails", async () => {
    const fetchSpy = mockFetch(async (input) => {
      const url = input.toString();
      if (url.includes("/v1/accounts/auth/tokens")) {
        return new Response(JSON.stringify({ error: "unauthorized" }), {
          status: 401,
        });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });

    const response = await POST(
      jsonRequest({ vehicle: "ABC123", notes: "Tesla Model 3", name: "Jane" }),
    );

    expect(response.status).toBe(500);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("returns a 500 instead of reporting success when the upstream create fails", async () => {
    mockFetch(async (input) => {
      const url = input.toString();
      if (url.includes("/v1/accounts/auth/tokens")) {
        return new Response(JSON.stringify({ token: sampleJwt }));
      }
      return new Response(JSON.stringify({ error: "denied" }), { status: 400 });
    });

    const response = await POST(
      jsonRequest({ vehicle: "ABC123", notes: "Tesla Model 3", name: "Jane" }),
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).not.toEqual({ message: "Reservation created successfully" });
  });

  it("returns a 500 when upstream responds 200 without creating a permit", async () => {
    mockFetch(async (input) => {
      const url = input.toString();
      if (url.includes("/v1/accounts/auth/tokens")) {
        return new Response(JSON.stringify({ token: sampleJwt }));
      }
      return new Response(
        JSON.stringify({ permits: { item: "perm-1", items: {} } }),
      );
    });

    const response = await POST(
      jsonRequest({ vehicle: "ABC123", notes: "Tesla Model 3", name: "Jane" }),
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).not.toEqual({ message: "Reservation created successfully" });
  });
});

describe("DELETE /api/reservation", () => {
  beforeEach(() => {
    setMockConfig(fixtureConfig);
  });

  it("cancels a reservation against the external API", async () => {
    spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));

    const response = await DELETE(jsonRequest({ id: "res-1" }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ message: "Reservation cancelled successfully" });
  });

  it("returns a 500 when the external API call fails", async () => {
    spyOn(globalThis, "fetch").mockRejectedValue(new Error("network error"));

    const response = await DELETE(jsonRequest({ id: "res-1" }));

    expect(response.status).toBe(500);
  });

  it("returns a 500 instead of reporting success when the upstream cancel fails", async () => {
    spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 404 }),
    );

    const response = await DELETE(jsonRequest({ id: "res-1" }));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).not.toEqual({ message: "Reservation cancelled successfully" });
  });
});
